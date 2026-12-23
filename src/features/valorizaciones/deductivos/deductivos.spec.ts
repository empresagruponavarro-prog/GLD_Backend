import { avisoSinSaldo } from './deductivos.handler.js';

describe('avisoSinSaldo (plan 20, RN-04)', () => {
  it('avisa cuando la orden se paga toda por adelantado', () => {
    expect(avisoSinSaldo(100)).toMatch(/cobrará aparte/);
    expect(avisoSinSaldo('100.00')).toMatch(/cobrará aparte/);
  });

  it('no avisa con un adelanto menor, vacío o ausente', () => {
    expect(avisoSinSaldo(15)).toBeNull();
    expect(avisoSinSaldo('99.99')).toBeNull();
    expect(avisoSinSaldo(null)).toBeNull();
    expect(avisoSinSaldo(undefined)).toBeNull();
  });
});
