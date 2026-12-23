/** Fechas del cierre mensual (plan 18). Puro: las fechas son `YYYY-MM-DD` y los meses `YYYY-MM`, sin zona horaria. */

export const FORMATO_MES = /^\d{4}-(0[1-9]|1[0-2])$/;
export const FORMATO_FECHA = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

/** Hoy en Lima (UTC−5, sin horario de verano). */
export function hoyLima(ahora: Date = new Date()): string {
  return new Date(ahora.getTime() - 5 * 3600_000).toISOString().slice(0, 10);
}

export const mesDe = (fecha: string): string => fecha.slice(0, 7);

export function diasDelMes(mes: string): number {
  const [a, m] = mes.split('-').map(Number);
  return new Date(Date.UTC(a, m, 0)).getUTCDate();
}

export const primerDia = (mes: string): string => `${mes}-01`;
export const ultimoDia = (mes: string): string => `${mes}-${String(diasDelMes(mes)).padStart(2, '0')}`;

export function mesSiguiente(mes: string): string {
  const [a, m] = mes.split('-').map(Number);
  return m === 12 ? `${a + 1}-01` : `${a}-${String(m + 1).padStart(2, '0')}`;
}

/** Meses desde `desde` hasta `hasta`, ambos incluidos; vacío si `desde` es posterior. */
export function mesesEntre(desde: string, hasta: string): string[] {
  const salida: string[] = [];
  for (let m = desde; m <= hasta; m = mesSiguiente(m)) salida.push(m);
  return salida;
}

/** Días (inclusive) en que [inicio, fin] coincide con el mes; 0 si no coincide. Las fechas nulas dejan el extremo abierto. */
export function diasEnMes(mes: string, inicio: string | null, fin: string | null): number {
  const desde = inicio !== null && inicio > primerDia(mes) ? inicio : primerDia(mes);
  const hasta = fin !== null && fin < ultimoDia(mes) ? fin : ultimoDia(mes);
  if (desde > hasta) return 0;
  const [a1, m1, d1] = desde.split('-').map(Number);
  const [a2, m2, d2] = hasta.split('-').map(Number);
  return Math.round((Date.UTC(a2, m2 - 1, d2) - Date.UTC(a1, m1 - 1, d1)) / 86_400_000) + 1;
}

/** Un mes ya cerrado y el momento en que se cerró. */
export interface CierreDeMes {
  mes: string;
  /** ISO de `cerrado_en`. */
  cerradoEn: string;
}

/**
 * Mes al que pertenece un pago en la bolsa (plan 18, RN-11): el de su fecha de pago, salvo que ese mes ya estuviera cerrado cuando se
 * registró; entonces entra en el siguiente mes abierto («posterior al cierre»).
 */
export function mesDelPago(fechaPago: string, registradoEn: string, cierres: readonly CierreDeMes[]): string {
  const porMes = new Map(cierres.map((c) => [c.mes, c.cerradoEn]));
  let mes = mesDe(fechaPago);
  for (;;) {
    const cerradoEn = porMes.get(mes);
    if (cerradoEn === undefined || registradoEn <= cerradoEn) return mes;
    mes = mesSiguiente(mes);
  }
}
