import {
  CATEGORIAS_BASE_RESUMEN,
  PLANTILLA_RESUMEN_BASE_ID,
  esPlantillaResumenCategorias,
} from './plantilla-resumen-categorias.js';
import { FASE_RESUMEN_CODIGO } from '../resumen-categorias/resumen-categorias.js';

describe('plantilla-resumen-categorias', () => {
  it('incluye exactamente las 20 categorías base habituales sin códigos duplicados', () => {
    expect(PLANTILLA_RESUMEN_BASE_ID).toBe('TPL-RESUMEN-CAT');
    expect(CATEGORIAS_BASE_RESUMEN).toHaveLength(20);
    const codigos = new Set(CATEGORIAS_BASE_RESUMEN.map((c) => c.codigo));
    expect(codigos.size).toBe(20);
    for (const c of CATEGORIAS_BASE_RESUMEN) {
      expect(c.codigo.trim().length).toBeGreaterThan(0);
      expect(c.etiqueta.trim().length).toBeGreaterThan(0);
    }
  });

  it('reconoce correctamente plantillas de tipo Resumen por categorías', () => {
    expect(esPlantillaResumenCategorias([{ IdpptoFase: FASE_RESUMEN_CODIGO }])).toBe(true);
    expect(esPlantillaResumenCategorias([])).toBe(false);
    expect(esPlantillaResumenCategorias([{ IdpptoFase: 'OBRA-GRUESA' }])).toBe(false);
    expect(
      esPlantillaResumenCategorias([
        { IdpptoFase: FASE_RESUMEN_CODIGO },
        { IdpptoFase: 'OBRA-GRUESA' },
      ]),
    ).toBe(false);
  });
});
