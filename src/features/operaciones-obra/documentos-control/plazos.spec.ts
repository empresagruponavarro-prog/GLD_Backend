import {
  combinarEstados,
  contarDocumentos,
  convertirEstadoExcel,
  estaVencido,
  fechaLimite,
  obraCompleta,
  pendientesParaLiquidar,
  sumarDias,
  type FechasObra,
} from './plazos.js';

const obra: FechasObra = { inicio: '2026-04-06', preEntrega: '2026-05-22', entrega: '2026-05-25' };

describe('fechaLimite (RN-61)', () => {
  it('el expediente eléctrico vence 5 días después del inicio de obra', () => {
    expect(fechaLimite('DIAS_DESDE_INICIO', 5, null, obra)).toBe('2026-04-11');
  });

  it('el dossier digital vence 5 días después de la entrega, y el físico en la preentrega', () => {
    expect(fechaLimite('DIAS_DESPUES_ENTREGA', 5, null, obra)).toBe('2026-05-30');
    expect(fechaLimite('PRE_ENTREGA', null, null, obra)).toBe('2026-05-22');
  });

  it('INDECI e informe F1 son antes de la entrega', () => {
    expect(fechaLimite('ANTES_ENTREGA', null, null, obra)).toBe('2026-05-25');
  });

  it('la fecha escrita en la obra manda sobre la regla', () => {
    expect(fechaLimite('DIAS_DESDE_INICIO', 5, '2026-06-01', obra)).toBe('2026-06-01');
    expect(fechaLimite('MANUAL', null, '2026-06-01', obra)).toBe('2026-06-01');
  });

  it('sin el día del que cuelga, o sin plazo, no hay fecha', () => {
    expect(fechaLimite('PRE_ENTREGA', null, null, { ...obra, preEntrega: null })).toBeNull();
    expect(fechaLimite('DIAS_DESDE_INICIO', 5, null, { ...obra, inicio: null })).toBeNull();
    expect(fechaLimite('MANUAL', null, null, obra)).toBeNull();
    expect(fechaLimite('SIN_PLAZO', null, null, obra)).toBeNull();
  });

  it('suma días de calendario y cruza el fin de mes y de año', () => {
    expect(sumarDias('2026-12-30', 5)).toBe('2027-01-04');
    expect(sumarDias('2026-02-26', 5)).toBe('2026-03-03');
    expect(sumarDias('no es fecha', 5)).toBeNull();
  });
});

describe('estaVencido y obraCompleta', () => {
  it('solo vence lo pendiente cuya fecha ya pasó', () => {
    expect(estaVencido('PENDIENTE', '2026-05-01', '2026-05-02')).toBe(true);
    expect(estaVencido('PENDIENTE', '2026-05-02', '2026-05-02')).toBe(false);
    expect(estaVencido('PENDIENTE', null, '2026-05-02')).toBe(false);
    expect(estaVencido('ENVIADO', '2026-05-01', '2026-05-02')).toBe(false);
    expect(estaVencido('OBSERVADO', '2026-05-01', '2026-05-02')).toBe(false);
  });

  it('la obra está completa con todo enviado, aprobado o no aplica', () => {
    expect(obraCompleta(['ENVIADO', 'APROBADO', 'NO_APLICA'])).toBe(true);
    expect(obraCompleta(['ENVIADO', 'OBSERVADO'])).toBe(false);
    expect(obraCompleta(['ENVIADO', 'PENDIENTE'])).toBe(false);
    expect(obraCompleta([])).toBe(false);
  });

  it('cuenta por estado y vencidos', () => {
    expect(
      contarDocumentos([
        { estado: 'PENDIENTE', vencido: true },
        { estado: 'PENDIENTE', vencido: false },
        { estado: 'APROBADO', vencido: false },
        { estado: 'NO_APLICA', vencido: false },
      ]),
    ).toEqual({ total: 4, pendientes: 2, enviados: 0, observados: 0, aprobados: 1, no_aplica: 1, vencidos: 1 });
  });

  it('avisa en la liquidación lo pendiente y lo observado', () => {
    expect(
      pendientesParaLiquidar([
        { nombre: 'INDECI', estado: 'PENDIENTE' },
        { nombre: 'Dossier digital', estado: 'OBSERVADO' },
        { nombre: 'Informe F1', estado: 'ENVIADO' },
      ]),
    ).toEqual(['INDECI (pendiente)', 'Dossier digital (observado)']);
  });
});

describe('convertirEstadoExcel (RN-60)', () => {
  it.each([
    ['PENDIENTE', 'PENDIENTE'],
    ['Pendiente de envío', 'PENDIENTE'],
    [null, 'PENDIENTE'],
    ['ENVIADO', 'ENVIADO'],
    ['RECIBIDO', 'ENVIADO'],
    ['PENDIENTE REVISION ', 'ENVIADO'],
    ['OBSERVADO', 'OBSERVADO'],
    ['INCOMPLETO', 'OBSERVADO'],
    ['APROBADO', 'APROBADO'],
    ['COMPLETO', 'APROBADO'],
  ])('«%s» pasa a %s', (texto, estado) => {
    expect(convertirEstadoExcel(texto)?.estado).toBe(estado);
  });

  it('REMODELACIÓN y NO SOLICITARON son «No aplica» con ese motivo', () => {
    expect(convertirEstadoExcel('REMODELACIÓN')).toEqual({ estado: 'NO_APLICA', motivo: 'REMODELACIÓN' });
    expect(convertirEstadoExcel('no solicitaron')).toEqual({ estado: 'NO_APLICA', motivo: 'NO SOLICITARON' });
  });

  it('lo que no se reconoce devuelve null y no se inventa', () => {
    expect(convertirEstadoExcel('ABIGAIL CACERES')).toBeNull();
  });

  it('con varias columnas queda la menos avanzada y «No aplica» solo si todas lo son', () => {
    expect(combinarEstados([{ estado: 'APROBADO' }, { estado: 'ENVIADO' }, { estado: 'PENDIENTE' }])?.estado).toBe('PENDIENTE');
    expect(combinarEstados([{ estado: 'NO_APLICA', motivo: 'X' }, { estado: 'ENVIADO' }])?.estado).toBe('ENVIADO');
    expect(combinarEstados([{ estado: 'NO_APLICA', motivo: 'X' }])?.estado).toBe('NO_APLICA');
    expect(combinarEstados([])).toBeNull();
  });
});
