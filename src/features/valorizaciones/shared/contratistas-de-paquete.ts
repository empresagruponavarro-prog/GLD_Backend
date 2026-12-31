import { AlmacenSql, I, IN, T, TN, sqlTag, type Tx } from '../../almacen/shared/almacen-sql.js';
import { csv } from '../../almacen/shared/oc-saldos.js';
import { familiasDePaquetes } from '../../operaciones-obra/shared/avances-paquete.js';

/** A quién se le adjudicó un paquete y si se le puede descontar (plan 23, RN-02 a RN-04). */
export interface ContratistaDePaquete {
  id_proveedor: number;
  nombre: string;
  numero_orden: string | null;
  /** Contrato de valorización de su orden; `null` = no tiene y no se le puede descontar. */
  id_contrato: number | null;
  deducible: boolean;
  /** Por qué no se le puede descontar. */
  motivo: string | null;
}

export interface OrdenAdjudicada {
  id_paquete: number;
  id_proveedor: number;
  nombre: string;
  numero: string | null;
  clase: string | null;
  id_contrato: number | null;
}

/** Puro: primero los contratos (uno por orden) y luego los proveedores que no tienen ninguno, una sola vez cada uno. */
export function contratistasDeOrdenes(ordenes: readonly OrdenAdjudicada[]): ContratistaDePaquete[] {
  const lista: ContratistaDePaquete[] = ordenes
    .filter((o) => o.id_contrato !== null)
    .map((o) => ({ id_proveedor: o.id_proveedor, nombre: o.nombre, numero_orden: o.numero, id_contrato: o.id_contrato, deducible: true, motivo: null }));
  const vistos = new Set(lista.map((c) => c.id_proveedor));
  for (const o of ordenes) {
    if (vistos.has(o.id_proveedor)) continue;
    vistos.add(o.id_proveedor);
    lista.push({
      id_proveedor: o.id_proveedor,
      nombre: o.nombre,
      numero_orden: o.numero,
      id_contrato: null,
      deducible: false,
      motivo: o.clase === 'ORDEN_COMPRA' ? 'Su orden es de compra: no tiene valorizaciones' : 'Su orden no tiene contrato de valorización',
    });
  }
  return lista;
}

/**
 * Contratistas de cada paquete: los proveedores de las órdenes registradas que nacieron de la adjudicación (ni internas ni adicionales por
 * horas), en cualquiera de las versiones del presupuesto. Un paquete sin adjudicar devuelve una lista vacía.
 */
export async function contratistasDePaquetes(sql: AlmacenSql, ids: readonly number[], tx?: Tx): Promise<Map<number, ContratistaDePaquete[]>> {
  const resultado = new Map<number, ContratistaDePaquete[]>(ids.map((id) => [id, []]));
  const familias = await familiasDePaquetes(sql, ids, tx);
  const todos = [...new Set([...familias.values()].flat())];
  if (todos.length === 0) return resultado;
  const ordenes = await sqlTag(sql).rows<OrdenAdjudicada>({ id_paquete: I, id_proveedor: I, nombre: T, numero: TN, clase: TN, id_contrato: IN }, tx)`
    SELECT o.id_ppto_paquete AS id_paquete, a.id AS id_proveedor, COALESCE(NULLIF(a."Anexo", ''), a."NombreComercial", 'Proveedor ' || a.id::text)::text AS nombre,
           COALESCE(NULLIF(o.numero_documento, ''), NULLIF(o.numero_oc, ''))::text AS numero, o.clase_documento::text AS clase, c.id AS id_contrato
      FROM "documentosOrigen" o
      JOIN anexos a ON a.id = o.id_anexo
      JOIN requerimiento r ON r.id = o.id_requerimiento AND r.origen::text = 'PPTO_ADJUDICACION'
      LEFT JOIN contrato_valorizacion c ON c.id_documento_origen = o.id AND c.estado::text <> 'ANULADO'
     WHERE o.id_ppto_paquete = ANY(string_to_array(${csv(todos)}::text, ',')::int[])
       AND o.estado::text = 'REGISTRADO' AND NOT o.interna AND o.id_orden_base IS NULL
     ORDER BY o.id DESC`;
  for (const [id, familia] of familias) {
    const miembros = new Set(familia);
    resultado.set(id, contratistasDeOrdenes(ordenes.filter((o) => miembros.has(o.id_paquete))));
  }
  return resultado;
}
