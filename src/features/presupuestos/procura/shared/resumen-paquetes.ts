import { IGV_PCT } from '../../../tesoreria/shared/tributos.js';
import { estadoPaquete, type CotizacionEstado, type EstadoPaquete } from './estado-paquete.js';
import type { Modalidad } from './paquetes.js';

/**
 * Resumen por categoría (plan 13, R-01 y RN-10): una fila por paquete con su Meta sin y con IGV, más «Sin paquete» y la
 * conciliación con el Meta del presupuesto. Nada se guarda: se calcula al leer. Suma en céntimos.
 */

export interface PaqueteEntrada {
  id: number;
  codigo: string;
  nombre: string;
  orden: number;
  modalidad: Modalidad;
  observacion: string | null;
  idCategoria: number | null;
  idPropuesta: number | null;
  cotizaciones: readonly CotizacionEstado[];
}

export interface ItemEntrada {
  id: number;
  idPaquete: number | null;
  cantidad: number;
  /** Meta del ítem, sin IGV. */
  totalMeta: number;
  /** Tiene una orden registrada. */
  cubierto: boolean;
  /** Importe con el proveedor ganador (soles, sin IGV); `null` sin ganador o sin tipo de cambio. */
  adjudicado: number | null;
}

export interface Montos {
  /** Ítems con cantidad. */
  items: number;
  meta_sin_igv: number;
  meta_con_igv: number;
}

export interface FilaResumen extends Montos {
  id: number;
  codigo: string;
  nombre: string;
  modalidad: Modalidad;
  observacion: string | null;
  id_categoria: number | null;
  cotizaciones: number;
  id_propuesta: number | null;
  estado: EstadoPaquete;
  /** Sin IGV, en soles: lo adjudicado y, en los ítems sin ganador, su Meta. `null` si ningún ítem tiene ganador. */
  adjudicado: number | null;
  /** Adjudicado − Meta (negativo = por debajo del Meta). */
  diferencia: number | null;
  items_adjudicados: number;
}

export interface Resumen {
  paquetes: FilaResumen[];
  sin_paquete: Montos;
  totales: Montos & { adjudicado: number; diferencia: number };
  conciliacion: {
    meta_presupuesto: number;
    en_paquetes: number;
    sin_paquete: number;
    /** Meta del presupuesto que no está en ningún ítem (montos a mano de subpartidas sin ítems). */
    sin_items: number;
  };
}

const centimos = (n: number): number => Math.round((n + Number.EPSILON) * 100);
const soles = (c: number): number => c / 100;
const conIgv = (c: number): number => soles(Math.round((c * (100 + IGV_PCT)) / 100));
const sumar = <T>(lista: readonly T[], valor: (x: T) => number): number => lista.reduce((s, x) => s + centimos(valor(x)), 0);

function montos(items: readonly ItemEntrada[]): Montos {
  const meta = sumar(items, (i) => i.totalMeta);
  return { items: items.filter((i) => i.cantidad > 0).length, meta_sin_igv: soles(meta), meta_con_igv: conIgv(meta) };
}

/** `metaPresupuesto` = Meta efectivo de la cabecera del presupuesto, para la conciliación. */
export function armarResumen(paquetes: readonly PaqueteEntrada[], items: readonly ItemEntrada[], metaPresupuesto: number): Resumen {
  const ids = new Set(paquetes.map((p) => p.id));
  const porPaquete = new Map<number, ItemEntrada[]>();
  const sueltos: ItemEntrada[] = [];
  for (const i of items) {
    if (i.idPaquete === null || !ids.has(i.idPaquete)) sueltos.push(i);
    else porPaquete.set(i.idPaquete, [...(porPaquete.get(i.idPaquete) ?? []), i]);
  }

  const filas: FilaResumen[] = [...paquetes]
    .sort((a, b) => a.orden - b.orden || a.codigo.localeCompare(b.codigo))
    .map((p) => {
      const suyos = porPaquete.get(p.id) ?? [];
      const m = montos(suyos);
      const ganados = suyos.filter((i) => i.cantidad > 0 && i.adjudicado !== null);
      const adjudicado = ganados.length === 0 ? null : sumar(suyos, (i) => i.adjudicado ?? i.totalMeta);
      return {
        ...m,
        id: p.id,
        codigo: p.codigo,
        nombre: p.nombre,
        modalidad: p.modalidad,
        observacion: p.observacion,
        id_categoria: p.idCategoria,
        cotizaciones: p.cotizaciones.length,
        id_propuesta: p.idPropuesta,
        estado: estadoPaquete({ modalidad: p.modalidad, items: suyos, cotizaciones: p.cotizaciones, idPropuesta: p.idPropuesta }),
        adjudicado: adjudicado === null ? null : soles(adjudicado),
        diferencia: adjudicado === null ? null : soles(adjudicado - centimos(m.meta_sin_igv)),
        items_adjudicados: ganados.length,
      };
    });

  const sinPaquete = montos(sueltos);
  const total = montos(items);
  const adjudicadoTotal = sumar(filas, (f) => f.adjudicado ?? f.meta_sin_igv) + centimos(sinPaquete.meta_sin_igv);
  const enPaquetes = sumar(filas, (f) => f.meta_sin_igv);
  return {
    paquetes: filas,
    sin_paquete: sinPaquete,
    totales: { ...total, adjudicado: soles(adjudicadoTotal), diferencia: soles(adjudicadoTotal - centimos(total.meta_sin_igv)) },
    conciliacion: {
      meta_presupuesto: soles(centimos(metaPresupuesto)),
      en_paquetes: soles(enPaquetes),
      sin_paquete: sinPaquete.meta_sin_igv,
      sin_items: soles(centimos(metaPresupuesto) - centimos(total.meta_sin_igv)),
    },
  };
}
