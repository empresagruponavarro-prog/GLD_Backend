import { AlmacenSql, I, IN, T, TN, sqlTag } from '../../almacen/shared/almacen-sql.js';
import { ConversorSoles } from '../../tesoreria/shared/conversor-soles.js';
import { netoProveedor } from '../../tesoreria/shared/tributos.js';

/**
 * Pagos ejecutados a documentos cargados a un centro de costos de gasto común: la bolsa del mes (plan 18, RN-06). Cada pago se lleva
 * a su importe sin IGV en proporción a lo pagado del neto del documento, en soles con el tipo de cambio de venta del día del pago.
 */
export interface PagoDeLaBolsa {
  idPago: number;
  idDocumento: number;
  claseDocumento: string | null;
  idCategoria: number | null;
  /** Proveedor o beneficiario del documento. */
  idAnexo: number | null;
  idCentroCosto: number;
  fechaPago: string;
  /** ISO de cuando se registró el pago. */
  registradoEn: string;
  /** Soles, sin IGV. */
  monto: number;
}

export interface BolsaCruda {
  pagos: PagoDeLaBolsa[];
  sinTipoCambio: number;
}

/** Pagos de los CC comunes con fecha de pago desde `desde` (inclusive) hasta `hasta` (inclusive). */
export async function cargarPagosComunes(sql: AlmacenSql, desde: string, hasta: string): Promise<BolsaCruda> {
  const q = sqlTag(sql);
  const conversor = new ConversorSoles(sql);
  const filas = await q.rows<{
    id_pago: number;
    id_documento: number;
    clase: string | null;
    id_categoria: number | null;
    id_anexo: number | null;
    cc: number;
    fecha_pago: string;
    registrado_en: string;
    pagado: string;
    monto_doc: string;
    total: string;
    renta_4ta: string;
    dscto_compras: string;
    dscto_intervencion: string;
    dscto_otros: string;
    detraccion_porcentaje: string | null;
    retencion_monto: string;
    moneda_id: string | null;
    simbolo: string | null;
  }>({
    id_pago: I,
    id_documento: I,
    clase: TN,
    id_categoria: IN,
    id_anexo: IN,
    cc: I,
    fecha_pago: T,
    registrado_en: T,
    pagado: T,
    monto_doc: T,
    total: T,
    renta_4ta: T,
    dscto_compras: T,
    dscto_intervencion: T,
    dscto_otros: T,
    detraccion_porcentaje: TN,
    retencion_monto: T,
    moneda_id: TN,
    simbolo: TN,
  })`
    SELECT p.id AS id_pago, o.id AS id_documento, o.clase_documento::text AS clase, o.id_categoria, o.id_anexo, o.id_centro_costo AS cc,
           p.fecha_pago::text AS fecha_pago, p.created_at::text AS registrado_en, p.monto::text AS pagado,
           COALESCE(o.monto, 0)::text AS monto_doc, COALESCE(o.total, 0)::text AS total,
           COALESCE(o.renta_4ta, 0)::text AS renta_4ta, COALESCE(o.dscto_compras, 0)::text AS dscto_compras,
           COALESCE(o.dscto_intervencion, 0)::text AS dscto_intervencion, COALESCE(o.dscto_otros, 0)::text AS dscto_otros,
           o.detraccion_porcentaje::text AS detraccion_porcentaje, COALESCE(o.retencion_monto, 0)::text AS retencion_monto,
           o.moneda_id::text AS moneda_id, o.moneda_simbolo::text AS simbolo
      FROM pago p
      JOIN "documentosOrigen" o ON o.id = p.id_documento_origen
      JOIN gerencia_cc_comun c ON c.id_centro_costo = o.id_centro_costo
     WHERE p.estado::text <> 'ANULADO' AND o.estado::text <> 'ANULADO' AND p.concepto::text = 'PROVEEDOR'
       AND p.fecha_pago >= ${desde}::date AND p.fecha_pago <= ${hasta}::date
     ORDER BY p.id`;

  const pagos: PagoDeLaBolsa[] = [];
  for (const f of filas) {
    const neto = netoProveedor({
      total: Number(f.total),
      renta4ta: Number(f.renta_4ta),
      dsctoCompras: Number(f.dscto_compras),
      dsctoIntervencion: Number(f.dscto_intervencion),
      dsctoOtros: Number(f.dscto_otros),
      detraccionPorcentaje: f.detraccion_porcentaje === null ? null : Number(f.detraccion_porcentaje),
      retencionMonto: Number(f.retencion_monto),
    });
    const proporcion = neto > 0 ? Math.min(Number(f.pagado) / neto, 1) : 1;
    const sinIgv = await conversor.aSoles(Number(f.monto_doc) * proporcion, f.moneda_id, f.simbolo, f.fecha_pago);
    pagos.push({
      idPago: f.id_pago,
      idDocumento: f.id_documento,
      claseDocumento: f.clase,
      idCategoria: f.id_categoria,
      idAnexo: f.id_anexo,
      idCentroCosto: f.cc,
      fechaPago: f.fecha_pago,
      registradoEn: f.registrado_en,
      monto: Math.round((sinIgv + Number.EPSILON) * 100) / 100,
    });
  }
  return { pagos, sinTipoCambio: conversor.sinTipoCambio };
}
