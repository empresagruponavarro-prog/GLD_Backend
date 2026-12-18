/**
 * Reglas puras de los comprobantes de sustento (plan 20, F6; RN-13 a RN-17). Sin Nest ni base de datos.
 */

export const TIPOS_COMPROBANTE = ['FACTURA', 'BOLETA', 'RECIBO_HONORARIOS', 'NOTA_CREDITO', 'GUIA_REMISION', 'GUIA_TRANSPORTISTA'] as const;
export type TipoComprobante = (typeof TIPOS_COMPROBANTE)[number];

export const ESTADOS_COMPROBANTE = ['VIGENTE', 'ANULADO'] as const;
export type EstadoComprobante = (typeof ESTADOS_COMPROBANTE)[number];

/** Las guías no llevan importe (RN-14). */
const TIPOS_CON_IMPORTE: readonly TipoComprobante[] = ['FACTURA', 'BOLETA', 'RECIBO_HONORARIOS', 'NOTA_CREDITO'];

/** Lo que justifica un pago: la factura, la boleta o el recibo por honorarios. */
export const TIPOS_QUE_SUSTENTAN_PAGO: readonly TipoComprobante[] = ['FACTURA', 'BOLETA', 'RECIBO_HONORARIOS'];

export const ARCHIVOS_MAXIMOS = 5;

export const ETIQUETA_TIPO: Record<TipoComprobante, string> = {
  FACTURA: 'Factura',
  BOLETA: 'Boleta',
  RECIBO_HONORARIOS: 'Recibo por honorarios',
  NOTA_CREDITO: 'Nota de crédito',
  GUIA_REMISION: 'Guía de remisión',
  GUIA_TRANSPORTISTA: 'Guía del transportista',
};

export function esTipoComprobante(valor: string): valor is TipoComprobante {
  return TIPOS_COMPROBANTE.some((t) => t === valor);
}

export function llevaImporte(tipo: TipoComprobante): boolean {
  return TIPOS_CON_IMPORTE.includes(tipo);
}

/** `F001-4567` → serie `F001` y número `4567` (se separa en el primer guion); sin guion todo es número y la serie queda vacía. */
export function separarNumero(texto: string): { serie: string; numero: string } {
  const limpio = texto.trim();
  const guion = limpio.indexOf('-');
  if (guion < 0) return { serie: '', numero: limpio.slice(0, 30) };
  return { serie: limpio.slice(0, guion).trim().slice(0, 20), numero: limpio.slice(guion + 1).trim().slice(0, 30) };
}

/** Inverso de {@link separarNumero}: `F001-4567`, o solo el número si no hay serie. */
export function unirNumero(serie: string | null | undefined, numero: string): string {
  const s = (serie ?? '').trim();
  return s ? `${s}-${numero}` : numero;
}

/** El año sale de la fecha de emisión y no se digita (RN-15). */
export function anioDe(fecha: string): number {
  return Number(fecha.slice(0, 4));
}

/** Importe con signo: la nota de crédito resta (RN-14). */
export function importeFirmado(tipo: TipoComprobante, importe: number | null): number {
  if (importe === null || !llevaImporte(tipo)) return 0;
  return tipo === 'NOTA_CREDITO' ? -importe : importe;
}

/** Valida el importe según el tipo; devuelve el mensaje del error o `null`. */
export function errorDeImporte(tipo: TipoComprobante, importe: number | null | undefined, exigirImporte: boolean): string | null {
  if (!llevaImporte(tipo)) return importe === null || importe === undefined ? null : 'Las guías no llevan importe';
  if (importe === null || importe === undefined) return exigirImporte ? `${ETIQUETA_TIPO[tipo]}: indique el importe` : null;
  if (!Number.isFinite(importe) || importe <= 0) return 'El importe debe ser mayor a 0';
  return null;
}

/**
 * La suma de los comprobantes con importe de una orden no puede pasar de su total (RN-16). `vigentes` son los importes con signo de los
 * que ya están registrados; `nuevo` el del que se agrega. Una orden sin total no se controla.
 */
export function superaLaOrden(totalOrden: number | null, vigentes: readonly number[], nuevo: number): boolean {
  if (totalOrden === null || !Number.isFinite(totalOrden)) return false;
  const suma = vigentes.reduce((a, v) => a + v, 0) + nuevo;
  return suma > totalOrden + 0.005;
}

/** Clave que no se puede repetir mientras el comprobante esté vigente (RN-17). */
export function claveDuplicado(idProveedor: number | null, tipo: TipoComprobante, serie: string, numero: string): string {
  return [idProveedor ?? 0, tipo, serie.trim().toUpperCase(), numero.trim().toUpperCase()].join('|');
}

/** Fecha de emisión válida y no futura. */
export function errorDeFecha(fecha: string, hoy: string): string | null {
  const valida = /^\d{4}-\d{2}-\d{2}$/.test(fecha) && new Date(`${fecha}T00:00:00Z`).toISOString().slice(0, 10) === fecha;
  if (!valida) return 'La fecha de emisión no es válida';
  if (fecha > hoy) return 'La fecha de emisión no puede ser futura';
  return null;
}
