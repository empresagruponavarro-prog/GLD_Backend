import { AlmacenSql, I, IN, T, TN, sqlTag } from '../../almacen/shared/almacen-sql.js';

/** Una obra para Gerencia: un centro de costos con algún presupuesto aprobado, con su Meta (plan 18, RN-01). */
export interface ObraFila {
  id_centro_costo: number;
  centro_costo: string;
  /** Centro de costos principal (cliente / contrato), si lo tiene. */
  principal: string | null;
  /** Estado del centro de costos tal como lo muestra el resto del sistema. */
  estado: string | null;
  fecha_inicio: string | null;
  fecha_fin_real: string | null;
  /** Tipo de obra del centro de costos (plan 19), para filtrar y agrupar. */
  id_tipo_obra: number | null;
  tipo_obra: string | null;
  /** Costo directo Meta de los presupuestos aprobados (Principal + adicionales). */
  meta: number;
  /** Comercial vigente (lo escribe Gerencia); `null` = pendiente. */
  comercial: number | null;
}

const COLUMNAS = {
  id: I,
  centro_costo: T,
  principal: TN,
  estado: TN,
  fecha_inicio: TN,
  fecha_fin_real: TN,
  id_tipo_obra: IN,
  tipo_obra: TN,
  meta: T,
  comercial: TN,
} as const;

type Fila = { id: number; centro_costo: string; principal: string | null; estado: string | null; fecha_inicio: string | null; fecha_fin_real: string | null; id_tipo_obra: number | null; tipo_obra: string | null; meta: string; comercial: string | null };

const aObra = (f: Fila): ObraFila => ({
  id_centro_costo: f.id,
  centro_costo: f.centro_costo,
  principal: f.principal,
  estado: f.estado,
  fecha_inicio: f.fecha_inicio,
  fecha_fin_real: f.fecha_fin_real,
  id_tipo_obra: f.id_tipo_obra,
  tipo_obra: f.tipo_obra,
  meta: Number(f.meta),
  comercial: f.comercial === null ? null : Number(f.comercial),
});

/** Obras de la empresa: centros de costos con algún presupuesto aprobado (aprobado, entregado o liquidado). */
export async function listarObras(sql: AlmacenSql): Promise<ObraFila[]> {
  const q = sqlTag(sql);
  const filas = await q.rows<Fila>(COLUMNAS)`
    SELECT cc.id, COALESCE(cc.centro_costo, '')::text AS centro_costo, cp.centro_costo_principal::text AS principal, cc.estado::text AS estado,
           cc.fecha_inicio::text AS fecha_inicio, cc.fecha_fin_real::text AS fecha_fin_real,
           cc.id_tipo_obra, t.nombre::text AS tipo_obra,
           COALESCE(cc.presupuesto_monto, 0)::text AS meta, gc.monto::text AS comercial
      FROM "CentroCostos" cc
      LEFT JOIN centro_costos_principal cp ON cp.id = cc.id_centro_costos_principal
      LEFT JOIN tipo_obra t ON t.id = cc.id_tipo_obra
      LEFT JOIN gerencia_comercial gc ON gc.id_centro_costo = cc.id AND gc.vigente IS TRUE
     WHERE EXISTS (SELECT 1 FROM "ppto_Principal" p WHERE p.id_centro_costo = cc.id AND p.estado_ppto::text IN ('APROBADO', 'ENTREGADO', 'LIQUIDADO'))
     ORDER BY cc.centro_costo, cc.id`;
  return filas.map(aObra);
}

/** Una obra por su id; `null` si no existe o no tiene presupuesto aprobado. */
export async function buscarObra(sql: AlmacenSql, idCentroCosto: number): Promise<ObraFila | null> {
  return (await listarObras(sql)).find((o) => o.id_centro_costo === idCentroCosto) ?? null;
}

export interface ComercialHistorial {
  id: number;
  monto: number;
  referencia: string | null;
  motivo: string | null;
  por: string | null;
  en: string;
  vigente: boolean;
}

