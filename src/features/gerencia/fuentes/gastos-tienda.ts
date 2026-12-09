import { AlmacenSql, I, T, TN, sqlTag } from '../../almacen/shared/almacen-sql.js';
import { ConversorSoles } from '../../tesoreria/shared/conversor-soles.js';
import type { OrdenCompartida, Tienda } from '../shared/gastos-tienda.js';

/**
 * Lectura del informe de gastos por tienda (plan 18, F6). Todo en soles y sin IGV; el monto de una orden es su monto sin IGV (`documentosOrigen.monto`)
 * y el reparto entre centros de costos (`documento_reparto_cc`, RN-17) está en la misma base.
 */

export interface RangoFechas {
  desde?: string;
  hasta?: string;
}

const csv = (ids: readonly number[]): string => ids.join(',');

/** Nombres de las tiendas pedidas (las que no existen se descartan). */
export async function cargarTiendas(sql: AlmacenSql, ids: readonly number[]): Promise<Tienda[]> {
  if (ids.length === 0) return [];
  const filas = await sqlTag(sql).rows<{ id: number; nombre: string }>({ id: I, nombre: T })`
    SELECT cc.id, COALESCE(cc.centro_costo, '')::text AS nombre
      FROM "CentroCostos" cc
     WHERE cc.id = ANY(string_to_array(${csv(ids)}::text, ',')::int[])`;
  const porId = new Map(filas.map((f) => [f.id, f.nombre]));
  return ids.filter((id) => porId.has(id)).map((id) => ({ id_centro_costo: id, nombre: porId.get(id)! }));
}

/** Órdenes registradas repartidas entre centros de costos de las que alguna parte cae en las tiendas pedidas. */
export async function cargarOrdenesCompartidas(sql: AlmacenSql, ids: readonly number[], rango: RangoFechas, conversor: ConversorSoles): Promise<OrdenCompartida[]> {
  if (ids.length === 0) return [];
  const q = sqlTag(sql);
  const ordenes = await q.rows<{
    id: number;
    numero: string | null;
    fecha: string;
    proveedor: string | null;
    clase: string | null;
    concepto: string | null;
    monto: string;
    moneda_id: string | null;
    simbolo: string | null;
  }>({ id: I, numero: TN, fecha: T, proveedor: TN, clase: TN, concepto: TN, monto: T, moneda_id: TN, simbolo: TN })`
    SELECT o.id, COALESCE(NULLIF(o.numero_documento, ''), NULLIF(o.numero_oc, ''))::text AS numero, COALESCE(o.fecha_emision, o.fecha_creacion, now())::date::text AS fecha,
           a."Anexo"::text AS proveedor, o.clase_documento::text AS clase, NULLIF(o.comentarios, '')::text AS concepto, COALESCE(o.monto, 0)::text AS monto,
           o.moneda_id::text AS moneda_id, o.moneda_simbolo::text AS simbolo
      FROM "documentosOrigen" o
      LEFT JOIN anexos a ON a.id = o.id_anexo
     WHERE o.estado::text = 'REGISTRADO'
       AND EXISTS (SELECT 1 FROM documento_reparto_cc rp WHERE rp.id_documento_origen = o.id AND rp.id_centro_costo = ANY(string_to_array(${csv(ids)}::text, ',')::int[]))
       AND (${rango.desde ?? ''}::text = '' OR COALESCE(o.fecha_emision, o.fecha_creacion, now())::date >= NULLIF(${rango.desde ?? ''}::text, '')::date)
       AND (${rango.hasta ?? ''}::text = '' OR COALESCE(o.fecha_emision, o.fecha_creacion, now())::date <= NULLIF(${rango.hasta ?? ''}::text, '')::date)
     ORDER BY 3, 2, 1`;
  if (ordenes.length === 0) return [];
  const partes = await q.rows<{ id_doc: number; cc: number; monto: string }>({ id_doc: I, cc: I, monto: T })`
    SELECT rp.id_documento_origen AS id_doc, rp.id_centro_costo AS cc, rp.monto::text AS monto
      FROM documento_reparto_cc rp
     WHERE rp.id_documento_origen = ANY(string_to_array(${csv(ordenes.map((o) => o.id))}::text, ',')::int[])`;
  const salida: OrdenCompartida[] = [];
  for (const o of ordenes) {
    // La orden y su reparto están en la moneda de la orden: se convierten con la misma tasa, a la fecha de la orden.
    const monto = await conversor.aSoles(Number(o.monto), o.moneda_id, o.simbolo, o.fecha);
    const propias = partes.filter((p) => p.id_doc === o.id);
    const total = Number(o.monto);
    salida.push({
      id_documento: o.id,
      numero: o.numero,
      fecha: o.fecha,
      proveedor: o.proveedor,
      clase: o.clase,
      concepto: o.concepto,
      monto,
      partes: propias.map((p) => ({ id_centro_costo: p.cc, monto: total > 0 ? Math.round(monto * (Number(p.monto) / total) * 100) / 100 : 0 })),
    });
  }
  return salida;
}

/** Costo propio de cada tienda: sus órdenes registradas **sin reparto** más los documentos de su centro de costos, en soles y sin IGV. */
export async function cargarGastoPropio(sql: AlmacenSql, ids: readonly number[], rango: RangoFechas, conversor: ConversorSoles): Promise<Map<number, number>> {
  const propios = new Map<number, number>(ids.map((id) => [id, 0]));
  if (ids.length === 0) return propios;
  const filas = await sqlTag(sql).rows<{ cc: number; monto: string; moneda_id: string | null; simbolo: string | null; fecha: string }>({ cc: I, monto: T, moneda_id: TN, simbolo: TN, fecha: T })`
    SELECT o.id_centro_costo AS cc, COALESCE(o.monto, 0)::text AS monto, o.moneda_id::text AS moneda_id, o.moneda_simbolo::text AS simbolo,
           COALESCE(o.fecha_emision, o.fecha_creacion, now())::date::text AS fecha
      FROM "documentosOrigen" o
     WHERE o.id_centro_costo = ANY(string_to_array(${csv(ids)}::text, ',')::int[]) AND o.estado::text = 'REGISTRADO'
       AND NOT EXISTS (SELECT 1 FROM documento_reparto_cc rp WHERE rp.id_documento_origen = o.id)
       AND (${rango.desde ?? ''}::text = '' OR COALESCE(o.fecha_emision, o.fecha_creacion, now())::date >= NULLIF(${rango.desde ?? ''}::text, '')::date)
       AND (${rango.hasta ?? ''}::text = '' OR COALESCE(o.fecha_emision, o.fecha_creacion, now())::date <= NULLIF(${rango.hasta ?? ''}::text, '')::date)`;
  for (const f of filas) {
    const monto = await conversor.aSoles(Number(f.monto), f.moneda_id, f.simbolo, f.fecha);
    propios.set(f.cc, (propios.get(f.cc) ?? 0) + monto);
  }
  return propios;
}
