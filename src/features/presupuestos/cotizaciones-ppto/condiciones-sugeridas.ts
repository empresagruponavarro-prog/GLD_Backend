import { AlmacenSql, B, I, IN, T, sqlTag, type Tx } from '../../almacen/shared/almacen-sql.js';

export interface CondicionesSugeridas {
  adelanto_porcentaje: string;
  garantia_porcentaje: string;
  numero_valorizaciones: number;
  meses_garantia: number;
  /** Tipo de servicio (categoría del paquete) de donde salieron; `null` = las generales. */
  id_categoria: number | null;
}

/**
 * Paquete de pago simple (plan 16, RN-23): una sola valorización, sin retención ni meses de garantía. No se negocian: al cotizar se
 * guardan estas, llegue lo que llegue. El adelanto sí se escribe.
 */
export const CONDICIONES_PAGO_SIMPLE = { garantia_porcentaje: '0', numero_valorizaciones: 1, meses_garantia: 0 } as const;

/**
 * Plan 20 (RN-01, RN-02): el adelanto que propone un paquete de pago simple es el 100 %. Se puede bajar al cotizar; las cotizaciones que ya
 * existen conservan el que tienen.
 */
export const ADELANTO_PAGO_SIMPLE = '100';

/**
 * Condiciones que se proponen al cotizar un paquete (R-02, D-16; plan 13, RN-13): las del tipo de servicio de su categoría o, si esa
 * categoría no tiene fila, las generales. Sin ninguna fila configurada devuelve el 15 % de adelanto de uso común. En un paquete de
 * pago simple se propone el adelanto al 100 % (RN-01) y lo demás es fijo.
 */
export async function condicionesSugeridas(sql: AlmacenSql, idPaquete: number, tx?: Tx): Promise<CondicionesSugeridas> {
  const q = sqlTag(sql);
  const [paquete] = await q.rows<{ simple: boolean }>({ simple: B }, tx)`SELECT pago_simple AS simple FROM ppto_paquete WHERE id = ${idPaquete}::int`;
  const [c] = await q.rows<{ adelanto: string; garantia: string; numero: number; meses: number; id_categoria: number | null }>(
    { adelanto: T, garantia: T, numero: I, meses: I, id_categoria: IN },
    tx,
  )`
    SELECT cs.adelanto_porcentaje::text AS adelanto, cs.garantia_porcentaje::text AS garantia, cs.numero_valorizaciones AS numero, cs.meses_garantia AS meses, cs.id_categoria
      FROM condicion_servicio cs
     WHERE cs.estado AND (cs.id_categoria IS NULL OR cs.id_categoria = (SELECT pq.id_categoria FROM ppto_paquete pq WHERE pq.id = ${idPaquete}::int))
     ORDER BY (cs.id_categoria IS NULL), cs.id LIMIT 1`;
  const propuestas: CondicionesSugeridas = c
    ? { adelanto_porcentaje: c.adelanto, garantia_porcentaje: c.garantia, numero_valorizaciones: c.numero, meses_garantia: c.meses, id_categoria: c.id_categoria }
    : { adelanto_porcentaje: '15', garantia_porcentaje: '10', numero_valorizaciones: 3, meses_garantia: 3, id_categoria: null };
  return paquete?.simple ? { ...propuestas, ...CONDICIONES_PAGO_SIMPLE, adelanto_porcentaje: ADELANTO_PAGO_SIMPLE } : propuestas;
}
