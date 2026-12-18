import { ConflictException } from '@nestjs/common';

/**
 * Reglas puras para armar los paquetes de procura (plan 13, RN-04 a RN-11). Sin Nest-inyección ni BD: reciben lo ya leído.
 */

// ENVIOS (plan 20): el paquete «Implementación de tienda» se atiende con los envíos a la obra, no se cotiza.
export const MODALIDADES = ['COTIZA', 'PERSONAL_PROPIO', 'OTRA_AREA', 'ENVIOS'] as const;

export type Modalidad = (typeof MODALIDADES)[number];

/** Largo de `ppto_paquete.nombre`. */
export const LARGO_NOMBRE = 120;

/** Numeración y código de grupo con que empiezan las categorías: «7. CD - », «100. GG - », «33. CD. ». */
const PREFIJO_NUMERADO = /^\s*\d+(?:\.\d+)*\s*[.\-)]?\s*(?:(?:CD|CI|GG|GV|GF)\b\s*[.\-–:]*\s*)?/i;

/**
 * Nombre de un paquete a partir de la descripción de su categoría (RN-06): sin la numeración ni la aclaración entre paréntesis.
 * «7. CD - ELECTRICAS Y COMUNICACIONES ( CANALIZADO… )» → «ELECTRICAS Y COMUNICACIONES». Si no queda nada, la descripción tal cual.
 */
export function nombreDesdeCategoria(descripcion: string | null | undefined, codigo = ''): string {
  const original = (descripcion ?? '').replace(/\s+/g, ' ').trim();
  const limpio = original.replace(PREFIJO_NUMERADO, '').split('(')[0].replace(/[\s,;:\-–]+$/, '').trim();
  return (limpio || original || codigo.trim() || 'SIN CATEGORIA').slice(0, LARGO_NOMBRE).trim();
}

/** Siguiente código `PQ-NN` del presupuesto: uno más que el mayor usado (no reutiliza huecos). */
export function siguienteCodigo(codigos: readonly string[]): string {
  const mayor = codigos.reduce((m, c) => Math.max(m, Number(/^PQ-(\d+)$/.exec(c)?.[1] ?? 0)), 0);
  return `PQ-${String(mayor + 1).padStart(2, '0')}`;
}

export interface CategoriaCatalogo {
  id: number;
  codigo: string;
  descripcion: string | null;
}

export interface ItemParaPaquete {
  /** `ppto_DetalleItems.id`. */
  id: number;
  /** Categoría del producto del ítem. */
  idCategoria: number;
  cantidad: number;
  idPaquete: number | null;
}

export interface PaqueteExistente {
  id: number;
  codigo: string;
  nombre: string;
  idCategoria: number | null;
  orden: number;
  conCotizaciones: boolean;
}

export interface PaqueteNuevo {
  codigo: string;
  nombre: string;
  idCategoria: number;
  orden: number;
  idsItem: number[];
}

export interface PlanGenerar {
  nuevos: PaqueteNuevo[];
  /** Ítems sin paquete que van a uno que ya existe. */
  asignaciones: Array<{ idPaquete: number; idsItem: number[] }>;
}

/** Orden natural del catálogo: por el número con que empieza la descripción («2.» antes que «10.»). */
function compararCategorias(a: CategoriaCatalogo, b: CategoriaCatalogo): number {
  const numero = (c: CategoriaCatalogo) => Number(/^\s*(\d+)/.exec(c.descripcion ?? '')?.[1] ?? Number.MAX_SAFE_INTEGER);
  return numero(a) - numero(b) || (a.descripcion ?? '').localeCompare(b.descripcion ?? '') || a.id - b.id;
}

/**
 * «Generar paquetes desde categorías» (RN-05): reparte los ítems **sin paquete** por su categoría. No mueve ítems ya asignados ni
 * toca paquetes con cotizaciones. Los ítems van al paquete que nació de su categoría si hay exactamente uno sin cotizaciones; si
 * no, a uno nuevo. Solo nace un paquete si la categoría tiene algún ítem con cantidad; los ítems sin cantidad lo acompañan.
 * Volver a ejecutarlo sin cambios no produce nada.
 */
