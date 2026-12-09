import { mesDe, mesesEntre } from '../shared/fechas.js';

/**
 * Meses de costos que deben estar cerrados para liquidar una obra (plan 18, RN-15): desde el mes en que empezó (o, si empezó antes de la
 * puesta en marcha del reparto, desde ese mes, RN-20) hasta el mes de su fin real. Sin fin real no se puede decir cuáles son: el requisito
 * «fin real» de la liquidación ya lo exige. Puro.
 */
export function mesesRequeridos(e: { mesInicioReparto: string; inicioObra: string | null; finReal: string | null }): string[] {
  if (e.finReal === null) return [];
  const desdeObra = e.inicioObra === null ? e.mesInicioReparto : mesDe(e.inicioObra);
  const desde = desdeObra > e.mesInicioReparto ? desdeObra : e.mesInicioReparto;
  return mesesEntre(desde, mesDe(e.finReal));
}

/** Los meses requeridos que todavía no están cerrados. */
export function mesesPendientes(requeridos: readonly string[], cerrados: ReadonlySet<string>): string[] {
  return requeridos.filter((m) => !cerrados.has(m));
}
