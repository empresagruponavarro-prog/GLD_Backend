import { toInstant, toLimaDate } from './temporal.js';

describe('toLimaDate', () => {
  it('desde las 7 p. m. de Lima sigue siendo el mismo día, aunque en UTC ya sea el siguiente', () => {
    expect(toLimaDate('2026-12-24T03:49:39Z')).toBe('2026-12-23');
    expect(toLimaDate('2026-12-24 03:49:39.12+00')).toBe('2026-12-23');
    expect(toLimaDate(new Date('2026-12-24T04:59:59Z'))).toBe('2026-12-23');
    expect(toLimaDate(toInstant('2026-12-24T00:00:00Z'))).toBe('2026-12-23');
  });

  it('cambia de día a la medianoche de Lima', () => {
    expect(toLimaDate('2026-12-24T05:00:00Z')).toBe('2026-12-24');
  });

  it('deja igual una fecha sin hora y no inventa una cuando no hay valor', () => {
    expect(toLimaDate('2026-12-24')).toBe('2026-12-24');
    expect(toLimaDate(null)).toBeNull();
    expect(toLimaDate('nada')).toBeNull();
  });
});
