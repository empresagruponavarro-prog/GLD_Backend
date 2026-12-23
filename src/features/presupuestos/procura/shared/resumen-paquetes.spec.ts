import { readFileSync } from 'node:fs';
import { prorratearTotal } from '../../cotizaciones-ppto/prorrateo.js';
import { planGenerar, type CategoriaCatalogo } from './paquetes.js';
import { armarResumen, type ItemEntrada, type PaqueteEntrada } from './resumen-paquetes.js';

interface ItemFixture {
  id: number;
  id_fase: number;
  id_subfase: number;
  id_categoria: number;
  cantidad: number;
  total_meta: number;
}

const fixture: { esperado: { total_meta: number }; categorias: CategoriaCatalogo[]; items: ItemFixture[] } = JSON.parse(
  readFileSync(new URL('./__fixtures__/ppto-356.json', import.meta.url), 'utf8'),
);
const categoria = (codigo: string) => fixture.categorias.find((c) => c.codigo === codigo)!.id;

const plan = planGenerar(
  fixture.items.map((i) => ({ id: i.id, idCategoria: i.id_categoria, cantidad: i.cantidad, idPaquete: null })),
  fixture.categorias,
  [],
);
const paquetes: PaqueteEntrada[] = plan.nuevos.map((p, n) => ({
  id: n + 1,
  codigo: p.codigo,
  nombre: p.nombre,
  orden: p.orden,
  modalidad: 'COTIZA',
  observacion: null,
  idCategoria: p.idCategoria,
  idPropuesta: null,
  cotizaciones: [],
}));
const paqueteDe = new Map(plan.nuevos.flatMap((p, n) => p.idsItem.map((id) => [id, n + 1] as const)));
const items: ItemEntrada[] = fixture.items.map((i) => ({
  id: i.id,
  idPaquete: paqueteDe.get(i.id) ?? null,
  cantidad: i.cantidad,
  totalMeta: i.total_meta,
  cubierto: false,
  adjudicado: null,
}));
const idPaquete = (codigo: string) => paquetes.find((p) => p.idCategoria === categoria(codigo))!.id;
const META = fixture.esperado.total_meta;

describe('armarResumen · PPTO-2026-356', () => {
  const resumen = armarResumen(paquetes, items, META);
  const fila = (codigo: string) => resumen.paquetes.find((f) => f.id === idPaquete(codigo))!;

  it('cuadra con el Meta: nada sin paquete y conciliación en cero (CF-02, RN-10)', () => {
    expect(resumen.paquetes).toHaveLength(19);
    expect(resumen.totales).toMatchObject({ items: 258, meta_sin_igv: 239150.65, meta_con_igv: 282197.77 });
    expect(resumen.sin_paquete).toEqual({ items: 0, meta_sin_igv: 0, meta_con_igv: 0 });
    expect(resumen.conciliacion).toEqual({ meta_presupuesto: 239150.65, en_paquetes: 239150.65, sin_paquete: 0, sin_items: 0 });
    expect(resumen.paquetes.every((f) => f.estado === 'SIN_COTIZAR' && f.adjudicado === null && f.diferencia === null)).toBe(true);
  });

  it.each([
    ['PINT', 5191.75, 6126.27],
    ['GUARD', 1008, 1189.44],
    ['GLIMP', 720, 849.6],
    ['SSOMA', 2237.76, 2640.56],
    ['IMPCAL', 2250.5, 2655.59],
    ['TRANS', 5331.9, 6291.64],
  ])('la fila %s coincide con el Excel del PPT (sin y con IGV)', (codigo, sin, con) => {
    expect(fila(codigo)).toMatchObject({ meta_sin_igv: sin, meta_con_igv: con });
  });

  it('mover, unir y partir conservan el total (CF-03)', () => {
    const civil = idPaquete('CONS');
    const movidos = new Set([idPaquete('SANI'), idPaquete('EDMT')]);
    const unidos = items.map((i) => (i.idPaquete !== null && movidos.has(i.idPaquete) ? { ...i, idPaquete: civil } : i));
    const despues = armarResumen(paquetes.filter((p) => !movidos.has(p.id)), unidos, META);
    expect(despues.paquetes).toHaveLength(17);
    // CIVIL (49 115,27) + sanitarias (4 459,17) + desmonte (5 880,00).
    expect(despues.paquetes.find((f) => f.id === civil)?.meta_sin_igv).toBe(59454.44);
    expect(despues.conciliacion).toMatchObject({ en_paquetes: META, sin_paquete: 0, sin_items: 0 });
  });

  it('lo que no está en un paquete sale en «Sin paquete», y la suma sigue siendo el Meta', () => {
    const civil = idPaquete('CONS');
    const sueltos = armarResumen(paquetes.filter((p) => p.id !== civil), items, META);
    expect(sueltos.sin_paquete.meta_sin_igv).toBe(49115.27);
    expect(sueltos.conciliacion.en_paquetes).toBe(190035.38);
    expect(sueltos.totales.meta_sin_igv).toBe(META);
  });

  it('muestra como «sin ítems» los montos Meta escritos a mano en subpartidas sin ítems', () => {
    expect(armarResumen(paquetes, items, META + 1500).conciliacion.sin_items).toBe(1500);
  });
});

