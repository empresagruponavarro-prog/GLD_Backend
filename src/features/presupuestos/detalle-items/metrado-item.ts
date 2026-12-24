import { BadRequestException } from '@nestjs/common';
import { type AlmacenSql, B, I, sqlTag, T, TN, type Tx } from '../../almacen/shared/almacen-sql.js';
import {
  calcularMetrado,
  FACTOR_NEUTRO,
  normalizarLinea,
  type ClaseLineaMetrado,
  type ResultadoMetrado,
  type TipoCalculoMetrado,
} from '../shared/metrado.js';
import type { MetradoItemDto, MetradoResponseDto } from './metrado.dto.js';

/** Lectura y escritura de las hojas de metrados (plan 21). Funciones libres: escriben dentro de la transacción de quien las llama. */

/** Total de la hoja, que es la `Cantidad` del ítem. 400 si un grupo no tiene título o los descuentos superan a lo medido (RN-08). */
export function cantidadDeMetrado(hoja: MetradoItemDto): number {
  if (hoja.lineas.some((l) => l.clase === 'GRUPO' && !l.descripcion?.trim())) {
    throw new BadRequestException({ codigo: 'GRUPO_SIN_TITULO', message: 'Escriba el título de cada grupo del metrado' });
  }
  let r: ResultadoMetrado;
  try {
    r = calcularMetrado(hoja);
  } catch (e) {
    // Más decimales de los admitidos en una medida (4) o en el factor (2).
    if (e instanceof RangeError) throw new BadRequestException({ codigo: 'MEDIDA_INVALIDA', message: e.message });
    throw e;
  }
  if (r.negativo) {
    throw new BadRequestException({ codigo: 'METRADO_NEGATIVO', message: 'Los descuentos del metrado superan a lo medido: el total no puede ser negativo' });
  }
  return r.total;
}

/** Ítems de la lista que tienen hoja de metrados. */
export async function itemsConMetrado(sql: AlmacenSql, ids: readonly number[], tx?: Tx): Promise<Set<number>> {
  if (ids.length === 0) return new Set();
  const filas = await sqlTag(sql).rows<{ id_item: number }>({ id_item: I }, tx)`
    SELECT id_item FROM ppto_item_metrado WHERE id_item = ANY(string_to_array(${ids.join(',')}::text, ',')::int[])`;
  return new Set(filas.map((f) => f.id_item));
}

export async function quitarMetrado(sql: AlmacenSql, tx: Tx, idItem: number): Promise<void> {
  await sqlTag(sql).run(tx)`DELETE FROM ppto_item_metrado WHERE id_item = ${idItem}::int`;
}

/** Reemplaza la hoja completa de un ítem. */
export async function guardarMetrado(sql: AlmacenSql, tx: Tx, idItem: number, hoja: MetradoItemDto, usuario: string): Promise<void> {
  const q = sqlTag(sql);
  await quitarMetrado(sql, tx, idItem);
  const [{ id }] = await q.rows<{ id: number }>({ id: I }, tx)`
    INSERT INTO ppto_item_metrado (id_item, tipo_calculo, factor_nombre, factor_porcentaje, usuario)
    VALUES (${idItem}::int, ${hoja.tipo_calculo}::text, NULLIF(${hoja.factor_nombre?.trim() ?? ''}::text, ''),
            ${String(hoja.factor_porcentaje ?? FACTOR_NEUTRO)}::numeric, ${usuario}::text)
    RETURNING id`;
  if (hoja.lineas.length === 0) return;
  const lineas = JSON.stringify(hoja.lineas.map((l, orden) => ({ orden, ...normalizarLinea(hoja.tipo_calculo, l) })));
  await q.run(tx)`
    INSERT INTO ppto_item_metrado_linea (id_metrado, orden, clase, descripcion, veces, largo, ancho, alto, parcial_directo, es_descuento)
    SELECT ${id}::int, x.orden, x.clase, x.descripcion, x.veces, x.largo, x.ancho, x.alto, x.parcial_directo, x.es_descuento
      FROM jsonb_to_recordset(${lineas}::text::jsonb)
        AS x(orden int, clase text, descripcion text, veces numeric, largo numeric, ancho numeric, alto numeric, parcial_directo numeric, es_descuento boolean)`;
}

