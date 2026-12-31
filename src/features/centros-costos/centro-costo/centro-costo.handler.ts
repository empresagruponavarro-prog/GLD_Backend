import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { pageParams, toPaginated, type Paginated } from '../../../platform/db/pagination.js';
import { DB, type Database } from '../../../prisma/prisma.module.js';
import { codigoYTiendaDelCc, hoyLima, readDateOnly } from '../../operaciones-obra/shared/obra-shared.js';
import { ESTADO_CERRADO, ESTADO_POR_LIQUIDAR } from '../../operaciones-obra/liquidacion/liquidacion.js';
import { sincronizarPlanosRequeridos } from '../../operaciones-obra/planos-requeridos/planos-requeridos.js';
import { exigirEjecucionCompleta } from '../../operaciones-obra/shared/avance-obra.js';
import { exigirPlazoEditable, semanasPorPlazo } from '../../operaciones-obra/shared/plazo-obra.js';
import { registrarEvento } from '../../operaciones-obra/shared/control-avance/registrar-evento.js';
import { exigirPeriodoValido } from '../../proyectos-catalogos/periodo-fiscal/validar-periodo.js';
import { pgErrorCode } from '../../../platform/db/pg-errors.js';
import { toDecimalString, toVarchar, type Varchar255, type Varchar50 } from '../../../platform/db/varchar-helpers.js';
import {
  CatalogosFiltrosResponseDto,
  CentroCostoMetricasPresupuestoResponseDto,
  CentroCostoMetricasResponseDto,
  CentroCostoPrincipalResponseDto,
  CentroCostoResponseDto,
  CentroCostoResumenResponseDto,
  CentroCostoSelectResponseDto,
  CreateCentroCostoDto,
  ListCentroCostoQueryDto,
  type PptoEstadoGrupo,
  UpdateCentroCostoDto,
} from './centro-costo.dto.js';
import { montoDePresupuesto, presupuestoParaCc } from '../../presupuestos/aprobacion/sincronizar-cc.js';

@Injectable()
export class CentroCostoHandler {
  private readonly logger = new Logger(CentroCostoHandler.name);

  constructor(@Inject(DB) private readonly db: Database) {}

  async findAll(query: ListCentroCostoQueryDto): Promise<Paginated<CentroCostoResponseDto>> {
    const { page, pageSize, offset } = pageParams(query);
    try {
      const filtered = (await this.listarFilas()).filter((r) => matchesFilters(r, query));
      return toPaginated(filtered.slice(offset, offset + pageSize), filtered.length, page, pageSize);
    } catch (error) {
      this.logger.error('Error listando centros de costos', error);
      throw error;
    }
  }

  /** Conteo por grupo de estado de presupuesto y monto total, sobre todos los centros de costos. */
  async getMetricasPresupuestos(): Promise<CentroCostoMetricasPresupuestoResponseDto> {
    const filas = await this.listarFilas();
    return {
      total: filas.length,
      abiertos: filas.filter((r) => perteneceAGrupo(r, 'abierto')).length,
      enCierre: filas.filter((r) => perteneceAGrupo(r, 'cierre')).length,
      cerrados: filas.filter((r) => perteneceAGrupo(r, 'cerrado')).length,
      totalPortafolio: filas.reduce((acc, r) => acc + (Number(r.PresupuestoMonto) || 0), 0),
    };
  }

