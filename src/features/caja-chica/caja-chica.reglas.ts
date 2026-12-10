/**
 * Reglas de la caja chica (sin base de datos ni HTTP, para poder probarlas solas).
 * Un fondo lo constituye Administración a cargo de un responsable; el saldo baja con cada gasto y vuelve a subir cuando
 * la rendición se aprueba y Tesorería la paga (el gasto queda «repuesto»).
 */

export const ESTADOS_RENDICION = ['BORRADOR', 'EN_REVISION', 'OBSERVADA', 'APROBADA', 'PAGADA', 'ANULADA'] as const;
export type EstadoRendicion = (typeof ESTADOS_RENDICION)[number];

export const ESTADOS_FONDO = ['ABIERTO', 'CERRADO'] as const;
export type EstadoFondo = (typeof ESTADOS_FONDO)[number];

/** Rendiciones que todavía se están revisando: mientras haya una, no se ajusta el monto del fondo. */
export const REND_SIN_APROBAR: readonly EstadoRendicion[] = ['BORRADOR', 'EN_REVISION', 'OBSERVADA'];

export const r2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

export const soles = (n: number): string => `S/ ${r2(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Fecha de hoy en Lima, `AAAA-MM-DD`. */
export const hoyLima = (): string => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Lima' });

/** Saldo = lo entregado menos lo gastado que todavía no se repuso. */
export const saldoDelFondo = (entregado: number, gastadoSinReponer: number): number => r2(entregado - gastadoSinReponer);

export const normalizarComprobante = (c: string | null | undefined): string => (c ?? '').replace(/\s+/g, ' ').trim().toUpperCase();

export interface DatosGasto {
  fecha: string;
  monto: number;
  descripcion: string;
  comprobante?: string | null;
  nota?: string | null;
  destino: string;
}

export interface ContextoGasto {
  hoy: string;
  saldo: number;
  fondoAbierto: boolean;
  comprobanteRepetido: boolean;
}

/** Primer problema del gasto, o `null` si se puede registrar. */
export function errorGasto(g: DatosGasto, c: ContextoGasto): string | null {
  if (!c.fondoAbierto) return 'El fondo está cerrado: no admite más gastos.';
  if (!(g.monto > 0)) return 'El monto debe ser mayor que cero.';
  if (!g.descripcion.trim()) return 'Escriba qué se compró o pagó.';
  if (!g.destino.trim()) return 'Indique el destino del gasto.';
  if (g.fecha > c.hoy) return 'La fecha del gasto no puede ser futura.';
  if (c.comprobanteRepetido) return `El comprobante ${normalizarComprobante(g.comprobante)} ya está registrado en este fondo.`;
  if (r2(g.monto) > c.saldo && !(g.nota ?? '').trim()) return `El gasto supera el saldo disponible (${soles(c.saldo)}). Explique el motivo en la nota.`;
  return null;
}

export interface ContextoAjuste {
  estado: EstadoFondo;
  entregado: number;
  gastadoSinReponer: number;
  rendicionesSinAprobar: number;
}

/** Primer problema del ajuste de monto, o `null`. */
export function errorAjuste(nuevo: number, motivo: string, c: ContextoAjuste): string | null {
  if (c.estado !== 'ABIERTO') return 'El fondo está cerrado.';
  if (!(nuevo > 0)) return 'El nuevo monto debe ser mayor que cero.';
  if (r2(nuevo) === r2(c.entregado)) return 'El nuevo monto es igual al actual.';
  if (!motivo.trim()) return 'Escriba el motivo del ajuste.';
  if (c.rendicionesSinAprobar > 0) return 'Hay una rendición sin aprobar. Termine su revisión antes de ajustar el monto.';
  if (r2(nuevo) < r2(c.gastadoSinReponer)) return `El nuevo monto no puede ser menor a lo ya gastado sin reponer (${soles(c.gastadoSinReponer)}).`;
  return null;
}

/** Un fondo solo se cierra cuando no queda nada gastado sin reponer. */
export function errorCierre(estado: EstadoFondo, gastadoSinReponer: number): string | null {
  if (estado !== 'ABIERTO') return 'El fondo ya está cerrado.';
  if (r2(gastadoSinReponer) > 0) return 'El fondo tiene gastos que aún no se reponen. Rinda, apruebe y pague antes de cerrarlo.';
  return null;
}

export type AccionRendicion = 'enviar' | 'observar' | 'aprobar' | 'anular' | 'pagar';

const TRANSICIONES: Readonly<Record<AccionRendicion, { desde: readonly EstadoRendicion[]; hacia: EstadoRendicion }>> = {
  enviar: { desde: ['BORRADOR', 'OBSERVADA'], hacia: 'EN_REVISION' },
  observar: { desde: ['EN_REVISION'], hacia: 'OBSERVADA' },
  aprobar: { desde: ['EN_REVISION'], hacia: 'APROBADA' },
  anular: { desde: ['EN_REVISION', 'APROBADA'], hacia: 'ANULADA' },
  pagar: { desde: ['APROBADA'], hacia: 'PAGADA' },
};

/** Estado al que pasa la rendición con esa acción, o el texto del problema. */
export function transicion(estado: EstadoRendicion, accion: AccionRendicion): { hacia: EstadoRendicion } | { error: string } {
  const t = TRANSICIONES[accion];
  if (t.desde.includes(estado)) return { hacia: t.hacia };
  if (estado === 'PAGADA') return { error: 'La rendición ya está pagada; no admite más cambios.' };
  if (estado === 'ANULADA') return { error: 'La rendición está anulada.' };
  return { error: `No se puede ${accion} una rendición en estado ${estado}.` };
}

/** Siguiente número de rendición a partir de los existentes (`RC-0001`). */
export function siguienteNumeroRendicion(existentes: readonly string[]): string {
  const max = existentes.reduce((m, n) => Math.max(m, Number.parseInt(n.split('-')[1] ?? '0', 10) || 0), 0);
  return `RC-${String(max + 1).padStart(4, '0')}`;
}
