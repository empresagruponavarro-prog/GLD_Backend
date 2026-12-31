import { redondear2 } from '../shared/costos-meta.js';
import { ACOTACION_MAXIMA, SUBTITULO_MAXIMO } from '../shared/textos-item.js';
import type { CeldaXl, FilaXl, HojaXl } from './leer-itemizado.js';

/** Interpreta las hojas de un itemizado (plan 22, F3). Puro: sin Nest, sin BD y sin `exceljs`. */

export interface PartidaXl {
  fila: number;
  numero: string;
  descripcion: string;
  unidad: string;
  cantidad: number;
  precio: number;
  /** Cantidad × precio sin redondear, como lo suma el Excel. */
  importe: number;
  subtitulo: string | null;
  acotacion: string | null;
  /** Su importe ya está contado en esa fila (celdas combinadas). */
  incluida_en?: number;
}
export interface CapituloXl {
  fila: number;
  numero: string;
  nombre: string;
  partidas: PartidaXl[];
}
export interface FilaFuera {
  fila: number;
  descripcion: string;
  importe: number;
}
export interface HojaItemizado {
  nombre: string;
  /** Se propone cargarla: tiene «COSTO DIRECTO» y no es la hoja Meta. */
  propuesta: boolean;
  motivo: string | null;
  capitulos: CapituloXl[];
  /** «COSTO DIRECTO» del Excel; `null` si la hoja no lo trae. */
  total_excel: number | null;
  /** Suma de cantidad × precio de sus filas, sin redondear. */
  total_filas: number;
  /** Filas con importe que la fórmula del total deja fuera. */
  fuera_del_total: FilaFuera[];
  avisos: string[];
  /** Impiden cargar la hoja: un importe que no se puede leer. */
  errores: string[];
}

