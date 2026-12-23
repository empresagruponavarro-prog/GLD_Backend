import { diasDelMes, diasEnMes, hoyLima, mesDelPago, mesesEntre, ultimoDia } from './fechas.js';
import { diasEnEjecucion, pesoObra } from './peso-obra.js';
import { repartir, repartirCentimos, type GastoARepartir, type ObraReceptora } from './reparto.js';

const suma = (xs: { monto: number }[]) => Math.round(xs.reduce((a, x) => a + Math.round(x.monto * 100), 0));
const obra = (idCentroCosto: number, peso: number, personas: number[] = []): ObraReceptora => ({ idCentroCosto, peso, personas });
const comun = (idRubro: number, monto: number): GastoARepartir => ({ idRubro, forma: 'COMUN', idAnexo: null, monto });

describe('fechas', () => {
  it('días del mes, último día, meses entre y hoy en Lima', () => {
    expect(diasDelMes('2026-02')).toBe(28);
    expect(diasDelMes('2028-02')).toBe(29);
    expect(ultimoDia('2026-10')).toBe('2026-10-31');
    expect(mesesEntre('2026-10', '2027-01')).toEqual(['2026-10', '2026-11', '2026-12', '2027-01']);
    expect(mesesEntre('2026-11', '2026-10')).toEqual([]);
    expect(hoyLima(new Date('2026-12-10T03:00:00Z'))).toBe('2026-12-09'); // aún es el 9 en Lima
  });
  it('días en el mes de un intervalo con extremos abiertos', () => {
    expect(diasEnMes('2026-10', '2026-10-10', '2026-10-20')).toBe(11);
    expect(diasEnMes('2026-10', '2026-09-01', null)).toBe(31);
    expect(diasEnMes('2026-10', '2026-11-01', null)).toBe(0);
    expect(diasEnMes('2026-10', null, '2026-09-30')).toBe(0);
  });
});

describe('peso-obra', () => {
  const base = { inicio: '2026-10-01', finReal: null, enEjecucion: true, meta: 3100 };
  it('Meta × días en ejecución ÷ días del mes', () => {
    expect(pesoObra(base, '2026-10')).toEqual({ dias: 31, peso: 3100 });
    expect(pesoObra({ ...base, inicio: '2026-10-16' }, '2026-10')).toEqual({ dias: 16, peso: 1600 });
  });
  it('con fin real cuenta hasta ese día aunque hoy ya no esté en ejecución', () => {
    expect(diasEnEjecucion({ inicio: '2026-09-01', finReal: '2026-10-10', enEjecucion: false }, '2026-10')).toBe(10);
    expect(diasEnEjecucion({ inicio: '2026-09-01', finReal: '2026-10-10', enEjecucion: false }, '2026-11')).toBe(0);
  });
  it('sin fin real, solo recibe si está en ejecución; sin inicio o sin Meta no pesa', () => {
    expect(pesoObra({ ...base, enEjecucion: false }, '2026-10').peso).toBe(0);
    expect(pesoObra({ ...base, inicio: null }, '2026-10').peso).toBe(0);
    expect(pesoObra({ ...base, meta: 0 }, '2026-10')).toMatchObject({ dias: 31, peso: 0 });
  });
});

describe('repartirCentimos', () => {
  it('las partes suman exactamente el total (objetivo acumulado)', () => {
    const partes = repartirCentimos(10000, [1, 1, 1]);
    expect(partes.reduce((a, p) => a + p, 0)).toBe(10000);
    expect(partes).toEqual([3333, 3334, 3333]);
  });
  it('pesos en 0 no reciben y un total de pesos 0 reparte 0', () => {
    expect(repartirCentimos(100, [0, 2, 0])).toEqual([0, 100, 0]);
    expect(repartirCentimos(100, [0, 0])).toEqual([0, 0]);
  });
});

