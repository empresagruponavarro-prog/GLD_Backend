import { redondear2 } from '../shared/costos-meta.js';
import { ACOTACION_MAXIMA } from '../shared/textos-item.js';
import { normalizar, type CapituloXl, type HojaItemizado, type PartidaXl } from './excel-itemizado.js';

/** Relaciona el itemizado con el sistema y arma lo que se escribe (plan 22, F3). Puro. */

export interface Opcion {
  id: string;
  nombre: string;
}
export interface ProductoCat {
  id: number;
  codigo: string;
  descripcion: string;
  id_unidad_medida: number;
  /** Nombre de su categoría: decide su paquete de Procura. */
  categoria: string | null;
}
export interface UnidadCat {
  id: number;
  nombres: string[];
}

// ── Unidades ──

const ALIAS: readonly (readonly string[])[] = [
  ['UND', 'UN', 'UNI', 'UNID', 'UNIDAD', 'U', 'NIU'],
  ['GLB', 'GL', 'GLOBAL'],
  ['ML', 'M', 'METRO', 'METRO LINEAL', 'MTR'],
  ['M2', 'MTK', 'METRO CUADRADO'],
  ['M3', 'MTQ', 'METRO CUBICO'],
  ['KG', 'KGM', 'KILOGRAMO'],
];
export const normalizarUnidad = (u: string): string => normalizar(u).replace(/²/g, '2').replace(/³/g, '3').replace(/\.+$/, '');

/** Unidad del catálogo que se llama igual o, si no hay, con un nombre equivalente. */
export function buscarUnidad(unidades: readonly UnidadCat[], unidad: string): number | null {
  const u = normalizarUnidad(unidad);
  if (!u) return null;
  for (const nombre of [u, ...(ALIAS.find((a) => a.includes(u)) ?? [])]) {
    const hallada = unidades.find((x) => x.nombres.some((n) => normalizarUnidad(n) === nombre));
    if (hallada) return hallada.id;
  }
  return null;
}

// ── Productos ──

export const DESCRIPCION_MAXIMA = 500;
export const UNIDAD_MAXIMA = 40;
/** Descripción y unidad: lo que identifica a una partida de un archivo a otro. */
export const partesDeClave = (descripcion: string, unidad: string) => ({
  descripcion: normalizar(descripcion).slice(0, DESCRIPCION_MAXIMA),
  unidad: normalizarUnidad(unidad).slice(0, UNIDAD_MAXIMA),
});
export function claveDe(descripcion: string, unidad: string): string {
  const p = partesDeClave(descripcion, unidad);
  return `${p.descripcion}|${p.unidad}`;
}

const VACIAS = new Set(['DE', 'DEL', 'LA', 'EL', 'LOS', 'LAS', 'EN', 'Y', 'E', 'A', 'CON', 'PARA', 'POR', 'INC', 'INCLUYE', 'UN', 'UNA']);
const palabras = (t: string): Set<string> => new Set(normalizar(t).split(/[^\p{L}\p{N}]+/u).filter((p) => p && !VACIAS.has(p)));
const PARECIDO_MINIMO = 0.5;
const SUGERENCIAS = 3;

/** Productos con descripción igual o parecida. Solo compara los que comparten alguna palabra. */
export class IndiceProductos {
  readonly #iguales = new Map<string, ProductoCat[]>();
  readonly #palabras = new Map<string, number[]>();
  readonly #tamanos: number[] = [];

  constructor(private readonly productos: readonly ProductoCat[]) {
    productos.forEach((p, i) => {
      const clave = normalizar(p.descripcion);
      this.#iguales.set(clave, [...(this.#iguales.get(clave) ?? []), p]);
      const ps = palabras(p.descripcion);
      this.#tamanos.push(ps.size);
      for (const w of ps) {
        const lista = this.#palabras.get(w);
        if (lista) lista.push(i);
        else this.#palabras.set(w, [i]);
      }
    });
  }

  /** El producto igual, solo si no hay duda; con varios iguales decide la unidad. */
  igual(descripcion: string, idUnidad: number | null): ProductoCat | null {
    const iguales = this.#iguales.get(normalizar(descripcion)) ?? [];
    if (iguales.length <= 1) return iguales[0] ?? null;
    const conUnidad = iguales.filter((p) => p.id_unidad_medida === idUnidad);
    return conUnidad.length === 1 ? conUnidad[0] : null;
  }

