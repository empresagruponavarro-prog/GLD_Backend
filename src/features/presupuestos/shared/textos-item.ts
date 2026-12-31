import { toVarchar } from '../../../platform/db/varchar-helpers.js';

/** Acotación y subtítulo de un ítem (plan 22), en presupuestos y plantillas. */
export const ACOTACION_MAXIMA = 500;
export const SUBTITULO_MAXIMO = 120;

interface TextosItem {
  Acotacion?: string | null;
  Subtitulo?: string | null;
}

/** Columnas a escribir: ausente = no se toca (la pantalla que no los conoce no los borra); vacío = `null`. */
export function textosDeItem(it: TextosItem) {
  return {
    ...(it.Acotacion === undefined ? {} : { Acotacion: it.Acotacion?.trim() ? toVarchar<500>(it.Acotacion.trim()) : null }),
    ...(it.Subtitulo === undefined ? {} : { Subtitulo: it.Subtitulo?.trim() ? toVarchar<120>(it.Subtitulo.trim()) : null }),
  };
}