  /** Todas las filas del listado, con empresa, cliente, estado y monto de presupuesto resueltos. */
  private async listarFilas(): Promise<CentroCostoResponseDto[]> {
    const [rows, empresas, principales, pptos, detalleFases, tiposObra] = await Promise.all([
      this.db.orm.public.CentroCostos.orderBy((c) => c.id.desc()).all(),
      this.db.orm.public.Empresas.all(),
      this.db.orm.public.centro_costos_principal.all(),
      this.db.orm.public.ppto_Principal.all(),
      this.db.orm.public.ppto_DetalleFases.all(),
      this.db.orm.public.tipo_obra.all(),
    ]);

    const tipoObraPorId = new Map(tiposObra.map((t) => [t.id, t.nombre]));
    const empresasById = new Map(empresas.map((e) => [e.id_empresa, e.razon_social]));
    const principalesByRowId = new Map(principales.map((p) => [p.id, p]));

    // Map CostoDirecto from ppto_DetalleFases
    const fasesByPpto = new Map<string, number>();
    const fasesByCC = new Map<number, number>();
    for (const f of detalleFases) {
      const monto = Number(f.CostoDirecto) || 0;
      if (f.IdPresupuesto) {
        const prev = fasesByPpto.get(String(f.IdPresupuesto)) ?? 0;
        fasesByPpto.set(String(f.IdPresupuesto), prev + monto);
      }
      if (f.id_centro_costo != null) {
        const prev = fasesByCC.get(f.id_centro_costo) ?? 0;
        fasesByCC.set(f.id_centro_costo, prev + monto);
      }
    }

    // Map CostoDirecto and Estado by CC
    const pptoMontoByCC = new Map<number, number>();
    const pptoEstadoByCC = new Map<number, string>();

    for (const p of pptos) {
      const pptoCode = p.IdPresupuesto ? String(p.IdPresupuesto) : '';
      const cdFases = pptoCode ? (fasesByPpto.get(pptoCode) ?? 0) : 0;
      // Plan 14: el Meta (los aprobados antes de ese cambio, el Base).
      const cdReal = montoDePresupuesto(presupuestoParaCc(p, cdFases));

      if (p.id_centro_costo != null) {
        const prev = pptoMontoByCC.get(p.id_centro_costo) ?? 0;
        pptoMontoByCC.set(p.id_centro_costo, prev + cdReal);
        if (p.Estado) pptoEstadoByCC.set(p.id_centro_costo, p.Estado);
      }
    }

    for (const [ccId, fasesMonto] of fasesByCC.entries()) {
      // Fases sueltas (sin un presupuesto que las sume): solo si el centro de costo no tiene otro monto.
      if (!pptoMontoByCC.get(ccId) && fasesMonto > 0) {
        pptoMontoByCC.set(ccId, fasesMonto);
      }
    }

    return rows
      .map((r) => {
        // Use id_empresa directly from the row (new column), fallback to deriving from principal
        const idEmpresa: number | null = r.id_empresa != null
          ? r.id_empresa
          : (r.id_centro_costos_principal != null
              ? (principalesByRowId.get(r.id_centro_costos_principal)?.id_empresa ?? null)
              : null);
        const codCliente = r.cod_cliente;
        const idPrincipal = r.id_centro_costos_principal;
        const principalName = idPrincipal != null ? principalesByRowId.get(idPrincipal)?.descripcion ?? null : null;

        const pptoCalculado = pptoMontoByCC.get(r.id);
        const pptoMonto = pptoCalculado !== undefined && pptoCalculado > 0
          ? String(pptoCalculado)
          : (r.presupuesto_costo_directo != null && Number(r.presupuesto_costo_directo) > 0
              ? String(r.presupuesto_costo_directo)
              : (r.presupuesto_monto != null ? String(r.presupuesto_monto) : '0.00'));

        const pptoEstado = pptoEstadoByCC.get(r.id) || r.presupuesto_estado || 'ABIERTO';

        return {
          id: r.id,
          idCentroCostosPrincipal: idPrincipal,
          CentroCostoPrincipal: principalName,
          CentroCosto: r.centro_costo,
          Estado: r.estado ?? 'ABIERTO',
          id_empresa: idEmpresa,
          id_anexo: (r as any).id_anexo ?? null,
          id_tipo_proyecto: r.id_tipo_proyecto ?? null,
          Empresa: idEmpresa != null ? empresasById.get(idEmpresa) ?? null : null,
          periodo: r.periodo,
          CodCliente: r.cod_cliente,
          Cliente: codCliente,
          PresupuestoEstado: pptoEstado,
          PresupuestoMonto: pptoMonto,
          FechaIncio: r.fecha_inicio,
          FechaFinProg: r.fecha_fin_prog,
          FechaFinReal: r.fecha_fin_real,
          FechaCreacion: r.fecha_creacion,
          id_tipo_obra: r.id_tipo_obra ?? null,
          ubicacion: r.ubicacion ?? null,
          TipoObra: r.id_tipo_obra != null ? tipoObraPorId.get(r.id_tipo_obra) ?? null : null,
        };
      });
  }

  async getCentrosCostoPrincipal(): Promise<CentroCostoPrincipalResponseDto[]> {
    const [rows, empresas] = await Promise.all([
      this.db.orm.public.centro_costos_principal.orderBy((p) => p.id.asc()).all(),
      this.db.orm.public.Empresas.all(),
    ]);

    const empresasById = new Map(empresas.map((e) => [e.id_empresa, e.razon_social]));

    return rows.map((p) => ({
      id: p.id,
      centro_costo_principal: p.centro_costo_principal,
      descripcion: p.descripcion,
      estado: p.estado,
      id_empresa: p.id_empresa,
      Empresa: p.id_empresa != null ? empresasById.get(p.id_empresa) ?? null : null,
    }));
  }

  async select(): Promise<CentroCostoSelectResponseDto[]> {
    const rows = await this.db.orm.public.CentroCostos.orderBy((c) => c.centro_costo.asc()).all();
    return rows.map((row) => ({ id: row.id, nombre: row.centro_costo ?? null }));
  }

