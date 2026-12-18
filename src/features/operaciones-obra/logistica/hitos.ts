/**
 * Cuadro «Logística y proveedores» (plan 20, F4, RN-56 a RN-58). **Puro**: sin Nest ni BD.
 *
 * Una fila por obra y una columna por hito. La fecha de entrega y los tres envíos se llenan solos (RN-57); los demás hitos los anota
 * Logística con su fecha programada y la fecha en que se cerró. El color lo pone el sistema (RN-58).
 */

export const TIPOS_HITO = ['MANUAL', 'ENTREGA', 'ENVIO'] as const;
export type TipoHito = (typeof TIPOS_HITO)[number];

/** Gris = cerrado, verde = en fecha, rojo = vencido, blanco = sin programar. El azul no se usa. */
export const COLORES_HITO = ['GRIS', 'VERDE', 'ROJO', 'BLANCO'] as const;
export type ColorHito = (typeof COLORES_HITO)[number];

export interface CeldaHito {
  fecha_programada: string | null;
  cerrado_en: string | null;
  color: ColorHito;
  /** La llena el sistema (entrega y envíos): no se edita. */
  automatico: boolean;
  /** Solo en los envíos: «Por definir precios» pendientes de Logística. */
  por_definir_precios: boolean;
  observaciones: string | null;
}

export function colorHito(c: { fechaProgramada: string | null; cerradoEn: string | null }, hoy: string): ColorHito {
  if (c.cerradoEn) return 'GRIS';
  if (!c.fechaProgramada) return 'BLANCO';
  return c.fechaProgramada < hoy ? 'ROJO' : 'VERDE';
}

export interface EntradaCelda {
  fechaProgramada: string | null;
  cerradoEn: string | null;
  automatico: boolean;
  porDefinirPrecios?: boolean;
  observaciones?: string | null;
}

export function celdaDeHito(e: EntradaCelda, hoy: string): CeldaHito {
  return {
    fecha_programada: e.fechaProgramada,
    cerrado_en: e.cerradoEn,
    color: colorHito(e, hoy),
    automatico: e.automatico,
    por_definir_precios: e.porDefinirPrecios ?? false,
    observaciones: e.observaciones ?? null,
  };
}

/** `Porcelanato 2` → `PORCELANATO_2`: el código de un hito nuevo sale de su nombre. */
export function codigoDeHito(nombre: string): string {
  return nombre
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
}
