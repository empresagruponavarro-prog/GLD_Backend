import { redondear2 } from '../shared/costos-meta.js';

export const IGV_FACTOR = 1.18;
export const FASE_RESUMEN_CODIGO = 'RESUMEN-CAT';
export const FASE_RESUMEN_NOMBRE = 'RESUMEN POR CATEGORÍAS';

/** Código del producto de servicio global usado para representar una categoría en el resumen. */
export function codigoProductoGlobal(idCategoria: number): string {
  return `PPTO-CAT-${idCategoria}`;
}

/** Convierte un monto sin IGV a su equivalente con IGV (18 %), redondeado a 2 decimales. */
export function calcularConIgv(sinIgv: number): number {
  return redondear2(sinIgv * IGV_FACTOR);
}

/** Convierte un monto con IGV (18 %) a su base sin IGV, redondeado a 2 decimales. */
export function calcularSinIgv(conIgv: number): number {
  return redondear2(conIgv / IGV_FACTOR);
}

export interface FaseEstructuraResumen {
  codigoFase: string | null;
  subfases: readonly { items: number; cantidadUnica: boolean }[];
}

/**
 * Un presupuesto es «resumen por categorías» si aún no tiene partidas o si solo usa la fase `RESUMEN-CAT`
 * con exactamente un ítem global (cantidad = 1) por cada subfase.
 */
export function esEstructuraResumen(fases: readonly FaseEstructuraResumen[]): boolean {
  if (fases.length === 0) return true;
  return fases.every(
    (f) => f.codigoFase === FASE_RESUMEN_CODIGO && f.subfases.every((s) => s.items === 1 && s.cantidadUnica),
  );
}

/** Suma los montos sin IGV en céntimos y calcula el total con IGV correspondiente. */
export function sumarResumen(montosSinIgv: readonly number[]): { total_sin_igv: number; total_con_igv: number } {
  const centimos = montosSinIgv.reduce((acc, m) => acc + Math.round(m * 100), 0);
  const total_sin_igv = centimos / 100;
  return {
    total_sin_igv,
    total_con_igv: calcularConIgv(total_sin_igv),
  };
}
