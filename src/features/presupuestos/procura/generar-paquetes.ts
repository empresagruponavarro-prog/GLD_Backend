import { AlmacenSql, I, IN, T, TN, sqlTag, type Tx } from '../../almacen/shared/almacen-sql.js';
import { csv } from '../../almacen/shared/oc-saldos.js';
import { planGenerar, type PaqueteExistente } from './shared/paquetes.js';

/**
 * Escrituras de paquetes que comparten Procura, la aprobación y la edición del presupuesto (plan 13). Todas corren dentro de la
 * transacción de quien las llama, con el presupuesto ya bloqueado.
 */

export interface ResultadoGenerar {
  creados: number;
  /** Ítems que quedaron en un paquete (nuevo o existente). */
  items_asignados: number;
}

export interface PaqueteInsertar {
  idPresupuesto: number;
  codigo: string;
  nombre: string;
  idCategoria: number | null;
  orden: number;
  usuario: string;
  modalidad?: string;
  idArea?: number | null;
  observacion?: string | null;
}

export async function insertarPaquete(sql: AlmacenSql, tx: Tx, p: PaqueteInsertar): Promise<number> {
  const q = sqlTag(sql);
  const [fila] = await q.rows<{ id: number }>({ id: I }, tx)`
    INSERT INTO ppto_paquete (id_presupuesto, codigo, nombre, id_categoria, modalidad, id_area, observacion, orden, creado_por)
    VALUES (${p.idPresupuesto}::int, ${p.codigo}::text, ${p.nombre}::text, NULLIF(${p.idCategoria ?? 0}::int, 0),
            ${p.modalidad ?? 'COTIZA'}::text, NULLIF(${p.idArea ?? 0}::int, 0), NULLIF(${p.observacion ?? ''}::text, ''),
            ${p.orden}::int, ${p.usuario}::text)
    RETURNING id`;
  return fila.id;
}

/** Mueve los ítems a un paquete (`idPaquete = null`: a «Sin paquete»). */
export async function asignarItems(sql: AlmacenSql, tx: Tx, idPaquete: number | null, ids: readonly number[]): Promise<void> {
  if (ids.length === 0) return;
  const q = sqlTag(sql);
  await q.run(tx)`
    UPDATE "ppto_DetalleItems" SET id_paquete = NULLIF(${idPaquete ?? 0}::int, 0)
     WHERE id = ANY(string_to_array(${csv([...ids])}::text, ',')::int[])`;
}

export async function paquetesExistentes(sql: AlmacenSql, idPresupuesto: number, tx?: Tx): Promise<PaqueteExistente[]> {
  const q = sqlTag(sql);
  return q.rows<PaqueteExistente>({ id: I, codigo: T, nombre: T, idCategoria: IN, orden: I, conCotizaciones: { codecId: 'pg/bool@1', nullable: false } }, tx)`
    SELECT pq.id, pq.codigo::text AS codigo, pq.nombre::text AS nombre, pq.id_categoria AS "idCategoria", pq.orden,
           EXISTS (SELECT 1 FROM ppto_cotizacion c WHERE c.id_paquete = pq.id) AS "conCotizaciones"
      FROM ppto_paquete pq WHERE pq.id_presupuesto = ${idPresupuesto}::int ORDER BY pq.orden, pq.codigo`;
}

/**
 * «Generar paquetes desde categorías» (RN-05): reparte los ítems sin paquete. Idempotente. La usan la pantalla de Procura y la
 * aprobación del presupuesto, que así no deja ningún ítem sin dueño (cierra la ventana de doble compra con «Generar FURs»).
 */
