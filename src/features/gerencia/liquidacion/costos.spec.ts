import { mesesPendientes, mesesRequeridos } from './costos.js';

describe('mesesRequeridos', () => {
  const base = { mesInicioReparto: '2026-10', inicioObra: '2026-08-15', finReal: '2026-12-20' };
  it('van desde el mes de inicio de la obra hasta el de su fin real', () => {
    expect(mesesRequeridos({ ...base, inicioObra: '2026-11-02' })).toEqual(['2026-11', '2026-12']);
  });
  it('una obra que empezó antes de la puesta en marcha cuenta desde ese mes (RN-20)', () => {
    expect(mesesRequeridos(base)).toEqual(['2026-10', '2026-11', '2026-12']);
  });
  it('sin fecha de inicio cuenta desde la puesta en marcha', () => {
    expect(mesesRequeridos({ ...base, inicioObra: null })).toEqual(['2026-10', '2026-11', '2026-12']);
  });
  it('una obra que terminó antes de la puesta en marcha no exige ningún mes', () => {
    expect(mesesRequeridos({ ...base, finReal: '2026-09-30' })).toEqual([]);
  });
  it('sin fin real no se puede decir (lo exige «fin real»)', () => {
    expect(mesesRequeridos({ ...base, finReal: null })).toEqual([]);
  });
  it('empezar y terminar el mismo mes exige solo ese mes', () => {
    expect(mesesRequeridos({ ...base, inicioObra: '2026-11-03', finReal: '2026-11-28' })).toEqual(['2026-11']);
  });
});

describe('mesesPendientes', () => {
  it('deja los que no están cerrados', () => {
    expect(mesesPendientes(['2026-10', '2026-11', '2026-12'], new Set(['2026-10', '2026-12']))).toEqual(['2026-11']);
    expect(mesesPendientes([], new Set())).toEqual([]);
    expect(mesesPendientes(['2026-10'], new Set(['2026-10']))).toEqual([]);
  });
});
