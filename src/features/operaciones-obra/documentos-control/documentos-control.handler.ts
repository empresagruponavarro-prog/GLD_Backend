import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { DB, type Database } from '../../../prisma/prisma.module.js';
import { AlmacenSql, B, I, IN, T, TN, sqlTag, type Tx } from '../../almacen/shared/almacen-sql.js';
import { cargarObra, cargarObras, type ObraCargada } from '../shared/control-avance/carga-obra.js';
import { calcularObra } from '../shared/control-avance/motor.js';
import { esFechaIso, hoyLima } from '../shared/obra-shared.js';
import type {
  ActualizarDocumentoObraDto,
  ActualizarExigidoDto,
  CopiarListaDto,
  ControlDocumentosObraDto,
  CrearExigidoDto,
  DocumentoObraDto,
  EventoDocumentoDto,
  ExigidoDto,
  FechasObraDto,
  FilaDocumentosDto,
  ListaClienteDto,
  PersonaDocumentoDto,
  TableroDocumentosDto,
} from './documentos-control.dto.js';
import {
  contarDocumentos,
  estaVencido,
  fechaLimite,
  obraCompleta,
  pendientesParaLiquidar,
  REGLAS_CON_DIAS,
  type EstadoDocumento,
  type FechasObra,
  type ReglaPlazo,
} from './plazos.js';

interface FilaControl {
  id: number;
  codigo: string;
  nombre: string;
  descripcion: string | null;
  regla: string;
  dias: number | null;
  estado: string;
  motivo_no_aplica: string | null;
  fecha_limite_manual: string | null;
  id_responsable: number | null;
  responsable: string | null;
  enlace: string | null;
  fecha_estado: string | null;
  actualizado_por: string | null;
}

const ESPEC_CONTROL = {
  id: I,
  codigo: T,
  nombre: T,
  descripcion: TN,
  regla: T,
  dias: IN,
  estado: T,
  motivo_no_aplica: TN,
  fecha_limite_manual: TN,
  id_responsable: IN,
  responsable: TN,
  enlace: TN,
  fecha_estado: TN,
  actualizado_por: TN,
} as const;

const ESPEC_EXIGIDO = { id: I, id_cliente: I, codigo: T, nombre: T, descripcion: TN, regla: T, dias: IN, orden: I, activo: B } as const;

const esEstado = (v: string): EstadoDocumento => v as EstadoDocumento;

/** «Dossier digital» → `DOSSIER_DIGITAL`: el código estable de un documento exigido. */
export function codigoDeDocumento(nombre: string): string {
  return nombre
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
}

/** Las fechas clave de la obra de las que cuelgan los plazos: inicio de obra, preentrega y fin vigente (la entrega). */
export function fechasDeObra(c: ObraCargada, hoy: string): FechasObra {
  const entrega = c.entrada ? calcularObra(c.entrada, hoy).plazos.finVigente : (c.fin ?? null);
  const pre = c.filas.gen?.fecha_pre_entrega;
  return { inicio: c.inicioCc ?? c.inicio ?? null, preEntrega: pre ? String(pre).slice(0, 10) : null, entrega: entrega ?? null };
}

