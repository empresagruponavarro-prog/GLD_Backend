/** Documentos y actas de la obra: su carpeta y sus límites sobre la capa común de archivos (`platform/archivos`). */
import {
  UPLOADS_ROOT,
  borrarDeCarpeta,
  esArchivoLocal,
  esUrlExterna,
  multerEnDisco,
  nombreDescarga,
  normalizarNombre,
  rutaEnCarpeta,
  sanitizar,
  tipoMime,
} from '../../../platform/archivos/archivos.js';

export { UPLOADS_ROOT, esArchivoLocal, esUrlExterna, nombreDescarga, normalizarNombre, sanitizar, tipoMime };

export const DOCUMENTO_MAX_BYTES = 50 * 1024 * 1024; // 50 MB
export const DOCUMENTO_EXTENSIONES = ['.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.jpg', '.jpeg', '.png', '.zip'] as const;

/** Clave relativa (guardada en archivo_url) de la carpeta de documentos de un CC. */
export function carpetaDocumentos(idCentroCosto: number): string {
  return `obras/${idCentroCosto}/documentos`;
}

/** Ruta absoluta de una clave local, que debe pertenecer a la carpeta de documentos del CC. */
export function rutaSegura(idCentroCosto: number, clave: string): string {
  return rutaEnCarpeta(carpetaDocumentos(idCentroCosto), clave, 'Ruta de archivo inválida para este centro de costo');
}

export async function borrarArchivoLocal(idCentroCosto: number, archivoUrl: string | null | undefined): Promise<void> {
  await borrarDeCarpeta(carpetaDocumentos(idCentroCosto), archivoUrl);
}

/** Configuración multer: disco en uploads/obras/{idCC}/documentos, 50 MB, extensiones permitidas. */
export const documentoMulterOptions = multerEnDisco({
  parametro: 'idCentroCosto',
  carpetaDe: carpetaDocumentos,
  extensiones: DOCUMENTO_EXTENSIONES,
  maxBytes: DOCUMENTO_MAX_BYTES,
});
