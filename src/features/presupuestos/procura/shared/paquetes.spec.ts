import { readFileSync } from 'node:fs';
import { ConflictException } from '@nestjs/common';
import {
  nombreDesdeCategoria,
  planGenerar,
  siguienteCodigo,
  validarMovimiento,
  type CategoriaCatalogo,
  type ItemParaPaquete,
  type PaqueteDestino,
  type PaqueteExistente,
} from './paquetes.js';

const fixture: {
  categorias: CategoriaCatalogo[];
  items: Array<{ id: number; id_categoria: number; cantidad: number }>;
} = JSON.parse(readFileSync(new URL('./__fixtures__/ppto-356.json', import.meta.url), 'utf8'));

const items356: ItemParaPaquete[] = fixture.items.map((i) => ({ id: i.id, idCategoria: i.id_categoria, cantidad: i.cantidad, idPaquete: null }));
const categoria = (codigo: string) => fixture.categorias.find((c) => c.codigo === codigo)!;

const existente = (id: number, extra: Partial<PaqueteExistente> = {}): PaqueteExistente => ({
  id,
  codigo: `PQ-0${id}`,
  nombre: `PAQUETE ${id}`,
  idCategoria: null,
  orden: id,
  conCotizaciones: false,
  ...extra,
});

const codigoDe = (f: () => unknown): string => {
  try {
    f();
  } catch (e) {
    expect(e).toBeInstanceOf(ConflictException);
    return (e as ConflictException).getResponse() ? ((e as ConflictException).getResponse() as { codigo: string }).codigo : '';
  }
  throw new Error('No lanzó');
};

describe('nombreDesdeCategoria (RN-06)', () => {
  it.each([
    ['7. CD - ELECTRICAS Y COMUNICACIONES ( CANALIZADO, POZO A TIERRA, OTROS)', 'ELECTRICAS Y COMUNICACIONES'],
    ['4. CD - DRYWALL/CIELO RASO', 'DRYWALL/CIELO RASO'],
    ['100. GG - GASTOS MUNICIPALES (ACUERDOS,MULTAS,VECINOS)', 'GASTOS MUNICIPALES'],
    ['33. CD. AUMENTO CDE CARGA', 'AUMENTO CDE CARGA'],
    ['27. CD - DOSSIER,  DOCUMENTACION ( IMPRESION, FIRMAS)', 'DOSSIER, DOCUMENTACION'],
    ['1. CD - CIVIL, INSTALACION SANITARIAS, ENCHAPE ( OBRA GRUESA)', 'CIVIL, INSTALACION SANITARIAS, ENCHAPE'],
    ['CARPINTERIA METALICA', 'CARPINTERIA METALICA'],
    ['CIVIL', 'CIVIL'],
  ])('«%s» → «%s»', (descripcion, nombre) => {
    expect(nombreDesdeCategoria(descripcion)).toBe(nombre);
  });

  it('sin descripción usa el código, y nunca pasa de 120 caracteres', () => {
    expect(nombreDesdeCategoria(null, 'ELEC')).toBe('ELEC');
    expect(nombreDesdeCategoria('  ', '')).toBe('SIN CATEGORIA');
    expect(nombreDesdeCategoria('(SOLO ACLARACION)')).toBe('(SOLO ACLARACION)');
    expect(nombreDesdeCategoria(`1. CD - ${'A'.repeat(200)}`)).toHaveLength(120);
  });
});

describe('siguienteCodigo', () => {
  it('parte de PQ-01, sigue al mayor y no reutiliza huecos', () => {
    expect(siguienteCodigo([])).toBe('PQ-01');
    expect(siguienteCodigo(['PQ-01', 'PQ-07', 'OTRO'])).toBe('PQ-08');
    expect(siguienteCodigo(['PQ-99'])).toBe('PQ-100');
  });
});

