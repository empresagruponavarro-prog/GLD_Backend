import { hoyLima } from '../../operaciones-obra/shared/obra-shared.js';

/** Año en curso en Lima: el de la fecha de registro (plan 16, RN-07). */
export const anioLima = (ahora: Date = new Date()): number => Number(hoyLima(ahora).slice(0, 4));

/** Clave de la serie de un año en `almacen_correlativo` (`serie` es de 10 caracteres: `COT-2026`). */
export const serieAnual = (serie: string, anio: number): string => `${serie}-${anio}`;

/** `COT-2026-000124`. */
export const numeroAnual = (serie: string, anio: number, correlativo: number): string =>
  `${serieAnual(serie, anio)}-${String(correlativo).padStart(6, '0')}`;
