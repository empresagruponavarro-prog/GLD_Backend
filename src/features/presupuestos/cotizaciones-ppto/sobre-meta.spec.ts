import { comentarioDePropuesta, marcaSobreMeta, metaConIgv, motivoSinMarca, superaElMeta, totalOfertaConIgv } from './sobre-meta.js';

describe('ofertas sobre el Meta (plan 14, RC-11 y RC-12)', () => {
  it('compara total con IGV contra Meta con IGV en soles, con la tolerancia del céntimo', () => {
    expect(metaConIgv(32847.55, 18)).toBe(38760.11);
    expect(totalOfertaConIgv(32847.55, false, true, 18)).toBe(38760.11);
    expect(totalOfertaConIgv(38760.11, true, true, 18)).toBe(38760.11);
    expect(totalOfertaConIgv(35000, false, false, 18)).toBe(35000);
    expect(superaElMeta(totalOfertaConIgv(35000, false, false, 18), metaConIgv(32847.55, 18))).toBe(false);
    expect(superaElMeta(1174.33, 1174.33)).toBe(false);
    expect(superaElMeta(1000, 1174.33)).toBe(false);
    expect(superaElMeta(1174.34, 1174.33)).toBe(true);
    expect(superaElMeta(2000, 1174.33)).toBe(true);
  });

  it('sin tipo de cambio no se puede comparar: pide justificarla', () => {
    expect(superaElMeta(null, 1174.33)).toBe(true);
  });

  it('la marca dice cuántas cotizaciones había', () => {
    expect(marcaSobreMeta(1, true)).toBe('[SOBRE EL META · 1 COTIZACIÓN]');
    expect(marcaSobreMeta(3, true)).toBe('[SOBRE EL META · 3 COTIZACIONES]');
    expect(marcaSobreMeta(2, false)).toBe('[SIN TIPO DE CAMBIO · 2 COTIZACIONES]');
  });

  it('bajo el Meta el comentario es el motivo, o nada', () => {
    expect(comentarioDePropuesta('  mejor plazo ', null)).toBe('mejor plazo');
    expect(comentarioDePropuesta('  ', null)).toBeNull();
    expect(comentarioDePropuesta(undefined, null)).toBeNull();
  });

  it('sobre el Meta antepone la marca una sola vez, aunque el motivo ya trajera una', () => {
    const marca = marcaSobreMeta(2, true);
    expect(comentarioDePropuesta('único con stock', marca)).toBe('[SOBRE EL META · 2 COTIZACIONES] único con stock');
    expect(comentarioDePropuesta('[SOBRE EL META · 1 COTIZACIÓN] único con stock', marca)).toBe('[SOBRE EL META · 2 COTIZACIONES] único con stock');
    expect(motivoSinMarca('[SIN 3 COTIZACIONES] urgencia')).toBe('urgencia');
    expect(motivoSinMarca('[SOBRE EL META · 1 COTIZACIÓN]')).toBe('');
  });
});