  async getById(id: number): Promise<CentroCostoResponseDto> {
    const [row, pptos, fases] = await Promise.all([
      this.db.orm.public.CentroCostos.first({ id }),
      this.db.orm.public.ppto_Principal.where((p) => p.id_centro_costo.eq(id)).all(),
      this.db.orm.public.ppto_DetalleFases.where((f) => f.id_centro_costo.eq(id)).all(),
    ]);

    if (!row) throw new NotFoundException(`Centro de costo ${id} no encontrado`);
    const tipoObra = row.id_tipo_obra != null ? await this.db.orm.public.tipo_obra.first({ id: row.id_tipo_obra }) : null;
    const fasesDe = (codigo: unknown) =>
      fases.filter((f) => f.IdPresupuesto === codigo).reduce((acc, f) => acc + (Number(f.CostoDirecto) || 0), 0);
    const totalPptoCd = pptos.reduce((acc, p) => acc + montoDePresupuesto(presupuestoParaCc(p, p.IdPresupuesto ? fasesDe(p.IdPresupuesto) : 0)), 0);
    const totalFasesCd = fases.reduce((acc, f) => acc + (Number(f.CostoDirecto) || 0), 0);
    const totalCd = totalPptoCd > 0 ? totalPptoCd : totalFasesCd;

    const pptoMonto = totalCd > 0
      ? String(totalCd)
      : (row.presupuesto_costo_directo != null && Number(row.presupuesto_costo_directo) > 0
          ? String(row.presupuesto_costo_directo)
          : (row.presupuesto_monto != null ? String(row.presupuesto_monto) : '0.00'));
    const pptoEstado = pptos.find((p) => p.Estado)?.Estado || row.presupuesto_estado || 'ABIERTO';

    return {
      id: row.id,
      idCentroCostosPrincipal: row.id_centro_costos_principal,
      CentroCosto: row.centro_costo,
      Estado: row.estado,
      id_empresa: (row as any).id_empresa ?? null,
      id_anexo: (row as any).id_anexo ?? null,
      id_tipo_proyecto: row.id_tipo_proyecto ?? null,
      periodo: row.periodo,
      CodCliente: row.cod_cliente,
      PresupuestoEstado: pptoEstado,
      PresupuestoMonto: pptoMonto,
      FechaIncio: row.fecha_inicio,
      FechaFinProg: row.fecha_fin_prog,
      FechaFinReal: row.fecha_fin_real,
      FechaCreacion: row.fecha_creacion,
      id_tipo_obra: row.id_tipo_obra ?? null,
      ubicacion: row.ubicacion ?? null,
      TipoObra: tipoObra?.nombre ?? null,
    };
  }

  async create(dto: CreateCentroCostoDto): Promise<CentroCostoResponseDto> {
    if (dto.id_tipo_proyecto != null) await this.validarTipoProyecto(dto.id_tipo_proyecto);
    await this.validarTipoObra(dto.id_tipo_obra);
    await exigirPeriodoValido(this.db.orm.public, dto.periodo, dto.FechaIncio);
    exigirFinNoAnterior(toDateString(dto.FechaIncio), toDateString(dto.FechaFinProg), 'programado');
    exigirFinNoAnterior(toDateString(dto.FechaIncio), toDateString(dto.FechaFinReal), 'real');
    const created = await this.db.orm.public.CentroCostos.create({
      periodo: dto.periodo,
      cod_cliente: toVarchar(dto.CodCliente),
      id_centro_costos_principal: dto.id_centro_costos_principal,
      centro_costo: toVarchar(dto.CentroCosto),
      estado: toVarchar<50>(dto.Estado ?? 'ABIERTO'),
      fecha_creacion: hoyLima(),
      id_tipo_obra: dto.id_tipo_obra,
      ubicacion: dto.ubicacion ? toVarchar<20>(dto.ubicacion) : null,
      fecha_inicio: toDateString(dto.FechaIncio),
      fecha_fin_prog: toDateString(dto.FechaFinProg),
      fecha_fin_real: toDateString(dto.FechaFinReal),
      presupuesto_estado: toVarchar<50>(dto.PresupuestoEstado),
      presupuesto_costo_directo: toDecimalString(dto.PresupuestoCostoDirecto ?? 0),
      presupuesto_gastos_generales: toDecimalString(dto.PresupuestoGastosGenerales ?? 0),
      presupuesto_viaticos: toDecimalString(dto.PresupuestoViaticos ?? 0),
      presupuesto_monto: toDecimalString(dto.PresupuestoMonto ?? 0),
      oc_file: toVarchar(dto.OCFile),
      ...(dto.id_empresa != null ? { id_empresa: dto.id_empresa } : {}),
      ...(dto.id_anexo != null ? { id_anexo: dto.id_anexo } : {}),
      ...(dto.id_tipo_proyecto != null ? { id_tipo_proyecto: dto.id_tipo_proyecto } : {}),
    });
    if (dto.id_tipo_proyecto != null) await sincronizarPlanosRequeridos(this.db.orm.public, created.id, dto.id_tipo_proyecto);

    return {
      id: created.id,
      idCentroCostosPrincipal: created.id_centro_costos_principal,
      CentroCosto: created.centro_costo,
      Estado: created.estado,
      id_empresa: (created as any).id_empresa ?? null,
      id_anexo: (created as any).id_anexo ?? null,
      id_tipo_proyecto: created.id_tipo_proyecto ?? null,
      periodo: created.periodo,
      CodCliente: created.cod_cliente,
      PresupuestoEstado: created.presupuesto_estado,
      PresupuestoMonto: created.presupuesto_monto != null ? String(created.presupuesto_monto) : null,
      FechaIncio: created.fecha_inicio,
      FechaCreacion: created.fecha_creacion,
      id_tipo_obra: created.id_tipo_obra ?? null,
      ubicacion: created.ubicacion ?? null,
    };
  }

