import { Injectable, NotFoundException } from '@nestjs/common';
import { AlmacenSql, I, IN, T, TN, sqlTag } from '../../almacen/shared/almacen-sql.js';
import { esSoles } from '../../tesoreria/shared/tributos.js';
import { ordenesYaDescontadas } from '../shared/deductivo-de-origen.js';
import { redondear2 } from '../shared/cuota.js';
import { leerContrato, leerCuotas, leerDeductivos, leerDocumento, leerPagos, montosDe, type CuotaFila, type DocContrato } from '../shared/datos.js';
import { resumenMontos, type AdicionalResumen, type CuotaResumen } from '../shared/resumen-montos.js';
import { m2 } from '../shared/serializar.js';

/** Material entregado al contratista con una salida de consumo de la obra que todavía no tiene deductivo (RN-20). */
export interface PecosaPendiente {
  id_almacen_detalle: number;
  documento: string;
  fecha: string;
  producto: string | null;
  cantidad: string;
  costo_unitario: string;
  monto: string;
  /** RN-16 (plan 23): órdenes con este producto que ya se le descuentan. Solo avisa. */
  ya_descontado_en: string | null;
}

const etiquetaDe = (tipo: string, numero: number): string =>
  tipo === 'ADELANTO' ? 'Adelanto' : tipo === 'GARANTIA' ? 'Devolución de la garantía' : `Valorización ${numero}`;

/** Cuadro de montos de un contrato (plan 19, AJ-3): reúne lo aprobado y lo pagado; el cálculo está en `shared/resumen-montos.ts`. */
@Injectable()
export class ResumenContratoHandler {
  constructor(private readonly sql: AlmacenSql) {}

  async resumen(idContrato: number, hasta?: number) {
    const contrato = await leerContrato(this.sql, idContrato);
    if (!contrato) throw new NotFoundException(`Contrato ${idContrato} no encontrado`);
    const doc = await leerDocumento(this.sql, contrato.id_documento_origen);
    if (!doc) throw new NotFoundException(`La orden del contrato ${idContrato} no existe`);

    const cuotas = await leerCuotas(this.sql, idContrato);
    const corte = hasta === undefined ? null : cuotas.find((c) => c.id === hasta);
    if (corte === undefined) throw new NotFoundException(`La valorización ${hasta} no es de este contrato`);

    const materiales = await this.materialesPorCuota(idContrato);
    const pagos = await leerPagos(this.sql, doc.id);
    const montos = montosDe(doc);
    const r = resumenMontos({
      total: doc.total,
      detraccionOrden: { monto: montos.detraccion, soles: montos.detraccionSoles },
      cuotas: cuotas.filter((c) => c.estado === 'APROBADA').map((c) => this.aCuota(c, materiales.get(c.id) ?? 0)),
      pagos: pagos.map((p) => ({ concepto: p.concepto, monto: p.monto, idValorizacion: p.id_valorizacion })),
      adicionales: await this.adicionales(doc),
      corte: corte ? { tipo: corte.tipoBD, numero: corte.numero } : null,
    });

    // Lo registrado que todavía no descontó ninguna valorización y lo entregado sin deductivo son datos de hoy: no van en un cuadro al corte.
    const porAplicar = corte ? [] : (await leerDeductivos(this.sql, doc.id)).filter((d) => d.estado === 'PENDIENTE');
    const deMaterial = redondear2(porAplicar.filter((d) => d.motivo === 'MATERIAL').reduce((a, d) => a + d.pendiente, 0));
    const deOtros = redondear2(porAplicar.filter((d) => d.motivo !== 'MATERIAL').reduce((a, d) => a + d.pendiente, 0));

    return {
      id_contrato: contrato.id,
      estado: contrato.estado,
      numero_documento: doc.numero_documento,
      proveedor: doc.proveedor,
      centro_costo: doc.centro_costo,
      moneda_simbolo: doc.moneda_simbolo,
      corte: corte ? { id: corte.id, etiqueta: etiquetaDe(corte.tipoBD, corte.numero) } : null,
      contratado: m2(r.contratado),
      acumulado: m2(r.acumulado),
      por_valorizar: m2(r.porValorizar),
      adelanto: m2(r.adelanto),
      amortizacion: m2(r.amortizacion),
      materiales: m2(r.materiales),
      otros_deductivos: m2(r.otrosDeductivos),
      reajuste: m2(r.reajuste),
      garantia_retenida: m2(r.garantiaRetenida),
      a_favor: m2(r.aFavor),
      pagado: {
        contratista: m2(r.pagado.contratista),
        detraccion: m2(r.pagado.detraccion),
        retenciones: m2(r.pagado.retenciones),
        total: m2(r.pagado.total),
      },
      detraccion_por_depositar: m2(r.detraccionPorDepositar),
      pagos_a_cuenta: m2(r.pagosACuenta),
      saldo: m2(r.saldo),
      cuotas: r.cuotas.map((c) => ({
        id: c.id,
        tipo: c.tipo,
        numero: c.numero,
        etiqueta: etiquetaDe(c.tipo, c.numero),
        numero_documento: c.numeroDocumento,
        fecha: c.fecha,
        valorizado: m2(c.valorizado),
        amortizacion: m2(c.amortizacion),
        facturable: m2(c.facturable),
        materiales: m2(c.materiales),
        otros: m2(c.otros),
        reajuste: m2(c.reajuste),
        garantia: m2(c.garantia),
        tributos: m2(c.tributos),
        neto: m2(c.neto),
        pagado: m2(c.pagado),
        saldo: m2(c.saldo),
      })),
      por_aplicar: { materiales: m2(deMaterial), otros: m2(deOtros) },
      adicionales: r.adicionales.map((a) => ({
        id_documento: a.idDocumento,
        id_contrato: a.idContrato,
        numero_documento: a.numeroDocumento,
        moneda_simbolo: a.monedaSimbolo,
        misma_moneda: a.mismaMoneda,
        contratado: m2(a.contratado),
        acumulado: m2(a.acumulado),
        saldo: a.saldo === null ? null : m2(a.saldo),
      })),
      combinado: { contratado: m2(r.combinado.contratado), acumulado: m2(r.combinado.acumulado), saldo: m2(r.combinado.saldo) },
      pecosas_pendientes: corte || contrato.estado === 'ANULADO' ? [] : await this.pecosasPendientes(doc),
    };
  }

