import { celdaDeHito, codigoDeHito, colorHito } from './hitos.js';

const HOY = '2026-12-18';

describe('colorHito (RN-58)', () => {
  it.each([
    ['sin programar', null, null, 'BLANCO'],
    ['programado para hoy o después', '2026-12-18', null, 'VERDE'],
    ['programado para mañana', '2026-12-19', null, 'VERDE'],
    ['vencido', '2026-12-17', null, 'ROJO'],
    ['cerrado, aunque venciera', '2026-12-01', '2026-12-10', 'GRIS'],
    ['cerrado sin fecha programada', null, '2026-12-10', 'GRIS'],
  ] as const)('%s → %s', (_caso, fechaProgramada, cerradoEn, color) => {
    expect(colorHito({ fechaProgramada, cerradoEn }, HOY)).toBe(color);
  });
});

describe('celdaDeHito', () => {
  it('trae el color y marca lo automático', () => {
    expect(celdaDeHito({ fechaProgramada: '2026-12-17', cerradoEn: null, automatico: true, porDefinirPrecios: true }, HOY)).toEqual({
      fecha_programada: '2026-12-17',
      cerrado_en: null,
      color: 'ROJO',
      automatico: true,
      por_definir_precios: true,
      observaciones: null,
    });
  });
});

describe('codigoDeHito', () => {
  it('saca el código del nombre, sin acentos ni símbolos', () => {
    expect(codigoDeHito('Cámara de frío (2)')).toBe('CAMARA_DE_FRIO_2');
    expect(codigoDeHito('  Vidrio  ')).toBe('VIDRIO');
  });
});
