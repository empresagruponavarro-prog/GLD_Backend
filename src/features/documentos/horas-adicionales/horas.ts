/**
 * Horas adicionales de una orden de servicio de pago simple (plan 20, F5, RN-05 a RN-08). **Puro**: sin Nest ni BD.
 *
 * Registra el residente, aprueba el jefe de proyecto de la obra (otra persona) y, al aprobar, nace una OS adicional del mismo proveedor y
 * paquete. La orden original no cambia.
 */

export const ESTADOS_HORA = ['REGISTRADA', 'APROBADA', 'ANULADA'] as const;
export type EstadoHora = (typeof ESTADOS_HORA)[number];

export const HORAS_MAXIMAS = 1000;

const centimos = (v: number): number => Math.round((v + Number.EPSILON) * 100) / 100;

/** Importe sin IGV de las horas: horas × tarifa, a céntimos. */
export function montoDeHoras(horas: number, tarifa: number): number {
  return centimos(horas * tarifa);
}

/**
 * Tarifa de la hora (RN-06): la que escribe quien registra y, si no escribe ninguna, la de la cotización del paquete. Sin ninguna de las
 * dos no se puede registrar.
 */
export function tarifaElegida(escrita: number | null | undefined, cotizada: number | null | undefined): number | null {
  if (escrita !== null && escrita !== undefined) return escrita;
  if (cotizada !== null && cotizada !== undefined && cotizada > 0) return cotizada;
  return null;
}

/**
 * RN-08: con las horas, ¿lo comprometido en el paquete pasa de su Meta? Todo en soles y sin IGV. Un paquete sin Meta (0) no se controla,
 * igual que en los envíos.
 */
export function superaMeta(e: { meta: number; comprometido: number; nuevo: number }): boolean {
  return e.meta > 0 && e.comprometido + e.nuevo > e.meta + 0.005;
}

/** Quien aprueba no puede ser quien registró (RN-07). */
export function esLaMismaPersona(registradoPor: string | null | undefined, aprobador: string): boolean {
  return !!registradoPor && registradoPor === aprobador;
}

/** Las condiciones de la OS adicional: pago simple, todo adelantado, sin garantía (RN-01, RN-05). */
export const CONTRATO_ADICIONAL = { adelantoPorcentaje: 100, garantiaPorcentaje: 0, numeroValorizaciones: 1, mesesGarantia: 0 } as const;