  // ---------------------------------------------------------------- privado

  private aCuota(c: CuotaFila, materiales: number): CuotaResumen {
    return {
      id: c.id,
      tipo: c.tipoBD,
      numero: c.numero,
      numeroDocumento: c.numero_documento,
      fecha: (c.aprobado_en ?? c.fecha_corte)?.slice(0, 10) ?? null,
      valorizado: c.valorizado,
      amortizacion: c.amortizacion,
      facturable: c.facturable,
      renta4ta: c.renta4ta,
      detraccion: c.detraccion,
      detraccionSoles: c.detraccionSoles,
      retencionIgv: c.retencionIgv,
      garantia: c.garantia,
      descuentos: c.descuentos,
      materiales,
      reajuste: c.reajuste,
      neto: c.neto,
    };
  }

  /** Lo que cada cuota descontó por materiales de almacén. */
  private async materialesPorCuota(idContrato: number): Promise<Map<number, number>> {
    const filas = await sqlTag(this.sql).rows<{ id: number; monto: string }>({ id: I, monto: T })`
      SELECT a.id_valorizacion AS id, SUM(a.monto)::text AS monto
        FROM valorizacion_deductivo a
        JOIN deductivo_proveedor d ON d.id = a.id_deductivo
        JOIN valorizacion v ON v.id = a.id_valorizacion
       WHERE v.id_contrato = ${idContrato}::int AND d.motivo::text = 'MATERIAL'
       GROUP BY a.id_valorizacion`;
    return new Map(filas.map((f) => [f.id, Number(f.monto)]));
  }

