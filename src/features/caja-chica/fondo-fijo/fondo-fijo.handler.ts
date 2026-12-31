import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { AuthUser } from '../../../platform/auth/jwt/auth-user.js';
import { DB, type Database } from '../../../prisma/prisma.module.js';
import { AlmacenSql, I, IN, T, TN, sqlTag, type Tx } from '../../almacen/shared/almacen-sql.js';
import {
  errorConstitucion,
  errorDevolucion,
  hoyLima,
  r2,
  rendicionSemanalPendiente,
  saldoDelFondo,
  type SemanaPendiente,
} from '../caja-chica.reglas.js';
import { FondosHandler, type FondoDto } from '../fondos/fondos.handler.js';
import type { CambiarTopeDto, CerrarFondoFijoDto, ConstituirFondoFijoDto } from './fondo-fijo.dto.js';

export interface PersonaDto {
  id: number;
  nombre: string;
}

export interface IncidenciaFondoDto {
  id: number;
  codigo: string;
  titulo: string;
  /** Lo gastado del fondo fijo en esta incidencia: se propone al descontarla al contratista (RN-31). */
  gastado: string;
  /** Lo que aún no se descuenta con la rendición (plan 23, RN-23): es lo que se propone al descontar la incidencia. */
  por_descontar: string;
}

export interface FondoFijoObraDto {
  id_centro_costo: number;
  centro_costo: string;
  estado_obra: string | null;
  en_ejecucion: boolean;
  centro_cerrado: boolean;
  residente: PersonaDto | null;
  jefe_proyecto: PersonaDto | null;
  parametros: { monto: string; tope: string };
  /** El fondo abierto de la obra. */
  fondo: FondoDto | null;
  cerrados: FondoDto[];
  semana_pendiente: SemanaPendiente | null;
  incidencias: IncidenciaFondoDto[];
}

interface Obra {
  centro_costo: string;
  estado: string | null;
  id_empresa: number | null;
  empresa: string | null;
  estado_obra: string | null;
  id_residente: number | null;
  residente: string | null;
  id_jefe: number | null;
  jefe: string | null;
}

const m2 = (n: number): string => r2(n).toFixed(2);