  async update(id: number, dto: UpdateCentroCostoDto, usuario: string | null = null): Promise<CentroCostoResponseDto> {
    const current = await this.db.orm.public.CentroCostos.first({ id });
    if (!current) throw new NotFoundException(`Centro de costo ${id} no encontrado`);
    const data: {
      periodo?: number;
      cod_cliente?: Varchar255;
      id_centro_costos_principal?: number;
      centro_costo?: Varchar255;
      estado?: Varchar50;
      fecha_inicio?: string;
      fecha_fin_prog?: string;
      fecha_fin_real?: string;
      presupuesto_estado?: Varchar50;
      presupuesto_costo_directo?: string;
      presupuesto_gastos_generales?: string;
      presupuesto_viaticos?: string;
      presupuesto_monto?: string;
      oc_file?: Varchar255;
      id_empresa?: number;
      id_anexo?: number;
      id_tipo_proyecto?: number | null;
      id_tipo_obra?: number;
      ubicacion?: ReturnType<typeof toVarchar<20>> | null;
    } = {};

    if (dto.periodo !== undefined) data.periodo = dto.periodo;
    if (dto.CodCliente !== undefined) data.cod_cliente = toVarchar(dto.CodCliente);
    if (dto.id_centro_costos_principal !== undefined)
      data.id_centro_costos_principal = dto.id_centro_costos_principal;
    if (dto.CentroCosto !== undefined) data.centro_costo = toVarchar(dto.CentroCosto);
    if (dto.Estado !== undefined) data.estado = toVarchar<50>(dto.Estado);
    if (dto.FechaIncio !== undefined) data.fecha_inicio = toDateString(dto.FechaIncio);
    if (dto.FechaFinProg !== undefined) data.fecha_fin_prog = toDateString(dto.FechaFinProg);
    if (dto.FechaFinReal !== undefined) data.fecha_fin_real = toDateString(dto.FechaFinReal);
    if (dto.PresupuestoEstado !== undefined) data.presupuesto_estado = toVarchar<50>(dto.PresupuestoEstado);
    if (dto.PresupuestoCostoDirecto !== undefined) data.presupuesto_costo_directo = toDecimalString(dto.PresupuestoCostoDirecto);
    if (dto.PresupuestoGastosGenerales !== undefined) data.presupuesto_gastos_generales = toDecimalString(dto.PresupuestoGastosGenerales);
    if (dto.PresupuestoViaticos !== undefined) data.presupuesto_viaticos = toDecimalString(dto.PresupuestoViaticos);
    if (dto.PresupuestoMonto !== undefined) data.presupuesto_monto = toDecimalString(dto.PresupuestoMonto);
    if (dto.OCFile !== undefined) data.oc_file = toVarchar(dto.OCFile);
    if (dto.ubicacion !== undefined) data.ubicacion = dto.ubicacion ? toVarchar<20>(dto.ubicacion) : null;
    if (dto.id_empresa !== undefined) data.id_empresa = dto.id_empresa;
    if (dto.id_anexo !== undefined) data.id_anexo = dto.id_anexo;
    if (dto.id_tipo_obra != null && dto.id_tipo_obra !== current.id_tipo_obra) {
      await this.validarTipoObra(dto.id_tipo_obra);
      data.id_tipo_obra = dto.id_tipo_obra;
    }
    // Tipo de proyecto (GRP S-08): al cambiarlo se copia su lista de planos a la obra, sin perder los checks ya hechos.
    const cambiaTipo = dto.id_tipo_proyecto !== undefined && (dto.id_tipo_proyecto ?? null) !== (current.id_tipo_proyecto ?? null);
    if (cambiaTipo) {
      if (dto.id_tipo_proyecto != null) await this.validarTipoProyecto(dto.id_tipo_proyecto);
      data.id_tipo_proyecto = dto.id_tipo_proyecto ?? null;
    }

    // GRP S-11: la fecha de fin real se habilita al completar la ejecución (100 %) y la obra se cierra al liquidarla.
    const finRealActual = current.fecha_fin_real ? readDateOnly(current.fecha_fin_real) : null;
    const cambiaFinReal = data.fecha_fin_real !== undefined && data.fecha_fin_real.slice(0, 10) !== finRealActual;
    const estadoNuevo = data.estado !== undefined && String(data.estado) !== (current.estado ?? null) ? String(data.estado) : null;
    if (cambiaFinReal) await exigirEjecucionCompleta(this.db.orm.public, id, 'registrar la fecha de fin real');
    if (estadoNuevo === ESTADO_POR_LIQUIDAR) {
      if (!(data.fecha_fin_real ?? finRealActual)) throw new ConflictException('Registre la fecha de fin real antes de pasar la obra a liquidación');
      await exigirEjecucionCompleta(this.db.orm.public, id, 'pasar la obra a liquidación');
    }
    if (estadoNuevo === ESTADO_CERRADO && (await this.esObra(id, current.id_tipo_proyecto ?? null))) {
      throw new ConflictException('Una obra se cierra al liquidarla: use «Liquidar» en la pestaña Liquidación de la obra');
    }

    // GRP S-05: el plazo es la línea base de la obra. Si cambia respecto de lo guardado y la obra ya inició, no se edita
    // aquí: se registra como reprogramación (el formulario envía siempre todas las fechas, por eso se compara).
    const inicioActual = current.fecha_inicio ? readDateOnly(current.fecha_inicio) : null;
    const finActual = current.fecha_fin_prog ? readDateOnly(current.fecha_fin_prog) : null;
    const cambiaPlazo =
      (data.fecha_inicio !== undefined && data.fecha_inicio.slice(0, 10) !== inicioActual) ||
      (data.fecha_fin_prog !== undefined && data.fecha_fin_prog.slice(0, 10) !== finActual);
    // Plan 20 (RN-55): se exige al cambiar alguna de las fechas, así un registro antiguo con fechas cruzadas se puede editar.
    const inicioNuevo = data.fecha_inicio ?? inicioActual;
    const cambiaElInicio = data.fecha_inicio !== undefined && data.fecha_inicio.slice(0, 10) !== inicioActual;
    // Una obra iniciada no cambia su plazo (409): ese aviso va antes que el del orden de las fechas.
    if (cambiaPlazo) await exigirPlazoEditable(this.db.orm.public, id);
    if (cambiaPlazo) exigirFinNoAnterior(inicioNuevo, data.fecha_fin_prog ?? finActual, 'programado');
    if (cambiaFinReal || cambiaElInicio) exigirFinNoAnterior(inicioNuevo, data.fecha_fin_real ?? finRealActual, 'real');

    // GRP S-11 / SP-18: el periodo es un año activo y el de la fecha de inicio. Se valida cuando cambia el periodo o el inicio
    // (así un centro de costo antiguo con un periodo ya inactivo se puede seguir editando).
    const cambiaPeriodo = data.periodo !== undefined && data.periodo !== (current.periodo ?? null);
    const cambiaInicio = data.fecha_inicio !== undefined && data.fecha_inicio.slice(0, 10) !== inicioActual;
    if (cambiaPeriodo || cambiaInicio) {
      await exigirPeriodoValido(this.db.orm.public, data.periodo ?? current.periodo, data.fecha_inicio ?? inicioActual);
    }

    // Plan 19 (RN-05): el cambio de plazo de una obra queda en su historial, en la misma transacción.
    const registraPlazo = cambiaPlazo && (await this.esObra(id, current.id_tipo_proyecto ?? null));
    const row = registraPlazo
      ? await this.db.transaction(async (tx) => {
          const actualizado = await tx.orm.public.CentroCostos.where({ id }).update(data);
          if (actualizado) {
            await registrarEvento(tx.orm.public, {
              idCentroCosto: id,
              tipo: 'PLAZO',
              titulo: 'Plazo de la obra modificado',
              antes: `${inicioActual ?? '—'} → ${finActual ?? '—'}`,
              despues: `${data.fecha_inicio?.slice(0, 10) ?? inicioActual ?? '—'} → ${data.fecha_fin_prog?.slice(0, 10) ?? finActual ?? '—'}`,
              usuario,
            });
          }
          return actualizado;
        })
      : await this.db.orm.public.CentroCostos.where({ id }).update(data);
    if (!row) throw new NotFoundException(`Centro de costo ${id} no encontrado`);
    if (cambiaTipo) await sincronizarPlanosRequeridos(this.db.orm.public, id, row.id_tipo_proyecto ?? null);
    // Antes de iniciar la obra, las semanas de la ficha siguen al plazo (S-02): inicio y fin mandan hasta que se edite la ficha.
    if (cambiaPlazo && row.fecha_inicio && row.fecha_fin_prog) {
      const ficha = await this.db.orm.public.obra_datos_generales.first({ id_centro_costo: id });
      const semanas = semanasPorPlazo(readDateOnly(row.fecha_inicio), readDateOnly(row.fecha_fin_prog));
      if (ficha && ficha.semanas_totales !== semanas) {
        await this.db.orm.public.obra_datos_generales.where({ id: ficha.id }).update({ semanas_totales: semanas });
      }
    }
    // La tienda de la ficha de obra es el nombre del centro de costo: se mantiene igual al renombrarlo.
    if (data.centro_costo !== undefined && data.centro_costo !== current.centro_costo) {
      await this.db.orm.public.obra_datos_generales
        .where({ id_centro_costo: id })
        .update({ tienda: codigoYTiendaDelCc(row).tienda });
    }
    return {
      id: row.id,
      idCentroCostosPrincipal: row.id_centro_costos_principal,
      CentroCosto: row.centro_costo,
      Estado: row.estado,
      id_empresa: (row as any).id_empresa ?? null,
      id_anexo: (row as any).id_anexo ?? null,
      id_tipo_proyecto: row.id_tipo_proyecto ?? null,
      periodo: row.periodo,
      CodCliente: row.cod_cliente,
      PresupuestoEstado: row.presupuesto_estado,
      PresupuestoMonto: row.presupuesto_monto != null ? String(row.presupuesto_monto) : null,
      FechaIncio: row.fecha_inicio,
      FechaCreacion: row.fecha_creacion,
      id_tipo_obra: row.id_tipo_obra ?? null,
      ubicacion: row.ubicacion ?? null,
    };
  }

