/** Planos de la obra: su carpeta y sus límites sobre la capa común de archivos (`platform/archivos`). */
import { extname } from 'node:path';
import {
  UPLOADS_ROOT,
  borrarDeCarpeta,
  esArchivoLocal,
  multerEnDisco,
  nombreDescarga,
  rutaEnCarpeta,
} from '../../../platform/archivos/archivos.js';

export { UPLOADS_ROOT, esArchivoLocal, nombreDescarga };

export const PLANO_MAX_BYTES = 50 * 1024 * 1024; // 50 MB
export const PLANO_EXTENSIONES = ['.pdf', '.dwg', '.dxf', '.rvt', '.ifc', '.zip'] as const;

/** Clave relativa (guardada en archivo_url) de la carpeta de planos de un CC. */
export function carpetaPlanos(idCentroCosto: number): string {
  return `obras/${idCentroCosto}/planos`;
}

/** Ruta absoluta de una clave local, que debe pertenecer a la carpeta de planos del CC. */
export function rutaSegura(idCentroCosto: number, clave: string): string {
  return rutaEnCarpeta(carpetaPlanos(idCentroCosto), clave, 'Ruta de archivo inválida para este centro de costo');
}

/** "PDF (14.2 MB)" */
export function formatoPeso(nombreOriginal: string, bytes: number): string {
  const ext = extname(nombreOriginal).replace('.', '').toUpperCase() || 'ARCHIVO';
  const mb = bytes / (1024 * 1024);
  const peso = mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${ext} (${peso})`;
}

export async function borrarArchivoLocal(idCentroCosto: number, archivoUrl: string | null | undefined): Promise<void> {
  await borrarDeCarpeta(carpetaPlanos(idCentroCosto), archivoUrl);
}

/** Configuración multer: disco en uploads/obras/{idCC}/planos, 50 MB, extensiones permitidas. */
export const planoMulterOptions = multerEnDisco({
  parametro: 'idCentroCosto',
  carpetaDe: carpetaPlanos,
  extensiones: PLANO_EXTENSIONES,
  maxBytes: PLANO_MAX_BYTES,
  nombrePorDefecto: 'plano',
});
