import { LARGO_NOMBRE } from './paquetes.js';

/**
 * Nombre del paquete que resulta de unir varios (plan 16, RN-01 y RN-02): «ENCHAPE + CIVIL», en el orden recibido. Un nombre que ya
 * venía compuesto se separa en sus partes, así ninguna se repite. Sobre el largo de la columna se recorta y se avisa.
 */
const SEPARADOR = ' + ';

export function nombreUnion(nombres: readonly string[]): { nombre: string; recortado: boolean } {
  const partes = new Map<string, string>();
  for (const parte of nombres.flatMap((n) => n.split(/\s+\+\s+/))) {
    const limpia = parte.trim();
    if (limpia && !partes.has(limpia.toUpperCase())) partes.set(limpia.toUpperCase(), limpia);
  }
  const completo = [...partes.values()].join(SEPARADOR);
  if (completo.length <= LARGO_NOMBRE) return { nombre: completo, recortado: false };
  // El corte no debe dejar un «+» colgando al final.
  return { nombre: completo.slice(0, LARGO_NOMBRE).replace(/[\s+]+$/, ''), recortado: true };
}
