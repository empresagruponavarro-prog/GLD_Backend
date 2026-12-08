import { anioLima, numeroAnual, serieAnual } from './numero-anual.js';

describe('correlativo anual (plan 16)', () => {
  it('arma `COT-AAAA-NNNNNN` y la serie cabe en la columna', () => {
    expect(numeroAnual('COT', 2026, 1)).toBe('COT-2026-000001');
    expect(numeroAnual('COT', 2027, 123456)).toBe('COT-2027-123456');
    expect(serieAnual('COT', 2026).length).toBeLessThanOrEqual(10);
  });

  it('el año es el de Lima: la noche del 31 de diciembre todavía es el año que termina', () => {
    expect(anioLima(new Date('2027-01-01T03:00:00Z'))).toBe(2026);
    expect(anioLima(new Date('2027-01-01T05:00:00Z'))).toBe(2027);
  });
});
