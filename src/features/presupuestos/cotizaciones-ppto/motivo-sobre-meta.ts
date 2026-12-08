import { ConflictException } from '@nestjs/common';
import { AlmacenSql, B, I, T, TN, sqlTag, type Tx } from '../../almacen/shared/almacen-sql.js';
import { csv } from '../../almacen/shared/oc-saldos.js';
import { ConversorSoles } from '../../tesoreria/shared/conversor-soles.js';
import { IGV_PCT } from '../../tesoreria/shared/tributos.js';
import { comentarioDePropuesta, marcaSobreMeta, motivoSinMarca, superaElMeta } from './sobre-meta.js';

export interface OfertaAEvaluar {
  idPaquete: number;
  idCotizacion: number;
  /** Ítems del paquete que se van a adjudicar (sin orden registrada): se compara la oferta y el Meta de ellos. */
  idsItem: readonly number[];
}

/**
 * Aplica la regla de las ofertas sobre el Meta (`sobre-meta.ts`) al proponer un ganador y devuelve el comentario que se guarda con la
 * propuesta. Si la oferta supera el Meta (o no se puede comparar por falta de tipo de cambio) y no hay motivo, 409
 * `MOTIVO_SOBRE_META`. El número de cotizaciones nunca bloquea. Registrar ofertas sin proponer no dispara la regla.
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

  const sinIgv = cot.incluye && cot.afecto ? Number(cot.total) / (1 + IGV_PCT / 100) : Number(cot.total);
  const conv = new ConversorSoles(sql);
  const convertido = await conv.aSoles(sinIgv, cot.moneda_id, cot.simbolo, cot.fecha);
  const enSoles = conv.sinTipoCambio === 0 ? convertido : null;
  const meta = Number(cot.meta);
  if (!superaElMeta(enSoles, meta)) return comentarioDePropuesta(motivo, null);

  const [conteo] = await q.rows<{ n: number }>({ n: I }, tx)`SELECT count(*)::int AS n FROM ppto_cotizacion WHERE id_paquete = ${oferta.idPaquete}::int`;
  const n = conteo?.n ?? 0;
  if (motivoSinMarca(motivo) === '') {
    throw new ConflictException({
      codigo: 'MOTIVO_SOBRE_META',
      message:
        enSoles === null
          ? 'No se puede comparar la oferta con el Meta (falta el tipo de cambio de su moneda): registre el tipo de cambio o proponga escribiendo la justificación'
          : `La oferta (${enSoles.toFixed(2)} sin IGV, en soles) supera el Meta del paquete (${meta.toFixed(2)}): escriba la justificación para proponerla`,
      cotizaciones: n,
      meta: meta.toFixed(2),
      oferta_soles: enSoles === null ? null : enSoles.toFixed(2),
    });
  }
  return comentarioDePropuesta(motivo, marcaSobreMeta(n, enSoles !== null));
}