  /** Una obra: participa del control de avance o tiene tipo de proyecto (lista de planos). */
  private async esObra(idCentroCosto: number, idTipoProyecto: number | null): Promise<boolean> {
    if (idTipoProyecto !== null) return true;
    const ficha = await this.db.orm.public.obra_datos_generales.first({ id_centro_costo: idCentroCosto });
    return ficha?.estado_obra != null;
  }

  /** 400 si el tipo de proyecto no existe o está inactivo. */
  private async validarTipoProyecto(idTipoProyecto: number): Promise<void> {
    const tipo = await this.db.orm.public.tipo_proyecto.first({ id: idTipoProyecto });
    if (!tipo || !tipo.activo) throw new BadRequestException(`El tipo de proyecto ${idTipoProyecto} no existe o está inactivo`);
  }

  /** 400 si el tipo de obra no existe o está inactivo. */
  private async validarTipoObra(idTipoObra: number): Promise<void> {
    const tipo = await this.db.orm.public.tipo_obra.first({ id: idTipoObra });
    if (!tipo || !tipo.activo) throw new BadRequestException(`El tipo de obra ${idTipoObra} no existe o está inactivo`);
  }

  async remove(id: number): Promise<{ deleted: boolean; id: number }> {
    const current = await this.db.orm.public.CentroCostos.first({ id });
    if (!current) throw new NotFoundException(`Centro de costo ${id} no encontrado`);
    try {
      await this.db.orm.public.CentroCostos.where({ id: current.id }).delete();
    } catch (error) {
      if (pgErrorCode(error) === '23503') {
        throw new ConflictException(
          `No se puede eliminar el centro de costos «${current.centro_costo ?? id}»: ya tiene ${usoDeCentroCosto(error)}. ` +
            'Solo se pueden eliminar los que no tienen movimientos.',
        );
      }
      throw error;
    }
    return { deleted: true, id: current.id };
  }

