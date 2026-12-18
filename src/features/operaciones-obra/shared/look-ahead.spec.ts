import type { ObraEntrada } from './control-avance/control-avance.types.js';
import { desempeno, diasDeActividad, diasDeLaSemana, entradaHastaSemana, fechaDeCalculo, lunesDeSemana, lunesSiguiente, plazosLookAhead } from './look-ahead.js';

describe('operaciones-obra / look-ahead (RN-51 a RN-55)', () => {
  describe('plazosLookAhead', () => {
    it('plazo del cliente = fin − inicio + 1; plazo real = hoy − inicio + 1; días para la entrega = fin − hoy', () => {
      expect(plazosLookAhead({ inicio: '2026-10-05', fin: '2026-11-03', hoy: '2026-10-20' })).toEqual({ plazoCliente: 30, plazoReal: 16, diasParaEntrega: 14 });
    });

    it('con entrega real el plazo real se detiene en ella', () => {
      expect(plazosLookAhead({ inicio: '2026-10-05', fin: '2026-11-03', hoy: '2026-12-01', entregaReal: '2026-10-30' }).plazoReal).toBe(26);
    });

    it('una obra con fin anterior al inicio sale con plazo negativo (Costanera, RN-55)', () => {
      expect(plazosLookAhead({ inicio: '2026-10-14', fin: '2026-01-12', hoy: '2026-10-19' }).plazoCliente).toBe(-274);
    });

    it('pasado el fin, los días para la entrega son negativos', () => {
      expect(plazosLookAhead({ inicio: '2026-10-05', fin: '2026-11-03', hoy: '2026-11-10' }).diasParaEntrega).toBe(-7);
    });
  });

  describe('desempeno (RN-53)', () => {
    it.each([
      [50, 50, 'AL_DIA'],
      [60, 50, 'AL_DIA'], // por delante
      [45, 50, 'AL_DIA'], // 5 puntos por debajo
      [44.9, 50, 'MEDIO'],
      [35, 50, 'MEDIO'], // 15 puntos
      [34.9, 50, 'ATRASADO'],
      [0, 50, 'ATRASADO'],
    ])('real %s frente a programado %s → %s', (real, programado, esperado) => {
      expect(desempeno(real, programado)).toBe(esperado);
    });
  });

  describe('calendario', () => {
    it('lunes de la semana y lunes siguiente', () => {
      expect(lunesDeSemana('2026-10-21')).toBe('2026-10-19'); // miércoles
      expect(lunesDeSemana('2026-10-25')).toBe('2026-10-19'); // domingo
      expect(lunesSiguiente('2026-10-21')).toBe('2026-10-26');
    });

    it('los días de la semana son de lunes a sábado', () => {
      expect(diasDeLaSemana('2026-10-19')).toEqual(['2026-10-19', '2026-10-20', '2026-10-21', '2026-10-22', '2026-10-23', '2026-10-24']);
    });

    it('los días de una actividad son los de la semana que caen entre su inicio y su fin', () => {
      expect(diasDeActividad('2026-10-21', '2026-10-23', '2026-10-19')).toEqual([false, false, true, true, true, false]);
      expect(diasDeActividad('2026-10-01', '2026-10-30', '2026-10-19')).toEqual([true, true, true, true, true, true]);
      expect(diasDeActividad('2026-11-02', '2026-11-10', '2026-10-19')).toEqual([false, false, false, false, false, false]);
    });

    it('la fecha de cálculo es hoy en la semana en curso, el domingo si ya pasó y el lunes si aún no llega', () => {
      expect(fechaDeCalculo('2026-10-19', '2026-10-21')).toBe('2026-10-21');
      expect(fechaDeCalculo('2026-10-19', '2026-11-05')).toBe('2026-10-25');
      expect(fechaDeCalculo('2026-10-26', '2026-10-21')).toBe('2026-10-26');
    });
  });
});

describe('operaciones-obra / look-ahead · entradaHastaSemana', () => {
  const entrada: ObraEntrada = {
    estado: 'EN_EJECUCION',
    inicio: '2026-10-05',
    fin: '2026-11-29',
    partidas: [{ item: '01', nombre: 'A', subpartidas: [{ item: '01.01', nombre: 'A', inicio: '2026-10-05', fin: '2026-11-29', avance: [10, 20, 30, null, 5] }] }],
  };

  it('descarta el avance de las semanas posteriores al corte', () => {
    expect(entradaHastaSemana(entrada, '2026-10-14').partidas[0].subpartidas[0].avance?.slice(0, 5)).toEqual([10, 20, null, null, null]); // semana 2
  });

  it('con el corte en la semana 3 conserva hasta la 3', () => {
    expect(entradaHastaSemana(entrada, '2026-10-21').partidas[0].subpartidas[0].avance?.slice(0, 5)).toEqual([10, 20, 30, null, null]);
  });

  it('con el corte antes del inicio no queda nada y no cambia lo demás', () => {
    const r = entradaHastaSemana(entrada, '2026-09-20');
    expect(r.partidas[0].subpartidas[0].avance?.every((v) => v === null)).toBe(true);
    expect(r.inicio).toBe(entrada.inicio);
  });
});
