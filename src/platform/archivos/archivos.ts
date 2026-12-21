/**
 * Archivos subidos al servidor (plan 19): lo común a los documentos y planos de obra y a las evidencias de caja chica.
 * Cada dueño guarda sus archivos en una carpeta propia bajo `UPLOADS_ROOT` y en la base solo queda la clave `carpeta/archivo`.
 */
import { BadRequestException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { rm, unlink } from 'node:fs/promises';
import { basename, extname, join, resolve, sep } from 'node:path';
import type { MulterOptions } from '@nestjs/platform-express/multer/interfaces/multer-options.interface.js';
import multer from 'multer';

/** Raíz de archivos subidos (configurable con UPLOADS_DIR). */
export const UPLOADS_ROOT = resolve(process.env.UPLOADS_DIR ?? join(process.cwd(), 'uploads'));

const MIME_POR_EXTENSION: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.zip': 'application/zip',
};

/** Content-Type según la extensión del archivo. */
export function tipoMime(nombre: string): string {
  return MIME_POR_EXTENSION[extname(nombre).toLowerCase()] ?? 'application/octet-stream';
}

/** true si archivo_url es un enlace externo http(s). */
export function esUrlExterna(archivoUrl: string | null | undefined): archivoUrl is string {
  return !!archivoUrl && /^https?:\/\//i.test(archivoUrl);
}

/** true si archivo_url apunta a un archivo local (no a un enlace externo). */
export function esArchivoLocal(archivoUrl: string | null | undefined): archivoUrl is string {
  return !!archivoUrl && !esUrlExterna(archivoUrl);
}

/** Ruta absoluta de una clave local, que debe ser exactamente `carpeta/archivo` (evita path traversal y cruces entre dueños). */
export function rutaEnCarpeta(carpeta: string, clave: string, mensaje = 'Ruta de archivo inválida'): string {
  const base = resolve(UPLOADS_ROOT, carpeta);
  const ruta = resolve(UPLOADS_ROOT, clave);
  const resto = clave.startsWith(`${carpeta}/`) ? clave.slice(carpeta.length + 1) : '';
  if (!resto || /[\\/:\0]/.test(resto) || resto === '.' || resto === '..' || !ruta.startsWith(base + sep)) {
    throw new BadRequestException(mensaje);
  }
  return ruta;
}

/** Borra un archivo local de su carpeta. No falla si no existe, si es un enlace externo o si la clave no es de la carpeta. */
export async function borrarDeCarpeta(carpeta: string, archivoUrl: string | null | undefined): Promise<void> {
  if (!esArchivoLocal(archivoUrl)) return;
  try {
    await unlink(rutaEnCarpeta(carpeta, archivoUrl));
  } catch {
    // Archivo inexistente o ruta inválida: no bloquea la operación principal.
  }
}

/** Borra la carpeta de un dueño con todo su contenido (al eliminar el registro que la tenía). */
export async function borrarCarpeta(carpeta: string): Promise<void> {
  const ruta = resolve(UPLOADS_ROOT, carpeta);
  if (!ruta.startsWith(UPLOADS_ROOT + sep)) return;
  await rm(ruta, { recursive: true, force: true }).catch(() => undefined);
}

/** Nombre "limpio" para descarga: quita el prefijo uuid_ del archivo guardado. */
export function nombreDescarga(clave: string): string {
  return basename(clave).replace(/^[0-9a-f]{8}_/i, '');
}

/** multer entrega originalname en latin1; se normaliza a utf8 para tildes/ñ. */
export function normalizarNombre(originalname: string): string {
  return Buffer.from(originalname, 'latin1').toString('utf8');
}

export function sanitizar(nombre: string, porDefecto = 'documento'): string {
  const ext = extname(nombre).toLowerCase();
  const base = basename(nombre, extname(nombre))
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9-_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 120);
  return `${base || porDefecto}${ext}`;
}

export interface DestinoSubida {
  /** Parámetro de la ruta con el id del dueño (p. ej. `idCentroCosto`). */
  parametro: string;
  /** Carpeta de ese dueño, relativa a `UPLOADS_ROOT`. */
  carpetaDe: (id: number) => string;
  extensiones: readonly string[];
  maxBytes: number;
  nombrePorDefecto?: string;
}

/** Configuración multer: un archivo en disco, en la carpeta del dueño, con las extensiones y el tamaño permitidos. */
export function multerEnDisco(d: DestinoSubida): MulterOptions {
  return {
    limits: { fileSize: d.maxBytes, files: 1 },
    fileFilter: (_req, file, cb) => {
      const ext = extname(normalizarNombre(file.originalname)).toLowerCase();
      if (!d.extensiones.includes(ext)) {
        cb(new BadRequestException(`Formato no permitido (${ext || 'sin extensión'}). Usa: ${d.extensiones.join(' ')}`), false);
        return;
      }
      cb(null, true);
    },
    storage: multer.diskStorage({
      destination: (req, _file, cb) => {
        const id = Number(req.params[d.parametro]);
        if (!Number.isInteger(id) || id <= 0) {
          cb(new BadRequestException(`${d.parametro} inválido`), '');
          return;
        }
        const dir = join(UPLOADS_ROOT, d.carpetaDe(id));
        if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
        cb(null, dir);
      },
      filename: (_req, file, cb) => {
        cb(null, `${randomUUID().slice(0, 8)}_${sanitizar(normalizarNombre(file.originalname), d.nombrePorDefecto)}`);
      },
    }),
  };
}