  async getPresupuestos(id: number) {
    const cc = await this.db.orm.public.CentroCostos.first({ id });
    if (!cc) return [];
    return this.db.orm.public.ppto_Principal
      .where((p) => p.id_centro_costo.eq(cc.id))
      .all();
  }

  async getCatalogosFiltros(): Promise<CatalogosFiltrosResponseDto> {
    const [rows, empresas, principales] = await Promise.all([
      this.db.orm.public.CentroCostos.all(),
      this.db.orm.public.Empresas.all(),
      this.db.orm.public.centro_costos_principal.all(),
    ]);

    const empresasById = new Map(empresas.map((e) => [e.id_empresa, e.razon_social]));
    const empresasByPrincipalId = new Map(principales.map((p) => [p.id, p.id_empresa]));
    const idEmpresas = new Set(
      rows
        .map((r) => (r.id_centro_costos_principal != null ? empresasByPrincipalId.get(r.id_centro_costos_principal) ?? null : null))
        .filter((e) => e != null) as number[],
    );

    return {
      empresas: unique([...idEmpresas].map((e) => empresasById.get(e) ?? null)),
      periodos: unique(rows.map((r) => r.periodo)),
      clientes: unique(rows.map((r) => r.cod_cliente)),
      estados: unique(rows.map((r) => r.estado)),
      pptoEstados: unique(rows.map((r) => r.presupuesto_estado)),
    };
  }

  async getConteoEstados(): Promise<CentroCostoMetricasResponseDto> {
    const rows = await this.db.orm.public.CentroCostos.all();
    const total = rows.length;
    const abiertos = rows.filter((r) => r.estado?.trim().toUpperCase() === 'ABIERTO').length;
    const cerrados = rows.filter((r) => r.estado?.trim().toUpperCase() === 'CERRADO').length;
    return { total, abiertos, cerrados };
  }

