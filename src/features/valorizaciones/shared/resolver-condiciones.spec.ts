import { CONDICIONES_SIN_CONFIGURAR, resolverCondiciones, type CondicionTipoServicio, type CondicionesCotizacion } from './resolver-condiciones.js';

const fila = (adelantoPorcentaje: number, extra: Partial<CondicionTipoServicio> = {}): CondicionTipoServicio => ({
  ...CONDICIONES_SIN_CONFIGURAR,
  adelantoPorcentaje,
  ...extra,
});
const origenes = { porPaquete: fila(20), porLinea: fila(30), generales: fila(5) };
const SIN_DATO: CondicionesCotizacion = { adelantoPorcentaje: null, garantiaPorcentaje: null, numeroValorizaciones: null, mesesGarantia: null };

describe('resolverCondiciones (plan 15, RN-05)', () => {
  it('con paquete manda la categoría del paquete, no la de la línea de mayor monto', () => {
    expect(resolverCondiciones(null, { ...origenes, tienePaquete: true }).adelantoPorcentaje).toBe(20);
  });

  it('con paquete cuya categoría no tiene fila van las generales (no la línea)', () => {
    expect(resolverCondiciones(null, { ...origenes, tienePaquete: true, porPaquete: null }).adelantoPorcentaje).toBe(5);
  });

  it('sin paquete manda la línea de mayor monto y, sin fila, las generales', () => {
    expect(resolverCondiciones(null, { ...origenes, tienePaquete: false }).adelantoPorcentaje).toBe(30);
    expect(resolverCondiciones(null, { ...origenes, tienePaquete: false, porLinea: null }).adelantoPorcentaje).toBe(5);
  });

  it('sin ninguna fila configurada usa 15 · 10 · 3 valorizaciones · 3 meses', () => {
    expect(resolverCondiciones(SIN_DATO, { tienePaquete: false, porPaquete: null, porLinea: null, generales: null })).toEqual(CONDICIONES_SIN_CONFIGURAR);
  });

  it('la cotización manda campo por campo y lo demás sale del tipo de servicio', () => {
    const r = resolverCondiciones(
      { ...SIN_DATO, adelantoPorcentaje: 40, numeroValorizaciones: 5 },
      { ...origenes, tienePaquete: true, porPaquete: fila(20, { garantiaPorcentaje: 7, mesesGarantia: 12, condicionesGenerales: 'G' }) },
    );
    expect(r).toMatchObject({ adelantoPorcentaje: 40, numeroValorizaciones: 5, garantiaPorcentaje: 7, mesesGarantia: 12, condicionesGenerales: 'G' });
  });

  it('un 0 escrito en la cotización es un dato, no «sin dato»', () => {
    const r = resolverCondiciones(
      { adelantoPorcentaje: 0, garantiaPorcentaje: 0, numeroValorizaciones: 1, mesesGarantia: 0 },
      { ...origenes, tienePaquete: true },
    );
    expect(r).toMatchObject({ adelantoPorcentaje: 0, garantiaPorcentaje: 0, numeroValorizaciones: 1, mesesGarantia: 0 });
  });
});
