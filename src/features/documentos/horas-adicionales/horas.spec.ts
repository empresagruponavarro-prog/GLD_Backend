import { CONTRATO_ADICIONAL, esLaMismaPersona, montoDeHoras, superaMeta, tarifaElegida } from './horas.js';

describe('horas adicionales (plan 20, RN-05 a RN-08)', () => {
  it('el monto es horas × tarifa a céntimos', () => {
    expect(montoDeHoras(12, 15)).toBe(180);
    expect(montoDeHoras(7.5, 12.35)).toBe(92.63);
    expect(montoDeHoras(0.25, 10.01)).toBe(2.5);
  });

  it('la tarifa escrita manda; sin ella, la de la cotización; sin ninguna, nada', () => {
    expect(tarifaElegida(20, 15)).toBe(20);
    expect(tarifaElegida(null, 15)).toBe(15);
    expect(tarifaElegida(undefined, 15)).toBe(15);
    expect(tarifaElegida(undefined, null)).toBeNull();
    expect(tarifaElegida(null, 0)).toBeNull();
  });

  it('pide motivo solo si lo comprometido más las horas pasa del Meta', () => {
    expect(superaMeta({ meta: 1000, comprometido: 900, nuevo: 100 })).toBe(false);
    expect(superaMeta({ meta: 1000, comprometido: 900, nuevo: 100.5 })).toBe(true);
    expect(superaMeta({ meta: 0, comprometido: 500, nuevo: 500 })).toBe(false);
  });

  it('quien registra no aprueba', () => {
    expect(esLaMismaPersona('U-1', 'U-1')).toBe(true);
    expect(esLaMismaPersona('U-1', 'U-2')).toBe(false);
    expect(esLaMismaPersona(null, 'U-2')).toBe(false);
  });

  it('la OS adicional es de pago simple: todo adelantado y sin garantía', () => {
    expect(CONTRATO_ADICIONAL).toEqual({ adelantoPorcentaje: 100, garantiaPorcentaje: 0, numeroValorizaciones: 1, mesesGarantia: 0 });
  });
});
