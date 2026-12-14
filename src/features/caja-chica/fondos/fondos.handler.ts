import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { AuthUser } from '../../../platform/auth/jwt/auth-user.js';
import { DB, type Database } from '../../../prisma/prisma.module.js';
import { AlmacenSql, I, IN, T, TN, sqlTag, type Tx } from '../../almacen/shared/almacen-sql.js';
import { AccesoCajaService, type Identidad } from '../shared/acceso-caja.service.js';
import {
  errorAjuste,
  errorCierre,
  hoyLima,
  r2,
  saldoDelFondo,
  type EstadoFondo,
  type TipoFondo,
} from '../caja-chica.reglas.js';
import { SincronizarPagosService } from '../shared/sincronizar-pagos.service.js';
import type { AjustarFondoDto, CreateFondoDto } from './fondos.dto.js';

interface FilaFondo {
  id: number;
  id_trabajador: number;
  responsable: string;
  area: string | null;
  empresa: string;
  entregado: string;
  fecha: string;
  estado: EstadoFondo;
  tipo: TipoFondo;
  gastado: string;
  id_centro_costo: number | null;
  centro_costo: string | null;
  tope: string | null;
  emergencia: string | null;
  jefe: number | null;
  dev_fecha: string | null;
  dev_monto: string | null;
  dev_operacion: string | null;
}

interface FilaAjuste {
  id: number;
  id_fondo: number;
  concepto: 'MONTO' | 'TOPE';
  anterior: string;
  nuevo: string;
  motivo: string;
  por: string | null;
  creado: string;
}

export interface AjusteDto {
  id: number;
  /** `TOPE`: cambió el tope por gasto del fondo fijo; `MONTO`: el monto entregado. */
  concepto: 'MONTO' | 'TOPE';
  monto_anterior: string;
  monto_nuevo: string;
  motivo: string;
  registrado_por: string | null;
  fecha: string;
}

export interface FondoDto {
  id: number;
  id_trabajador: number;
  responsable: string;
  area: string | null;
  empresa: string;
  monto_entregado: string;
  fecha: string;
  estado: EstadoFondo;
  /** `REEMBOLSO` no tiene dinero entregado ni saldo: lo gastado es lo que falta reembolsar. */
  tipo: TipoFondo;
  gastado_sin_reponer: string;
  saldo: string;
  /** Solo en el fondo fijo: su obra, el tope por gasto y, si se constituyó antes de la ejecución, el motivo de la emergencia. */
  id_centro_costo: number | null;
  centro_costo: string | null;
  tope_gasto: string | null;
  emergencia_motivo: string | null;
  /** Quién es el usuario que consulta: responsable del fondo y jefe de proyecto de su obra. */
  es_responsable: boolean;
  es_jefe: boolean;
  /** Saldo devuelto al cerrar un fondo fijo. */
  devolucion: { fecha: string; monto: string; nro_operacion: string } | null;
  ajustes: AjusteDto[];
}

export interface ResponsableDto {
  id: number;
  nombre: string;
  area: string | null;
}

export interface EmpresaDto {
  id: number;
  nombre: string;
  ruc: string | null;
}

const SPEC_FONDO = {
  id: I, id_trabajador: I, responsable: T, area: TN, empresa: T, entregado: T, fecha: T, estado: T, tipo: T, gastado: T, id_centro_costo: IN, centro_costo: TN,
  tope: TN, emergencia: TN, jefe: IN, dev_fecha: TN, dev_monto: TN, dev_operacion: TN,
} as const;

const m2 = (n: number): string => r2(n).toFixed(2);

