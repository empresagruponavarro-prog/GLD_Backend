import ExcelJS from 'exceljs';
import { interpretarItemizado, rangosDeSuma, type HojaItemizado, type PartidaXl } from './excel-itemizado.js';
import { leerItemizado } from './leer-itemizado.js';
import { IndiceProductos, buscarUnidad, claveDe, opcionIgual, opcionesParecidas, partidasConCapitulos, planificar, type HojaRelacionada, type ProductoCat } from './relacionar.js';

type Fila = (string | number | null | { formula: string; result: number })[];
const TITULOS: Fila = ['ITEM', 'DESCRIPCIÓN', 'UM', 'CANTIDAD', 'PRECIO. UNIT', 'TOTAL', 'ACOTACIONES'];

async function leer(hojas: Record<string, { filas: Fila[]; combinar?: string[] }>): Promise<HojaItemizado[]> {
  const libro = new ExcelJS.Workbook();
  for (const [nombre, { filas, combinar }] of Object.entries(hojas)) {
    const h = libro.addWorksheet(nombre);
    h.addRows(filas);
    for (const rango of combinar ?? []) h.mergeCells(rango);
  }
  return interpretarItemizado(await leerItemizado(Buffer.from(await libro.xlsx.writeBuffer())));
}

const IMPLEMENTACION: { filas: Fila[]; combinar: string[] } = {
  filas: [
    TITULOS,
    [1, 'OBRAS PRELIMINARES'],
    [1.01, 'Limpieza  de terreno', 'glb', 1, 100, 100, 'solo retiro'],
    [1.02, 'Cerco', 'm2', null, 18, 0],
    [2, 'RED', '', '', '', ''],
    [2.0100000000000002, '* Cableado', 'glb', 1, 1425, 1425],
    [2.02, '* Conexión', null, 1],
    [2.03, '* Pruebas', null, 1],
    [2.04, 'Equipos para Rack'],
    [2.05, 'Rack', 'und', 2, 10.555, 21.11],
    [null, null, 'COSTO DIRECTO', null, null, { formula: '+SUM(F3:F9)', result: 1525 }],
    [null, null, 'GG Y UTI (%)', null, 0.12, 183],
  ],
  combinar: ['C6:C8', 'E6:E8', 'F6:F8', 'C11:E11'],
};