describe('prorrateo de un paquete que cruza fases y subpartidas (CF-04)', () => {
  const civil = fixture.items.filter((i) => i.id_categoria === categoria('CONS'));
  const conCantidad = civil.filter((i) => i.cantidad > 0);

  it('reparte exactamente 56 000,00 entre ítems de 2 fases y 6 subpartidas', () => {
    expect(new Set(conCantidad.map((i) => i.id_fase)).size).toBe(2);
    expect(new Set(conCantidad.map((i) => i.id_subfase)).size).toBe(6);
    const lineas = prorratearTotal(56000, civil.map((i) => ({ id: i.id, cantidad: i.cantidad, costoTotal: i.total_meta })));
    expect(lineas.filter((l) => l.cotiza)).toHaveLength(33);
    expect(lineas.reduce((s, l) => s + Math.round(Number(l.monto) * 100), 0)).toBe(5600000);
  });
});

describe('avance de lo cotizado (plan 16)', () => {
  const centimos = (n: number) => Math.round(n * 100);

  it('al empezar, todo el Meta de PPTO-2026-356 está sin cotizar', () => {
    const { avance } = armarResumen(paquetes, items, META);
    expect(avance.cotiza).toEqual({ paquetes: 19, meta_sin_igv: 239150.65, meta_con_igv: 282197.77 });
    expect(avance.sin_cotizar).toEqual(avance.cotiza);
    expect(avance).toMatchObject({ porcentaje_monto: 0, porcentaje_paquetes: 0, adjudicado: { paquetes: 0, meta_sin_igv: 0, meta_con_igv: 0 } });
  });

  it('reparte por etapa y los tres tramos suman el total al céntimo; lo que no se cotiza queda aparte', () => {
    const [adjudicado, cotizando, propio] = [idPaquete('CONS'), idPaquete('SANI'), idPaquete('EDMT')];
    const conEstado = paquetes.map((p) => {
      if (p.id === cotizando) return { ...p, cotizaciones: [{ id: 1, desactualizada: false }] };
      return p.id === propio ? { ...p, modalidad: 'PERSONAL_PROPIO' as const } : p;
    });
    const { avance, paquetes: filas } = armarResumen(
      conEstado,
      items.map((i) => (i.idPaquete === adjudicado ? { ...i, cubierto: true } : i)),
      META,
    );
    expect(filas.find((f) => f.id === adjudicado)?.etapa).toBe('ADJUDICADO');
    expect(filas.find((f) => f.id === cotizando)?.etapa).toBe('EN_COTIZACION');
    expect(filas.find((f) => f.id === propio)?.etapa).toBe('NO_COTIZA');
    expect(avance.cotiza).toMatchObject({ paquetes: 18, meta_sin_igv: 233270.65 });
    expect(avance.no_cotiza).toMatchObject({ paquetes: 1, meta_sin_igv: 5880 });
    expect(avance.adjudicado).toMatchObject({ paquetes: 1, meta_sin_igv: 49115.27 });
    expect(avance.en_cotizacion).toMatchObject({ paquetes: 1, meta_sin_igv: 4459.17 });
    expect(avance.sin_cotizar.paquetes).toBe(16);
    for (const campo of ['meta_sin_igv', 'meta_con_igv'] as const) {
      const suma = [avance.sin_cotizar, avance.en_cotizacion, avance.adjudicado].reduce((s, t) => s + centimos(t[campo]), 0);
      expect(suma).toBe(centimos(avance.cotiza[campo]));
    }
    expect(avance.porcentaje_monto).toBe(21);
    expect(avance.porcentaje_paquetes).toBe(5.5);
  });

  it('un paquete parcial se cuenta en cotización y su parte con orden suma como adjudicada', () => {
    const base: PaqueteEntrada = { id: 1, codigo: 'PQ-01', nombre: 'CIVIL', orden: 1, modalidad: 'COTIZA', observacion: null, idCategoria: 1, idPropuesta: null, cotizaciones: [] };
    const item = (id: number, totalMeta: number, cubierto: boolean): ItemEntrada => ({ id, idPaquete: 1, cantidad: 1, totalMeta, cubierto, adjudicado: null });
    const { avance } = armarResumen([base, { ...base, id: 2, codigo: 'PQ-02', orden: 2 }], [item(1, 99.99, true), item(2, 0.01, false)], 100);
    // El paquete vacío no cuenta; con 99,99 de 100 no se llega a 100 %.
    expect(avance).toMatchObject({
      cotiza: { paquetes: 1, meta_sin_igv: 100 },
      en_cotizacion: { paquetes: 1, meta_sin_igv: 0.01 },
      adjudicado: { paquetes: 0, meta_sin_igv: 99.99 },
      porcentaje_monto: 99.9,
      porcentaje_paquetes: 0,
    });
  });
});

