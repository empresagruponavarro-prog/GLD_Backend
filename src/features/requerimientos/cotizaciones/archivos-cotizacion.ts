/**
 * Fotos y ficha técnica de una línea cotizada (plan 19, AJ-2): reglas puras y dónde se guardan.
 * Van solo en productos, son opcionales y solo cambian mientras el FUR está ENVIADO, así que quien aprueba ve algo que ya no se mueve.
 */
import { extname } from 'node:path';
import { multerEnDisco } from '../../../platform/archivos/archivos.js';

export const MAX_FOTOS = 3;
export const MAX_FICHAS = 1;
export const ARCHIVO_MAX_BYTES = 10 * 1024 * 1024; // 10 MB
export const ARCHIVO_EXTENSIONES = ['.jpg', '.jpeg', '.png', '.pdf'] as const;

export type TipoArchivoCotizacion = 'FOTO' | 'FICHA';

/** El PDF es la ficha técnica; las imágenes son fotos. */
export function tipoDeArchivo(nombre: string): TipoArchivoCotizacion {
  return extname(nombre).toLowerCase() === '.pdf' ? 'FICHA' : 'FOTO';
}

export interface LineaConArchivos {
  /** `PRODUCTO` o `SERVICIO`. */
  tipoProducto: string;
  cotiza: boolean;
  fotos: number;
  fichas: number;
}

/** Por qué la línea no admite el archivo; `null` si lo admite. */
export function errorArchivo(linea: LineaConArchivos, tipo: TipoArchivoCotizacion): string | null {
  if (linea.tipoProducto !== 'PRODUCTO') return 'Las fotos y la ficha técnica son solo para productos; en un servicio escriba las especificaciones.';
  if (!linea.cotiza) return 'El proveedor no cotiza este ítem.';
  if (tipo === 'FOTO' && linea.fotos >= MAX_FOTOS) return `El ítem ya tiene ${MAX_FOTOS} fotos; quite una antes de subir otra.`;
  if (tipo === 'FICHA' && linea.fichas >= MAX_FICHAS) return 'El ítem ya tiene su ficha técnica; quítela antes de subir otra.';
  return null;
}

/** Carpeta (y prefijo de la clave guardada) de los archivos de una cotización. */
export function carpetaCotizacion(idCotizacion: number): string {
  return `compras/cotizaciones/${idCotizacion}`;
}

export const archivoCotizacionMulterOptions = multerEnDisco({
  parametro: 'idCot',
  carpetaDe: carpetaCotizacion,
  extensiones: ARCHIVO_EXTENSIONES,
  maxBytes: ARCHIVO_MAX_BYTES,
  nombrePorDefecto: 'foto',
});