/** Copia las hojas a los ítems de una versión nueva, que ya apuntan a su original con `id_item_origen` (RN-13). */
export async function copiarMetrados(sql: AlmacenSql, tx: Tx, codigoNuevo: string): Promise<number> {
  const run = sqlTag(sql).run(tx);
  const hojas = await run`
    INSERT INTO ppto_item_metrado (id_item, tipo_calculo, factor_nombre, factor_porcentaje, usuario, updated_at)
    SELECT n.id, m.tipo_calculo, m.factor_nombre, m.factor_porcentaje, m.usuario, m.updated_at
      FROM ppto_item_metrado m
      JOIN "ppto_DetalleItems" n ON n.id_item_origen = m.id_item
     WHERE n."IdPresupuesto" = ${codigoNuevo}::text`;
  if (hojas === 0) return 0;
  await run`
    INSERT INTO ppto_item_metrado_linea (id_metrado, orden, clase, descripcion, veces, largo, ancho, alto, parcial_directo, es_descuento)
    SELECT mn.id, l.orden, l.clase, l.descripcion, l.veces, l.largo, l.ancho, l.alto, l.parcial_directo, l.es_descuento
      FROM "ppto_DetalleItems" n
      JOIN ppto_item_metrado mn ON mn.id_item = n.id
      JOIN ppto_item_metrado mo ON mo.id_item = n.id_item_origen
      JOIN ppto_item_metrado_linea l ON l.id_metrado = mo.id
     WHERE n."IdPresupuesto" = ${codigoNuevo}::text
     ORDER BY mn.id, l.orden`;
  return hojas;
}

interface FilaHoja {
  id: number;
  id_item: number;
  tipo_calculo: TipoCalculoMetrado;
  factor_nombre: string | null;
  factor: string;
  usuario: string;
  updated_at: string;
}
interface FilaLinea {
  id_metrado: number;
  clase: ClaseLineaMetrado;
  descripcion: string;
  veces: string | null;
  largo: string | null;
  ancho: string | null;
  alto: string | null;
  parcial_directo: string | null;
  es_descuento: boolean;
}

/** Hoja de un ítem con sus parciales calculados; `null` si no tiene. */
export async function leerMetrado(sql: AlmacenSql, idItem: number): Promise<MetradoResponseDto | null> {
  return (await leerMetrados(sql, [idItem])).get(idItem) ?? null;
}

/** Hojas de varios ítems, por `id_item`; los que no tienen hoja no aparecen. */
export async function leerMetrados(sql: AlmacenSql, idsItem: readonly number[]): Promise<Map<number, MetradoResponseDto>> {
  if (idsItem.length === 0) return new Map();
  const q = sqlTag(sql);
  const hojas = await q.rows<FilaHoja>({ id: I, id_item: I, tipo_calculo: T, factor_nombre: TN, factor: T, usuario: T, updated_at: T })`
    SELECT id, id_item, tipo_calculo, factor_nombre::text AS factor_nombre, factor_porcentaje::text AS factor, usuario::text AS usuario,
           to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS updated_at
      FROM ppto_item_metrado WHERE id_item = ANY(string_to_array(${idsItem.join(',')}::text, ',')::int[])`;
  if (hojas.length === 0) return new Map();
  const filas = await q.rows<FilaLinea>({ id_metrado: I, clase: T, descripcion: T, veces: TN, largo: TN, ancho: TN, alto: TN, parcial_directo: TN, es_descuento: B })`
    SELECT id_metrado, clase, descripcion::text AS descripcion, veces::text AS veces, largo::text AS largo, ancho::text AS ancho, alto::text AS alto,
           parcial_directo::text AS parcial_directo, es_descuento
      FROM ppto_item_metrado_linea WHERE id_metrado = ANY(string_to_array(${hojas.map((h) => h.id).join(',')}::text, ',')::int[])
     ORDER BY id_metrado, orden, id`;
  const lineasDe = new Map<number, FilaLinea[]>(hojas.map((h) => [h.id, []]));
  for (const f of filas) lineasDe.get(f.id_metrado)?.push(f);
  return new Map(hojas.map((h) => [h.id_item, armarHoja(h, lineasDe.get(h.id) ?? [])]));
}

function armarHoja(hoja: FilaHoja, lineas: readonly FilaLinea[]): MetradoResponseDto {
  const r = calcularMetrado({ tipo_calculo: hoja.tipo_calculo, factor_porcentaje: hoja.factor, lineas });
  const numero = (v: string | null) => (v === null ? null : Number(v));
  return {
    tipo_calculo: hoja.tipo_calculo,
    factor_nombre: hoja.factor_nombre,
    factor_porcentaje: Number(hoja.factor),
    lineas: lineas.map((l, i) => ({
      clase: l.clase,
      descripcion: l.descripcion,
      veces: numero(l.veces),
      largo: numero(l.largo),
      ancho: numero(l.ancho),
      alto: numero(l.alto),
      parcial_directo: numero(l.parcial_directo),
      es_descuento: l.es_descuento,
      ...r.lineas[i],
    })),
    subtotal: r.subtotal,
    total: r.total,
    incompletas: r.incompletas,
    usuario: hoja.usuario,
    updated_at: hoja.updated_at,
  };
}