describe('leer un itemizado', () => {
  it('separa capítulos, títulos de grupo y partidas, y no lee lo que está debajo del total', async () => {
    const [h] = await leer({ 'Implementación Tambo': IMPLEMENTACION });
    expect(h.capitulos.map((c) => [c.numero, c.nombre, c.partidas.length])).toEqual([
      ['1', 'OBRAS PRELIMINARES', 2],
      ['2', 'RED', 4],
    ]);
    expect(h.capitulos[0].partidas[0]).toMatchObject({ fila: 3, numero: '1.01', descripcion: 'Limpieza de terreno', unidad: 'glb', cantidad: 1, precio: 100, acotacion: 'solo retiro' });
    expect(h.capitulos[0].partidas[1]).toMatchObject({ cantidad: 0, precio: 18, importe: 0 });
    expect(h.capitulos[1].partidas.map((p) => p.subtitulo)).toEqual([null, null, null, 'Equipos para Rack']);
    expect(h).toMatchObject({ propuesta: true, errores: [], avisos: [] });
  });

  it('cuenta una sola vez el importe de las celdas combinadas y dice qué incluye', async () => {
    const [h] = await leer({ Hoja: IMPLEMENTACION });
    const [primera, segunda, tercera] = h.capitulos[1].partidas;
    expect(primera).toMatchObject({ importe: 1425, acotacion: 'INCLUYE: Conexión; Pruebas' });
    expect([segunda, tercera].map((p) => [p.cantidad, p.precio, p.importe, p.incluida_en, p.unidad])).toEqual([
      [0, 0, 0, 6, 'glb'],
      [0, 0, 0, 6, 'glb'],
    ]);
    expect(h.total_filas).toBeCloseTo(1546.11, 6);
  });

  it('marca las filas que la fórmula del total deja fuera', async () => {
    const [h] = await leer({ Hoja: IMPLEMENTACION });
    expect(h.total_excel).toBe(1525);
    expect(h.fuera_del_total).toEqual([{ fila: 10, descripcion: 'Rack', importe: 21.11 }]);
  });

  it('solo comparten el precio si cada fila tiene su propio importe', async () => {
    const [h] = await leer({ Hoja: { filas: [TITULOS, [1, 'A'], [1.01, 'x', 'm', 2, 5, 10], [1.02, 'y', 'm', 3, null, 15]], combinar: ['E3:E4'] } });
    expect(h.capitulos[0].partidas.map((p) => p.importe)).toEqual([10, 15]);
  });

  it('no propone la hoja Meta ni una tabla sin costo directo, y se salta las que no son de partidas', async () => {
    const tabla: Fila[] = [TITULOS, [1, 'A'], [1.01, 'x', 'm', 2, 5, 10]];
    const hojas = await leer({
      RESUMEN: { filas: [['DESCRIPCIÓN', 'PRECIO']] },
      Tarifas: { filas: tabla },
      'Obra gruesa (META)': { filas: [...tabla, [null, null, 'COSTO DIRECTO', null, null, 10]] },
    });
    expect(hojas.map((h) => [h.nombre, h.propuesta])).toEqual([
      ['Tarifas', false],
      ['Obra gruesa (META)', false],
    ]);
    expect(hojas.every((h) => h.motivo)).toBe(true);
  });

  it('no calla lo que no puede leer', async () => {
    const [h] = await leer({
      Hoja: {
        filas: [TITULOS, [0.01, 'Suelta', 'm', 1, 5, 5], [1, 'A'], [1.01, 'x', 'm', 'varios', 5, 10], [1.02, null, 'm', 1, 5, 5], [1.03, 'y', 'm', 2, 5, 12], [1.04, 'z', 'glb', null, null, 50]],
      },
    });
    expect(h.errores.map((e) => e.slice(0, 6))).toEqual(['Fila 2', 'Fila 4', 'Fila 5']);
    expect(h.avisos).toEqual(['Fila 4: el Excel dice 10.00 y cantidad × precio da 0.00', 'Fila 6: el Excel dice 12.00 y cantidad × precio da 10.00', 'Fila 7: no tiene precio; se toma su importe de 50.00']);
    expect(h.capitulos[0].partidas.at(-1)).toMatchObject({ cantidad: 1, precio: 50, importe: 50 });
  });

  it('entiende solo sumas simples de una columna', () => {
    expect(rangosDeSuma('+SUM(F3:F380)')).toEqual([[3, 380]]);
    expect(rangosDeSuma('SUM($F$3:$F$9,F12)')).toEqual([
      [3, 9],
      [12, 12],
    ]);
    expect(rangosDeSuma('SUM(F3:F9)*1.1')).toBeNull();
    expect(rangosDeSuma(undefined)).toBeNull();
  });
});

const producto = (id: number, descripcion: string, id_unidad_medida = 1): ProductoCat => ({ id, codigo: `P${id}`, descripcion, id_unidad_medida, categoria: 'OBRA' });

describe('relacionar con el catálogo', () => {
  it('reconoce la unidad por su nombre o uno equivalente', () => {
    const unidades = [
      { id: 1, nombres: ['m', 'MTR', 'METRO'] },
      { id: 2, nombres: ['m²', 'MTK', 'METRO CUADRADO'] },
      { id: 3, nombres: ['', 'UND', 'UNIDAD'] },
    ];
    expect(['ml', 'M2', 'und.', 'Unid.', 'glb', ''].map((u) => buscarUnidad(unidades, u))).toEqual([1, 2, 3, 3, null, null]);
  });

  it('toma el producto igual solo si no hay duda; lo parecido se propone', () => {
    const i = new IndiceProductos([producto(1, 'DEMOLICION DE MURO'), producto(2, 'PINTURA LATEX', 1), producto(3, 'PINTURA LATEX', 2), producto(4, 'CABLE UTP')]);
    expect(i.igual('Demolición  de muro', null)?.id).toBe(1);
    expect(i.igual('Pintura látex', 2)?.id).toBe(3);
    expect(i.igual('Pintura látex', null)).toBeNull();
    expect(i.igual('Demolición de muros', null)).toBeNull();
    expect(i.parecidos('Demolición de muro exterior').map((p) => p.id)).toEqual([1]);
    expect(i.parecidos('Vidrio templado')).toEqual([]);
  });

  it('propone la partida del sistema por las palabras de la hoja', () => {
    const fases = ['IMPLEMENTACION', 'OBRA GRUESA'].map((nombre, i) => ({ id: `F${i}`, nombre }));
    expect(opcionesParecidas(fases, 'Obra gruesa Tambo - Contrato').map((f) => f.id)).toEqual(['F1']);
    expect(opcionIgual(fases, 'Implementación')?.id).toBe('F0');
    expect(opcionIgual([...fases, { id: 'F9', nombre: 'IMPLEMENTACIÓN' }], 'Implementación')).toBeNull();
  });

  it('entre partidas con el mismo nombre, propone primero la que ya tiene más capítulos de la hoja', () => {
    const fases = ['F1', 'F2', 'F3'].map((id) => ({ id, nombre: 'IMPLEMENTACION' }));
    const c = (nombre: string) => ({ id: nombre, nombre });
    const catalogo = new Map([['F1', [c('PINTURA')]], ['F2', [c('PINTURA'), c('FALSO CIELO')]]]);
    expect(partidasConCapitulos(fases, catalogo, ['Pintura', 'Falso cielo', 'Drywall']).map((f) => [f.id, f.coinciden])).toEqual([['F2', 2], ['F1', 1]]);
  });
});

