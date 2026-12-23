/**
 * Cuadro de montos de un contrato de valorización (plan 19, AJ-3). **Puro.** No vuelve a calcular ninguna cuota: ordena lo que ya está aprobado
 * y pagado. Todo va con IGV, como el monto de la orden (RN-13).
 *
 *   a favor  = adelanto + acumulado − amortización − PECOSA − otros descuentos ± reajuste − garantía retenida
 *   saldo    = a favor − valor pagado − detracción por depositar        (= saldo de la cuenta corriente con el contratista)
 *
 * «Valor pagado» es lo que ya canceló deuda (RN-17): los pagos de Tesorería al contratista, la detracción depositada y lo retenido (IGV y
 * renta de 4.ª). La cuenta corriente solo mide lo que se le debe al contratista, así que la detracción que todavía no se deposita va en su
 * propia línea para que las dos cifras cuadren al céntimo.
 */
import { redondear2 } from './cuota.js';
import { imputarPagos } from './imputar-pagos.js';

export type TipoCuotaResumen = 'ADELANTO' | 'VALORIZACION' | 'GARANTIA';

/** Una cuota **aprobada**, con sus columnas tal como quedaron congeladas. */
export interface CuotaResumen {
  id: number;
  tipo: TipoCuotaResumen;
  numero: number;
  numeroDocumento: string | null;
  fecha: string | null;
  valorizado: number;
  amortizacion: number;
  /** En la devolución de la garantía es lo que se devuelve. */
  facturable: number;
  renta4ta: number;
  detraccion: number;
  detraccionSoles: number;
  retencionIgv: number;
  /** Retenida (positivo) o devuelta (negativo). */
  garantia: number;
  descuentos: number;
  /** La parte de `descuentos` que son materiales de almacén (PECOSA). */
  materiales: number;
  reajuste: number;
  neto: number;
}

export interface PagoResumen {
  concepto: string;
  /** En la moneda de la orden; la detracción, en soles. */
  monto: number;
  idValorizacion: number | null;
}

/** Otra orden de servicio del mismo contratista, obra y paquete (RN-14). */
export interface AdicionalResumen {
  idDocumento: number;
  idContrato: number | null;
  numeroDocumento: string | null;
  monedaSimbolo: string | null;
  mismaMoneda: boolean;
  contratado: number;
  acumulado: number;
  /** `null` si la orden no tiene contrato: no hay cuenta corriente que leer. */
  saldo: number | null;
}

export interface EntradaResumen {
  total: number;
  /** Detracción de la orden completa, en su moneda y en soles: para convertir lo que se deposite de más. */
  detraccionOrden: { monto: number; soles: number };
  cuotas: readonly CuotaResumen[];
  pagos: readonly PagoResumen[];
  adicionales?: readonly AdicionalResumen[];
  /** Cuadro al cierre de una valorización: entran el adelanto y las valorizaciones hasta ese número. */
  corte?: { tipo: TipoCuotaResumen; numero: number } | null;
}

export interface FilaResumen extends CuotaResumen {
  /** Descuentos que no son materiales de almacén. */
  otros: number;
  tributos: number;
  /** Pagos al contratista aplicados a esta cuota. */
  pagado: number;
  saldo: number;
}

export interface ResumenMontos {
  contratado: number;
  acumulado: number;
  porValorizar: number;
  adelanto: number;
  amortizacion: number;
  materiales: number;
  otrosDeductivos: number;
  reajuste: number;
  garantiaRetenida: number;
  aFavor: number;
  pagado: { contratista: number; detraccion: number; retenciones: number; total: number };
  detraccionPorDepositar: number;
  /** Pagos que no corresponden a ninguna cuota aprobada todavía (ya están dentro de `pagado.contratista`). */
  pagosACuenta: number;
  saldo: number;
  cuotas: FilaResumen[];
  adicionales: AdicionalResumen[];
  /** La orden más sus adicionales en la misma moneda. */
  combinado: { contratado: number; acumulado: number; saldo: number };
}

const ORDEN_TIPO: Record<TipoCuotaResumen, number> = { ADELANTO: 0, VALORIZACION: 1, GARANTIA: 2 };
const sumar = <T>(filas: readonly T[], campo: (f: T) => number): number => redondear2(filas.reduce((a, f) => a + campo(f), 0));

/** Reparte lo depositado (soles) entre las cuotas en orden y lo devuelve en la moneda de la orden, por cuota y lo que sobre. */
function imputarDetraccion(cuotas: readonly CuotaResumen[], soles: number, orden: EntradaResumen['detraccionOrden']) {
  let libres = Math.max(soles, 0);
  const porCuota = new Map<number, number>();
  for (const c of cuotas) {
    if (c.detraccion <= 0 || libres <= 0) continue;
    const toma = Math.min(libres, c.detraccionSoles);
    const parte = c.detraccionSoles > 0 ? toma / c.detraccionSoles : 1;
    porCuota.set(c.id, redondear2(c.detraccion * parte));
    libres -= toma;
  }
  const sobrante = libres > 0 && orden.soles > 0 ? redondear2((libres * orden.monto) / orden.soles) : 0;
  return { porCuota, sobrante };
}

