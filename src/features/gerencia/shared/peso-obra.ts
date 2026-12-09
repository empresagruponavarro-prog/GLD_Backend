import { diasDelMes, diasEnMes } from './fechas.js';

/**
 * Peso de una obra en el reparto de un mes (plan 18, RN-07 y RN-08): `Meta × días en ejecución en el mes ÷ días del mes`. Puro.
 *
 * Una obra con fin real cuenta desde su inicio hasta ese día, sea cual sea su estado de hoy. Sin fin real solo cuenta si hoy está en
 * ejecución; las que están en post venta, por liquidar, terminadas, suspendidas o por empezar no reciben reparto.
 */
export interface ObraParaPeso {
  inicio: string | null;
  finReal: string | null;
  /** Está en ejecución hoy (estado de la ficha). */
  enEjecucion: boolean;
  /** Costo directo Meta de la obra. */
  meta: number;
}

export function diasEnEjecucion(obra: Pick<ObraParaPeso, 'inicio' | 'finReal' | 'enEjecucion'>, mes: string): number {
  if (obra.inicio === null) return 0;
  if (obra.finReal === null && !obra.enEjecucion) return 0;
  return diasEnMes(mes, obra.inicio, obra.finReal);
}

export function pesoObra(obra: ObraParaPeso, mes: string): { dias: number; peso: number } {
  const dias = diasEnEjecucion(obra, mes);
  if (dias === 0 || obra.meta <= 0) return { dias, peso: 0 };
  return { dias, peso: (obra.meta * dias) / diasDelMes(mes) };
}