  /** Suma de los gastos de caja chica de la obra cuya rendición ya está aprobada o pagada. */
  private async gastosCajaChicaAprobados(idCentroCosto: number): Promise<number> {
    const orm = this.db.orm.public;
    const partes = await orm.caja_gasto_reparto.where((r) => r.id_centro_costo.eq(idCentroCosto)).all();
    if (partes.length === 0) return 0;
    const gastos = await orm.caja_gasto.where((g) => g.id.in([...new Set(partes.map((p) => p.id_gasto))])).all();
    const ids = new Set(gastos.map((g) => g.id_rendicion).filter((x): x is number => x !== null));
    if (ids.size === 0) return 0;
    const [aprobadas, pagadas] = await Promise.all([
      orm.caja_rendicion.where((r) => r.estado.eq('APROBADA')).all(),
      orm.caja_rendicion.where((r) => r.estado.eq('PAGADA')).all(),
    ]);
    const validas = new Set([...aprobadas, ...pagadas].map((r) => r.id));
    const aprobados = new Set(gastos.filter((g) => g.id_rendicion !== null && validas.has(g.id_rendicion)).map((g) => g.id));
    return partes.filter((p) => aprobados.has(p.id_gasto)).reduce((a, p) => a + toNumber(p.monto), 0);
  }

  async getResumenFinanciero(id: number): Promise<CentroCostoResumenResponseDto> {
    try {
      const centroCosto = await this.db.orm.public.CentroCostos.first({ id });
      if (!centroCosto) {
        return {
          id,
          presupuestoBase: 0,
          presupuestoComercial: 0,
          gastosAcumulados: 0,
          pagosRealizados: 0,
          saldoActual: 0,
          porcentajeEjecucion: 0,
          gastosFacturas: 0,
          gastosCajaChica: 0,
          pagosPlanillas: 0,
        };
      }
      const [ppto, docCompra, caja, egresos, planilla] = await Promise.all([
        this.db.orm.public.ppto_Principal
          .where((p) => p.id_centro_costo.eq(id))
          .aggregate((agg) => ({
            costoDirecto: agg.sum('CostoDirecto'),
            gastosGenerales: agg.sum('GastosGenerales'),
            viaticos: agg.sum('Viaticos'),
            cajaChica: agg.sum('CajaChica'),
            totalComercial: agg.sum('Total'),
          })),
        this.db.orm.public.DocCompra.where((d) => d.id_centro_costo.eq(id)).aggregate((agg) => ({
          totalGastos: agg.sum('Total'),
        })),
        this.db.orm.public.CajaEgresosRetail.where((c) => c.id_centro_costo.eq(id)).aggregate((agg) => ({
          totalCaja: agg.sum('Monto_Total'),
        })),
        this.db.orm.public.Egresos_DocCompra.aggregate((agg) => ({
          totalPagado: agg.sum('Monto_Pagado'),
        })),
        this.db.orm.public.PlanillaPago.aggregate((agg) => ({
          totalPlanilla: agg.sum('PlanillaTotal'),
        })),
      ]);

      let pptoBase = toNumber(ppto.costoDirecto) + toNumber(ppto.gastosGenerales) + toNumber(ppto.viaticos) + toNumber(ppto.cajaChica);
      let pptoComercial = toNumber(ppto.totalComercial);
      const directPptoMonto = toNumber(centroCosto.presupuesto_monto);
      if (pptoComercial === 0 && directPptoMonto > 0) {
        pptoComercial = directPptoMonto;
        pptoBase = directPptoMonto * 0.85;
      }

      const gastosFacturas = toNumber(docCompra.totalGastos);
      // Caja chica nueva: solo lo aprobado (o ya pagado) de las rendiciones cuenta como gasto de la obra.
      const gastosCajaChica = toNumber(caja.totalCaja) + (await this.gastosCajaChicaAprobados(id));
      const gastosTotal = gastosFacturas + gastosCajaChica;
      const pagosPlanillas = toNumber(planilla.totalPlanilla);
      const pagosTotal = toNumber(egresos.totalPagado) + pagosPlanillas;
      const saldoActual = pptoComercial - gastosTotal;
      const porcentajeEjecucion = pptoComercial > 0 ? (gastosTotal / pptoComercial) * 100 : 0;

      return {
        id,
        presupuestoBase: pptoBase,
        presupuestoComercial: pptoComercial,
        gastosAcumulados: gastosTotal,
        pagosRealizados: pagosTotal,
        saldoActual,
        porcentajeEjecucion: Number(porcentajeEjecucion.toFixed(2)),
        gastosFacturas,
        gastosCajaChica,
        pagosPlanillas,
      };
    } catch (error) {
      this.logger.warn(`Error calculando resumen financiero de ${id}`, error);
      return {
        id,
        presupuestoBase: 0,
        presupuestoComercial: 0,
        gastosAcumulados: 0,
        pagosRealizados: 0,
        saldoActual: 0,
        porcentajeEjecucion: 0,
        gastosFacturas: 0,
        gastosCajaChica: 0,
        pagosPlanillas: 0,
      };
    }
  }
}

