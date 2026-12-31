/**
 * Reparto de un gasto entre obras y paquetes (plan 23, RN-05 a RN-10). Puro: sin Nest ni BD. Las sumas van en céntimos.
 */

export interface FilaReparto {
  id_centro_costo: number;
  /** `null` = gasto general de la obra (o un centro de costos sin paquetes); `undefined` = no se eligió. */
  id_ppto_paquete?: number | null;
  monto: number;
}

export interface ContextoReparto {
  /** Centros de costos cuyo presupuesto aprobado tiene paquetes. */
  conPaquetes: ReadonlySet<number>;
  /** Solo en el fondo fijo: la obra a la que va todo. */
  id_centro_costo_fondo?: number | null;
}

export type CodigoReparto = 'REPARTO_NO_CUADRA' | 'REPARTO_REPETIDO' | 'REPARTO_FUERA_DE_OBRA' | 'PAQUETE_REQUERIDO';

const centimos = (n: number): number => Math.round((n + Number.EPSILON) * 100);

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
