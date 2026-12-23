import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { nowInstant } from '../../../platform/db/temporal.js';
import { toVarchar } from '../../../platform/db/varchar-helpers.js';
import { DB, type Database } from '../../../prisma/prisma.module.js';
import { cargarEnviosParaAvance, type EnvioParaAvance } from '../shared/avance-envios.js';
import { cargarObras, porLotes, type ObraCargada } from '../shared/control-avance/carga-obra.js';
import { calcularObra } from '../shared/control-avance/motor.js';
import { assertCentroCosto, esFechaIso, hoyLima, readDateOnly } from '../shared/obra-shared.js';
import { celdaDeHito, codigoDeHito, type TipoHito } from './hitos.js';
import type { ActualizarHitoDto, CeldaHitoDto, CrearHitoDto, CuadroLogisticaDto, FilaLogisticaDto, GuardarHitoObraDto, HitoLogisticaDto } from './logistica.dto.js';

/** Obras que todavía reciben materiales: las que están por empezar, en ejecución o suspendidas. */
const ESTADOS_DEL_CUADRO = new Set(['PROXIMO', 'EN_EJECUCION', 'SUSPENDIDA']);

type FilaHito = Awaited<ReturnType<Database['orm']['public']['hito_logistica']['all']>>[number];

interface HitoEscrito {
  fecha_programada?: unknown;
  cerrado_en?: unknown;
  observaciones?: string | null;
}

const aDto = (h: FilaHito): HitoLogisticaDto => ({
  id: h.id,
  codigo: String(h.codigo),
  nombre: String(h.nombre),
  tipo: h.tipo as TipoHito,
  numero_envio: h.numero_envio ?? null,
  orden: h.orden,
  activo: h.activo,
});

const dia = (v: unknown): string | null => (v ? readDateOnly(v) : null);

/** Cuadro «Logística y proveedores» (plan 20, F4): una fila por obra y una columna por hito (RN-56 a RN-58). */
@Injectable()
export class LogisticaHandler {
  constructor(@Inject(DB) private readonly db: Database) {}

  // ---------------------------------------------------------------- lectura

  /** Todos los hitos (también los desactivados), para el catálogo. */
  async hitos(): Promise<HitoLogisticaDto[]> {
    const todos = await this.db.orm.public.hito_logistica.all();
    return todos.sort((a, b) => a.orden - b.orden || a.id - b.id).map(aDto);
  }

  async cuadro(hoy: string = hoyLima()): Promise<CuadroLogisticaDto> {
    const orm = this.db.orm.public;
    const hitos = (await this.hitos()).filter((h) => h.activo);
    const cargas = (await cargarObras(orm)).filter((c) => c.estadoObra !== null && ESTADOS_DEL_CUADRO.has(c.estadoObra));
    const ids = cargas.map((c) => c.idCentroCosto);

    const [manuales, envios] = await Promise.all([
      porLotes(ids, async (l) => await orm.obra_hito_logistica.where((h) => h.id_centro_costo.in(l)).all()),
      cargarEnviosParaAvance(orm, ids),
    ]);
    const idsCliente = [...new Set(cargas.map((c) => c.filas.cc.id_anexo).filter((v): v is number => v != null))];
    const anexos = await porLotes(idsCliente, async (l) => await orm.Anexos.where((a) => a.id.in(l)).all());
    const cliente = new Map(anexos.map((a) => [a.id, a.NombreComercial ?? a.Anexo ?? '']));
    const manual = new Map(manuales.map((m) => [`${m.id_centro_costo}:${m.id_hito}`, m]));

    const obras: FilaLogisticaDto[] = cargas.map((c) => {
      const celdas: Record<string, CeldaHitoDto> = {};
      for (const h of hitos) celdas[String(h.id)] = this.celda(h, c, manual.get(`${c.idCentroCosto}:${h.id}`), envios.get(c.idCentroCosto) ?? [], hoy);
      const idCliente = c.filas.cc.id_anexo;
      return {
        id_centro_costo: c.idCentroCosto,
        codigo_obra: c.filas.gen?.codigo_obra ?? null,
        centro_costo: c.filas.cc.centro_costo ?? null,
        cliente: idCliente != null ? (cliente.get(idCliente) ?? null) : null,
        estado_obra: c.estadoObra,
        celdas,
      };
    });
    obras.sort((a, b) => String(a.centro_costo ?? '').localeCompare(String(b.centro_costo ?? '')));
    return { hoy, hitos, obras };
  }

  private celda(h: HitoLogisticaDto, c: ObraCargada, escrito: HitoEscrito | undefined, envios: readonly EnvioParaAvance[], hoy: string): CeldaHitoDto {
    if (h.tipo === 'ENTREGA') {
      // Fecha de entrega = fin vigente de la obra (con sus reprogramaciones); cerrada cuando la obra tiene fin real.
      const fin = c.entrada ? calcularObra(c.entrada, hoy).plazos.finVigente : (c.fin ?? null);
      return celdaDeHito({ fechaProgramada: fin, cerradoEn: dia(c.filas.cc.fecha_fin_real), automatico: true }, hoy);
    }
    if (h.tipo === 'ENVIO') {
      const envio = envios.find((e) => e.numero === h.numero_envio && !e.anulado);
      if (!envio) return celdaDeHito({ fechaProgramada: null, cerradoEn: null, automatico: true }, hoy);
      return celdaDeHito({ fechaProgramada: envio.fechaProgramada ?? null, cerradoEn: envio.atendidoEn, automatico: true, porDefinirPrecios: envio.sinPrecio ?? false }, hoy);
    }
    return celdaDeHito(
      { fechaProgramada: dia(escrito?.fecha_programada), cerradoEn: dia(escrito?.cerrado_en), automatico: false, observaciones: escrito?.observaciones ?? null },
      hoy,
    );
  }