/** Documentos por obra (plan 20, F7): lista exigida por cliente, control por obra, historial y tablero de todas las obras (RN-59 a RN-68). */
@Injectable()
export class DocumentosControlHandler {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly sql: AlmacenSql,
  ) {}

  // ---------------------------------------------------------------- una obra

  async obtener(idCentroCosto: number, hoy: string = hoyLima()): Promise<ControlDocumentosObraDto> {
    const orm = this.db.orm.public;
    const carga = await cargarObra(orm, idCentroCosto);
    const q = sqlTag(this.sql);
    const [cab] = await q.rows<{ id_cliente: number | null; cliente: string | null; id_ot: number | null; ot: string | null }>({ id_cliente: IN, cliente: TN, id_ot: IN, ot: TN })`
      SELECT cc.id_anexo AS id_cliente, COALESCE(cl."NombreComercial", cl."Anexo")::text AS cliente,
             g.id_resp_oficina_tecnica AS id_ot, COALESCE(ot."NombreComercial", ot."Anexo")::text AS ot
        FROM "CentroCostos" cc
        LEFT JOIN anexos cl ON cl.id = cc.id_anexo
        LEFT JOIN obra_datos_generales g ON g.id_centro_costo = cc.id
        LEFT JOIN anexos ot ON ot.id = g.id_resp_oficina_tecnica
       WHERE cc.id = ${idCentroCosto}::int`;
    const filas = await this.filasDeControl(idCentroCosto);
    const porAgregar = await q.rows<{ n: number; total: number }>({ n: I, total: I })`
      SELECT count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM obra_documento_control d WHERE d.id_centro_costo = ${idCentroCosto}::int AND d.codigo = e.codigo))::int AS n,
             count(*)::int AS total
        FROM documento_exigido e WHERE e.id_cliente = NULLIF(${cab?.id_cliente ?? 0}::int, 0) AND e.activo`;
    const ot: PersonaDocumentoDto | null = cab?.id_ot ? { id: cab.id_ot, nombre: cab.ot ?? '' } : null;
    const fechas = fechasDeObra(carga, hoy);
    const documentos = filas.map((f) => this.aDocumento(f, fechas, ot, hoy));
    return {
      id_centro_costo: idCentroCosto,
      centro_costo: carga.filas.cc.centro_costo ?? '',
      activo: filas.length > 0,
      id_cliente: cab?.id_cliente ?? null,
      cliente: cab?.cliente ?? null,
      cliente_con_lista: (porAgregar[0]?.total ?? 0) > 0,
      documentos_por_agregar: porAgregar[0]?.n ?? 0,
      fechas: this.aFechasDto(fechas),
      oficina_tecnica: ot,
      completa: obraCompleta(documentos.map((d) => d.estado)),
      conteo: contarDocumentos(documentos),
      documentos,
    };
  }

  private aFechasDto(f: FechasObra): FechasObraDto {
    return { inicio: f.inicio, pre_entrega: f.preEntrega, entrega: f.entrega };
  }

  private aDocumento(f: FilaControl, fechas: FechasObra, ot: PersonaDocumentoDto | null, hoy: string): DocumentoObraDto {
    const limite = fechaLimite(f.regla as ReglaPlazo, f.dias, f.fecha_limite_manual, fechas);
    const estado = esEstado(f.estado);
    const propio = f.id_responsable !== null;
    return {
      id: f.id,
      codigo: f.codigo,
      nombre: f.nombre,
      descripcion: f.descripcion,
      regla: f.regla as ReglaPlazo,
      dias: f.dias,
      estado,
      motivo_no_aplica: f.motivo_no_aplica,
      fecha_limite: limite,
      fecha_limite_manual: f.fecha_limite_manual,
      vencido: estaVencido(estado, limite, hoy),
      responsable: propio ? { id: f.id_responsable as number, nombre: f.responsable ?? '' } : ot,
      responsable_propio: propio,
      enlace: f.enlace,
      fecha_estado: f.fecha_estado,
      actualizado_por: f.actualizado_por,
    };
  }

  private async filasDeControl(idCentroCosto: number, tx?: Tx, bloquear = false): Promise<FilaControl[]> {
    const q = sqlTag(this.sql);
    // `FOR UPDATE` no admite el LEFT JOIN a anexos: el bloqueo se pide sobre una consulta aparte.
    if (bloquear) {
      await q.rows<{ id: number }>({ id: I }, tx)`SELECT id FROM obra_documento_control WHERE id_centro_costo = ${idCentroCosto}::int ORDER BY id FOR UPDATE`;
    }
    return await q.rows<FilaControl>(ESPEC_CONTROL, tx)`
      SELECT d.id, d.codigo::text AS codigo, d.nombre::text AS nombre, e.descripcion::text AS descripcion, d.regla::text AS regla, d.dias,
             d.estado::text AS estado, d.motivo_no_aplica::text AS motivo_no_aplica, d.fecha_limite_manual::text AS fecha_limite_manual,
             d.id_responsable, COALESCE(r."NombreComercial", r."Anexo")::text AS responsable, d.enlace::text AS enlace,
             d.fecha_estado::text AS fecha_estado, d.actualizado_por::text AS actualizado_por
        FROM obra_documento_control d
        LEFT JOIN documento_exigido e ON e.id = d.id_documento_exigido
        LEFT JOIN anexos r ON r.id = d.id_responsable
       WHERE d.id_centro_costo = ${idCentroCosto}::int
       ORDER BY d.orden, d.id`;
  }

  /**
   * Activa el control de la obra: copia los documentos que su cliente exige (RN-59). Si ya estaba activo, agrega los que la lista tiene de
   * más; lo ya registrado no se toca. 409 `CLIENTE_SIN_LISTA` si el cliente no exige nada.
   */
  async activar(idCentroCosto: number, usuario: string, hoy: string = hoyLima()): Promise<ControlDocumentosObraDto> {
    await this.exigirCentroCosto(idCentroCosto);
    const q = sqlTag(this.sql);
    await this.db.transaction(async (tx) => {
      const [lista] = await q.rows<{ n: number }>({ n: I }, tx)`
        SELECT count(*)::int AS n FROM documento_exigido e JOIN "CentroCostos" cc ON cc.id_anexo = e.id_cliente WHERE cc.id = ${idCentroCosto}::int AND e.activo`;
      if (!lista || lista.n === 0) {
        throw new ConflictException({ codigo: 'CLIENTE_SIN_LISTA', message: 'El cliente de la obra no tiene documentos exigidos: cargue su lista o cópiela de otro cliente' });
      }
      await q.run(tx)`
        WITH nuevos AS (
          INSERT INTO obra_documento_control (id_centro_costo, id_documento_exigido, codigo, nombre, regla, dias, orden, estado, actualizado_por)
          SELECT ${idCentroCosto}::int, e.id, e.codigo, e.nombre, e.regla, e.dias, e.orden, 'PENDIENTE', ${usuario}::text
            FROM documento_exigido e JOIN "CentroCostos" cc ON cc.id_anexo = e.id_cliente
           WHERE cc.id = ${idCentroCosto}::int AND e.activo
          ON CONFLICT (id_centro_costo, codigo) DO NOTHING
          RETURNING id)
        INSERT INTO obra_documento_evento (id_control, estado_anterior, estado_nuevo, comentario, usuario)
        SELECT id, NULL, 'PENDIENTE', 'Documento agregado a la obra', ${usuario}::text FROM nuevos`;
    });
    return await this.obtener(idCentroCosto, hoy);
  }

  /** Cambia el estado, el comentario, el plazo, el responsable o el enlace de un documento de la obra. Cada cambio de estado queda en el historial (RN-63). */
  async actualizar(idCentroCosto: number, idDocumento: number, dto: ActualizarDocumentoObraDto, usuario: string, hoy: string = hoyLima()): Promise<ControlDocumentosObraDto> {
    await this.exigirCentroCosto(idCentroCosto);
    const q = sqlTag(this.sql);
    if (dto.fecha_limite_manual && !esFechaIso(dto.fecha_limite_manual)) throw new BadRequestException('fecha_limite_manual no es una fecha válida');
    if (dto.id_responsable) {
      const [existe] = await q.rows<{ n: number }>({ n: I })`SELECT count(*)::int AS n FROM anexos WHERE id = ${dto.id_responsable}::int`;
      if (!existe || existe.n === 0) throw new BadRequestException('El responsable no existe');
    }
    await this.db.transaction(async (tx) => {
      const filas = await this.filasDeControl(idCentroCosto, tx, true);
      const actual = filas.find((f) => f.id === idDocumento);
      if (!actual) throw new NotFoundException(`El documento ${idDocumento} no es de esta obra`);

      const estadoNuevo = dto.estado ?? esEstado(actual.estado);
      const cambiaEstado = estadoNuevo !== actual.estado;
      let motivo: string | null = estadoNuevo === 'NO_APLICA' ? (dto.motivo_no_aplica?.trim() || actual.motivo_no_aplica) : null;
      if (estadoNuevo === 'NO_APLICA' && !motivo) {
        throw new BadRequestException({ codigo: 'MOTIVO_REQUERIDO', message: 'Indique por qué el documento «No aplica»' });
      }
      motivo = motivo ? motivo.slice(0, 200) : null;
      const limite = dto.fecha_limite_manual === undefined ? actual.fecha_limite_manual : dto.fecha_limite_manual;
      const responsable = dto.id_responsable === undefined ? actual.id_responsable : dto.id_responsable;
      const enlace = dto.enlace === undefined ? actual.enlace : dto.enlace;

      await q.run(tx)`
        UPDATE obra_documento_control
           SET estado = ${estadoNuevo}::text, motivo_no_aplica = NULLIF(${motivo ?? ''}::text, ''),
               fecha_limite_manual = NULLIF(${limite ?? ''}::text, '')::date, id_responsable = NULLIF(${responsable ?? 0}::int, 0),
               enlace = NULLIF(${enlace ?? ''}::text, ''), fecha_estado = CASE WHEN ${cambiaEstado}::boolean THEN ${hoy}::date ELSE fecha_estado END,
               actualizado_por = ${usuario}::text, updated_at = now()
         WHERE id = ${idDocumento}::int`;
      const comentario = dto.comentario?.trim() || (cambiaEstado && motivo ? motivo : '');
      if (cambiaEstado || dto.comentario?.trim()) {
        await q.run(tx)`
          INSERT INTO obra_documento_evento (id_control, estado_anterior, estado_nuevo, comentario, usuario)
          VALUES (${idDocumento}::int, ${actual.estado}::text, ${estadoNuevo}::text, NULLIF(${comentario}::text, ''), ${usuario}::text)`;
      }
    });
    return await this.obtener(idCentroCosto, hoy);
  }

  async historial(idCentroCosto: number, idDocumento: number): Promise<EventoDocumentoDto[]> {
    const q = sqlTag(this.sql);
    const [d] = await q.rows<{ id: number }>({ id: I })`SELECT id FROM obra_documento_control WHERE id = ${idDocumento}::int AND id_centro_costo = ${idCentroCosto}::int`;
    if (!d) throw new NotFoundException(`El documento ${idDocumento} no es de esta obra`);
    return await q.rows<EventoDocumentoDto>({ id: I, estado_anterior: TN, estado_nuevo: T, comentario: TN, usuario: T, fecha: T })`
      SELECT id, estado_anterior::text AS estado_anterior, estado_nuevo::text AS estado_nuevo, comentario::text AS comentario, usuario::text AS usuario,
             to_char(created_at AT TIME ZONE 'America/Lima', 'YYYY-MM-DD HH24:MI') AS fecha
        FROM obra_documento_evento WHERE id_control = ${idDocumento}::int ORDER BY id DESC`;
  }

  /** Fija la Oficina Técnica de la obra: es la responsable de los documentos que no tienen una persona propia (RN-62). */
  async guardarOficinaTecnica(idCentroCosto: number, idAnexo: number | null, hoy: string = hoyLima()): Promise<ControlDocumentosObraDto> {
    await this.exigirCentroCosto(idCentroCosto);
    const q = sqlTag(this.sql);
    if (idAnexo !== null) {
      const [existe] = await q.rows<{ n: number }>({ n: I })`SELECT count(*)::int AS n FROM anexos WHERE id = ${idAnexo}::int`;
      if (!existe || existe.n === 0) throw new BadRequestException('La persona de Oficina Técnica no existe');
    }
    const [gen] = await q.rows<{ n: number }>({ n: I })`SELECT count(*)::int AS n FROM obra_datos_generales WHERE id_centro_costo = ${idCentroCosto}::int`;
    if (!gen || gen.n === 0) throw new ConflictException({ codigo: 'OBRA_SIN_FICHA', message: 'La obra todavía no tiene ficha de datos generales' });
    await this.db.transaction(async (tx) => {
      await q.run(tx)`UPDATE obra_datos_generales SET id_resp_oficina_tecnica = NULLIF(${idAnexo ?? 0}::int, 0), updated_at = now() WHERE id_centro_costo = ${idCentroCosto}::int`;
    });
    return await this.obtener(idCentroCosto, hoy);
  }

  /** Aviso para la liquidación (RN-66): lo que sigue Pendiente u Observado. `undefined` si la obra no activó el control. No bloquea. */
  async pendientesParaLiquidar(idCentroCosto: number): Promise<string[] | undefined> {
    const filas = await this.filasDeControl(idCentroCosto);
    if (filas.length === 0) return undefined;
    return pendientesParaLiquidar(filas.map((f) => ({ nombre: f.nombre, estado: esEstado(f.estado) })));
  }

  // ---------------------------------------------------------------- todas las obras

  async tablero(hoy: string = hoyLima()): Promise<TableroDocumentosDto> {
    const orm = this.db.orm.public;
    const cargas = (await cargarObras(orm)).filter((c) => c.estadoObra !== null);
    const q = sqlTag(this.sql);
    const filasControl = await q.rows<FilaControl & { id_centro_costo: number }>({ ...ESPEC_CONTROL, id_centro_costo: I })`
      SELECT d.id, d.id_centro_costo, d.codigo::text AS codigo, d.nombre::text AS nombre, NULL::text AS descripcion, d.regla::text AS regla, d.dias,
             d.estado::text AS estado, d.motivo_no_aplica::text AS motivo_no_aplica, d.fecha_limite_manual::text AS fecha_limite_manual,
             d.id_responsable, NULL::text AS responsable, d.enlace::text AS enlace, d.fecha_estado::text AS fecha_estado, d.actualizado_por::text AS actualizado_por
        FROM obra_documento_control d ORDER BY d.orden, d.id`;
    const personas = await q.rows<{ id: number; nombre: string }>({ id: I, nombre: T })`
      SELECT id, COALESCE("NombreComercial", "Anexo")::text AS nombre FROM anexos
       WHERE id IN (SELECT id_cliente FROM documento_exigido) OR id IN (SELECT id_anexo FROM "CentroCostos" WHERE id_anexo IS NOT NULL)
          OR id IN (SELECT id_resp_oficina_tecnica FROM obra_datos_generales WHERE id_resp_oficina_tecnica IS NOT NULL)`;
    const nombre = new Map(personas.map((p) => [p.id, p.nombre]));
    const porObra = new Map<number, FilaControl[]>();
    for (const f of filasControl) porObra.set(f.id_centro_costo, [...(porObra.get(f.id_centro_costo) ?? []), f]);
    const columnas = new Map<string, string>();

    const obras: FilaDocumentosDto[] = cargas.map((c) => {
      const filas = porObra.get(c.idCentroCosto) ?? [];
      const fechas = fechasDeObra(c, hoy);
      const idOt = c.filas.gen?.id_resp_oficina_tecnica ?? null;
      const ot: PersonaDocumentoDto | null = idOt ? { id: idOt, nombre: nombre.get(idOt) ?? '' } : null;
      const documentos = filas.map((f) => {
        const limite = fechaLimite(f.regla as ReglaPlazo, f.dias, f.fecha_limite_manual, fechas);
        const estado = esEstado(f.estado);
        if (!columnas.has(f.codigo)) columnas.set(f.codigo, f.nombre);
        return { codigo: f.codigo, nombre: f.nombre, estado, fecha_limite: limite, vencido: estaVencido(estado, limite, hoy) };
      });
      const idCliente = c.filas.cc.id_anexo;
      return {
        id_centro_costo: c.idCentroCosto,
        codigo_obra: c.filas.gen?.codigo_obra ?? null,
        centro_costo: c.filas.cc.centro_costo ?? null,
        cliente: idCliente != null ? (nombre.get(idCliente) ?? null) : null,
        estado_obra: c.estadoObra,
        activo: filas.length > 0,
        completa: obraCompleta(documentos.map((d) => d.estado)),
        oficina_tecnica: ot,
        conteo: contarDocumentos(documentos),
        documentos,
      };
    });
    obras.sort((a, b) => String(a.centro_costo ?? '').localeCompare(String(b.centro_costo ?? '')));
    return { hoy, columnas: [...columnas].map(([codigo, n]) => ({ codigo, nombre: n })), obras };
  }

  // ---------------------------------------------------------------- listas por cliente (RN-59, RN-62)

  async listas(): Promise<ListaClienteDto[]> {
    const q = sqlTag(this.sql);
    const filas = await q.rows<ExigidoDto & { cliente: string }>({ ...ESPEC_EXIGIDO, cliente: T })`
      SELECT e.id, e.id_cliente, e.codigo::text AS codigo, e.nombre::text AS nombre, e.descripcion::text AS descripcion, e.regla::text AS regla, e.dias, e.orden, e.activo,
             COALESCE(a."NombreComercial", a."Anexo")::text AS cliente
        FROM documento_exigido e JOIN anexos a ON a.id = e.id_cliente ORDER BY cliente, e.id_cliente, e.orden, e.id`;
    const salida = new Map<number, ListaClienteDto>();
    for (const { cliente, ...d } of filas) {
      const lista = salida.get(d.id_cliente) ?? { id_cliente: d.id_cliente, cliente, documentos: [] };
      lista.documentos.push(d as ExigidoDto);
      salida.set(d.id_cliente, lista);
    }
    return [...salida.values()];
  }

  async crearExigido(dto: CrearExigidoDto): Promise<ListaClienteDto[]> {
    const q = sqlTag(this.sql);
    const [cliente] = await q.rows<{ n: number }>({ n: I })`SELECT count(*)::int AS n FROM anexos WHERE id = ${dto.id_cliente}::int`;
    if (!cliente || cliente.n === 0) throw new BadRequestException('El cliente no existe');
    const dias = this.diasDe(dto.regla, dto.dias);
    const codigo = codigoDeDocumento(dto.nombre);
    if (!codigo) throw new BadRequestException('El nombre del documento no es válido');
    const [repetido] = await q.rows<{ n: number }>({ n: I })`
      SELECT count(*)::int AS n FROM documento_exigido WHERE id_cliente = ${dto.id_cliente}::int AND (codigo = ${codigo}::text OR upper(nombre) = upper(${dto.nombre}::text))`;
    if (repetido && repetido.n > 0) throw new ConflictException({ codigo: 'DOCUMENTO_REPETIDO', message: `El cliente ya exige «${dto.nombre}»` });
    await this.db.transaction(async (tx) => {
      await q.run(tx)`
        INSERT INTO documento_exigido (id_cliente, codigo, nombre, descripcion, regla, dias, orden)
        VALUES (${dto.id_cliente}::int, ${codigo}::text, ${dto.nombre}::text, NULLIF(${dto.descripcion ?? ''}::text, ''), ${dto.regla}::text, NULLIF(${dias ?? -1}::int, -1),
                COALESCE((SELECT max(orden) FROM documento_exigido WHERE id_cliente = ${dto.id_cliente}::int), 0) + 1)`;
    });
    return await this.listas();
  }

  async actualizarExigido(id: number, dto: ActualizarExigidoDto): Promise<ListaClienteDto[]> {
    const q = sqlTag(this.sql);
    const [actual] = await q.rows<ExigidoDto>(ESPEC_EXIGIDO)`
      SELECT id, id_cliente, codigo::text AS codigo, nombre::text AS nombre, descripcion::text AS descripcion, regla::text AS regla, dias, orden, activo FROM documento_exigido WHERE id = ${id}::int`;
    if (!actual) throw new NotFoundException(`El documento exigido ${id} no existe`);
    const nombre = dto.nombre ?? actual.nombre;
    if (dto.nombre !== undefined) {
      const [repetido] = await q.rows<{ n: number }>({ n: I })`
        SELECT count(*)::int AS n FROM documento_exigido WHERE id_cliente = ${actual.id_cliente}::int AND id <> ${id}::int AND upper(nombre) = upper(${nombre}::text)`;
      if (repetido && repetido.n > 0) throw new ConflictException({ codigo: 'DOCUMENTO_REPETIDO', message: `El cliente ya exige «${nombre}»` });
    }
    const regla = dto.regla ?? actual.regla;
    const dias = this.diasDe(regla, dto.dias ?? (dto.regla ? undefined : (actual.dias ?? undefined)));
    const descripcion = dto.descripcion === undefined ? actual.descripcion : dto.descripcion;
    await this.db.transaction(async (tx) => {
      await q.run(tx)`
        UPDATE documento_exigido SET nombre = ${nombre}::text, descripcion = NULLIF(${descripcion ?? ''}::text, ''), regla = ${regla}::text,
               dias = NULLIF(${dias ?? -1}::int, -1), orden = ${dto.orden ?? actual.orden}::int, activo = ${dto.activo ?? actual.activo}::boolean
         WHERE id = ${id}::int`;
    });
    return await this.listas();
  }

  /** Copia a un cliente los documentos de otro que todavía no tenga (así un cliente nuevo parte de la lista de Tambo). */
  async copiarLista(dto: CopiarListaDto): Promise<ListaClienteDto[]> {
    if (dto.id_cliente_origen === dto.id_cliente_destino) throw new BadRequestException('El cliente de origen y el de destino son el mismo');
    const q = sqlTag(this.sql);
    const [origen] = await q.rows<{ n: number }>({ n: I })`SELECT count(*)::int AS n FROM documento_exigido WHERE id_cliente = ${dto.id_cliente_origen}::int AND activo`;
    if (!origen || origen.n === 0) throw new ConflictException({ codigo: 'CLIENTE_SIN_LISTA', message: 'El cliente de origen no tiene documentos exigidos' });
    const [destino] = await q.rows<{ n: number }>({ n: I })`SELECT count(*)::int AS n FROM anexos WHERE id = ${dto.id_cliente_destino}::int`;
    if (!destino || destino.n === 0) throw new BadRequestException('El cliente de destino no existe');
    await this.db.transaction(async (tx) => {
      await q.run(tx)`
        INSERT INTO documento_exigido (id_cliente, codigo, nombre, descripcion, regla, dias, orden)
        SELECT ${dto.id_cliente_destino}::int, codigo, nombre, descripcion, regla, dias, orden FROM documento_exigido WHERE id_cliente = ${dto.id_cliente_origen}::int AND activo
        ON CONFLICT (id_cliente, codigo) DO NOTHING`;
    });
    return await this.listas();
  }

  private diasDe(regla: string, dias: number | undefined): number | null {
    if (!REGLAS_CON_DIAS.has(regla as ReglaPlazo)) return null;
    if (dias === undefined) throw new BadRequestException('Esta regla necesita la cantidad de días');
    return dias;
  }

  // ---------------------------------------------------------------- apoyo

  private async exigirCentroCosto(idCentroCosto: number): Promise<void> {
    const cc = await this.db.orm.public.CentroCostos.first({ id: idCentroCosto });
    if (!cc) throw new NotFoundException(`Centro de Costo ${idCentroCosto} no encontrado`);
  }
}
