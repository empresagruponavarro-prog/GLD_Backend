import { ConflictException } from '@nestjs/common';
import { AlmacenSql, B, I, IN, T, TN, sqlTag, type Tx } from '../../almacen/shared/almacen-sql.js';
import { csv } from '../../almacen/shared/oc-saldos.js';
import { ConversorSoles } from '../../tesoreria/shared/conversor-soles.js';
import { IGV_PCT } from '../../tesoreria/shared/tributos.js';

/** Cuántas cotizaciones hacen falta cuando la oferta supera el Meta (plan 12, D-17). */
export const COTIZACIONES_MINIMAS = 3;
const EPS = 0.005;

/** Marca que queda en el comentario de la propuesta cuando se propone sin las 3 cotizaciones. */
export const MARCA_SIN_TRES = '[SIN 3 COTIZACIONES]';

export interface OpcionesSinTres {
  /** Quien propone reconoce que no hay 3 cotizaciones y lo hace igual: exige `motivo`. */
  sinTres?: boolean;
  motivo?: string | null;
}

/** Comentario de la propuesta con la marca cuando se salta la regla (una sola vez). */
export function comentarioConMarca(motivo: string | null | undefined, sinTres: boolean | undefined): string | null {
  const t = (motivo ?? '').trim();
  if (!sinTres) return t === '' ? null : t;
  return t.startsWith(MARCA_SIN_TRES) ? t : `${MARCA_SIN_TRES} ${t}`;
}

export interface OfertaAEvaluar {
  idPaquete: number;
  idCotizacion: number;
  /** Ítems del paquete que se van a adjudicar (sin orden registrada): se compara la oferta y el Meta de ellos. */
  idsItem: readonly number[];
}

/**
 * Regla de 1 o 3 cotizaciones (plan 12, R-03 y D-17; plan 13, RN-14): una cotización basta si lo que ofrece (sin IGV, en soles) no
 * supera el Meta del paquete; si lo supera, hacen falta al menos 3. Con menos, 409 `COTIZACIONES_INSUFICIENTES`, salvo `sinTres` con
 * el motivo. Si la oferta está en otra moneda y no hay tipo de cambio no se puede comparar y también pide el motivo. Registrar ofertas
 * sin proponer nunca dispara la regla. Devuelve si la regla se tuvo que saltar.
 */
export async function exigirCotizacionesSuficientes(sql: AlmacenSql, tx: Tx, oferta: OfertaAEvaluar, o: OpcionesSinTres): Promise<{ saltada: boolean }> {
  const q = sqlTag(sql);
  const [conteo] = await q.rows<{ n: number }>({ n: I }, tx)`SELECT count(*)::int AS n FROM ppto_cotizacion WHERE id_paquete = ${oferta.idPaquete}::int`;
  const n = conteo?.n ?? 0;
  if (n >= COTIZACIONES_MINIMAS) return { saltada: false };

  const [cot] = await q.rows<{ total: string; meta: string; moneda_id: string | null; simbolo: string | null; incluye: boolean; afecto: boolean; fecha: string }>(
    { total: T, meta: T, moneda_id: TN, simbolo: TN, incluye: B, afecto: B, fecha: T },
    tx,
  )`
    SELECT COALESCE(SUM(d.cantidad * d.precio_unitario) FILTER (WHERE d.cotiza), 0)::text AS total,
           COALESCE(SUM(i."CostoTotalMeta"), 0)::text AS meta,
           c.moneda_id::text AS moneda_id, c.moneda_simbolo::text AS simbolo, c.incluye_igv AS incluye, c.afecto_igv AS afecto, c.fecha::text AS fecha
      FROM ppto_cotizacion c
      JOIN ppto_cotizacion_detalle d ON d.id_cotizacion = c.id
      JOIN "ppto_DetalleItems" i ON i.id = d.id_ppto_item
     WHERE c.id = ${oferta.idCotizacion}::int AND i.id = ANY(string_to_array(${csv([...oferta.idsItem]) || '0'}::text, ',')::int[])
     GROUP BY c.id`;
  if (!cot) return { saltada: false };

  const sinIgv = cot.incluye && cot.afecto ? Number(cot.total) / (1 + IGV_PCT / 100) : Number(cot.total);
  const conv = new ConversorSoles(sql);
  const enSoles = await conv.aSoles(sinIgv, cot.moneda_id, cot.simbolo, cot.fecha);
  const comparable = conv.sinTipoCambio === 0;
  if (comparable && enSoles <= Number(cot.meta) + EPS) return { saltada: false };

  if (o.sinTres) {
    if (!(o.motivo ?? '').trim()) throw new ConflictException({ codigo: 'MOTIVO_REQUERIDO', message: 'Proponer sin las 3 cotizaciones exige el motivo' });
    return { saltada: true };
  }
  throw new ConflictException({
    codigo: 'COTIZACIONES_INSUFICIENTES',
    message: comparable
      ? `La oferta (${enSoles.toFixed(2)} sin IGV, en soles) supera el Meta del paquete (${Number(cot.meta).toFixed(2)}) y solo hay ${n} de ${COTIZACIONES_MINIMAS} cotizaciones. Registre más cotizaciones o proponga indicando el motivo (sin_tres_cotizaciones)`
      : `No se puede comparar la oferta con el Meta (falta el tipo de cambio de su moneda) y solo hay ${n} de ${COTIZACIONES_MINIMAS} cotizaciones. Registre el tipo de cambio o proponga indicando el motivo (sin_tres_cotizaciones)`,
    cotizaciones: n,
    minimas: COTIZACIONES_MINIMAS,
    meta: Number(cot.meta).toFixed(2),
    oferta_soles: comparable ? enSoles.toFixed(2) : null,
  });
}

export interface CondicionesSugeridas {
  adelanto_porcentaje: string;
  garantia_porcentaje: string;
  numero_valorizaciones: number;
  meses_garantia: number;
  /** Tipo de servicio (categoría del paquete) de donde salieron; `null` = las generales. */
  id_categoria: number | null;
}

/**
 * Condiciones que se proponen al cotizar un paquete (R-02, D-16; plan 13, RN-13): las del tipo de servicio de su categoría o, si esa
 * categoría no tiene fila, las generales. Sin ninguna fila configurada devuelve el 15 % de adelanto de uso común.
 */
export async function condicionesSugeridas(sql: AlmacenSql, idPaquete: number, tx?: Tx): Promise<CondicionesSugeridas> {
  const q = sqlTag(sql);
  const [c] = await q.rows<{ adelanto: string; garantia: string; numero: number; meses: number; id_categoria: number | null }>(
    { adelanto: T, garantia: T, numero: I, meses: I, id_categoria: IN },
    tx,
  )`
    SELECT cs.adelanto_porcentaje::text AS adelanto, cs.garantia_porcentaje::text AS garantia, cs.numero_valorizaciones AS numero, cs.meses_garantia AS meses, cs.id_categoria
      FROM condicion_servicio cs
     WHERE cs.estado AND (cs.id_categoria IS NULL OR cs.id_categoria = (SELECT pq.id_categoria FROM ppto_paquete pq WHERE pq.id = ${idPaquete}::int))
     ORDER BY (cs.id_categoria IS NULL), cs.id LIMIT 1`;
  return c
    ? { adelanto_porcentaje: c.adelanto, garantia_porcentaje: c.garantia, numero_valorizaciones: c.numero, meses_garantia: c.meses, id_categoria: c.id_categoria }
    : { adelanto_porcentaje: '15', garantia_porcentaje: '10', numero_valorizaciones: 3, meses_garantia: 3, id_categoria: null };
}
