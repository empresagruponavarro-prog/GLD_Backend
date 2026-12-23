import { AlmacenSql, B, I, IN, T, TN, sqlTag } from '../../almacen/shared/almacen-sql.js';
import { ConversorSoles } from '../../tesoreria/shared/conversor-soles.js';
import { IGV_PCT } from '../../tesoreria/shared/tributos.js';
import { esAdicional } from '../../presupuestos/aprobacion/estados.js';
import type { DescuentoEntrada, ModalidadPaquete, OrdenEntrada, PaqueteEntrada } from '../shared/resultado-operativo.js';

/**
 * Lectura de los paquetes de una obra y de lo que cuesta cada uno (plan 18, RN-12). Solo cuentan los presupuestos aprobados (aprobado,
 * entregado o liquidado). Todo en soles y sin IGV.
 */

export interface DatosOperativos {
  paquetes: PaqueteEntrada[];
  ordenes: OrdenEntrada[];
  descuentos: DescuentoEntrada[];
  /** Comentario de Gerencia por paquete (`id del paquete`). */
  notas: Map<number, { comentario: string; por: string | null; en: string }>;
  sinTipoCambio: number;
}

export async function cargarDatosOperativos(sql: AlmacenSql, idCentroCosto: number): Promise<DatosOperativos> {
  const q = sqlTag(sql);
  const conversor = new ConversorSoles(sql);

  const filasPaquete = await q.rows<{ id: number; codigo: string; nombre: string; orden: number; id_categoria: number | null; modalidad: string; tipo: string | null; concepto: string | null; meta: string }>({
    id: I,
    codigo: T,
    nombre: T,
    orden: I,
    id_categoria: IN,
    modalidad: T,
    tipo: TN,
    concepto: TN,
    meta: T,
  })`
    SELECT pq.id, pq.codigo::text AS codigo, pq.nombre::text AS nombre, pq.orden, pq.id_categoria, pq.modalidad::text AS modalidad,
           p."TipoPpto"::text AS tipo, p."Concepto"::text AS concepto,
           COALESCE((SELECT SUM(i."CostoTotalMeta") FROM "ppto_DetalleItems" i WHERE i.id_paquete = pq.id), 0)::text AS meta
      FROM ppto_paquete pq
      JOIN "ppto_Principal" p ON p.id = pq.id_presupuesto
     WHERE p.id_centro_costo = ${idCentroCosto}::int AND p.estado_ppto::text IN ('APROBADO', 'ENTREGADO', 'LIQUIDADO')
     ORDER BY pq.orden, pq.id`;
  const paquetes: PaqueteEntrada[] = filasPaquete.map((f) => ({
    id: f.id,
    codigo: f.codigo,
    nombre: f.nombre,
    orden: f.orden,
    idCategoria: f.id_categoria,
    modalidad: f.modalidad as ModalidadPaquete,
    adicional: esAdicional(f.tipo, f.concepto),
    meta: Number(f.meta),
  }));

  // Órdenes registradas con paquete. «Base» = nació de la adjudicación de Procura (FUR PPTO_ADJUDICACION) o es interna.
  const ordenesBd = await q.rows<{
    id: number;
    id_paquete: number;
    base: boolean;
    monto: string;
    moneda_id: string | null;
    simbolo: string | null;
    fecha: string;
    proveedor: string | null;
    avance: string | null;
  }>({ id: I, id_paquete: I, base: B, monto: T, moneda_id: TN, simbolo: TN, fecha: T, proveedor: TN, avance: TN })`
    SELECT o.id, o.id_ppto_paquete AS id_paquete,
           (o.interna OR EXISTS (SELECT 1 FROM requerimiento r WHERE r.id = o.id_requerimiento AND r.origen::text = 'PPTO_ADJUDICACION')) AS base,
           COALESCE(o.monto, 0)::text AS monto, o.moneda_id::text AS moneda_id, o.moneda_simbolo::text AS simbolo,
           COALESCE(o.fecha_emision, o.fecha_creacion, now())::date::text AS fecha,
           COALESCE(NULLIF(a."NombreComercial", ''), a."Anexo")::text AS proveedor,
           (SELECT v.avance_pct::text
              FROM valorizacion v JOIN contrato_valorizacion c ON c.id = v.id_contrato
             WHERE c.id_documento_origen = o.id AND v.tipo::text = 'VALORIZACION' AND v.estado::text = 'APROBADA' AND v.vigente IS TRUE
             ORDER BY v.numero DESC LIMIT 1) AS avance
      FROM "documentosOrigen" o
      LEFT JOIN anexos a ON a.id = o.id_anexo
     WHERE o.id_centro_costo = ${idCentroCosto}::int AND o.estado::text = 'REGISTRADO' AND o.id_ppto_paquete IS NOT NULL`;
  const ordenes: OrdenEntrada[] = [];
  const porOrden = new Map<number, number>();
  for (const o of ordenesBd) {
    porOrden.set(o.id, o.id_paquete);
    ordenes.push({
      idPaquete: o.id_paquete,
      base: o.base,
      monto: await conversor.aSoles(Number(o.monto), o.moneda_id, o.simbolo, o.fecha),
      proveedor: o.proveedor,
      avance: o.avance === null ? null : Number(o.avance),
    });
  }

  // Descuentos a contratistas (deductivos no anulados), sin IGV.
  const deductivos = await q.rows<{ id_documento: number; monto: string; afecto_igv: boolean; moneda_id: string | null; simbolo: string | null; fecha: string }>({
    id_documento: I,
    monto: T,
    afecto_igv: B,
    moneda_id: TN,
    simbolo: TN,
    fecha: T,
  })`
    SELECT o.id AS id_documento, d.monto::text AS monto, o.afecto_igv, o.moneda_id::text AS moneda_id, o.moneda_simbolo::text AS simbolo, d.fecha::text AS fecha
      FROM deductivo_proveedor d
      JOIN "documentosOrigen" o ON o.id = d.id_documento_origen
     WHERE o.id_centro_costo = ${idCentroCosto}::int AND o.id_ppto_paquete IS NOT NULL AND o.estado::text = 'REGISTRADO' AND d.estado::text <> 'ANULADO'`;
  const descuentos: DescuentoEntrada[] = [];
  for (const d of deductivos) {
    const idPaquete = porOrden.get(d.id_documento);
    if (idPaquete === undefined) continue;
    const bruto = Number(d.monto);
    const sinIgv = d.afecto_igv ? bruto / (1 + IGV_PCT / 100) : bruto;
    descuentos.push({ idPaquete, monto: await conversor.aSoles(sinIgv, d.moneda_id, d.simbolo, d.fecha) });
  }

  const notasBd = await q.rows<{ id_paquete: number; comentario: string; por: string | null; en: string }>({ id_paquete: I, comentario: T, por: TN, en: T })`
    SELECT id_ppto_paquete AS id_paquete, comentario, por::text AS por, en::text AS en
      FROM gerencia_paquete_nota WHERE id_centro_costo = ${idCentroCosto}::int`;
  const notas = new Map(notasBd.map((n) => [n.id_paquete, { comentario: n.comentario, por: n.por, en: n.en }]));

  return { paquetes, ordenes, descuentos, notas, sinTipoCambio: conversor.sinTipoCambio };
}

/** ¿El paquete pertenece a un presupuesto aprobado de la obra? (para validar el comentario). */
export async function paqueteDeObra(sql: AlmacenSql, idCentroCosto: number, idPaquete: number): Promise<boolean> {
  const q = sqlTag(sql);
  const [fila] = await q.rows<{ id: number }>({ id: I })`
    SELECT pq.id FROM ppto_paquete pq JOIN "ppto_Principal" p ON p.id = pq.id_presupuesto
     WHERE pq.id = ${idPaquete}::int AND p.id_centro_costo = ${idCentroCosto}::int AND p.estado_ppto::text IN ('APROBADO', 'ENTREGADO', 'LIQUIDADO')`;
  return !!fila;
}
