import { AlmacenSql, B, I, IN, T, TN, sqlTag } from '../../almacen/shared/almacen-sql.js';
import { ConversorSoles } from '../../tesoreria/shared/conversor-soles.js';
import { IGV_PCT } from '../../tesoreria/shared/tributos.js';
import { csv } from '../../almacen/shared/oc-saldos.js';
import { familiasDePaquetes } from '../../operaciones-obra/shared/avances-paquete.js';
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
  // Lo cargado a mano al paquete de una versión anterior (caja chica u órdenes) cuenta en el de la vigente.
  const actualDe = new Map<number, number>();
  if (paquetes.length > 0) {
    for (const [actual, familia] of await familiasDePaquetes(sql, paquetes.map((p) => p.id))) for (const id of familia) if (!actualDe.has(id)) actualDe.set(id, actual);
    for (const p of paquetes) actualDe.set(p.id, p.id);
  }
  const ordenes: OrdenEntrada[] = [];
  const porOrden = new Map<number, number>();
  for (const o of ordenesBd) {
    porOrden.set(o.id, o.id_paquete);
    ordenes.push({
      idPaquete: o.base ? o.id_paquete : (actualDe.get(o.id_paquete) ?? o.id_paquete),
      base: o.base,
      monto: await conversor.aSoles(Number(o.monto), o.moneda_id, o.simbolo, o.fecha),
      proveedor: o.proveedor,
      avance: o.avance === null ? null : Number(o.avance),
    });
  }

  // Gastos de caja chica de rendiciones aprobadas (plan 23), en la misma proporción de la base que usa `fuentes/gastos.ts`.
  if (paquetes.length > 0) {
    const gastos = await q.rows<{ id_paquete: number; monto: string }>({ id_paquete: I, monto: T })`
      SELECT g.id_ppto_paquete AS id_paquete, SUM(round(g.total * g.hasta / g.pagado, 2) - round(g.total * (g.hasta - g.parte) / g.pagado, 2))::text AS monto
        FROM (SELECT rp.id_ppto_paquete, rp.monto AS parte, SUM(rp.monto) OVER (PARTITION BY rp.id_gasto ORDER BY rp.orden, rp.id) AS hasta,
                     x.monto AS pagado, COALESCE(x.base, x.monto) AS total
                FROM caja_gasto_reparto rp
                JOIN caja_gasto x ON x.id = rp.id_gasto
                JOIN caja_rendicion r ON r.id = x.id_rendicion AND r.estado::text IN ('APROBADA', 'PAGADA')
               WHERE EXISTS (SELECT 1 FROM caja_gasto_reparto mia WHERE mia.id_gasto = rp.id_gasto AND mia.id_centro_costo = ${idCentroCosto}::int)) g
       WHERE g.id_ppto_paquete = ANY(string_to_array(${csv([...actualDe.keys()])}::text, ',')::int[])
       GROUP BY g.id_ppto_paquete`;
    for (const g of gastos) ordenes.push({ idPaquete: actualDe.get(g.id_paquete)!, base: false, monto: Number(g.monto), proveedor: null, avance: null, gastoCaja: true });
  }

  // Descuentos a contratistas (deductivos no anulados), sin IGV. El que nace de un gasto resta del mismo paquete y por la misma base (RN-28).
  const deductivos = await q.rows<{ id_documento: number; monto: string; afecto_igv: boolean; moneda_id: string | null; simbolo: string | null; fecha: string; base: string | null; paquete_gasto: number | null }>({
    base: TN,
    paquete_gasto: IN,
    id_documento: I,
    monto: T,
    afecto_igv: B,
    moneda_id: TN,
    simbolo: TN,
    fecha: T,
  })`
    SELECT o.id AS id_documento, d.monto::text AS monto, o.afecto_igv, o.moneda_id::text AS moneda_id, o.moneda_simbolo::text AS simbolo, d.fecha::text AS fecha,
           d.monto_base::text AS base, COALESCE(rp.id_ppto_paquete, g.id_ppto_paquete) AS paquete_gasto
      FROM deductivo_proveedor d
      JOIN "documentosOrigen" o ON o.id = d.id_documento_origen
      LEFT JOIN caja_gasto_reparto rp ON rp.id = d.id_caja_gasto_reparto
      LEFT JOIN "documentosOrigen" g ON g.id = d.id_orden_gasto
     WHERE o.id_centro_costo = ${idCentroCosto}::int AND o.id_ppto_paquete IS NOT NULL AND o.estado::text = 'REGISTRADO' AND d.estado::text <> 'ANULADO'`;
  const descuentos: DescuentoEntrada[] = [];
  for (const d of deductivos) {
    const idPaquete = d.paquete_gasto === null ? porOrden.get(d.id_documento) : actualDe.get(d.paquete_gasto);
    if (idPaquete === undefined) continue;
    if (d.base !== null) {
      descuentos.push({ idPaquete, monto: Number(d.base) });
      continue;
    }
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
