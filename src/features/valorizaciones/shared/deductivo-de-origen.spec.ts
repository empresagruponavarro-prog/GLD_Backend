import { avisoDeSaldo } from './deductivo-de-origen.js';

describe('avisoDeSaldo (plan 23, RN-19)', () => {
  it('no avisa si lo que falta valorizar alcanza', () => {
    expect(avisoDeSaldo({ liquidado: false, saldo: 0, garantia: 0 })).toBeNull();
  });

  it('dice de dónde se cobrará: de la garantía si hay, o aparte', () => {
    expect(avisoDeSaldo({ liquidado: false, saldo: -10, garantia: 50 })).toMatch(/garantía al devolverla/);
    expect(avisoDeSaldo({ liquidado: true, saldo: 500, garantia: 0 })).toMatch(/cobra aparte/);
  });
});