export async function generarPaquetes(
  sql: AlmacenSql,
  tx: Tx,
  ppto: { id: number; codigo: string },
  usuario: string,
): Promise<ResultadoGenerar> {
  const q = sqlTag(sql);
  const items = await q.rows<{ id: number; idCategoria: number; cantidad: string; idPaquete: number | null }>(
    { id: I, idCategoria: I, cantidad: T, idPaquete: IN },
    tx,
  )`
    SELECT i.id, pr.id_categoria AS "idCategoria", COALESCE(i."Cantidad", 0)::text AS cantidad, i.id_paquete AS "idPaquete"
      FROM "ppto_DetalleItems" i JOIN producto pr ON pr.id = i.id_producto
     WHERE i."IdPresupuesto" = ${ppto.codigo}::text
     ORDER BY i.id`;
  const idsCategoria = [...new Set(items.map((i) => i.idCategoria))];
  if (idsCategoria.length === 0) return { creados: 0, items_asignados: 0 };
  const categorias = await q.rows<{ id: number; codigo: string; descripcion: string | null }>({ id: I, codigo: T, descripcion: TN }, tx)`
    SELECT id, codigo::text AS codigo, descripcion::text AS descripcion FROM categoria
     WHERE id = ANY(string_to_array(${csv(idsCategoria)}::text, ',')::int[])`;

  const plan = planGenerar(
    items.map((i) => ({ ...i, cantidad: Number(i.cantidad) })),
    categorias,
    await paquetesExistentes(sql, ppto.id, tx),
  );
  let asignados = 0;
  for (const nuevo of plan.nuevos) {
    const id = await insertarPaquete(sql, tx, { ...nuevo, idPresupuesto: ppto.id, usuario });
    await asignarItems(sql, tx, id, nuevo.idsItem);
    asignados += nuevo.idsItem.length;
  }
  for (const a of plan.asignaciones) {
    await asignarItems(sql, tx, a.idPaquete, a.idsItem);
    asignados += a.idsItem.length;
  }
  return { creados: plan.nuevos.length, items_asignados: asignados };
}

/**
 * Un ítem recién creado en un presupuesto que ya tiene paquetes (una versión en edición) toma el que nació de su categoría, si hay
 * exactamente uno; si no, queda «Sin paquete» (D-16). Solo toca los ítems indicados.
 */
export async function asignarItemsNuevos(sql: AlmacenSql, tx: Tx, codigoPpto: string, ids: readonly number[]): Promise<void> {
  if (ids.length === 0) return;
  const q = sqlTag(sql);
  await q.run(tx)`
    UPDATE "ppto_DetalleItems" i SET id_paquete = x.id_paquete
      FROM producto pr,
           (SELECT pq.id_categoria, min(pq.id) AS id_paquete
              FROM ppto_paquete pq JOIN "ppto_Principal" p ON p.id = pq.id_presupuesto
             WHERE p."IdPresupuesto" = ${codigoPpto}::text AND pq.id_categoria IS NOT NULL
             GROUP BY pq.id_categoria HAVING count(*) = 1) x
     WHERE i.id = ANY(string_to_array(${csv([...ids])}::text, ',')::int[]) AND i.id_paquete IS NULL
       AND pr.id = i.id_producto AND x.id_categoria = pr.id_categoria`;
}

/** Copia los paquetes de un presupuesto a su nueva versión (RN-22), con su modalidad y sus firmas. Devuelve origen → copia. */
export async function copiarPaquetes(sql: AlmacenSql, tx: Tx, idOrigen: number, idNuevo: number, usuario: string): Promise<Map<number, number>> {
  const q = sqlTag(sql);
  const copias = new Map<number, number>();
  for (const origen of await paquetesExistentes(sql, idOrigen, tx)) {
    const [copia] = await q.rows<{ id: number }>({ id: I }, tx)`
      INSERT INTO ppto_paquete (id_presupuesto, codigo, nombre, id_categoria, modalidad, pago_simple, id_area, observacion, orden, id_paquete_origen,
                                creado_por, observado_por, observado_en, motivo_observacion, confirmado_por, confirmado_en)
      SELECT ${idNuevo}::int, codigo, nombre, id_categoria, modalidad, pago_simple, id_area, observacion, orden, id, ${usuario}::text,
             observado_por, observado_en, motivo_observacion, confirmado_por, confirmado_en
        FROM ppto_paquete WHERE id = ${origen.id}::int
      RETURNING id`;
    copias.set(origen.id, copia.id);
  }
  return copias;
}

/** Las propuestas pendientes pasan a la copia, apuntando a la cotización copiada. */
export async function copiarPropuestas(
  sql: AlmacenSql,
  tx: Tx,
  paquetes: ReadonlyMap<number, number>,
  cotizaciones: ReadonlyMap<number, number>,
): Promise<void> {
  const q = sqlTag(sql);
  for (const [origen, copia] of paquetes) {
    const [p] = await q.rows<{ propuesta: number | null }>({ propuesta: IN }, tx)`
      SELECT id_cotizacion_propuesta AS propuesta FROM ppto_paquete WHERE id = ${origen}::int`;
    const nueva = p?.propuesta == null ? undefined : cotizaciones.get(p.propuesta);
    if (nueva === undefined) continue;
    await q.run(tx)`
      UPDATE ppto_paquete n
         SET id_cotizacion_propuesta = ${nueva}::int, propuesto_por = o.propuesto_por, propuesto_en = o.propuesto_en,
             comentario_propuesta = o.comentario_propuesta
        FROM ppto_paquete o
       WHERE n.id = ${copia}::int AND o.id = ${origen}::int`;
  }
}