/** El fondo fijo visto desde su obra (plan 19, AJ-4): constituirlo, cambiar el tope y devolver el saldo para cerrarlo. */
@Injectable()
export class FondoFijoHandler {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly sql: AlmacenSql,
    private readonly fondos: FondosHandler,
  ) {}

  async resumen(idCentroCosto: number, user?: AuthUser): Promise<FondoFijoObraDto> {
    const q = sqlTag(this.sql);
    const obra = await this.obra(idCentroCosto);
    const todos = await this.fondos.deObra(idCentroCosto, user);
    const fondo = todos.find((f) => f.estado === 'ABIERTO') ?? null;

    let pendiente: SemanaPendiente | null = null;
    if (fondo) {
      const gastos = await q.rows<{ fecha: string; monto: string }>({ fecha: T, monto: T })`
        SELECT fecha::text AS fecha, monto::text AS monto FROM caja_gasto WHERE id_fondo = ${fondo.id}::int AND id_rendicion IS NULL AND NOT repuesto`;
      pendiente = rendicionSemanalPendiente(gastos.map((g) => ({ fecha: g.fecha, monto: Number(g.monto) })), hoyLima());
    }

    const incidencias = await q.rows<IncidenciaFondoDto>({ id: I, codigo: T, titulo: T, gastado: T, por_descontar: T })`
      SELECT i.id, i.codigo_incidencia::text AS codigo, i.titulo::text AS titulo,
             COALESCE((SELECT SUM(g.monto) FROM caja_gasto g JOIN caja_fondo f ON f.id = g.id_fondo
                        WHERE g.id_obra_incidencia = i.id AND f.tipo::text = 'FONDO_FIJO'), 0)::text AS gastado,
             COALESCE((SELECT SUM(rp.monto) FROM caja_gasto_reparto rp JOIN caja_gasto g ON g.id = rp.id_gasto JOIN caja_fondo f ON f.id = g.id_fondo
                        WHERE g.id_obra_incidencia = i.id AND f.tipo::text = 'FONDO_FIJO'
                          AND (rp.porcentaje_deducible = 0
                               OR (EXISTS (SELECT 1 FROM deductivo_proveedor d WHERE d.id_caja_gasto_reparto = rp.id)
                                   AND NOT EXISTS (SELECT 1 FROM deductivo_proveedor d WHERE d.id_caja_gasto_reparto = rp.id AND d.estado::text <> 'ANULADO')))), 0)::text AS por_descontar
        FROM obra_incidencias_rfi i WHERE i.id_centro_costo = ${idCentroCosto}::int ORDER BY i.id DESC`;

    return {
      id_centro_costo: idCentroCosto,
      centro_costo: obra.centro_costo,
      estado_obra: obra.estado_obra,
      en_ejecucion: obra.estado_obra === 'EN_EJECUCION',
      centro_cerrado: obra.estado === 'CERRADO',
      residente: obra.id_residente ? { id: obra.id_residente, nombre: obra.residente ?? '' } : null,
      jefe_proyecto: obra.id_jefe ? { id: obra.id_jefe, nombre: obra.jefe ?? '' } : null,
      parametros: { monto: m2(await this.parametro('FONDO_FIJO_MONTO', 300)), tope: m2(await this.parametro('FONDO_FIJO_TOPE_GASTO', 100)) },
      fondo,
      cerrados: todos.filter((f) => f.estado === 'CERRADO'),
      semana_pendiente: pendiente,
      incidencias: incidencias.map((i) => ({ ...i, gastado: m2(Number(i.gastado)), por_descontar: m2(Number(i.por_descontar)) })),
    };
  }

  async constituir(idCentroCosto: number, dto: ConstituirFondoFijoDto, user?: AuthUser): Promise<FondoFijoObraDto> {
    const quien = user?.usuario ?? 'SISTEMA';
    if (dto.fecha > hoyLima()) throw new BadRequestException('La fecha de entrega no puede ser futura');
    const montoDefecto = await this.parametro('FONDO_FIJO_MONTO', 300);
    const topeDefecto = await this.parametro('FONDO_FIJO_TOPE_GASTO', 100);
    const monto = dto.monto ?? montoDefecto;
    const tope = dto.tope_gasto ?? Math.min(topeDefecto, monto);
    if (r2(monto) !== r2(montoDefecto) && !dto.motivo_monto?.trim()) {
      throw new ConflictException(`El monto del fondo fijo es S/ ${m2(montoDefecto)}: explique por qué se entrega otro.`);
    }
    if (tope > monto) throw new ConflictException('El tope por gasto no puede ser mayor que el monto del fondo.');

    await this.db.transaction(async (tx) => {
      const q = sqlTag(this.sql);
      // La fila del centro de costos se bloquea: dos constituciones a la vez no crean dos fondos abiertos.
      await q.run(tx)`SELECT id FROM "CentroCostos" WHERE id = ${idCentroCosto}::int FOR UPDATE`;
      const obra = await this.obra(idCentroCosto, tx);
      const problema = errorConstitucion(obra.estado_obra, dto.emergencia_motivo, obra.estado === 'CERRADO');
      if (problema) throw new ConflictException(problema);
      const idTrabajador = dto.id_trabajador ?? obra.id_residente;
      if (!idTrabajador) throw new BadRequestException('La ficha de la obra no tiene residente: elija quién queda a cargo del fondo');
      const [u] = await q.rows<{ id: number }>({ id: I }, tx)`
        SELECT id FROM anexos WHERE id = ${idTrabajador}::int AND "tipoAnexo"::text = 'Trabajador' AND estado`;
      if (!u) throw new BadRequestException('El responsable no es un trabajador activo');
      const [abierto] = await q.rows<{ id: number }>({ id: I }, tx)`
        SELECT id FROM caja_fondo WHERE id_centro_costo = ${idCentroCosto}::int AND tipo::text = 'FONDO_FIJO' AND estado::text = 'ABIERTO'`;
      if (abierto) throw new ConflictException('La obra ya tiene un fondo fijo abierto.');

      const emergencia = obra.estado_obra === 'EN_EJECUCION' ? '' : (dto.emergencia_motivo?.trim() ?? '');
      const [fila] = await q.rows<{ id: number }>({ id: I }, tx)`
        INSERT INTO caja_fondo (id_trabajador, empresa, id_empresa, tipo, id_centro_costo, tope_gasto, emergencia_motivo, monto_entregado, fecha, registrado_por)
        VALUES (${idTrabajador}::int, ${obra.empresa ?? ''}::text, NULLIF(${obra.id_empresa ?? 0}::int, 0), 'FONDO_FIJO', ${idCentroCosto}::int,
                ${String(tope)}::numeric, NULLIF(${emergencia}::text, ''), ${String(monto)}::numeric, ${dto.fecha}::date, ${quien}::text)
        RETURNING id`;
      if (r2(monto) !== r2(montoDefecto)) {
        await q.run(tx)`
          INSERT INTO caja_fondo_ajuste (id_fondo, concepto, monto_anterior, monto_nuevo, motivo, registrado_por)
          VALUES (${fila.id}::int, 'MONTO', ${String(montoDefecto)}::numeric, ${String(monto)}::numeric, ${(dto.motivo_monto ?? '').trim()}::text, ${quien}::text)`;
      }
    });
    return this.resumen(idCentroCosto, user);
  }

  async cambiarTope(idCentroCosto: number, dto: CambiarTopeDto, user?: AuthUser): Promise<FondoFijoObraDto> {
    const quien = user?.usuario ?? 'SISTEMA';
    await this.db.transaction(async (tx) => {
      const q = sqlTag(this.sql);
      const f = await this.bloquearAbierto(idCentroCosto, tx);
      if (r2(dto.tope_gasto) === r2(f.tope)) throw new ConflictException('El tope nuevo es igual al actual.');
      if (dto.tope_gasto > f.entregado) throw new ConflictException('El tope por gasto no puede ser mayor que el monto del fondo.');
      await q.run(tx)`
        INSERT INTO caja_fondo_ajuste (id_fondo, concepto, monto_anterior, monto_nuevo, motivo, registrado_por)
        VALUES (${f.id}::int, 'TOPE', ${String(f.tope)}::numeric, ${String(dto.tope_gasto)}::numeric, ${dto.motivo.trim()}::text, ${quien}::text)`;
      await q.run(tx)`UPDATE caja_fondo SET tope_gasto = ${String(dto.tope_gasto)}::numeric WHERE id = ${f.id}::int`;
    });
    return this.resumen(idCentroCosto, user);
  }

  /** Registra la devolución del saldo y cierra el fondo: solo cuando todo está rendido y repuesto. */
  async cerrar(idCentroCosto: number, dto: CerrarFondoFijoDto, user?: AuthUser): Promise<FondoFijoObraDto> {
    const quien = user?.usuario ?? 'SISTEMA';
    if (dto.fecha > hoyLima()) throw new BadRequestException('La fecha de la devolución no puede ser futura');
    // Lo que Tesorería ya pagó queda repuesto antes de calcular el saldo.
    await this.fondos.listar();
    await this.db.transaction(async (tx) => {
      const q = sqlTag(this.sql);
      const f = await this.bloquearAbierto(idCentroCosto, tx);
      const [r] = await q.rows<{ n: number }>({ n: I }, tx)`
        SELECT COUNT(*)::int AS n FROM caja_rendicion WHERE id_fondo = ${f.id}::int AND estado::text IN ('BORRADOR', 'EN_REVISION', 'OBSERVADA', 'APROBADA')`;
      const saldo = saldoDelFondo(f.entregado, f.gastado);
      const problema = errorDevolucion({ estado: 'ABIERTO', saldo, gastadoSinReponer: f.gastado, rendicionesSinTerminar: r.n }, dto.monto);
      if (problema) throw new ConflictException(problema);
      await q.run(tx)`
        INSERT INTO caja_fondo_devolucion (id_fondo, fecha, monto, nro_operacion, registrado_por)
        VALUES (${f.id}::int, ${dto.fecha}::date, ${String(dto.monto)}::numeric, ${dto.nro_operacion.trim()}::text, ${quien}::text)`;
      await q.run(tx)`UPDATE caja_fondo SET estado = 'CERRADO' WHERE id = ${f.id}::int`;
    });
    return this.resumen(idCentroCosto, user);
  }

  private async bloquearAbierto(idCentroCosto: number, tx: Tx): Promise<{ id: number; tope: number; entregado: number; gastado: number }> {
    const [f] = await sqlTag(this.sql).rows<{ id: number; tope: string | null; entregado: string; gastado: string }>({ id: I, tope: TN, entregado: T, gastado: T }, tx)`
      SELECT f.id, f.tope_gasto::text AS tope, f.monto_entregado::text AS entregado,
             COALESCE((SELECT SUM(g.monto) FROM caja_gasto g WHERE g.id_fondo = f.id AND NOT g.repuesto), 0)::text AS gastado
        FROM caja_fondo f
       WHERE f.id_centro_costo = ${idCentroCosto}::int AND f.tipo::text = 'FONDO_FIJO' AND f.estado::text = 'ABIERTO' FOR UPDATE OF f`;
    if (!f) throw new NotFoundException('La obra no tiene un fondo fijo abierto');
    return { id: f.id, tope: Number(f.tope ?? 0), entregado: Number(f.entregado), gastado: Number(f.gastado) };
  }

  private async obra(idCentroCosto: number, tx?: Tx): Promise<Obra> {
    const [o] = await sqlTag(this.sql).rows<Obra>(
      { centro_costo: T, estado: TN, id_empresa: IN, empresa: TN, estado_obra: TN, id_residente: IN, residente: TN, id_jefe: IN, jefe: TN },
      tx,
    )`
      SELECT COALESCE(c.centro_costo, 'Obra ' || c.id::text)::text AS centro_costo, c.estado::text AS estado, c.id_empresa, e.razon_social::text AS empresa,
             g.estado_obra::text AS estado_obra, g.id_residente, r."Anexo"::text AS residente, g.id_jefe_proyecto AS id_jefe, j."Anexo"::text AS jefe
        FROM "CentroCostos" c
             LEFT JOIN empresas e ON e.id_empresa = c.id_empresa
             LEFT JOIN obra_datos_generales g ON g.id_centro_costo = c.id
             LEFT JOIN anexos r ON r.id = g.id_residente
             LEFT JOIN anexos j ON j.id = g.id_jefe_proyecto
       WHERE c.id = ${idCentroCosto}::int`;
    if (!o) throw new NotFoundException(`El centro de costos ${idCentroCosto} no existe`);
    return o;
  }

  private async parametro(clave: string, defecto: number): Promise<number> {
    const [p] = await sqlTag(this.sql).rows<{ valor: string }>({ valor: T })`SELECT valor::text AS valor FROM caja_parametro WHERE clave = ${clave}::text`;
    const n = Number(p?.valor);
    return n > 0 ? n : defecto;
  }
}