/** Texto comparable: sin tildes, mayúsculas ni espacios de más. */
export const normalizar = (t: unknown): string =>
  String(t ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();

const TITULOS: Record<string, RegExp> = {
  numero: /^ITEM$/,
  descripcion: /^DESCRIPCION/,
  unidad: /^(UM|UND|U\.M\.?|UNIDAD.*)$/,
  cantidad: /^(CANT|METRADO)/,
  precio: /^(PRECIO|P\.? ?U)/,
  total: /^(TOTAL|PARCIAL|COSTO PARCIAL)/,
  acotacion: /^(ACOTACION|OBSERVACION)/,
};
type Columnas = Record<'numero' | 'descripcion' | 'cantidad' | 'precio' | 'total', number> & { unidad?: number; acotacion?: number };

function columnasDe(fila: FilaXl): Columnas | null {
  const cols: Record<string, number> = {};
  for (const [col, celda] of fila.celdas) {
    const texto = normalizar(celda.v);
    for (const [campo, patron] of Object.entries(TITULOS)) if (!(campo in cols) && patron.test(texto)) cols[campo] = col;
  }
  return ['numero', 'descripcion', 'cantidad', 'precio', 'total'].every((c) => c in cols) ? (cols as Columnas) : null;
}

const texto = (c: CeldaXl | undefined): string => (c === undefined ? '' : String(c.v).replace(/\s+/g, ' ').trim());
/** Los números de partida vienen de sumar 0.01: 27.060000000000013 es 27.06. */
const numeroDe = (c: CeldaXl | undefined): string => (typeof c?.v === 'number' ? String(redondear2(c.v)) : texto(c));
const ENTERO = /^\d+(\.0*)?$/;
const recortar = (t: string, max: number): string => (t.length > max ? `${t.slice(0, max - 1)}…` : t);
const unir = (a: string | null, b: string | null): string | null => recortar([a, b].filter(Boolean).join(' · '), ACOTACION_MAXIMA) || null;

/** Rangos de una suma simple de la columna del total («+SUM(F3:F380)»); `null` si la fórmula es otra cosa. */
export function rangosDeSuma(formula: string | undefined): [number, number][] | null {
  const f = (formula ?? '').replace(/[\s$]/g, '').toUpperCase();
  const m = /^[+=]*(?:SUM|SUMA)\(([^()]*)\)$/.exec(f);
  if (!m) return null;
  const rangos: [number, number][] = [];
  for (const parte of m[1].split(/[,;]/)) {
    const r = /^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/.exec(parte);
    if (!r || (r[3] && r[3] !== r[1])) return null;
    rangos.push([Number(r[2]), Number(r[4] ?? r[2])]);
  }
  return rangos;
}

interface Grupo {
  primera: PartidaXl;
  incluidas: PartidaXl[];
}

function interpretarHoja(hoja: HojaXl): HojaItemizado | null {
  const inicio = hoja.filas.findIndex((f) => f.n <= 20 && columnasDe(f) !== null);
  if (inicio < 0) return null;
  const cols = columnasDe(hoja.filas[inicio]) as Columnas;

  const capitulos: CapituloXl[] = [];
  const avisos: string[] = [];
  const errores: string[] = [];
  const grupos = new Map<number, Grupo>();
  const porFila = new Map<number, PartidaXl>();
  let subtitulo: string | null = null;
  let total: CeldaXl | undefined;

  for (const { n, celdas } of hoja.filas.slice(inicio + 1)) {
    if ([...celdas.values()].some((c) => normalizar(c.v) === 'COSTO DIRECTO')) {
      total = celdas.get(cols.total);
      break;
    }
    const celda = (campo: keyof Columnas) => (cols[campo] === undefined ? undefined : celdas.get(cols[campo] as number));
    const descripcion = texto(celda('descripcion'));
    const numero = numeroDe(celda('numero'));
    const [unidad, cantidad, precio, importe] = [celda('unidad'), celda('cantidad'), celda('precio'), celda('total')];
    const vacia = !unidad && !cantidad && !precio && !importe;

    if (!descripcion) {
      if (typeof importe?.v === 'number' && importe.v !== 0 && importe.filaMaestra === undefined) errores.push(`Fila ${n}: tiene importe y no tiene descripción`);
      continue;
    }
    if (vacia) {
      if (ENTERO.test(numero)) {
        capitulos.push({ fila: n, numero: String(parseInt(numero, 10)), nombre: descripcion, partidas: [] });
        subtitulo = null;
      } else subtitulo = recortar(descripcion, SUBTITULO_MAXIMO);
      continue;
    }

    const capitulo = capitulos.at(-1);
    if (!capitulo) {
      errores.push(`Fila ${n}: «${recortar(descripcion, 60)}» no está dentro de ningún capítulo`);
      continue;
    }
    const partida: PartidaXl = {
      fila: n,
      numero,
      descripcion,
      unidad: texto(unidad),
      cantidad: 0,
      precio: 0,
      importe: 0,
      subtitulo,
      acotacion: recortar(texto(celda('acotacion')), ACOTACION_MAXIMA) || null,
    };
    capitulo.partidas.push(partida);

    porFila.set(n, partida);

    // Un importe combinado es de todo el grupo: vale una vez, en su primera fila. Si cada fila trae su propio importe, solo comparten el precio.
    const importePropio = typeof importe?.v === 'number' && importe.filaMaestra === undefined ? importe.v : 0;
    const maestra = importe?.filaMaestra ?? (importePropio !== 0 ? undefined : precio?.filaMaestra);
    if (maestra !== undefined) {
      const primera = porFila.get(maestra);
      if (primera) {
        const grupo = grupos.get(maestra) ?? { primera, incluidas: [] };
        grupo.incluidas.push(partida);
        grupos.set(maestra, grupo);
        partida.unidad ||= primera.unidad;
      } else errores.push(`Fila ${n}: su importe está combinado con una fila que no es una partida`);
      continue;
    }

    for (const [campo, c] of [
      ['cantidad', cantidad],
      ['precio', precio],
    ] as const) {
      if (c === undefined) continue;
      if (typeof c.v === 'number' && c.v >= 0) partida[campo] = c.v;
      else errores.push(`Fila ${n}: ${campo === 'cantidad' ? 'la cantidad' : 'el precio'} «${texto(c)}» no es un número válido`);
    }
    if (precio === undefined && importePropio !== 0) {
      partida.cantidad ||= 1;
      partida.precio = importePropio / partida.cantidad;
      avisos.push(`Fila ${n}: no tiene precio; se toma su importe de ${importePropio.toFixed(2)}`);
    }
    partida.importe = partida.cantidad * partida.precio;
    if (typeof importe?.v === 'number' && Math.abs(importe.v - partida.importe) > 0.01) {
      avisos.push(`Fila ${n}: el Excel dice ${importe.v.toFixed(2)} y cantidad × precio da ${partida.importe.toFixed(2)}`);
    }
  }

  for (const { primera, incluidas } of grupos.values()) {
    primera.acotacion = unir(primera.acotacion, `INCLUYE: ${incluidas.map((p) => p.descripcion.replace(/^[*\s]+/, '')).join('; ')}`);
    for (const p of incluidas) p.incluida_en = primera.fila;
  }

  const partidas = capitulos.flatMap((c) => c.partidas);
  if (partidas.length === 0) return null;
  const rangos = rangosDeSuma(total?.formula);
  const conTotal = typeof total?.v === 'number';
  const esMeta = /\bMETA\b/.test(normalizar(hoja.nombre));
  return {
    nombre: hoja.nombre,
    propuesta: conTotal && !esMeta,
    motivo: esMeta ? 'Es una hoja Meta: aquí solo se carga el Base' : conTotal ? null : 'No tiene la fila «COSTO DIRECTO»: no parece parte del presupuesto',
    capitulos,
    total_excel: conTotal ? (total?.v as number) : null,
    total_filas: partidas.reduce((s, p) => s + p.importe, 0),
    fuera_del_total: rangos
      ? partidas.filter((p) => p.importe !== 0 && !rangos.some(([a, b]) => p.fila >= a && p.fila <= b)).map(({ fila, descripcion, importe }) => ({ fila, descripcion, importe }))
      : [],
    avisos,
    errores,
  };
}

/** Hojas con la tabla ITEM · DESCRIPCIÓN · CANTIDAD · PRECIO · TOTAL; las demás (resumen, metrado) no se cargan. */
export function interpretarItemizado(hojas: readonly HojaXl[]): HojaItemizado[] {
  return hojas.map(interpretarHoja).filter((h): h is HojaItemizado => h !== null);
}