  parecidos(descripcion: string): ProductoCat[] {
    const ps = palabras(descripcion);
    const comunes = new Map<number, number>();
    for (const w of ps) for (const i of this.#palabras.get(w) ?? []) comunes.set(i, (comunes.get(i) ?? 0) + 1);
    return [...comunes]
      .map(([i, n]) => ({ i, parecido: (2 * n) / (ps.size + this.#tamanos[i]) }))
      .filter((x) => x.parecido >= PARECIDO_MINIMO)
      .sort((a, b) => b.parecido - a.parecido || a.i - b.i)
      .slice(0, SUGERENCIAS)
      .map((x) => this.productos[x.i]);
  }
}

/** Opciones cuyo nombre comparte palabras con el buscado; primero las más parecidas. */
export function opcionesParecidas(opciones: readonly Opcion[], nombre: string): Opcion[] {
  const ps = palabras(nombre);
  return opciones
    .map((o) => {
      const qs = palabras(o.nombre);
      const n = [...qs].filter((w) => ps.has(w)).length;
      return { o, parecido: n === 0 ? 0 : n / Math.min(ps.size, qs.size) };
    })
    .filter((x) => x.parecido >= PARECIDO_MINIMO)
    .sort((a, b) => b.parecido - a.parecido)
    .slice(0, SUGERENCIAS)
    .map((x) => x.o);
}

/** La opción que se llama igual, solo si es una: el catálogo tiene partidas con el nombre repetido. */
export function opcionIgual(opciones: readonly Opcion[], nombre: string): Opcion | null {
  const iguales = opciones.filter((o) => normalizar(o.nombre) === normalizar(nombre));
  return iguales.length === 1 ? iguales[0] : null;
}

/** Partidas que ya tienen capítulos de la hoja, la que más tiene primero: el nombre solo no las distingue porque se repite. */
export function partidasConCapitulos(fases: readonly Opcion[], capitulosDe: ReadonlyMap<string, readonly Opcion[]>, nombres: readonly string[]): (Opcion & { coinciden: number })[] {
  const buscados = nombres.map(normalizar);
  return fases
    .map((f) => {
      const tiene = new Set((capitulosDe.get(f.id) ?? []).map((c) => normalizar(c.nombre)));
      return { ...f, coinciden: buscados.filter((n) => tiene.has(n)).length };
    })
    .filter((f) => f.coinciden > 0)
    .sort((a, b) => b.coinciden - a.coinciden);
}

// ── Lo que se escribe ──

export interface HojaRelacionada {
  hoja: HojaItemizado;
  incluir: boolean;
  id_fase: string | null;
  capitulos: { capitulo: CapituloXl; id_capitulo: string | null; nombre_nuevo: string | null }[];
}
export interface ItemPlan {
  id_producto: number;
  id_unidad_medida: number;
  Item: string;
  Cantidad: number;
  CostoUnitario: number;
  CostoTotal: number;
  Acotacion: string | null;
  Subtitulo: string | null;
}
export interface CapituloPlan {
  id_capitulo: string | null;
  nombre_nuevo: string | null;
  /** Nombres del Excel que quedaron en este capítulo. */
  origen: string[];
  items: ItemPlan[];
}
export interface FasePlan {
  id_fase: string;
  capitulos: CapituloPlan[];
}
export interface Plan {
  fases: FasePlan[];
  /** Lo que falta resolver; vacío = se puede cargar. */
  pendientes: string[];
  partidas: number;
  omitidas: number;
  /** Lo que quedará en el sistema, con cantidad y precio a 2 decimales. */
  total: number;
  /** Capítulos del Excel que se juntan en uno. */
  unidos: string[];
}

const cuantas = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;

/**
 * `productoDe` y `unidadDe` dan lo ya relacionado. Dos capítulos del Excel que van al mismo capítulo del sistema se juntan: el presupuesto
 * no repite capítulos dentro de una partida.
 */
export function planificar(
  hojas: readonly HojaRelacionada[],
  productoDe: (p: PartidaXl) => ProductoCat | null,
  unidadDe: (p: PartidaXl) => number | null,
  omitirVacias: boolean,
): Plan {
  const pendientes: string[] = [];
  const fases: FasePlan[] = [];
  const faltan = { con: new Set<string>(), vacias: new Set<string>() };
  let omitidas = 0;
  let sinCapitulo = 0;
  const incluidas = hojas.filter((h) => h.incluir);
  if (incluidas.length === 0) pendientes.push('Elija al menos una hoja');

  for (const h of incluidas) {
    const { nombre, errores } = h.hoja;
    if (errores.length > 0) pendientes.push(`«${nombre}» tiene ${cuantas(errores.length, 'fila que no se puede leer', 'filas que no se pueden leer')}: corrija el Excel`);
    if (!h.id_fase) pendientes.push(`Elija la partida del sistema para la hoja «${nombre}»`);
    else if (fases.some((f) => f.id_fase === h.id_fase)) pendientes.push(`Dos hojas van a la misma partida del sistema: revise «${nombre}»`);

    const fase: FasePlan = { id_fase: h.id_fase ?? '', capitulos: [] };
    const porClave = new Map<string, CapituloPlan>();
    for (const { capitulo, id_capitulo, nombre_nuevo } of h.capitulos) {
      const partidas = capitulo.partidas.filter((p) => {
        if (productoDe(p)) return true;
        if (p.cantidad === 0 && omitirVacias) {
          omitidas++;
          return false;
        }
        faltan[p.cantidad === 0 ? 'vacias' : 'con'].add(claveDe(p.descripcion, p.unidad));
        return true;
      });
      if (partidas.length === 0) continue;

      const sinElegir = !id_capitulo && !nombre_nuevo;
      if (sinElegir && h.id_fase) sinCapitulo++;
      const clave = id_capitulo ? `id:${id_capitulo}` : sinElegir ? `fila:${capitulo.fila}` : `nuevo:${normalizar(nombre_nuevo)}`;
      let destino = porClave.get(clave);
      if (!destino) {
        destino = { id_capitulo, nombre_nuevo: id_capitulo ? null : nombre_nuevo, origen: [], items: [] };
        porClave.set(clave, destino);
        fase.capitulos.push(destino);
      }
      destino.origen.push(capitulo.nombre);

      const numeroCapitulo = fase.capitulos.indexOf(destino) + 1;
      const numeros = new Map<number, string>();
      for (const p of partidas) {
        const Item = `${numeroCapitulo}.${String(destino.items.length + 1).padStart(2, '0')}`;
        numeros.set(p.fila, Item);
        const producto = productoDe(p);
        const Cantidad = redondear2(p.cantidad);
        const CostoUnitario = redondear2(p.precio);
        const en = p.incluida_en === undefined ? undefined : numeros.get(p.incluida_en);
        destino.items.push({
          id_producto: producto?.id ?? 0,
          id_unidad_medida: unidadDe(p) ?? producto?.id_unidad_medida ?? 0,
          Item,
          Cantidad,
          CostoUnitario,
          CostoTotal: redondear2(Cantidad * CostoUnitario),
          Acotacion: en ? [`INCLUIDO EN ${en}`, p.acotacion].filter(Boolean).join(' · ').slice(0, ACOTACION_MAXIMA).toUpperCase() : (p.acotacion?.toUpperCase() ?? null),
          Subtitulo: p.subtitulo?.toUpperCase() ?? null,
        });
      }
    }
    fases.push(fase);
  }

  if (sinCapitulo > 0) pendientes.push(`Elija el capítulo del sistema de ${cuantas(sinCapitulo, 'capítulo', 'capítulos')}`);
  if (faltan.con.size > 0) pendientes.push(`Relacione con el catálogo ${cuantas(faltan.con.size, 'descripción con cantidad', 'descripciones con cantidad')}`);
  const vacias = [...faltan.vacias].filter((c) => !faltan.con.has(c)).length;
  if (vacias > 0) pendientes.push(`Relacione ${cuantas(vacias, 'descripción sin cantidad', 'descripciones sin cantidad')} o elija no cargarlas`);

  const items = fases.flatMap((f) => f.capitulos.flatMap((c) => c.items));
  if (incluidas.length > 0 && items.length === 0) pendientes.push('No queda ninguna partida por cargar');
  return {
    fases,
    pendientes,
    partidas: items.length,
    omitidas,
    total: redondear2(items.reduce((s, i) => s + i.CostoTotal, 0)),
    unidos: fases.flatMap((f) => f.capitulos.filter((c) => c.origen.length > 1).map((c) => c.origen.join(' + '))),
  };
}