function matchesFilters(row: CentroCostoResponseDto, query: ListCentroCostoQueryDto): boolean {
  const { search, estado, empresa, periodo, cliente, centroCosto, pptoEstado } = query;

  if (estado && estado.trim() && estado.toUpperCase() !== 'TODOS') {
    if ((row.Estado ?? '').trim().toUpperCase() !== estado.trim().toUpperCase()) return false;
  }
  if (empresa && empresa.trim() && empresa.toUpperCase() !== 'TODOS') {
    const emp = empresa.trim();
    const empMatches =
      (row.Empresa ?? '').toLowerCase().includes(emp.toLowerCase()) ||
      (row.id_empresa != null && String(row.id_empresa) === emp);
    if (!empMatches) return false;
  }
  if (query.id_tipo_obra && query.id_tipo_obra.trim() && query.id_tipo_obra.toUpperCase() !== 'TODOS') {
    if (row.id_tipo_obra !== Number(query.id_tipo_obra)) return false;
  }
  if (periodo && periodo.trim() && periodo.toUpperCase() !== 'TODOS') {
    if (row.periodo !== Number(periodo.trim())) return false;
  }
  if (cliente && cliente.trim() && cliente.toUpperCase() !== 'TODOS') {
    const cli = cliente.trim();
    const cliMatches = row.CodCliente === cli || row.Cliente === cli;
    if (!cliMatches) return false;
  }
  if (centroCosto && centroCosto.trim()) {
    const cto = centroCosto.trim().toLowerCase();
    if (!(row.CentroCosto ?? '').toLowerCase().includes(cto)) {
      return false;
    }
  }
  if (query.pptoEstadoGrupo && !perteneceAGrupo(row, query.pptoEstadoGrupo)) return false;
  if (pptoEstado && pptoEstado.trim() && pptoEstado.toUpperCase() !== 'TODOS') {
    const filterNorm = normalizePptoEstado(pptoEstado);
    const rowNorm = normalizePptoEstado(row.PresupuestoEstado);
    if (rowNorm !== filterNorm) return false;
  }
  if (search && search.trim()) {
    const term = search.trim().toLowerCase();
    const haystack = [
      row.id != null ? String(row.id) : null,
      (row as any).CodCentroCto != null ? String((row as any).CodCentroCto) : null,
      row.CentroCosto,
      row.id_empresa != null ? String(row.id_empresa) : null,
      row.Empresa,
      row.CodCliente,
      row.Cliente,
      row.PresupuestoEstado,
    ]
      .filter((x): x is string => Boolean(x))
      .map((x) => x.toLowerCase());
    if (!haystack.some((x) => x.includes(term))) return false;
  }

  return true;
}

function unique<T>(values: Array<T | null | undefined>): T[] {
  return Array.from(
    new Set(values.filter((x): x is T => x != null && (typeof x !== 'string' || x.trim() !== ''))),
  );
}

function toNumber(value: string | number | null | undefined): number {
  return Number(value ?? 0);
}

/**
 * Agrupa el estado del presupuesto como las pastillas de la pantalla de Presupuestos:
 * abierto = ABIERTO o APROBADO, cierre = contiene CIERRE, cerrado = contiene CERRADO.
 */
function perteneceAGrupo(row: CentroCostoResponseDto, grupo: PptoEstadoGrupo): boolean {
  const st = (row.PresupuestoEstado || row.Estado || '').toUpperCase();
  if (grupo === 'abierto') return st.includes('ABIERTO') || st.includes('APROBADO');
  if (grupo === 'cierre') return st.includes('CIERRE');
  return st.includes('CERRADO');
}

function normalizePptoEstado(val: string | null | undefined): string {
  if (!val) return '';
  return val.trim().toLowerCase().replace(/[\s_\-]+/g, '');
}
// Convierte string vacío o null/undefined a undefined para campos date de PostgreSQL
/** Plan 20 (RN-55): el fin no puede ser anterior al inicio. */
function exigirFinNoAnterior(inicio: string | null | undefined, fin: string | null | undefined, cual: 'programado' | 'real'): void {
  if (inicio && fin && fin.slice(0, 10) < inicio.slice(0, 10)) {
    throw new BadRequestException(`El fin ${cual} no puede ser anterior al inicio de obra`);
  }
}

function toDateString(val: string | null | undefined): string | undefined {
  if (!val || val.trim() === '') return undefined;
  return val.trim();
}

/** Tabla del error de llave foránea (`table`), también cuando viene dentro de `cause`. */
function tablaDelError(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const { table, cause } = error as { table?: unknown; cause?: unknown };
  return typeof table === 'string' ? table : tablaDelError(cause);
}

const USOS_DE_CENTRO_COSTO: Readonly<Record<string, string>> = {
  requerimiento: 'requerimientos (FUR)',
  requerimiento_detalle: 'requerimientos (FUR)',
  ppto_Principal: 'presupuestos',
  documentosOrigen: 'órdenes o documentos de pago',
  almacen_documento: 'movimientos de almacén',
  obra_datos_generales: 'datos de obra',
  contrato_valorizacion: 'valorizaciones',
  activo_fijo: 'activos fijos',
};

/** Qué impide borrar el centro de costos, dicho para el usuario ("requerimientos (FUR)", "presupuestos"…). */
function usoDeCentroCosto(error: unknown): string {
  const tabla = tablaDelError(error);
  return (tabla && USOS_DE_CENTRO_COSTO[tabla]) || 'registros asociados';
}

