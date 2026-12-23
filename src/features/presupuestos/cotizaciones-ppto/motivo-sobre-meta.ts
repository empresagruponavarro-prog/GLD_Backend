import { ConflictException } from '@nestjs/common';
import { AlmacenSql, B, I, T, TN, sqlTag, type Tx } from '../../almacen/shared/almacen-sql.js';
import { csv } from '../../almacen/shared/oc-saldos.js';
import { ConversorSoles } from '../../tesoreria/shared/conversor-soles.js';
import { IGV_PCT } from '../../tesoreria/shared/tributos.js';
import { comentarioDePropuesta, marcaSobreMeta, metaConIgv, motivoSinMarca, superaElMeta, totalOfertaConIgv } from './sobre-meta.js';

export interface OfertaAEvaluar {
  idPaquete: number;
  idCotizacion: number;
  /** Ítems del paquete que se van a adjudicar (sin orden registrada): se compara la oferta y el Meta de ellos. */
  idsItem: readonly number[];
}

/**
 * Aplica la regla de las ofertas sobre el Meta (`sobre-meta.ts`) al proponer un ganador y devuelve el comentario que se guarda con la
 * propuesta. Compara el total con IGV (total a pagar) de la oferta contra el Meta con IGV del paquete. Si lo supera (o no se puede
 * comparar por falta de tipo de cambio) y no hay motivo, 409 `MOTIVO_SOBRE_META`. El número de cotizaciones nunca bloquea.
 */
export async function exigirMotivoSobreMeta(sql: AlmacenSql, tx: Tx, oferta: OfertaAEvaluar, motivo: string | null | undefined): Promise<string | null> {
  const q = sqlTag(sql);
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
  if (!cot) return comentarioDePropuesta(motivo, null);

  const conIgv = totalOfertaConIgv(Number(cot.total), cot.incluye, cot.afecto, IGV_PCT);
  const conv = new ConversorSoles(sql);
  const convertido = await conv.aSoles(conIgv, cot.moneda_id, cot.simbolo, cot.fecha);
  const enSoles = conv.sinTipoCambio === 0 ? convertido : null;
  const meta = metaConIgv(Number(cot.meta), IGV_PCT);
  if (!superaElMeta(enSoles, meta)) return comentarioDePropuesta(motivo, null);

  const [conteo] = await q.rows<{ n: number }>({ n: I }, tx)`SELECT count(*)::int AS n FROM ppto_cotizacion WHERE id_paquete = ${oferta.idPaquete}::int`;
  const n = conteo?.n ?? 0;
  if (motivoSinMarca(motivo) === '') {
    throw new ConflictException({
      codigo: 'MOTIVO_SOBRE_META',
      message:
        enSoles === null
          ? 'No se puede comparar la oferta con el Meta (falta el tipo de cambio de su moneda): registre el tipo de cambio o proponga escribiendo la justificación'
          : `La oferta (${enSoles.toFixed(2)} con IGV, en soles) supera el Meta con IGV del paquete (${meta.toFixed(2)}): escriba la justificación para proponerla`,
      cotizaciones: n,
      meta: meta.toFixed(2),
      oferta_soles: enSoles === null ? null : enSoles.toFixed(2),
    });
  }
  return comentarioDePropuesta(motivo, marcaSobreMeta(n, enSoles !== null));
}