describe('plan de la carga', () => {
  const partida = (fila: number, descripcion: string, cantidad: number, precio: number, over: Partial<PartidaXl> = {}): PartidaXl => ({
    fila,
    numero: '',
    descripcion,
    unidad: 'm',
    cantidad,
    precio,
    importe: cantidad * precio,
    subtitulo: null,
    acotacion: null,
    ...over,
  });
  const hoja = (over: Partial<HojaRelacionada> = {}): HojaRelacionada => {
    const capitulos = [
      { fila: 2, numero: '1', nombre: 'VARIOS', partidas: [partida(3, 'a', 1.005, 10), partida(4, 'b', 0, 5)] },
      { fila: 5, numero: '14', nombre: 'RED', partidas: [partida(6, 'a', 1, 100), partida(7, 'a', 0, 0, { incluida_en: 6 })] },
      { fila: 8, numero: '24', nombre: 'VARIOS', partidas: [partida(9, 'a', 2, 1)] },
    ];
    return {
      hoja: { nombre: 'Hoja', propuesta: true, motivo: null, capitulos, total_excel: 0, total_filas: 0, fuera_del_total: [], avisos: [], errores: [] },
      incluir: true,
      id_fase: 'F1',
      capitulos: capitulos.map((capitulo, i) => ({ capitulo, id_capitulo: i === 1 ? 'C2' : null, nombre_nuevo: i === 1 ? null : 'VARIOS' })),
      ...over,
    };
  };
  const conA = (p: PartidaXl) => (p.descripcion === 'a' ? producto(7, 'A') : null);

  it('numera seguido, junta los capítulos repetidos y redondea cada factor a 2 decimales', () => {
    const plan = planificar([hoja()], conA, () => null, true);
    expect(plan.pendientes).toEqual([]);
    expect(plan.fases[0].capitulos.map((c) => [c.id_capitulo, c.nombre_nuevo, c.items.map((i) => i.Item)])).toEqual([
      [null, 'VARIOS', ['1.01', '1.02']],
      ['C2', null, ['2.01', '2.02']],
    ]);
    expect(plan.fases[0].capitulos[1].items[1]).toMatchObject({ Cantidad: 0, Acotacion: 'INCLUIDO EN 2.01', id_unidad_medida: 1 });
    expect(plan).toMatchObject({ partidas: 4, omitidas: 1, total: 112.1, unidos: ['VARIOS + VARIOS'] });
  });

  it('no deja cargar mientras falte algo', () => {
    const sinNada = hoja({ id_fase: null });
    sinNada.hoja.errores = ['Fila 3: …'];
    expect(planificar([sinNada], () => null, () => null, false).pendientes).toEqual([
      '«Hoja» tiene 1 fila que no se puede leer: corrija el Excel',
      'Elija la partida del sistema para la hoja «Hoja»',
      'Relacione con el catálogo 1 descripción con cantidad',
      'Relacione 1 descripción sin cantidad o elija no cargarlas',
    ]);
    expect(planificar([hoja({ incluir: false })], conA, () => null, true).pendientes).toEqual(['Elija al menos una hoja']);
    const sinCapitulo = hoja();
    sinCapitulo.capitulos[1].id_capitulo = null;
    expect(planificar([sinCapitulo], conA, () => null, true).pendientes).toEqual(['Elija el capítulo del sistema de 1 capítulo']);
  });

  it('la clave no depende de tildes, espacios ni mayúsculas', () => {
    expect(claveDe('Demolición  de muro', 'M2.')).toBe(claveDe('DEMOLICION DE MURO ', 'm²'));
  });
});