  // ------------------------------------------------------------- escritura

  /** Anota la fecha programada y el cierre de un hito manual de una obra. Una fecha `null` la quita. */
  async guardarHitoDeObra(idCentroCosto: number, idHito: number, dto: GuardarHitoObraDto, usuario: string, hoy: string = hoyLima()): Promise<CuadroLogisticaDto> {
    await assertCentroCosto(this.db, idCentroCosto);
    const orm = this.db.orm.public;
    const hito = await orm.hito_logistica.first({ id: idHito });
    if (!hito) throw new NotFoundException(`El hito ${idHito} no existe`);
    if (hito.tipo !== 'MANUAL') {
      throw new ConflictException({ codigo: 'HITO_AUTOMATICO', message: `«${hito.nombre}» se llena solo con los datos de la obra y no se anota a mano` });
    }
    if (!hito.activo) throw new ConflictException({ codigo: 'HITO_INACTIVO', message: `«${hito.nombre}» está desactivado` });
    for (const [campo, valor] of [['fecha_programada', dto.fecha_programada], ['cerrado_en', dto.cerrado_en]] as const) {
      if (valor && !esFechaIso(valor)) throw new BadRequestException(`${campo} no es una fecha válida`);
    }
    if (dto.cerrado_en && dto.cerrado_en > hoy) throw new BadRequestException('Un hito no se puede cerrar con una fecha futura');

    const actual = await orm.obra_hito_logistica.first({ id_centro_costo: idCentroCosto, id_hito: idHito });
    const siguiente = {
      fecha_programada: dto.fecha_programada === undefined ? dia(actual?.fecha_programada) : dto.fecha_programada,
      cerrado_en: dto.cerrado_en === undefined ? dia(actual?.cerrado_en) : dto.cerrado_en,
      observaciones: dto.observaciones === undefined ? (actual?.observaciones ?? null) : dto.observaciones?.trim() || null,
    };
    await this.db.transaction(async (tx) => {
      const t = tx.orm.public;
      if (!siguiente.fecha_programada && !siguiente.cerrado_en && !siguiente.observaciones) {
        if (actual) await t.obra_hito_logistica.where({ id: actual.id }).delete();
        return;
      }
      const registro = {
        fecha_programada: siguiente.fecha_programada,
        cerrado_en: siguiente.cerrado_en,
        observaciones: siguiente.observaciones === null ? null : toVarchar<300>(siguiente.observaciones),
        actualizado_por: toVarchar<255>(usuario),
        updated_at: nowInstant(),
      };
      if (actual) await t.obra_hito_logistica.where({ id: actual.id }).update(registro);
      else await t.obra_hito_logistica.create({ id_centro_costo: idCentroCosto, id_hito: idHito, ...registro });
    });
    return await this.cuadro(hoy);
  }

  /** Alta de una columna nueva del cuadro: nace manual, al final (RN-56: el catálogo es editable). */
  async crearHito(dto: CrearHitoDto): Promise<HitoLogisticaDto[]> {
    const orm = this.db.orm.public;
    const nombre = dto.nombre.trim();
    const codigo = codigoDeHito(nombre);
    if (!codigo) throw new BadRequestException('El nombre del hito no es válido');
    const todos = await orm.hito_logistica.all();
    if (todos.some((h) => h.codigo === codigo || String(h.nombre).toUpperCase() === nombre.toUpperCase())) {
      throw new ConflictException({ codigo: 'HITO_REPETIDO', message: `Ya existe un hito «${nombre}»` });
    }
    const orden = todos.reduce((m, h) => Math.max(m, h.orden), 0) + 1;
    await orm.hito_logistica.create({ codigo: toVarchar<40>(codigo), nombre: toVarchar<120>(nombre), tipo: 'MANUAL', orden, activo: true });
    return await this.hitos();
  }

  /** Renombra, reordena o desactiva un hito. Los de entrega y envíos siguen llenándose solos; solo cambia su título. */
  async actualizarHito(id: number, dto: ActualizarHitoDto): Promise<HitoLogisticaDto[]> {
    const orm = this.db.orm.public;
    const hito = await orm.hito_logistica.first({ id });
    if (!hito) throw new NotFoundException(`El hito ${id} no existe`);
    const cambios: { nombre?: NonNullable<ReturnType<typeof toVarchar<120>>>; orden?: number; activo?: boolean } = {};
    if (dto.nombre !== undefined) {
      const nuevo = dto.nombre.trim();
      const otros = (await orm.hito_logistica.all()).filter((h) => h.id !== id);
      if (otros.some((h) => String(h.nombre).toUpperCase() === nuevo.toUpperCase())) {
        throw new ConflictException({ codigo: 'HITO_REPETIDO', message: `Ya existe un hito «${nuevo}»` });
      }
      const texto = toVarchar<120>(nuevo);
      if (texto) cambios.nombre = texto;
    }
    if (dto.orden !== undefined) cambios.orden = dto.orden;
    if (dto.activo !== undefined) cambios.activo = dto.activo;
    if (Object.keys(cambios).length > 0) await orm.hito_logistica.where({ id }).update(cambios);
    return await this.hitos();
  }
}