  /** Otras OS registradas del mismo contratista, obra y paquete. Sin paquete no hay cómo saber que son adicionales. */
  private async adicionales(doc: DocContrato): Promise<AdicionalResumen[]> {
    if (doc.id_ppto_paquete === null || doc.id_anexo === null || doc.id_centro_costo === null) return [];
    const filas = await sqlTag(this.sql).rows<{
      id: number;
      id_contrato: number | null;
      numero: string | null;
      moneda_id: string | null;
      simbolo: string | null;
      total: string;
      acumulado: string;
      saldo: string | null;
    }>({ id: I, id_contrato: IN, numero: TN, moneda_id: TN, simbolo: TN, total: T, acumulado: T, saldo: TN })`
      SELECT o.id, c.id AS id_contrato, COALESCE(o.numero_documento, o.numero_oc)::text AS numero, o.moneda_id::text AS moneda_id,
             o.moneda_simbolo::text AS simbolo, COALESCE(o.total, 0)::text AS total,
             COALESCE((SELECT SUM(v.valorizado) FROM valorizacion v WHERE v.id_contrato = c.id AND v.estado::text = 'APROBADA' AND v.tipo::text = 'VALORIZACION'), 0)::text AS acumulado,
             CASE WHEN c.id IS NOT NULL THEN
               (COALESCE((SELECT SUM(v.neto) FROM valorizacion v WHERE v.id_contrato = c.id AND v.estado::text = 'APROBADA'), 0)
                - COALESCE((SELECT SUM(p.monto) FROM pago p WHERE p.id_documento_origen = o.id AND p.estado::text = 'REGISTRADO' AND p.concepto::text = 'PROVEEDOR'), 0))::text
             END AS saldo
        FROM "documentosOrigen" o
        LEFT JOIN contrato_valorizacion c ON c.id_documento_origen = o.id AND c.estado::text <> 'ANULADO'
       WHERE o.id <> ${doc.id}::int AND o.clase_documento::text = 'ORDEN_SERVICIO' AND o.estado::text = 'REGISTRADO'
         AND o.id_anexo = ${doc.id_anexo}::int AND o.id_centro_costo = ${doc.id_centro_costo}::int AND o.id_ppto_paquete = ${doc.id_ppto_paquete}::int
       ORDER BY o.id`;
    const propiaEnSoles = esSoles(doc.moneda_id, doc.moneda_simbolo);
    return filas.map((f) => ({
      idDocumento: f.id,
      idContrato: f.id_contrato,
      numeroDocumento: f.numero,
      monedaSimbolo: f.simbolo,
      mismaMoneda: esSoles(f.moneda_id, f.simbolo) === propiaEnSoles,
      contratado: Number(f.total),
      acumulado: Number(f.acumulado),
      saldo: f.saldo === null ? null : Number(f.saldo),
    }));
  }

  /** Líneas de salidas de consumo de la obra entregadas al contratista y sin ningún deductivo vigente. No se descuentan solas. */
  private async pecosasPendientes(doc: DocContrato): Promise<PecosaPendiente[]> {
    if (doc.id_anexo === null || doc.id_centro_costo === null) return [];
    const filas = await sqlTag(this.sql).rows<{ id: number; documento: string; fecha: string; producto: string | null; cantidad: string; costo: string; id_producto: number }>({
      id: I,
      id_producto: I,
      documento: T,
      fecha: T,
      producto: TN,
      cantidad: T,
      costo: T,
    })`
      SELECT l.id, d.numero::text AS documento, d.fecha::text AS fecha, p.descripcion::text AS producto, l.cantidad::text AS cantidad,
             COALESCE(l.costo_unitario, 0)::text AS costo, l.id_producto
        FROM almacen_documento_detalle l
        JOIN almacen_documento d ON d.id = l.id_documento
        JOIN producto p ON p.id = l.id_producto
       WHERE d.id_centro_costo = ${doc.id_centro_costo}::int AND d.id_entregado_a = ${doc.id_anexo}::int
         AND d.naturaleza::text = 'SALIDA' AND d.motivo::text = 'CONSUMO' AND d.estado::text <> 'ANULADO'
         AND NOT EXISTS (SELECT 1 FROM deductivo_proveedor x WHERE x.id_almacen_detalle = l.id AND x.estado::text <> 'ANULADO')
       ORDER BY d.fecha, l.id`;
    const ordenes = await ordenesYaDescontadas(this.sql, doc.id_centro_costo, doc.id_anexo);
    return filas.map((f) => ({
      id_almacen_detalle: f.id,
      documento: f.documento,
      fecha: f.fecha,
      producto: f.producto,
      cantidad: String(Number(f.cantidad)),
      costo_unitario: m2(Number(f.costo)),
      monto: m2(redondear2(Number(f.cantidad) * Number(f.costo))),
      ya_descontado_en: ordenes.get(f.id_producto) ?? null,
    }));
  }
}
