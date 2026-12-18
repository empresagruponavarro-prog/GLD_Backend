import { acumuladoPorEnvios, combinarConAutomatico, type EnvioParaAvance } from './avance-envios.js';

// 2026-01-05 es lunes: la semana 1 va del 5 al 11 de enero, la 2 del 12 al 18, la 3 del 19 al 25.
const INICIO = '2026-01-07';
const atendido = (atendidoEn: string): EnvioParaAvance => ({ anulado: false, atendidoEn });
const abierto: EnvioParaAvance = { anulado: false, atendidoEn: null };
const semanas = (serie: (number | null)[]) => serie.map((v, i) => [i + 1, v] as const).filter(([, v]) => v !== null);

describe('acumuladoPorEnvios (RN-32)', () => {
  it('sin envíos atendidos no hay avance', () => {
    expect(semanas(acumuladoPorEnvios([abierto, abierto, abierto], INICIO))).toEqual([]);
    expect(semanas(acumuladoPorEnvios([], INICIO))).toEqual([]);
  });

  it('1 de 3 = 33,33 % en la semana de su despacho; cada envío suma en la suya', () => {
    const serie = acumuladoPorEnvios([atendido('2026-01-13'), atendido('2026-01-27'), abierto], INICIO);
    expect(semanas(serie)).toEqual([
      [2, 33.33],
      [4, 66.67],
    ]);
  });

  it('dos envíos en la misma semana dan el acumulado de los dos', () => {
    const serie = acumuladoPorEnvios([atendido('2026-01-13'), atendido('2026-01-15'), abierto], INICIO);
    expect(semanas(serie)).toEqual([[2, 66.67]]);
  });

  it('un despacho anterior al inicio cuenta en la semana 1 y uno posterior a la 16 no se muestra', () => {
    expect(semanas(acumuladoPorEnvios([atendido('2025-12-20'), abierto, abierto], INICIO))).toEqual([[1, 33.33]]);
    expect(semanas(acumuladoPorEnvios([atendido('2027-06-01'), abierto, abierto], INICIO))).toEqual([]);
  });

  it('con los tres atendidos llega a 100 %; un envío anulado deja de exigirse; uno agregado sube el total', () => {
    expect(acumuladoPorEnvios([atendido('2026-01-06'), atendido('2026-01-13'), atendido('2026-01-20')], INICIO).filter((v) => v !== null).at(-1)).toBe(100);
    const anulado: EnvioParaAvance = { anulado: true, atendidoEn: null };
    expect(semanas(acumuladoPorEnvios([atendido('2026-01-13'), anulado, abierto], INICIO))).toEqual([[2, 50]]);
    expect(semanas(acumuladoPorEnvios([atendido('2026-01-13'), abierto, abierto, abierto], INICIO))).toEqual([[2, 25]]);
  });
});

describe('combinarConAutomatico', () => {
  const n = (...v: (number | null)[]) => [...v, ...Array<null>(16 - v.length).fill(null)];

  it('sin nada escrito a mano usa lo automático', () => {
    expect(combinarConAutomatico(n(), n(null, 33.33, null, 66.67))).toEqual(n(null, 33.33, null, 66.67));
  });

  it('lo escrito a mano en una semana manda, aunque sea menor', () => {
    expect(combinarConAutomatico(n(null, 20), n(null, 33.33))).toEqual(n(null, 20));
  });

  it('lo automático no baja un acumulado ya informado', () => {
    expect(combinarConAutomatico(n(80), n(null, 33.33, null, 66.67))).toEqual(n(80));
    expect(combinarConAutomatico(n(40), n(null, 33.33, null, 66.67))).toEqual(n(40, null, null, 66.67));
  });
});