describe('estado y adjudicado por paquete', () => {
  const base: PaqueteEntrada = { id: 1, codigo: 'PQ-01', nombre: 'CIVIL', orden: 1, modalidad: 'COTIZA', observacion: null, idCategoria: 1, idPropuesta: null, cotizaciones: [] };
  const item = (id: number, totalMeta: number, adjudicado: number | null, cubierto = false): ItemEntrada => ({ id, idPaquete: 1, cantidad: 1, totalMeta, cubierto, adjudicado });

  it('lo no adjudicado vale su Meta; la diferencia es adjudicado menos Meta', () => {
    const r = armarResumen([{ ...base, cotizaciones: [{ id: 5, desactualizada: false }] }], [item(1, 100, 90, true), item(2, 50.1, null)], 150.1);
    expect(r.paquetes[0]).toMatchObject({ adjudicado: 140.1, diferencia: -10, items_adjudicados: 1, cotizaciones: 1, estado: 'PARCIAL' });
    expect(r.totales).toMatchObject({ adjudicado: 140.1, diferencia: -10 });
  });

  it('un paquete que no se cotiza vale su Meta en el total adjudicado', () => {
    const propio: PaqueteEntrada = { ...base, id: 2, codigo: 'PQ-02', orden: 2, modalidad: 'PERSONAL_PROPIO' };
    const r = armarResumen([base, propio], [item(1, 100, 120, true), { ...item(2, 30, null), idPaquete: 2 }], 130);
    expect(r.paquetes.map((p) => p.estado)).toEqual(['ADJUDICADO', 'NO_COTIZA']);
    expect(r.totales).toMatchObject({ adjudicado: 150, diferencia: 20 });
  });

  it('un paquete «Por envíos» muestra «n de m», no entra en el tablero de cotización y vale su Meta (RN-43)', () => {
    const porEnvios: PaqueteEntrada = { ...base, id: 3, codigo: 'PQ-03', orden: 3, modalidad: 'ENVIOS', envios: { total: 3, atendidos: 1 } };
    const r = armarResumen([base, porEnvios], [item(1, 100, null), { ...item(2, 60, null), idPaquete: 3 }], 160);
    const fila = r.paquetes[1];
    expect(fila).toMatchObject({ estado: 'EN_ENVIOS', etapa: 'NO_COTIZA', envios: { total: 3, atendidos: 1 }, adjudicado: null });
    expect(r.paquetes[0].envios).toBeNull();
    expect(r.avance.cotiza.paquetes).toBe(1);
    expect(r.avance.no_cotiza.paquetes).toBe(1);
    const listo = armarResumen([{ ...porEnvios, envios: { total: 3, atendidos: 3 } }], [{ ...item(2, 60, null), idPaquete: 3 }], 60);
    expect(listo.paquetes[0]).toMatchObject({ estado: 'ADJUDICADO', etapa: 'NO_COTIZA' });
  });

  it('ordena por el orden del paquete y luego por código', () => {
    const r = armarResumen([{ ...base, id: 2, codigo: 'PQ-02', orden: 0 }, base], [], 0);
    expect(r.paquetes.map((p) => p.codigo)).toEqual(['PQ-02', 'PQ-01']);
  });
});