export async function historialComercial(sql: AlmacenSql, idCentroCosto: number): Promise<ComercialHistorial[]> {
  const q = sqlTag(sql);
  const filas = await q.rows<{ id: number; monto: string; referencia: string | null; motivo: string | null; por: string | null; en: string; vigente: number | null }>({
    id: I,
    monto: T,
    referencia: TN,
    motivo: TN,
    por: TN,
    en: T,
    vigente: IN,
  })`
    SELECT id, monto::text AS monto, referencia::text AS referencia, motivo::text AS motivo, por::text AS por, en::text AS en,
           CASE WHEN vigente IS TRUE THEN 1 ELSE NULL END AS vigente
      FROM gerencia_comercial
     WHERE id_centro_costo = ${idCentroCosto}::int
     ORDER BY id DESC`;
  return filas.map((f) => ({ id: f.id, monto: Number(f.monto), referencia: f.referencia, motivo: f.motivo, por: f.por, en: f.en, vigente: f.vigente !== null }));
}

/** Una obra tal como entra al reparto de un mes (plan 18, RN-07 a RN-09). */
export interface ObraParaReparto {
  idCentroCosto: number;
  centroCosto: string;
  meta: number;
  inicio: string | null;
  finReal: string | null;
  enEjecucion: boolean;
  /** Anexos del jefe de proyectos, el coordinador y el residente de la ficha. */
  personas: number[];
  /** `fecha_liquidacion` del centro de costos: la obra ya está liquidada. */
  liquidada: boolean;
}

/** Obras con presupuesto aprobado que no son de gasto común, con lo que hace falta para pesarlas. */
export async function listarObrasParaReparto(sql: AlmacenSql): Promise<ObraParaReparto[]> {
  const q = sqlTag(sql);
  const filas = await q.rows<{
    id: number;
    centro_costo: string;
    meta: string;
    inicio: string | null;
    fin: string | null;
    estado_obra: string | null;
    estado: string | null;
    jefe: number | null;
    coordinador: number | null;
    residente: number | null;
    liquidada: string | null;
  }>({ id: I, centro_costo: T, meta: T, inicio: TN, fin: TN, estado_obra: TN, estado: TN, jefe: IN, coordinador: IN, residente: IN, liquidada: TN })`
    SELECT cc.id, COALESCE(cc.centro_costo, '')::text AS centro_costo, COALESCE(cc.presupuesto_monto, 0)::text AS meta,
           cc.fecha_inicio::text AS inicio, cc.fecha_fin_real::text AS fin, o.estado_obra::text AS estado_obra, cc.estado::text AS estado,
           o.id_jefe_proyecto AS jefe, o.id_coordinador AS coordinador, o.id_residente AS residente, cc.fecha_liquidacion::text AS liquidada
      FROM "CentroCostos" cc
      LEFT JOIN obra_datos_generales o ON o.id_centro_costo = cc.id
     WHERE EXISTS (SELECT 1 FROM "ppto_Principal" p WHERE p.id_centro_costo = cc.id AND p.estado_ppto::text IN ('APROBADO', 'ENTREGADO', 'LIQUIDADO'))
       AND NOT EXISTS (SELECT 1 FROM gerencia_cc_comun g WHERE g.id_centro_costo = cc.id)
     ORDER BY cc.id`;
  return filas.map((f) => ({
    idCentroCosto: f.id,
    centroCosto: f.centro_costo,
    meta: Number(f.meta),
    inicio: f.inicio,
    finReal: f.fin,
    // Sin estado en la ficha se mira el del centro de costos («EN EJECUCION»).
    enEjecucion: f.estado_obra !== null ? f.estado_obra === 'EN_EJECUCION' : (f.estado ?? '').toUpperCase().includes('EJECUCI'),
    personas: [f.jefe, f.coordinador, f.residente].filter((x): x is number => x !== null),
    liquidada: f.liquidada !== null,
  }));
}
