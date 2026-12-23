/** Evidencias de los gastos de caja chica: su carpeta y sus límites sobre la capa común de archivos (`platform/archivos`). */
import { multerEnDisco } from '../../../platform/archivos/archivos.js';

export const EVIDENCIA_MAX_BYTES = 10 * 1024 * 1024; // 10 MB
export const EVIDENCIA_EXTENSIONES = ['.jpg', '.jpeg', '.png', '.pdf'] as const;

/** Carpeta (y prefijo de la clave guardada) de las evidencias de un gasto. */
export function carpetaGasto(idGasto: number): string {
  return `caja-chica/gastos/${idGasto}`;
}

export const evidenciaMulterOptions = multerEnDisco({
  parametro: 'id',
  carpetaDe: carpetaGasto,
  extensiones: EVIDENCIA_EXTENSIONES,
  maxBytes: EVIDENCIA_MAX_BYTES,
  nombrePorDefecto: 'evidencia',
});