export function resumenMontos(e: EntradaResumen): ResumenMontos {
  const aprobadas = [...e.cuotas].sort((a, b) => ORDEN_TIPO[a.tipo] - ORDEN_TIPO[b.tipo] || a.numero - b.numero || a.id - b.id);
  const corte = e.corte;
  const entra = (c: CuotaResumen): boolean =>
    !corte || ORDEN_TIPO[c.tipo] < ORDEN_TIPO[corte.tipo] || (c.tipo === corte.tipo && c.numero <= corte.numero);
  const incluidas = aprobadas.filter(entra);
  const completo = incluidas.length === aprobadas.length;

  const pagosContratista = e.pagos.filter((p) => p.concepto === 'PROVEEDOR');
  const imputadas = imputarPagos(
    aprobadas.map((c) => ({ id: c.id, numero: c.tipo === 'GARANTIA' ? 100 + c.numero : c.numero, neto: c.neto })),
    pagosContratista.map((p) => ({ monto: p.monto, idValorizacion: p.idValorizacion })),
  );
  const pagadoDe = new Map(imputadas.cuotas.map((c) => [c.id, c.pagado]));

  const filas = incluidas.map<FilaResumen>((c) => {
    // Un pago ligado a la cuota que pasa de su neto no la deja en negativo: el exceso queda como pago a cuenta.
    const pagado = redondear2(Math.min(pagadoDe.get(c.id) ?? 0, Math.max(c.neto, 0)));
    return {
      ...c,
      otros: redondear2(c.descuentos - c.materiales),
      tributos: redondear2(c.renta4ta + c.detraccion + c.retencionIgv),
      pagado,
      saldo: redondear2(c.neto - pagado),
    };
  });

  const aplicadoTotal = redondear2(
    aprobadas.reduce((a, c) => a + Math.min(pagadoDe.get(c.id) ?? 0, Math.max(c.neto, 0)), 0),
  );
  const pagosACuenta = completo ? redondear2(sumar(pagosContratista, (p) => p.monto) - aplicadoTotal) : 0;
  const contratista = redondear2(sumar(filas, (f) => f.pagado) + pagosACuenta);

  const depositado = sumar(e.pagos.filter((p) => p.concepto === 'DETRACCION'), (p) => p.monto);
  const detr = imputarDetraccion(aprobadas, depositado, e.detraccionOrden);
  const detraccionDepositada = redondear2(sumar(filas, (f) => detr.porCuota.get(f.id) ?? 0) + (completo ? detr.sobrante : 0));
  const retenciones = sumar(filas, (f) => redondear2(f.renta4ta + f.retencionIgv));

  const contratado = redondear2(e.total);
  const acumulado = sumar(filas.filter((f) => f.tipo === 'VALORIZACION'), (f) => f.valorizado);
  const adelanto = sumar(filas.filter((f) => f.tipo === 'ADELANTO'), (f) => f.facturable);
  const amortizacion = sumar(filas, (f) => f.amortizacion);
  const materiales = sumar(filas, (f) => f.materiales);
  const otrosDeductivos = sumar(filas, (f) => f.otros);
  const reajuste = sumar(filas, (f) => f.reajuste);
  const garantiaRetenida = sumar(filas, (f) => f.garantia);
  const aFavor = redondear2(adelanto + acumulado - amortizacion - materiales - otrosDeductivos + reajuste - garantiaRetenida);
  const total = redondear2(contratista + detraccionDepositada + retenciones);
  const detraccionPorDepositar = redondear2(sumar(filas, (f) => f.detraccion) - detraccionDepositada);
  const saldo = redondear2(aFavor - total - detraccionPorDepositar);

  const adicionales = [...(e.adicionales ?? [])];
  const sumables = adicionales.filter((a) => a.mismaMoneda);

  return {
    contratado,
    acumulado,
    porValorizar: redondear2(contratado - acumulado),
    adelanto,
    amortizacion,
    materiales,
    otrosDeductivos,
    reajuste,
    garantiaRetenida,
    aFavor,
    pagado: { contratista, detraccion: detraccionDepositada, retenciones, total },
    detraccionPorDepositar,
    pagosACuenta,
    saldo,
    cuotas: filas,
    adicionales,
    combinado: {
      contratado: redondear2(contratado + sumar(sumables, (a) => a.contratado)),
      acumulado: redondear2(acumulado + sumar(sumables, (a) => a.acumulado)),
      saldo: redondear2(saldo + sumar(sumables, (a) => a.saldo ?? 0)),
    },
  };
}
