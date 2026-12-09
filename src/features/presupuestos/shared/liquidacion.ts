import { redondear2 } from './costos-meta.js';

/**
 * Liquidación financiera del presupuesto (plan 14, RC-01 a RC-04). Se calcula sobre el **costo directo del Meta** (el efectivo: sin Meta
 * propio vale el Base), que es lo que se presenta al cliente. Puro: la usan el alta y la edición del presupuesto y `recalcularLiquidacion`.
 *
 *   subtotal = costo directo + gastos generales + utilidad + viáticos + caja chica − descuento (sin bajar de 0)
 *   IGV      = 18 % del subtotal, o 0 si el presupuesto va «sin IGV»
 *   total    = subtotal + IGV
 *
 * Gastos generales y utilidad aceptan porcentaje o monto: con porcentaje > 0 manda el porcentaje sobre el costo directo (y sigue al
 * Meta cuando cambia); sin porcentaje, el monto escrito. Todo puede quedar en cero.
 */

export const TASA_IGV = 0.18;

export interface EntradaLiquidacion {
  costoDirecto: number;
  ggPorcentaje?: number;
  gastosGenerales?: number;
  utilidadPorcentaje?: number;
  utilidad?: number;
  viaticos?: number;
  cajaChica?: number;
  descuento?: number;
  /** `true` por defecto. */
  incluyeIgv?: boolean;
}

export interface Liquidacion {
  gastosGenerales: number;
  utilidad: number;
  subTotal: number;
  igv: number;
  total: number;
}

const numero = (v: number | undefined): number => Number(v ?? 0) || 0;

function porcentajeOMonto(costoDirecto: number, porcentaje: number, monto: number): number {
  return redondear2(porcentaje > 0 ? (costoDirecto * porcentaje) / 100 : monto);
}

export function liquidar(e: EntradaLiquidacion): Liquidacion {
  const costoDirecto = numero(e.costoDirecto);
  const gastosGenerales = porcentajeOMonto(costoDirecto, numero(e.ggPorcentaje), numero(e.gastosGenerales));
  const utilidad = porcentajeOMonto(costoDirecto, numero(e.utilidadPorcentaje), numero(e.utilidad));
  const subTotal = Math.max(
    0,
    redondear2(costoDirecto + gastosGenerales + utilidad + numero(e.viaticos) + numero(e.cajaChica) - numero(e.descuento)),
  );
  const igv = e.incluyeIgv === false ? 0 : redondear2(subTotal * TASA_IGV);
  return { gastosGenerales, utilidad, subTotal, igv, total: redondear2(subTotal + igv) };
}