describe('repartir', () => {
  it('reparte un gasto común por peso y cuadra al céntimo', () => {
    const r = repartir([comun(1, 1000.01)], [obra(1, 3), obra(2, 2), obra(3, 5)]);
    expect(suma(r.asignaciones)).toBe(100001);
    expect(r.asignaciones.map((a) => a.idCentroCosto)).toEqual([1, 2, 3]);
    expect(r.asignaciones.map((a) => a.monto)).toEqual([300, 200.01, 500]);
    expect(r.repartido).toBe(1000.01);
    expect(r.sinReceptor).toEqual([]);
  });

  it('una obra con peso 0 (0 días) no recibe', () => {
    const r = repartir([comun(1, 100)], [obra(1, 0), obra(2, 4)]);
    expect(r.asignaciones).toEqual([{ idCentroCosto: 2, idRubro: 1, idAnexo: null, peso: 1, monto: 100 }]);
  });

  it('bolsa en 0 no asigna nada', () => {
    expect(repartir([comun(1, 0)], [obra(1, 1)]).asignaciones).toEqual([]);
  });

  it('sin obras que reciban el gasto queda sin receptor', () => {
    const r = repartir([comun(1, 100)], [obra(1, 0)]);
    expect(r.asignaciones).toEqual([]);
    expect(r.sinReceptor).toHaveLength(1);
    expect(r.repartido).toBe(0);
  });

  it('un gasto por persona va solo a las obras donde figura', () => {
    const sueldo: GastoARepartir = { idRubro: 9, forma: 'PERSONA', idAnexo: 77, monto: 1000 };
    const r = repartir([sueldo], [obra(1, 1, [77]), obra(2, 1, [88]), obra(3, 3, [77])]);
    expect(r.asignaciones.map((a) => [a.idCentroCosto, a.monto])).toEqual([
      [1, 250],
      [3, 750],
    ]);
    expect(r.personasSinObra).toEqual([]);
  });

  it('una persona con una sola obra la carga entera; sin obra va como gasto común', () => {
    const una = repartir([{ idRubro: 9, forma: 'PERSONA', idAnexo: 77, monto: 500 }], [obra(1, 1, [77]), obra(2, 9)]);
    expect(una.asignaciones).toEqual([{ idCentroCosto: 1, idRubro: 9, idAnexo: 77, peso: 1, monto: 500 }]);
    const ninguna = repartir([{ idRubro: 9, forma: 'PERSONA', idAnexo: 99, monto: 100 }], [obra(1, 1), obra(2, 3)]);
    expect(ninguna.personasSinObra).toHaveLength(1);
    expect(suma(ninguna.asignaciones)).toBe(10000);
  });

  it('agrupa por obra, rubro y persona, y es independiente del orden de entrada', () => {
    const gastos = [comun(1, 10), comun(1, 20), comun(2, 5)];
    const a = repartir(gastos, [obra(2, 1), obra(1, 1)]);
    const b = repartir([...gastos].reverse(), [obra(1, 1), obra(2, 1)]);
    expect(a.asignaciones).toEqual(b.asignaciones);
    expect(a.asignaciones.find((x) => x.idCentroCosto === 1 && x.idRubro === 1)?.monto).toBe(15);
    expect(suma(a.asignaciones)).toBe(3500);
  });

  it('empates de peso: cuadra y reparte lo más parejo posible', () => {
    const r = repartir([comun(1, 0.05)], [obra(1, 1), obra(2, 1), obra(3, 1)]);
    expect(suma(r.asignaciones)).toBe(5);
    expect(Math.max(...r.asignaciones.map((a) => a.monto)) - Math.min(...r.asignaciones.map((a) => a.monto))).toBeLessThanOrEqual(0.01);
  });
});

describe('mesDelPago', () => {
  const cierres = [
    { mes: '2026-10', cerradoEn: '2026-11-05T10:00:00.000Z' },
    { mes: '2026-11', cerradoEn: '2026-12-05T10:00:00.000Z' },
  ];
  it('un pago normal es del mes de su fecha', () => {
    expect(mesDelPago('2026-10-15', '2026-10-16T08:00:00.000Z', cierres)).toBe('2026-10');
    expect(mesDelPago('2026-12-02', '2026-12-02T08:00:00.000Z', cierres)).toBe('2026-12');
  });
  it('registrado después del cierre de su mes pasa al siguiente mes abierto', () => {
    expect(mesDelPago('2026-10-20', '2026-11-10T08:00:00.000Z', cierres)).toBe('2026-11');
    expect(mesDelPago('2026-10-20', '2026-12-10T08:00:00.000Z', cierres)).toBe('2026-12');
  });
  it('sin cierres no se mueve', () => {
    expect(mesDelPago('2026-10-20', '2030-01-01T00:00:00.000Z', [])).toBe('2026-10');
  });
});
