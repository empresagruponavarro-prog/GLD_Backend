/** Archivos de los comprobantes: su carpeta y sus límites sobre la capa común de archivos (`platform/archivos`). */
import { multerEnDisco } from '../../../platform/archivos/archivos.js';

export const COMPROBANTE_MAX_BYTES = 10 * 1024 * 1024; // 10 MB
export const COMPROBANTE_EXTENSIONES = ['.jpg', '.jpeg', '.png', '.pdf'] as const;

/** Carpeta (y prefijo de la clave guardada) de los archivos de un comprobante. */
export function carpetaComprobante(idComprobante: number): string {
  return `comprobantes/${idComprobante}`;
}

export const comprobanteMulterOptions = multerEnDisco({
  parametro: 'id',
  carpetaDe: carpetaComprobante,
  extensiones: COMPROBANTE_EXTENSIONES,
  maxBytes: COMPROBANTE_MAX_BYTES,
  nombrePorDefecto: 'comprobante',
});