/** Fondos de caja chica: constituir, ajustar el monto, cerrar y consultar el saldo. */
@Injectable()
export class FondosHandler {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly sql: AlmacenSql,
    private readonly pagos: SincronizarPagosService,
    private readonly acceso: AccesoCajaService,
  ) {}

  async listar(user?: AuthUser): Promise<FondoDto[]> {
    await this.pagos.sincronizar();
    return this.leer(0, user ? await this.acceso.identidad(user) : undefined);
  }

  async obtener(id: number, user?: AuthUser): Promise<FondoDto> {
    const [f] = await this.leer(id, user ? await this.acceso.identidad(user) : undefined);
    if (!f) throw new NotFoundException(`El fondo ${id} no existe`);
    return f;
  }

  /** Fondos fijos de una obra (el abierto primero). */
  async deObra(idCentroCosto: number, user?: AuthUser): Promise<FondoDto[]> {
    await this.pagos.sincronizar();
    const todos = await this.leer(0, user ? await this.acceso.identidad(user) : undefined);
    return todos.filter((f) => f.tipo === 'FONDO_FIJO' && f.id_centro_costo === idCentroCosto).sort((a, b) => Number(b.estado === 'ABIERTO') - Number(a.estado === 'ABIERTO') || b.id - a.id);
  }

  /** Fondos con su saldo; `id` = 0 trae todos. */
  private async leer(id: number, yo?: Identidad): Promise<FondoDto[]> {
    const q = sqlTag(this.sql);
    const filas = await q.rows<FilaFondo>(SPEC_FONDO)`
  SELECT f.id, f.id_trabajador, COALESCE(a."Anexo", 'Trabajador ' || f.id_trabajador::text)::text AS responsable, ar.nombre::text AS area,
         f.empresa::text AS empresa, f.monto_entregado::text AS entregado, f.fecha::text AS fecha, f.estado::text AS estado, f.tipo::text AS tipo,
         COALESCE((SELECT SUM(g.monto) FROM caja_gasto g WHERE g.id_fondo = f.id AND NOT g.repuesto), 0)::text AS gastado,
         f.id_centro_costo, cc.centro_costo::text AS centro_costo, f.tope_gasto::text AS tope, f.emergencia_motivo::text AS emergencia, ob.id_jefe_proyecto AS jefe,
         dv.fecha::text AS dev_fecha, dv.monto::text AS dev_monto, dv.nro_operacion::text AS dev_operacion
    FROM caja_fondo f LEFT JOIN anexos a ON a.id = f.id_trabajador
         LEFT JOIN "CentroCostos" cc ON cc.id = f.id_centro_costo
         LEFT JOIN obra_datos_generales ob ON ob.id_centro_costo = f.id_centro_costo
         LEFT JOIN caja_fondo_devolucion dv ON dv.id_fondo = f.id
         LEFT JOIN trabajador t ON t.id_anexo = f.id_trabajador LEFT JOIN area ar ON ar.id = t.id_area
     WHERE (${id}::int = 0 OR f.id = ${id}::int) ORDER BY f.id DESC`;
    return this.armar(filas, yo);
  }

  /** Trabajadores activos (anexos de tipo Trabajador): de entre ellos se elige a quien queda a cargo del fondo. */
  async responsables(): Promise<ResponsableDto[]> {
    const q = sqlTag(this.sql);
    return q.rows<ResponsableDto>({ id: I, nombre: T, area: TN })`
      SELECT a.id, a."Anexo"::text AS nombre, ar.nombre::text AS area
        FROM anexos a LEFT JOIN trabajador t ON t.id_anexo = a.id LEFT JOIN area ar ON ar.id = t.id_area
       WHERE a."tipoAnexo"::text = 'Trabajador' AND a.estado AND a."Anexo" IS NOT NULL ORDER BY a."Anexo"`;
  }

  /** Empresas del grupo, para indicar a cuál pertenece el fondo. */
  async empresas(): Promise<EmpresaDto[]> {
    const q = sqlTag(this.sql);
    return q.rows<EmpresaDto>({ id: I, nombre: T, ruc: TN })`SELECT id_empresa AS id, razon_social::text AS nombre, ruc::text AS ruc FROM empresas WHERE razon_social IS NOT NULL ORDER BY razon_social`;
  }

  async crear(dto: CreateFondoDto, user?: AuthUser): Promise<FondoDto> {
    const quien = user?.usuario ?? 'SISTEMA';
    const id = await this.db.transaction(async (tx) => {
      const q = sqlTag(this.sql);
      const [u] = await q.rows<{ id: number; nombre: string }>({ id: I, nombre: T }, tx)`
        SELECT a.id, a."Anexo"::text AS nombre FROM anexos a WHERE a.id = ${dto.id_trabajador}::int AND a."tipoAnexo"::text = 'Trabajador' AND a.estado`;
      if (!u) throw new BadRequestException('El responsable no es un trabajador activo');
      if (dto.fecha > hoyLima()) throw new BadRequestException('La fecha de entrega no puede ser futura');
      const [abierto] = await q.rows<{ id: number }>({ id: I }, tx)`SELECT id FROM caja_fondo WHERE id_trabajador = ${dto.id_trabajador}::int AND estado::text = 'ABIERTO' AND tipo::text = 'CAJA_CHICA'`;
      if (abierto) throw new ConflictException(`${u.nombre} ya tiene un fondo abierto. Ciérrelo antes de constituir otro.`);
      const empresa = dto.empresa?.trim() || 'RAD 415';
      const [fila] = await q.rows<{ id: number }>({ id: I }, tx)`
        INSERT INTO caja_fondo (id_trabajador, empresa, id_empresa, monto_entregado, fecha, registrado_por)
        VALUES (${dto.id_trabajador}::int, ${empresa}::text,
                (SELECT id_empresa FROM empresas
                  WHERE id_empresa = ${dto.id_empresa ?? 0}::int OR (${dto.id_empresa ?? 0}::int = 0 AND UPPER(TRIM(razon_social)) = UPPER(${empresa}::text))
                  ORDER BY id_empresa LIMIT 1),
                ${String(dto.monto)}::numeric, ${dto.fecha}::date, ${quien}::text)
        RETURNING id`;
      return fila.id;
    });
    return this.obtener(id);
  }

  /** El fondo de reembolso del trabajador (RN-33): el que tiene abierto o uno nuevo, sin dinero entregado. */
  async reembolso(idTrabajador: number, user?: AuthUser): Promise<FondoDto> {
    const quien = user?.usuario ?? 'SISTEMA';
    const id = await this.db.transaction(async (tx) => {
      const q = sqlTag(this.sql);
      // La fila del trabajador se bloquea: dos peticiones a la vez no crean dos fondos.
      const [u] = await q.rows<{ id: number }>({ id: I }, tx)`
        SELECT a.id FROM anexos a WHERE a.id = ${idTrabajador}::int AND a."tipoAnexo"::text = 'Trabajador' AND a.estado FOR UPDATE`;
      if (!u) throw new BadRequestException('Quien pide el reembolso no es un trabajador activo');
      const [abierto] = await q.rows<{ id: number }>({ id: I }, tx)`
        SELECT id FROM caja_fondo WHERE id_trabajador = ${idTrabajador}::int AND estado::text = 'ABIERTO' AND tipo::text = 'REEMBOLSO'`;
      if (abierto) return abierto.id;
      const [fila] = await q.rows<{ id: number }>({ id: I }, tx)`
        INSERT INTO caja_fondo (id_trabajador, empresa, tipo, monto_entregado, fecha, registrado_por)
        VALUES (${idTrabajador}::int, '', 'REEMBOLSO', 0, ${hoyLima()}::date, ${quien}::text)
        RETURNING id`;
      return fila.id;
    });
    return this.obtener(id);
  }

  async ajustar(id: number, dto: AjustarFondoDto, user?: AuthUser): Promise<FondoDto> {
    const quien = user?.usuario ?? 'SISTEMA';
    await this.db.transaction(async (tx) => {
      const f = await this.bloquear(id, tx);
      if (f.tipo === 'REEMBOLSO') throw new ConflictException('El reembolso no tiene un monto entregado que ajustar.');
      const q = sqlTag(this.sql);
      const [r] = await q.rows<{ n: number }>({ n: I }, tx)`
        SELECT COUNT(*)::int AS n FROM caja_rendicion WHERE id_fondo = ${id}::int AND estado::text IN ('BORRADOR', 'EN_REVISION', 'OBSERVADA')`;
      const problema = errorAjuste(dto.monto, dto.motivo, { estado: f.estado, entregado: f.entregado, gastadoSinReponer: f.gastado, rendicionesSinAprobar: r.n });
      if (problema) throw new ConflictException(problema);
      await q.run(tx)`
        INSERT INTO caja_fondo_ajuste (id_fondo, monto_anterior, monto_nuevo, motivo, registrado_por)
        VALUES (${id}::int, ${String(f.entregado)}::numeric, ${String(dto.monto)}::numeric, ${dto.motivo.trim()}::text, ${quien}::text)`;
      await q.run(tx)`UPDATE caja_fondo SET monto_entregado = ${String(dto.monto)}::numeric WHERE id = ${id}::int`;
    });
    return this.obtener(id);
  }

  async cerrar(id: number): Promise<FondoDto> {
    await this.db.transaction(async (tx) => {
      const f = await this.bloquear(id, tx);
      if (f.tipo === 'FONDO_FIJO') throw new ConflictException('El fondo fijo se cierra desde la obra, registrando la devolución de su saldo.');
      const problema = errorCierre(f.estado, f.gastado);
      if (problema) throw new ConflictException(problema);
      const q = sqlTag(this.sql);
      const [r] = await q.rows<{ n: number }>({ n: I }, tx)`
        SELECT COUNT(*)::int AS n FROM caja_rendicion WHERE id_fondo = ${id}::int AND estado::text IN ('BORRADOR', 'EN_REVISION', 'OBSERVADA', 'APROBADA')`;
      if (r.n > 0) throw new ConflictException('Hay rendiciones sin terminar (sin aprobar o sin pagar). Termínelas antes de cerrar el fondo.');
      await q.run(tx)`UPDATE caja_fondo SET estado = 'CERRADO' WHERE id = ${id}::int`;
    });
    return this.obtener(id);
  }

  /** Lee el fondo con su saldo bloqueando la fila: serializa gastos, ajustes y cierre. */
  private async bloquear(id: number, tx: Tx): Promise<{ estado: EstadoFondo; tipo: TipoFondo; entregado: number; gastado: number }> {
    const q = sqlTag(this.sql);
    const [f] = await q.rows<{ estado: EstadoFondo; tipo: TipoFondo; entregado: string; gastado: string }>({ estado: T, tipo: T, entregado: T, gastado: T }, tx)`
      SELECT f.estado::text AS estado, f.tipo::text AS tipo, f.monto_entregado::text AS entregado,
             COALESCE((SELECT SUM(g.monto) FROM caja_gasto g WHERE g.id_fondo = f.id AND NOT g.repuesto), 0)::text AS gastado
        FROM caja_fondo f WHERE f.id = ${id}::int FOR UPDATE OF f`;
    if (!f) throw new NotFoundException(`El fondo ${id} no existe`);
    return { estado: f.estado, tipo: f.tipo, entregado: Number(f.entregado), gastado: Number(f.gastado) };
  }

  private async armar(filas: FilaFondo[], yo?: Identidad): Promise<FondoDto[]> {
    if (filas.length === 0) return [];
    const q = sqlTag(this.sql);
    const ajustes = await q.rows<FilaAjuste>({ id: I, id_fondo: I, concepto: T, anterior: T, nuevo: T, motivo: T, por: TN, creado: T })`
      SELECT id, id_fondo, concepto::text AS concepto, monto_anterior::text AS anterior, monto_nuevo::text AS nuevo, motivo::text AS motivo, registrado_por::text AS por, created_at::text AS creado
        FROM caja_fondo_ajuste ORDER BY id DESC`;
    return filas.map((f) => {
      const entregado = Number(f.entregado);
      const gastado = Number(f.gastado);
      return {
        id: f.id,
        id_trabajador: f.id_trabajador,
        responsable: f.responsable,
        area: f.area,
        empresa: f.empresa,
        monto_entregado: m2(entregado),
        fecha: f.fecha,
        estado: f.estado,
        tipo: f.tipo,
        gastado_sin_reponer: m2(gastado),
        saldo: m2(f.tipo === 'REEMBOLSO' || f.dev_fecha !== null ? 0 : saldoDelFondo(entregado, gastado)),
        id_centro_costo: f.id_centro_costo,
        centro_costo: f.centro_costo,
        tope_gasto: f.tope === null ? null : m2(Number(f.tope)),
        emergencia_motivo: f.emergencia,
        es_responsable: (yo?.idTrabajador ?? 0) > 0 && yo?.idTrabajador === f.id_trabajador,
        es_jefe: (yo?.idTrabajador ?? 0) > 0 && yo?.idTrabajador === f.jefe,
        devolucion: f.dev_fecha === null ? null : { fecha: f.dev_fecha, monto: m2(Number(f.dev_monto)), nro_operacion: f.dev_operacion ?? '' },
        ajustes: ajustes
          .filter((a) => a.id_fondo === f.id)
          .map((a) => ({ id: a.id, concepto: a.concepto, monto_anterior: m2(Number(a.anterior)), monto_nuevo: m2(Number(a.nuevo)), motivo: a.motivo, registrado_por: a.por, fecha: a.creado.slice(0, 10) })),
      };
    });
  }
}
