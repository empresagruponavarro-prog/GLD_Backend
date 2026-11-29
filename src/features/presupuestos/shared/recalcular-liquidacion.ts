import { AlmacenSql, B, I, T, sqlTag, type Tx } from '../../almacen/shared/almacen-sql.js';
import { ESTADOS_EDITABLES, type EstadoPpto } from '../aprobacion/estados.js';
import { liquidar } from './liquidacion.js';

/**
 * Rehace la liquidación (GG, utilidad, subtotal, IGV y total) de un presupuesto sobre su costo directo Meta efectivo (plan 14, D-2),
 * dentro de la transacción de quien cambió el Meta o el Base. **Solo en estados editables**: un presupuesto aprobado, entregado,
 * liquidado o anulado conserva el total con el que se presentó (RC-05). No escribe si nada cambia. Devuelve si escribió.
 */
export async function recalcularLiquidacion(sql: AlmacenSql, tx: Tx, codigoPresupuesto: string): Promise<boolean> {
  const q = sqlTag(sql);
  const [p] = await q.rows<{
    id: number;
    estado: string;
    cd: string;
    gg_pct: string;
    gg: string;
    ut_pct: string;
    ut: string;
    viaticos: string;
    caja_chica: string;
    descuento: string;
    incluye_igv: boolean;
  }>(
    { id: I, estado: T, cd: T, gg_pct: T, gg: T, ut_pct: T, ut: T, viaticos: T, caja_chica: T, descuento: T, incluye_igv: B },
    tx,
  )`
    SELECT p.id, p.estado_ppto::text AS estado,
           COALESCE(p."CostoDirectoMeta", p."CostoDirecto", 0)::text AS cd,
           COALESCE(p."GGPorcentaje", 0)::text AS gg_pct, COALESCE(p."GastosGenerales", 0)::text AS gg,
           COALESCE(p."UtiliPorcentaje", 0)::text AS ut_pct, COALESCE(p."Utilidad", 0)::text AS ut,
           COALESCE(p."Viaticos", 0)::text AS viaticos, COALESCE(p."CajaChica", 0)::text AS caja_chica,
           COALESCE(p."DsctoComercial", 0)::text AS descuento, p."IncluyeIgv" AS incluye_igv
      FROM "ppto_Principal" p
     WHERE p."IdPresupuesto" = ${codigoPresupuesto}::text
       FOR UPDATE`;
  if (!p || !ESTADOS_EDITABLES.includes(p.estado as EstadoPpto)) return false;

  const r = liquidar({
    costoDirecto: Number(p.cd),
    ggPorcentaje: Number(p.gg_pct),
    gastosGenerales: Number(p.gg),
    utilidadPorcentaje: Number(p.ut_pct),
    utilidad: Number(p.ut),
    viaticos: Number(p.viaticos),
    cajaChica: Number(p.caja_chica),
    descuento: Number(p.descuento),
    incluyeIgv: p.incluye_igv,
  });
  const [gg, ut, sub, igv, total] = [r.gastosGenerales, r.utilidad, r.subTotal, r.igv, r.total].map((v) => v.toFixed(2));

  const filas = await q.run(tx)`
    UPDATE "ppto_Principal"
       SET "GastosGenerales" = ${gg}::numeric, "Utilidad" = ${ut}::numeric, "SubTotalSinIGV" = ${sub}::numeric,
           "IGV" = ${igv}::numeric, "Total" = ${total}::numeric
     WHERE id = ${p.id}::int
       AND ("GastosGenerales", "Utilidad", "SubTotalSinIGV", "IGV", "Total")
           IS DISTINCT FROM (${gg}::numeric, ${ut}::numeric, ${sub}::numeric, ${igv}::numeric, ${total}::numeric)`;
  return filas > 0;
}