describe('planGenerar · PPTO-2026-356 (CF-02)', () => {
  const plan = planGenerar(items356, fixture.categorias, []);

  it('crea un paquete por cada una de las 19 categorías con cantidad, en el orden del catálogo', () => {
    expect(plan.nuevos).toHaveLength(19);
    expect(plan.asignaciones).toEqual([]);
    expect(plan.nuevos.map((p) => p.codigo)).toEqual(Array.from({ length: 19 }, (_x, i) => `PQ-${String(i + 1).padStart(2, '0')}`));
    expect(plan.nuevos.slice(0, 4).map((p) => p.nombre)).toEqual([
      'CIVIL, INSTALACION SANITARIAS, ENCHAPE',
      'SANITARIAS & APARATOS',
      'ENCHAPE',
      'DRYWALL/CIELO RASO',
    ]);
    expect(new Set(plan.nuevos.map((p) => p.nombre)).size).toBe(19);
  });

  it('todo ítem con cantidad queda en un solo paquete; las 3 categorías sin cantidad no generan paquete', () => {
    const asignados = plan.nuevos.flatMap((p) => p.idsItem);
    expect(new Set(asignados).size).toBe(asignados.length);
    for (const i of items356.filter((x) => x.cantidad > 0)) expect(asignados).toContain(i.id);
    expect(asignados).toHaveLength(509);
    for (const c of ['CERRA', 'MUNIG', 'ECIN']) expect(plan.nuevos.some((p) => p.idCategoria === categoria(c).id)).toBe(false);
  });

  it('es idempotente: con los paquetes ya creados no vuelve a proponer nada', () => {
    const idDe = new Map(plan.nuevos.flatMap((p, n) => p.idsItem.map((id) => [id, n + 1] as const)));
    const creados = plan.nuevos.map((p, n) => ({ ...p, id: n + 1, conCotizaciones: false }));
    const despues = items356.map((i) => ({ ...i, idPaquete: idDe.get(i.id) ?? null }));
    expect(planGenerar(despues, fixture.categorias, creados)).toEqual({ nuevos: [], asignaciones: [] });
  });
});

describe('planGenerar con paquetes existentes', () => {
  const cats: CategoriaCatalogo[] = [{ id: 10, codigo: 'A', descripcion: '1. CD - CIVIL' }];
  const suelto: ItemParaPaquete = { id: 1, idCategoria: 10, cantidad: 2, idPaquete: null };

  it('manda el ítem suelto al único paquete de su categoría sin cotizaciones, aunque no tenga cantidad', () => {
    const plan = planGenerar([{ ...suelto, cantidad: 0 }], cats, [existente(3, { idCategoria: 10 })]);
    expect(plan).toEqual({ nuevos: [], asignaciones: [{ idPaquete: 3, idsItem: [1] }] });
  });

  it('crea otro si el de su categoría ya tiene cotizaciones o hay más de uno, con nombre que no se repite', () => {
    const cotizado = planGenerar([suelto], cats, [existente(1, { idCategoria: 10, nombre: 'CIVIL', conCotizaciones: true })]);
    expect(cotizado.nuevos).toEqual([{ codigo: 'PQ-02', nombre: 'CIVIL 2', idCategoria: 10, orden: 2, idsItem: [1] }]);
    const dos = planGenerar([suelto], cats, [existente(1, { idCategoria: 10 }), existente(2, { idCategoria: 10 })]);
    expect(dos.nuevos.map((p) => p.codigo)).toEqual(['PQ-03']);
    expect(dos.asignaciones).toEqual([]);
  });

  it('no mueve los ítems que ya tienen paquete', () => {
    expect(planGenerar([{ ...suelto, idPaquete: 99 }], cats, [])).toEqual({ nuevos: [], asignaciones: [] });
  });
});

describe('validarMovimiento (RN-08, RN-11)', () => {
  const abierto: PaqueteDestino = { id: 1, nombre: 'CIVIL', conCotizaciones: false };
  const otro: PaqueteDestino = { id: 2, nombre: 'PINTURA', conCotizaciones: false };
  const cotizado: PaqueteDestino = { id: 3, nombre: 'DRYWALL', conCotizaciones: true };
  const paquetes = new Map([abierto, otro, cotizado].map((p) => [p.id, p]));
  const item = (id: number, idPaquete: number | null, cubierto = false) => ({ id, etiqueta: `SRV-${id}`, idPaquete, cubierto });

  it('devuelve solo los que cambian de paquete, también hacia «Sin paquete»', () => {
    expect(validarMovimiento([item(1, 1), item(2, 2), item(3, null)], paquetes, otro)).toEqual([1, 3]);
    expect(validarMovimiento([item(1, 1), item(3, null)], paquetes, null)).toEqual([1]);
  });

  it('409 si un ítem tiene orden registrada', () => {
    expect(codigoDe(() => validarMovimiento([item(1, 1, true)], paquetes, otro))).toBe('ITEM_CUBIERTO');
  });

  it('409 si el origen o el destino tienen cotizaciones', () => {
    expect(codigoDe(() => validarMovimiento([item(1, 3)], paquetes, otro))).toBe('PAQUETE_CON_COTIZACIONES');
    expect(codigoDe(() => validarMovimiento([item(1, 1)], paquetes, cotizado))).toBe('PAQUETE_CON_COTIZACIONES');
    expect(codigoDe(() => validarMovimiento([item(1, 3)], paquetes, null))).toBe('PAQUETE_CON_COTIZACIONES');
  });

  it('«mover» un ítem a donde ya está no es un cambio, aunque ese paquete tenga cotizaciones', () => {
    expect(validarMovimiento([item(1, 3, true)], paquetes, cotizado)).toEqual([]);
  });
});
