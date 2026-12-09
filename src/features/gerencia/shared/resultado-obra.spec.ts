import { calcularResultadoObra, porcentaje, type LineaGasto } from './resultado-obra.js';

const g = (bloque: LineaGasto['bloque'], codigo: string, monto: number, idRubro: number | null = 1): LineaGasto => ({ idRubro, codigo, nombre: codigo, bloque, monto });

/**
 * Cifras de la diapositiva 1 (Tambo Av. Pacasmayo – Gamma – Callao). La diapositiva muestra «marginado resultante» 59,331.28 y utilidad
 * 32,685.57; con los cuatro componentes redondeados que trae da 59,331.27 y 32,685.58 (un céntimo de redondeo del Excel original).
 */
const TAMBO = {
  comercial: 291403.75,
  meta: 190209.56,
  gastos: [
    // Costo directo real: S/ 199,386.90 en varias órdenes.
    g('DIRECTO', 'COSTO_DIRECTO', 165250.67, 1),
    g('DIRECTO', 'CARPINTERIA_METALICA', 730.17, 2),
    g('DIRECTO', 'COMPRA_ACTIVOS', 33406.06, 3),
    g('INDIRECTO', 'SALARIO_ADMINISTRATIVO', 17071.55, 4),
    g('GG_FIJO', 'SCTR', 13149.93, 5),
    g('GG_VARIABLE', 'JEFE_PROYECTOS', 29109.79, 6),
  ] satisfies LineaGasto[],
};

describe('calcularResultadoObra (golden: diapositiva 1)', () => {
  const r = calcularResultadoObra(TAMBO);

  it('el costo directo real y el marginado planificado salen de las cifras de la diapositiva', () => {
    expect(r.costo_directo.monto).toBe(199386.9);
    expect(r.meta.monto).toBe(190209.56);
    expect(r.marginado_planificado).toEqual({ monto: 101194.19, pct: 34.73 });
    expect(r.meta.pct).toBe(65.27);
  });

  it('indirectos, GG fijos y GG variables con su % del Comercial', () => {
    expect(r.indirectos).toEqual({ monto: 17071.55, pct: 5.86 });
    expect(r.gg_fijos).toEqual({ monto: 13149.93, pct: 4.51 });
    expect(r.gg_variables).toEqual({ monto: 29109.79, pct: 9.99 });
    expect(r.marginado_resultante.monto).toBe(59331.27);
  });

  it('el margen bruto y la utilidad real (11.2 %)', () => {
    expect(r.margen_bruto).toEqual({ monto: 92016.85, pct: 31.58 });
    expect(r.utilidad?.monto).toBe(32685.58);
    expect(Math.round(Math.abs((r.utilidad?.monto ?? 0) - 32685.57) * 100)).toBeLessThanOrEqual(1); // un céntimo de redondeo de la diapositiva
    expect(r.utilidad?.pct).toBeCloseTo(11.2, 0);
  });

  it('cuadra: Comercial = costo directo + indirectos + GG + utilidad', () => {
    const suma = r.costo_directo.monto + r.indirectos.monto + r.gg_fijos.monto + r.gg_variables.monto + (r.utilidad?.monto ?? 0);
    expect(Math.round(suma * 100)).toBe(Math.round(291403.75 * 100));
  });

  it('el detalle por rubro va por bloque y, dentro de él, de mayor a menor', () => {
    expect(r.rubros.map((x) => x.codigo)).toEqual(['COSTO_DIRECTO', 'COMPRA_ACTIVOS', 'CARPINTERIA_METALICA', 'SALARIO_ADMINISTRATIVO', 'SCTR', 'JEFE_PROYECTOS']);
    expect(r.rubros[0]).toMatchObject({ bloque: 'DIRECTO', monto: 165250.67, gastos: 1 });
  });
});

describe('calcularResultadoObra (reglas)', () => {
  it('sin Comercial no hay margen, utilidad ni porcentajes (RN-02), pero sí los costos', () => {
    const r = calcularResultadoObra({ comercial: null, meta: 1000, gastos: [g('DIRECTO', 'X', 400)] });
    expect(r.marginado_planificado).toBeNull();
    expect(r.margen_bruto).toBeNull();
    expect(r.utilidad).toBeNull();
    expect(r.costo_directo).toEqual({ monto: 400, pct: null });
    expect(r.meta).toEqual({ monto: 1000, pct: null });
  });

  it('un Comercial en 0 no divide por cero', () => {
    const r = calcularResultadoObra({ comercial: 0, meta: 0, gastos: [g('DIRECTO', 'X', 50)] });
    expect(r.utilidad).toEqual({ monto: -50, pct: null });
  });

  it('una obra sin gastos gana todo el Comercial', () => {
    const r = calcularResultadoObra({ comercial: 1000, meta: 700, gastos: [] });
    expect(r.utilidad).toEqual({ monto: 1000, pct: 100 });
    expect(r.rubros).toEqual([]);
  });

  it('los descuentos (montos negativos) restan del costo y una pérdida sale negativa', () => {
    const r = calcularResultadoObra({ comercial: 1000, meta: 700, gastos: [g('DIRECTO', 'A', 1200), g('DIRECTO', 'A', -100)] });
    expect(r.costo_directo.monto).toBe(1100);
    expect(r.utilidad).toEqual({ monto: -100, pct: -10 });
    expect(r.rubros).toHaveLength(1);
    expect(r.rubros[0]).toMatchObject({ monto: 1100, gastos: 2 });
  });

  it('suma en céntimos: 0.1 + 0.2 no deja residuos de punto flotante', () => {
    const r = calcularResultadoObra({ comercial: 1, meta: 0, gastos: [g('DIRECTO', 'A', 0.1), g('DIRECTO', 'A', 0.2)] });
    expect(r.costo_directo.monto).toBe(0.3);
    expect(r.utilidad?.monto).toBe(0.7);
  });

  it('un mismo código en bloques distintos son rubros distintos', () => {
    const r = calcularResultadoObra({ comercial: 100, meta: 0, gastos: [g('DIRECTO', 'A', 10), g('GG_FIJO', 'A', 5)] });
    expect(r.rubros).toHaveLength(2);
  });
});

describe('porcentaje', () => {
  it('redondea a 2 decimales y devuelve null sin base', () => {
    expect(porcentaje(1, 3)).toBe(33.33);
    expect(porcentaje(5, null)).toBeNull();
    expect(porcentaje(5, 0)).toBeNull();
  });
});
