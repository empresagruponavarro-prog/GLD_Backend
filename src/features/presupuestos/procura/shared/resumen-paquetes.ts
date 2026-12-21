import { IGV_PCT } from '../../../tesoreria/shared/tributos.js';
import { estadoPaquete, type CotizacionEstado, type EstadoPaquete, type ProgresoEnvios } from './estado-paquete.js';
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
  /** Plan 18: tiene una orden interna propuesta. */
  ordenInternaPendiente?: boolean;
  /** Plan 20: avance de los envíos de la obra, para un paquete con modalidad `ENVIOS`. */
  envios?: ProgresoEnvios;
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

/** Etapa del tablero de avance (plan 16, RN-18). `ADJUDICADO` solo cuando todo el paquete tiene sus órdenes. */
export const ETAPAS_PAQUETE = ['SIN_COTIZAR', 'EN_COTIZACION', 'ADJUDICADO', 'NO_COTIZA'] as const;
export type EtapaPaquete = (typeof ETAPAS_PAQUETE)[number];

export interface Tramo {
  paquetes: number;
  meta_sin_igv: number;
  meta_con_igv: number;
}

/**
 * Tablero de avance (RN-18 a RN-20), sobre los paquetes con ítems. `cotiza` = `sin_cotizar` + `en_cotizacion` + `adjudicado`, al
 * céntimo. Un paquete parcial se cuenta «en cotización», pero el Meta de sus ítems con orden suma en `adjudicado`.
 */
export interface Avance {
  cotiza: Tramo;
  sin_cotizar: Tramo;
  en_cotizacion: Tramo;
  adjudicado: Tramo;
  /** Meta adjudicado sobre el Meta que se cotiza, truncado a un decimal: no llega a 100 mientras falte algo. */
  porcentaje_monto: number;
  porcentaje_paquetes: number;
  /** Personal propio u otra área: no cuentan en el avance. */
  no_cotiza: Tramo;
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
  etapa: EtapaPaquete;
  /** Sin IGV, en soles: lo adjudicado y, en los ítems sin ganador, su Meta. `null` si ningún ítem tiene ganador. */
  adjudicado: number | null;
  /** Adjudicado − Meta (negativo = por debajo del Meta). */
  diferencia: number | null;
  items_adjudicados: number;
  /** Solo en un paquete «Por envíos»: «En envíos (1 de 3)». */
  envios: ProgresoEnvios | null;
}

export interface Resumen {
  paquetes: FilaResumen[];
  sin_paquete: Montos;
  totales: Montos & { adjudicado: number; diferencia: number };
  avance: Avance;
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

function etapaDe(estado: EstadoPaquete, modalidad: Modalidad): EtapaPaquete {
  // Un paquete «Por envíos» no se cotiza: queda fuera del tablero de cotización aunque ya figure como Adjudicado.
  if (modalidad === 'ENVIOS') return 'NO_COTIZA';
  if (estado === 'NO_COTIZA' || estado === 'SIN_COTIZAR' || estado === 'ADJUDICADO') return estado;
  return 'EN_COTIZACION';
}

/** Porcentaje truncado a un decimal. */
const porcentaje = (parte: number, total: number): number => (total > 0 ? Math.floor((parte * 1000) / total) / 10 : 0);

function armarAvance(filas: readonly FilaResumen[], porPaquete: ReadonlyMap<number, ItemEntrada[]>): Avance {
  const conItems = filas.filter((f) => f.items > 0);
  const deEtapa = (etapa: EtapaPaquete) => conItems.filter((f) => f.etapa === etapa);
  const cotizables = conItems.filter((f) => f.etapa !== 'NO_COTIZA');

  let adjudicado = 0;
  let enCotizacion = 0;
  let sinCotizar = 0;
  for (const f of cotizables) {
    const meta = centimos(f.meta_sin_igv);
    // En un paquete a medias, lo que ya tiene orden suma como adjudicado y el resto sigue en cotización.
    const conOrden = f.etapa === 'ADJUDICADO' ? meta : sumar((porPaquete.get(f.id) ?? []).filter((i) => i.cubierto), (i) => i.totalMeta);
    adjudicado += conOrden;
    if (f.etapa === 'SIN_COTIZAR') sinCotizar += meta - conOrden;
    else enCotizacion += meta - conOrden;
  }
  const total = adjudicado + enCotizacion + sinCotizar;

  // El IGV de cada tramo se reparte sobre el acumulado, para que los tres sumen al céntimo el del total.
  const igvAcumulado = (c: number): number => Math.round((c * (100 + IGV_PCT)) / 100);
  const tramo = (paquetes: number, sin: number, con: number): Tramo => ({ paquetes, meta_sin_igv: soles(sin), meta_con_igv: soles(con) });
  const conAdjudicado = igvAcumulado(adjudicado);
  const conEnCurso = igvAcumulado(adjudicado + enCotizacion);
  const noCotiza = sumar(deEtapa('NO_COTIZA'), (f) => f.meta_sin_igv);

  return {
    cotiza: tramo(cotizables.length, total, igvAcumulado(total)),
    sin_cotizar: tramo(deEtapa('SIN_COTIZAR').length, sinCotizar, igvAcumulado(total) - conEnCurso),
    en_cotizacion: tramo(deEtapa('EN_COTIZACION').length, enCotizacion, conEnCurso - conAdjudicado),
    adjudicado: tramo(deEtapa('ADJUDICADO').length, adjudicado, conAdjudicado),
    porcentaje_monto: porcentaje(adjudicado, total),
    porcentaje_paquetes: porcentaje(deEtapa('ADJUDICADO').length, cotizables.length),
    no_cotiza: tramo(deEtapa('NO_COTIZA').length, noCotiza, igvAcumulado(noCotiza)),
  };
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
      const estado = estadoPaquete({ modalidad: p.modalidad, items: suyos, cotizaciones: p.cotizaciones, idPropuesta: p.idPropuesta, ordenInternaPendiente: p.ordenInternaPendiente, envios: p.envios });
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
        estado,
        etapa: etapaDe(estado, p.modalidad),
        adjudicado: adjudicado === null ? null : soles(adjudicado),
        diferencia: adjudicado === null ? null : soles(adjudicado - centimos(m.meta_sin_igv)),
        items_adjudicados: ganados.length,
        envios: p.modalidad === 'ENVIOS' ? (p.envios ?? { total: 0, atendidos: 0 }) : null,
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
    avance: armarAvance(filas, porPaquete),
    conciliacion: {
      meta_presupuesto: soles(centimos(metaPresupuesto)),
      en_paquetes: soles(enPaquetes),
      sin_paquete: sinPaquete.meta_sin_igv,
      sin_items: soles(centimos(metaPresupuesto) - centimos(total.meta_sin_igv)),
    },
  };
}
