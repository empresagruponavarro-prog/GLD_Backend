import { cantidadCompleta } from '../../cotizaciones-ppto/adjudicacion.js';

/**
 * Alcance de una cotización de paquete (plan 13, D-6). Puro: no se guarda ninguna marca, se compara al leer.
 */

/** Un ítem del paquete tal como está hoy en el presupuesto. */
export interface ItemAlcance {
  /** `ppto_DetalleItems.id`. */
  id: number;
  cantidad: number;
}

/** Una línea de la cotización (`ppto_cotizacion_detalle`). */
export interface LineaAlcance {
  id_ppto_item: number;
  cotiza: boolean;
  cantidad: number;
}

/**
 * Una cotización quedó desactualizada si lo que cotizó ya no es el alcance del paquete: entró o salió un ítem con cantidad, o cambió
 * la cantidad de alguno. Un cambio de precio Meta no la desactualiza (el mismo total se vuelve a repartir).
 */
export function estaDesactualizada(items: readonly ItemAlcance[], lineas: readonly LineaAlcance[]): boolean {
  const vigentes = items.filter((i) => i.cantidad > 0);
  const cotizadas = new Map(lineas.filter((l) => l.cotiza).map((l) => [l.id_ppto_item, l.cantidad]));
  if (vigentes.length !== cotizadas.size) return true;
  return vigentes.some((i) => {
    const cantidad = cotizadas.get(i.id);
    return cantidad === undefined || !cantidadCompleta(cantidad, i.cantidad);
  });
}
