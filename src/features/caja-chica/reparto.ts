/**
 * Reparto de un gasto entre obras y paquetes (plan 23, RN-05 a RN-10). Puro: sin Nest ni BD. Las sumas van en céntimos.
 */

export interface FilaReparto {
  id_centro_costo: number;
  /** `null` = gasto general de la obra (o un centro de costos sin paquetes); `undefined` = no se eligió. */
  id_ppto_paquete?: number | null;
  monto: number;
  /** Lo que se descuenta al contratista del paquete, de 0 a 100 (0 o ausente = no es deducible). */
  porcentaje_deducible?: number;
  /** Contrato al que se descuenta; se elige solo si el paquete tiene más de uno. */
  id_contrato?: number | null;
}

export interface ContextoReparto {
  /** Centros de costos cuyo presupuesto aprobado tiene paquetes. */
  conPaquetes: ReadonlySet<number>;
  /** Solo en el fondo fijo: la obra a la que va todo. */
  id_centro_costo_fondo?: number | null;
}

export type CodigoReparto = 'REPARTO_NO_CUADRA' | 'REPARTO_REPETIDO' | 'REPARTO_FUERA_DE_OBRA' | 'PAQUETE_REQUERIDO';

const centimos = (n: number): number => Math.round((n + Number.EPSILON) * 100);

/** Descuento de una fila (RN-07): monto × %, a 2 decimales y medio céntimo hacia arriba. Con enteros, para no arrastrar error binario. */
export function descuentoDeFila(monto: number, porcentaje: number): number {
  return Math.floor((centimos(monto) * Math.round(porcentaje * 100) + 5000) / 10000) / 100;
}

/** Contrato al que se descuenta una fila deducible, o por qué no se puede (RN-01 a RN-03). Una fila no deducible no lleva contrato. */
export function contratoDeFila(
  fila: Pick<FilaReparto, 'porcentaje_deducible' | 'id_contrato'>,
  contratistas: readonly { id_contrato: number | null; deducible: boolean; motivo: string | null }[],
): { id_contrato: number | null } | { codigo: 'PAQUETE_SIN_CONTRATISTA' | 'CONTRATISTA_REQUERIDO'; message: string } {
  if (!((fila.porcentaje_deducible ?? 0) > 0)) return { id_contrato: null };
  const posibles = contratistas.filter((c) => c.deducible && c.id_contrato !== null);
  if (posibles.length === 0) {
    const motivo = contratistas.find((c) => c.motivo)?.motivo;
    return { codigo: 'PAQUETE_SIN_CONTRATISTA', message: `No hay a quién descontar: ${motivo ?? 'el paquete no tiene contratista'}.` };
  }
  if (fila.id_contrato) {
    return posibles.some((c) => c.id_contrato === fila.id_contrato)
      ? { id_contrato: fila.id_contrato }
      : { codigo: 'PAQUETE_SIN_CONTRATISTA', message: 'El contratista elegido no tiene una orden vigente en ese paquete: elija de nuevo.' };
  }
  if (posibles.length > 1) return { codigo: 'CONTRATISTA_REQUERIDO', message: 'El paquete tiene más de un contratista: elija a cuál se descuenta.' };
  return { id_contrato: posibles[0].id_contrato };
}

/** Primer problema del reparto, o `null` si se puede guardar. */
export function errorReparto(filas: readonly FilaReparto[], monto: number, c: ContextoReparto): { codigo: CodigoReparto; message: string } | null {
  const suma = filas.reduce((a, f) => a + centimos(f.monto), 0);
  if (filas.length === 0 || filas.some((f) => centimos(f.monto) <= 0) || suma !== centimos(monto)) {
    return {
      codigo: 'REPARTO_NO_CUADRA',
      message: `El reparto suma S/ ${(suma / 100).toFixed(2)} y el gasto es de S/ ${monto.toFixed(2)}: cada fila lleva un monto y juntas suman el total.`,
    };
  }
  if (c.id_centro_costo_fondo && filas.some((f) => f.id_centro_costo !== c.id_centro_costo_fondo)) {
    return { codigo: 'REPARTO_FUERA_DE_OBRA', message: 'Los gastos del fondo fijo van a su obra: solo se reparten entre sus paquetes.' };
  }
  if (filas.some((f) => f.id_ppto_paquete === undefined && c.conPaquetes.has(f.id_centro_costo))) {
    return { codigo: 'PAQUETE_REQUERIDO', message: 'Elija el paquete de la obra, o «Gasto general de la obra» si no es de ninguno.' };
  }
  const claves = filas.map((f) => `${f.id_centro_costo}:${f.id_ppto_paquete ?? 0}`);
  if (new Set(claves).size !== claves.length) {
    return { codigo: 'REPARTO_REPETIDO', message: 'Hay dos filas con la misma obra y el mismo paquete: júntelas en una.' };
  }
  return null;
}
