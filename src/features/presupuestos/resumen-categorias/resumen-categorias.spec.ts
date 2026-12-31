import {
  FASE_RESUMEN_CODIGO,
  calcularConIgv,
  calcularSinIgv,
  codigoProductoGlobal,
  esEstructuraResumen,
  sumarResumen,
} from './resumen-categorias.js';

describe('resumen-categorias', () => {
  it('calcula montos con y sin IGV (18 %) a 2 decimales', () => {
    expect(calcularConIgv(31270.09)).toBe(36898.71);
    expect(calcularConIgv(6418.36)).toBe(7573.66);
    expect(calcularSinIgv(36898.71)).toBe(31270.09);
    expect(calcularSinIgv(1180)).toBe(1000);
  });

  it('genera el código global del producto por categoría', () => {
    expect(codigoProductoGlobal(10)).toBe('PPTO-CAT-10');
    expect(codigoProductoGlobal(3)).toBe('PPTO-CAT-3');
  });

  it('detecta correctamente si la estructura corresponde a resumen por categorías', () => {
    expect(esEstructuraResumen([])).toBe(true);
    expect(
      esEstructuraResumen([
        { codigoFase: FASE_RESUMEN_CODIGO, subfases: [{ items: 1, cantidadUnica: true }, { items: 1, cantidadUnica: true }] },
      ]),
    ).toBe(true);
    expect(
      esEstructuraResumen([{ codigoFase: 'FASE-NORMAL', subfases: [{ items: 1, cantidadUnica: true }] }]),
    ).toBe(false);
    expect(
      esEstructuraResumen([{ codigoFase: FASE_RESUMEN_CODIGO, subfases: [{ items: 2, cantidadUnica: true }] }]),
    ).toBe(false);
    expect(
      esEstructuraResumen([{ codigoFase: FASE_RESUMEN_CODIGO, subfases: [{ items: 1, cantidadUnica: false }] }]),
    ).toBe(false);
  });

  it('suma en céntimos y calcula el total con IGV', () => {
    expect(sumarResumen([31270.09, 6418.36, 770])).toEqual({
      total_sin_igv: 38458.45,
      total_con_igv: 45380.97,
    });
    expect(sumarResumen([])).toEqual({ total_sin_igv: 0, total_con_igv: 0 });
  });
});
