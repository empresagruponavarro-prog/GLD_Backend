/**
 * Documentos por obra (plan 20, F7): reglas puras. Los estados, la fecha límite y «completa» no se guardan: se calculan al leer.
 * Los días son de calendario (RN-61).
 */

export const REGLAS_PLAZO = ['DIAS_DESDE_INICIO', 'DIAS_DESPUES_ENTREGA', 'ANTES_ENTREGA', 'PRE_ENTREGA', 'MANUAL', 'SIN_PLAZO'] as const;
export type ReglaPlazo = (typeof REGLAS_PLAZO)[number];

export const ESTADOS_DOCUMENTO = ['PENDIENTE', 'ENVIADO', 'OBSERVADO', 'APROBADO', 'NO_APLICA'] as const;
export type EstadoDocumento = (typeof ESTADOS_DOCUMENTO)[number];

export const ETIQUETA_REGLA: Record<ReglaPlazo, string> = {
  DIAS_DESDE_INICIO: 'Días desde el inicio de obra',
  DIAS_DESPUES_ENTREGA: 'Días después de la entrega',
  ANTES_ENTREGA: 'Antes de la entrega',
  PRE_ENTREGA: 'En la preentrega',
  MANUAL: 'Cuando lo pide el cliente (se escribe la fecha)',
  SIN_PLAZO: 'Sin plazo',
};

/** Las reglas que piden la cantidad de días. */
export const REGLAS_CON_DIAS: ReadonlySet<ReglaPlazo> = new Set<ReglaPlazo>(['DIAS_DESDE_INICIO', 'DIAS_DESPUES_ENTREGA']);

/** Los días clave de la obra de los que cuelgan los plazos. */
export interface FechasObra {
  /** Inicio de obra. */
  inicio: string | null;
  /** Día de la preentrega al cliente. */
  preEntrega: string | null;
  /** Entrega: el fin vigente de la obra (con sus reprogramaciones). */
  entrega: string | null;
}

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Suma días de calendario a `YYYY-MM-DD`; `null` si la fecha no es válida. */
export function sumarDias(fecha: string, dias: number): string | null {
  const m = ISO.exec(fecha);
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (Number.isNaN(d.getTime())) return null;
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

/**
 * Fecha límite de un documento: la escrita a mano en la obra manda; si no, la que da su regla con los días clave de la obra. Sin el día del
 * que cuelga (obra sin fecha de preentrega, por ejemplo) o sin plazo, no hay fecha.
 */
export function fechaLimite(regla: ReglaPlazo, dias: number | null, manual: string | null, obra: FechasObra): string | null {
  if (manual) return manual;
  switch (regla) {
    case 'DIAS_DESDE_INICIO':
      return obra.inicio ? sumarDias(obra.inicio, dias ?? 0) : null;
    case 'DIAS_DESPUES_ENTREGA':
      return obra.entrega ? sumarDias(obra.entrega, dias ?? 0) : null;
    case 'ANTES_ENTREGA':
      return obra.entrega;
    case 'PRE_ENTREGA':
      return obra.preEntrega;
    default:
      return null;
  }
}

/** Vencido: pasó su fecha límite y no se envió (RN-62). Observado ya se envió, así que no vence. */
export function estaVencido(estado: EstadoDocumento, limite: string | null, hoy: string): boolean {
  return estado === 'PENDIENTE' && limite !== null && limite < hoy;
}

/** La obra está completa (la casilla «EST.») cuando todos sus documentos están Enviados, Aprobados o No aplican (RN-65). */
export function obraCompleta(estados: readonly EstadoDocumento[]): boolean {
  return estados.length > 0 && estados.every((e) => e === 'ENVIADO' || e === 'APROBADO' || e === 'NO_APLICA');
}

export interface ConteoDocumentos {
  total: number;
  pendientes: number;
  enviados: number;
  observados: number;
  aprobados: number;
  no_aplica: number;
  vencidos: number;
}

export function contarDocumentos(docs: readonly { estado: EstadoDocumento; vencido: boolean }[]): ConteoDocumentos {
  const c: ConteoDocumentos = { total: docs.length, pendientes: 0, enviados: 0, observados: 0, aprobados: 0, no_aplica: 0, vencidos: 0 };
  for (const d of docs) {
    if (d.estado === 'PENDIENTE') c.pendientes++;
    else if (d.estado === 'ENVIADO') c.enviados++;
    else if (d.estado === 'OBSERVADO') c.observados++;
    else if (d.estado === 'APROBADO') c.aprobados++;
    else c.no_aplica++;
    if (d.vencido) c.vencidos++;
  }
  return c;
}

/**
 * Documentos que avisan en la liquidación (RN-66): todo lo que no está Enviado, Aprobado ni No aplica. No la bloquean.
 */
export function pendientesParaLiquidar(docs: readonly { nombre: string; estado: EstadoDocumento }[]): string[] {
  return docs.filter((d) => d.estado === 'PENDIENTE' || d.estado === 'OBSERVADO').map((d) => `${d.nombre} (${d.estado === 'OBSERVADO' ? 'observado' : 'pendiente'})`);
}

/** Texto sin tildes, en mayúsculas y con los espacios recortados, para comparar lo que escribe el Excel. */
export function normalizarTexto(t: unknown): string {
  return String(t ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
}

export interface EstadoLeido {
  estado: EstadoDocumento;
  /** Solo con «No aplica»: lo que decía el Excel (REMODELACIÓN, NO SOLICITARON). */
  motivo?: string;
}

/** Los estados del Excel pasan a los del sistema (RN-60); `null` si el texto no se reconoce (no se inventa). */
export function convertirEstadoExcel(texto: unknown): EstadoLeido | null {
  const t = normalizarTexto(texto);
  if (t === '' || t === 'PENDIENTE' || t === 'PENDIENTE DE ENVIO' || t === 'FALSE' || t === 'FALSO') return { estado: 'PENDIENTE' };
  if (t === 'ENVIADO' || t === 'RECIBIDO' || t === 'PENDIENTE REVISION') return { estado: 'ENVIADO' };
  if (t === 'OBSERVADO' || t === 'INCOMPLETO') return { estado: 'OBSERVADO' };
  if (t === 'APROBADO' || t === 'COMPLETO') return { estado: 'APROBADO' };
  if (t === 'REMODELACION' || t === 'NO SOLICITARON') return { estado: 'NO_APLICA', motivo: t === 'REMODELACION' ? 'REMODELACIÓN' : 'NO SOLICITARON' };
  return null;
}

const AVANCE: Record<EstadoDocumento, number> = { PENDIENTE: 0, OBSERVADO: 1, ENVIADO: 2, APROBADO: 3, NO_APLICA: 4 };

/** Con varias columnas para un mismo documento (digital y físico, cuatro especialidades) queda la menos avanzada. */
export function combinarEstados(estados: readonly EstadoLeido[]): EstadoLeido | null {
  if (estados.length === 0) return null;
  const sinNoAplica = estados.filter((e) => e.estado !== 'NO_APLICA');
  if (sinNoAplica.length === 0) return estados[0];
  return sinNoAplica.reduce((a, b) => (AVANCE[b.estado] < AVANCE[a.estado] ? b : a));
}