export function planGenerar(
  items: readonly ItemParaPaquete[],
  categorias: readonly CategoriaCatalogo[],
  existentes: readonly PaqueteExistente[],
): PlanGenerar {
  const porCategoria = new Map<number, ItemParaPaquete[]>();
  for (const i of items) {
    if (i.idPaquete !== null) continue;
    porCategoria.set(i.idCategoria, [...(porCategoria.get(i.idCategoria) ?? []), i]);
  }
  const catalogo = new Map(categorias.map((c) => [c.id, c]));
  const pendientes = [...porCategoria.keys()]
    .map((id) => catalogo.get(id) ?? { id, codigo: '', descripcion: null })
    .sort(compararCategorias);

  const codigos = existentes.map((p) => p.codigo);
  const nombres = new Set(existentes.map((p) => p.nombre.toUpperCase()));
  let orden = existentes.reduce((m, p) => Math.max(m, p.orden), 0);
  const plan: PlanGenerar = { nuevos: [], asignaciones: [] };

  for (const categoria of pendientes) {
    const suyos = porCategoria.get(categoria.id) ?? [];
    const idsItem = suyos.map((i) => i.id);
    const destinos = existentes.filter((p) => p.idCategoria === categoria.id && !p.conCotizaciones);
    if (destinos.length === 1) {
      plan.asignaciones.push({ idPaquete: destinos[0].id, idsItem });
      continue;
    }
    if (!suyos.some((i) => i.cantidad > 0)) continue;
    const base = nombreDesdeCategoria(categoria.descripcion, categoria.codigo);
    let nombre = base;
    for (let n = 2; nombres.has(nombre.toUpperCase()); n += 1) nombre = `${base.slice(0, LARGO_NOMBRE - 5)} ${n}`;
    nombres.add(nombre.toUpperCase());
    const codigo = siguienteCodigo(codigos);
    codigos.push(codigo);
    orden += 1;
    plan.nuevos.push({ codigo, nombre, idCategoria: categoria.id, orden, idsItem });
  }
  return plan;
}

export interface ItemAMover {
  id: number;
  /** Texto para los mensajes. */
  etiqueta: string;
  idPaquete: number | null;
  /** Tiene una orden de compra o de servicio registrada. */
  cubierto: boolean;
}

export interface PaqueteDestino {
  id: number;
  nombre: string;
  conCotizaciones: boolean;
}

/**
 * Mover ítems (RN-08 y RN-11) a un paquete (o a «Sin paquete», `destino = null`). Devuelve los ítems que de verdad cambian de
 * paquete. 409 si alguno tiene orden registrada, o si el origen o el destino ya tienen cotizaciones (cambiaría lo cotizado).
 */
export function validarMovimiento(
  items: readonly ItemAMover[],
  paquetes: ReadonlyMap<number, PaqueteDestino>,
  destino: PaqueteDestino | null,
): number[] {
  const idDestino = destino?.id ?? null;
  const cambian = items.filter((i) => i.idPaquete !== idDestino);
  for (const item of cambian) {
    if (item.cubierto) {
      throw new ConflictException({
        codigo: 'ITEM_CUBIERTO',
        message: `El ítem ${item.etiqueta} ya tiene una orden registrada: no se puede cambiar de paquete`,
      });
    }
  }
  const afectados = [destino, ...cambian.map((i) => (i.idPaquete === null ? null : (paquetes.get(i.idPaquete) ?? null)))];
  const cotizado = cambian.length > 0 ? afectados.find((p) => p?.conCotizaciones) : undefined;
  if (cotizado) {
    throw new ConflictException({
      codigo: 'PAQUETE_CON_COTIZACIONES',
      message: `El paquete «${cotizado.nombre}» ya tiene cotizaciones: elimínelas antes de cambiar sus ítems`,
    });
  }
  return cambian.map((i) => i.id);
}
