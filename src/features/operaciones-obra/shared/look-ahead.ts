import { aDia, deDia, lunesDe, semanaDeFecha } from './control-avance/calendario.js';
import type { ObraEntrada } from './control-avance/control-avance.types.js';

/**
 * Look ahead (plan 20, T-25, RN-51 a RN-54). **Puro**: sin Nest ni BD. Las fórmulas son las de las cuatro obras de [L10]:
 *  - plazo del cliente = fin − inicio + 1;
 *  - plazo real = hoy − inicio + 1, hasta la entrega real si ya hubo;
 *  - días para la entrega = fin − hoy.
 */

export type Desempeno = 'AL_DIA' | 'MEDIO' | 'ATRASADO';

/** RN-53: puntos por debajo de lo programado hasta los que la obra sigue «al día» y hasta los que está «media». */
export const TOPE_AL_DIA = 5;
export const TOPE_MEDIO = 15;

export interface PlazosLookAhead {
  /** Negativo si el fin es anterior al inicio (RN-55). */
  plazoCliente: number;
  plazoReal: number;
  diasParaEntrega: number;
}

export function plazosLookAhead(e: { inicio: string; fin: string; hoy: string; entregaReal?: string | null }): PlazosLookAhead {
  const inicio = aDia(e.inicio);
  const hasta = e.entregaReal ? Math.min(aDia(e.hoy), aDia(e.entregaReal)) : aDia(e.hoy);
  return { plazoCliente: aDia(e.fin) - inicio + 1, plazoReal: hasta - inicio + 1, diasParaEntrega: aDia(e.fin) - aDia(e.hoy) };
}

/** RN-53: según cuántos puntos está el avance real por debajo del programado. Ir por delante cuenta como «al día». */
export function desempeno(real: number, programado: number): Desempeno {
  const atraso = programado - real;
  if (atraso <= TOPE_AL_DIA) return 'AL_DIA';
  return atraso <= TOPE_MEDIO ? 'MEDIO' : 'ATRASADO';
}

/** Lunes de la semana que contiene la fecha. */
export function lunesDeSemana(fecha: string): string {
  return deDia(lunesDe(aDia(fecha)));
}

/** Lunes siguiente: el corte con el que se proyecta lo programado (RN-52). */
export function lunesSiguiente(fecha: string): string {
  return deDia(lunesDe(aDia(fecha)) + 7);
}

/** Los seis días laborables de la semana (lunes a sábado) desde su lunes. */
export function diasDeLaSemana(lunes: string): string[] {
  const l = aDia(lunes);
  return Array.from({ length: 6 }, (_v, i) => deDia(l + i));
}

/** Calendario diario de una actividad: qué días laborables de la semana caen dentro de su inicio y fin. */
export function diasDeActividad(inicio: string, fin: string, lunes: string): boolean[] {
  const desde = aDia(inicio);
  const hasta = aDia(fin);
  return diasDeLaSemana(lunes).map((d) => aDia(d) >= desde && aDia(d) <= hasta);
}

/**
 * Fecha con la que se calcula la semana pedida: hoy si la semana ya empezó pero no terminó; el domingo si ya pasó («como quedó»); el
 * lunes si todavía no llega.
 */
export function fechaDeCalculo(lunes: string, hoy: string): string {
  const l = aDia(lunes);
  const h = aDia(hoy);
  if (h < l) return lunes;
  return h > l + 6 ? deDia(l + 6) : hoy;
}

/**
 * El motor siempre suma todo el avance escrito; para ver una semana pasada «como quedó» se descartan las semanas posteriores a la del
 * corte. Con el corte antes del inicio de la obra no queda ninguna.
 */
export function entradaHastaSemana(entrada: ObraEntrada, corte: string): ObraEntrada {
  const semana = semanaDeFecha(lunesDe(aDia(entrada.inicio)), aDia(corte));
  const recortar = (avance: (number | null)[] | null | undefined) => (avance ?? []).map((v, i) => (i + 1 <= semana ? v : null));
  return {
    ...entrada,
    partidas: entrada.partidas.map((p) => ({ ...p, subpartidas: p.subpartidas.map((s) => ({ ...s, avance: recortar(s.avance) })) })),
  };
}
