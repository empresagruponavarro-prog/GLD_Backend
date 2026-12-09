/**
 * Resultado económico de una obra (plan 18, RN-01 a RN-02, D 1 del análisis). Puro: sin Nest ni BD.
 *
 *   Utilidad = Comercial − costo directo real − costos indirectos − gastos generales fijos − gastos generales variables
 *
 * Todo va en soles y sin IGV. Los importes se suman en céntimos enteros para que los totales cuadren siempre; los porcentajes son
 * sobre el **Comercial** (como en la diapositiva) y salen con 2 decimales. Sin Comercial no hay margen ni utilidad (RN-02): quedan en `null`.
 */

export type BloqueGasto = 'DIRECTO' | 'INDIRECTO' | 'GG_FIJO' | 'GG_VARIABLE';

export const BLOQUES_GASTO: readonly BloqueGasto[] = ['DIRECTO', 'INDIRECTO', 'GG_FIJO', 'GG_VARIABLE'];

/** Un gasto ya clasificado: lo que se suma al resultado de la obra. `monto` puede ser negativo (descuentos a contratistas). */
export interface LineaGasto {
  idRubro: number | null;
  codigo: string;
  nombre: string;
  bloque: BloqueGasto;
  /** Soles, sin IGV. */
  monto: number;
}

export interface EntradaResultadoObra {
  /** Lo pactado con el cliente, sin IGV; `null` = «Comercial pendiente». */
  comercial: number | null;
  /** Costo directo Meta de los presupuestos de la obra. */
  meta: number;
  gastos: readonly LineaGasto[];
}

/** Un importe con su peso sobre el Comercial; `pct` es `null` si no hay Comercial. */
export interface Cifra {
  monto: number;
  pct: number | null;
}

export interface RubroDelResultado {
  id_rubro: number | null;
  codigo: string;
  nombre: string;
  bloque: BloqueGasto;
  monto: number;
  pct: number | null;
  /** Cuántos gastos suma. */
  gastos: number;
}

export interface ResultadoObra {
  comercial: number | null;
  meta: Cifra;
  /** Comercial − Meta: lo que se pensaba ganar antes de ejecutar. */
  marginado_planificado: Cifra | null;
  costo_directo: Cifra;
  indirectos: Cifra;
  gg_fijos: Cifra;
  gg_variables: Cifra;
  /** Indirectos + GG fijos + GG variables: el «marginado resultante» de la diapositiva 1. */
  marginado_resultante: Cifra;
  /** Comercial − costo directo real. */
  margen_bruto: Cifra | null;
  utilidad: Cifra | null;
  /** Detalle por rubro, en el orden de los bloques y de mayor a menor monto. */
  rubros: RubroDelResultado[];
}

const aCentimos = (n: number): number => Math.round((n + Number.EPSILON) * 100);
const deCentimos = (c: number): number => c / 100;

/** Porcentaje con 2 decimales; `null` sin base o con base 0. */
export function porcentaje(monto: number, base: number | null): number | null {
  if (base === null || base === 0) return null;
  return Math.round((monto / base) * 10000) / 100;
}

export function calcularResultadoObra(entrada: EntradaResultadoObra): ResultadoObra {
  const comercial = entrada.comercial;
  const baseCentimos = comercial === null ? null : aCentimos(comercial);
  const cifra = (centimos: number): Cifra => ({ monto: deCentimos(centimos), pct: porcentaje(centimos, baseCentimos) });

  const porRubro = new Map<string, { linea: LineaGasto; centimos: number; gastos: number }>();
  const porBloque: Record<BloqueGasto, number> = { DIRECTO: 0, INDIRECTO: 0, GG_FIJO: 0, GG_VARIABLE: 0 };
  for (const g of entrada.gastos) {
    const c = aCentimos(g.monto);
    porBloque[g.bloque] += c;
    const clave = `${g.bloque}|${g.idRubro ?? g.codigo}`;
    const acumulado = porRubro.get(clave);
    if (acumulado) {
      acumulado.centimos += c;
      acumulado.gastos += 1;
    } else porRubro.set(clave, { linea: g, centimos: c, gastos: 1 });
  }

  const orden = new Map(BLOQUES_GASTO.map((b, i) => [b, i]));
  const rubros: RubroDelResultado[] = [...porRubro.values()]
    .sort((a, b) => (orden.get(a.linea.bloque) ?? 0) - (orden.get(b.linea.bloque) ?? 0) || b.centimos - a.centimos || a.linea.nombre.localeCompare(b.linea.nombre))
    .map(({ linea, centimos, gastos }) => ({
      id_rubro: linea.idRubro,
      codigo: linea.codigo,
      nombre: linea.nombre,
      bloque: linea.bloque,
      monto: deCentimos(centimos),
      pct: porcentaje(centimos, baseCentimos),
      gastos,
    }));

  const metaC = aCentimos(entrada.meta);
  const resultanteC = porBloque.INDIRECTO + porBloque.GG_FIJO + porBloque.GG_VARIABLE;
  const brutoC = baseCentimos === null ? null : baseCentimos - porBloque.DIRECTO;

  return {
    comercial,
    meta: cifra(metaC),
    marginado_planificado: baseCentimos === null ? null : cifra(baseCentimos - metaC),
    costo_directo: cifra(porBloque.DIRECTO),
    indirectos: cifra(porBloque.INDIRECTO),
    gg_fijos: cifra(porBloque.GG_FIJO),
    gg_variables: cifra(porBloque.GG_VARIABLE),
    marginado_resultante: cifra(resultanteC),
    margen_bruto: brutoC === null ? null : cifra(brutoC),
    utilidad: brutoC === null ? null : cifra(brutoC - resultanteC),
    rubros,
  };
}
