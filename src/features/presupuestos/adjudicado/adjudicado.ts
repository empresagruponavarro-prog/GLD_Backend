/**
 * Presupuesto Adjudicado (plan 12, R-01): el Meta de cada ítem frente a lo que cuesta con el proveedor elegido, en soles y sin IGV, agrupado
 * fase → subfase → ítem y con la diferencia en monto y en %. Un ítem sin ganador (o cuya oferta no se pudo pasar a soles) vale lo del Meta,
 * así que su diferencia es cero y queda marcado. Cálculo puro: la lectura de la BD está en `adjudicado.handler.ts`.
 */

export interface FilaAdjudicado {
  id_fase: number;
  fase: string;
  id_subfase: number;
  subfase: string;
  id_item: number;
  codigo: string;
  descripcion: string;
  unidad: string | null;
  cantidad: number;
  /** Precio unitario del Meta (el propio del ítem o el del Base). */
  pu_meta: number;
  /** Total Meta guardado del ítem (redondea la cantidad a 2 decimales); sin valor = cantidad × precio. */
  total_meta?: number;
  /** Proveedor ganador del ítem, si lo tiene. */
  proveedor: string | null;
  /** Precio unitario del ganador, sin IGV y en soles; `null` si no hay ganador o falta el tipo de cambio. */
  pu_adjudicado: number | null;
  /** El ganador existe pero su oferta está en otra moneda y no hay tipo de cambio. */
  sin_tipo_cambio: boolean;
}

export interface Importes {
  meta: number;
  adjudicado: number;
  diferencia: number;
  /** Diferencia sobre el Meta, en %; `null` si el Meta es 0. */
  diferencia_pct: number | null;
}

export interface ItemAdjudicado extends Importes {
  id_item: number;
  codigo: string;
  descripcion: string;
  unidad: string | null;
  cantidad: number;
  pu_meta: number;
  pu_adjudicado: number | null;
  proveedor: string | null;
  /** `NO_COTIZA` y `POR_CONFIRMAR` solo salen en el quiebre por categoría (plan 13). */
  estado: 'ADJUDICADO' | 'SIN_ADJUDICAR' | 'SIN_TIPO_CAMBIO' | 'NO_COTIZA' | 'POR_CONFIRMAR';
}

export interface SubfaseAdjudicada extends Importes {
  id_subfase: number;
  subfase: string;
  items: ItemAdjudicado[];
}

export interface FaseAdjudicada extends Importes {
  id_fase: number;
  fase: string;
  subfases: SubfaseAdjudicada[];
}

export interface PresupuestoAdjudicado {
  fases: FaseAdjudicada[];
  totales: Importes;
  items_total: number;
  items_adjudicados: number;
  items_sin_adjudicar: number;
  items_sin_tipo_cambio: number;
}

const r2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

export function importes(meta: number, adjudicado: number): Importes {
  const m = r2(meta);
  const a = r2(adjudicado);
  const d = r2(a - m);
  return { meta: m, adjudicado: a, diferencia: d, diferencia_pct: m === 0 ? null : Math.round((d / m) * 10000) / 100 };
}

/** Un ítem del Adjudicado: sin ganador (o sin tipo de cambio) vale su Meta y queda marcado con `sinGanador`. */
function armarItem(f: FilaAdjudicado, sinGanador: ItemAdjudicado['estado'] = 'SIN_ADJUDICAR'): ItemAdjudicado {
  const parcialMeta = r2(f.total_meta ?? f.cantidad * f.pu_meta);
  const conGanador = f.pu_adjudicado !== null;
  const parcialAdj = conGanador ? r2(f.cantidad * (f.pu_adjudicado as number)) : parcialMeta;
  return {
    id_item: f.id_item,
    codigo: f.codigo,
    descripcion: f.descripcion,
    unidad: f.unidad,
    cantidad: f.cantidad,
    pu_meta: f.pu_meta,
    pu_adjudicado: f.pu_adjudicado,
    proveedor: conGanador ? f.proveedor : null,
    estado: conGanador ? 'ADJUDICADO' : f.sin_tipo_cambio ? 'SIN_TIPO_CAMBIO' : sinGanador,
    ...importes(parcialMeta, parcialAdj),
  };
}

/** Totales de un nivel: suma los importes ya redondeados de sus hijos. */
const sumar = (xs: readonly Importes[]): Importes => importes(xs.reduce((a, x) => a + x.meta, 0), xs.reduce((a, x) => a + x.adjudicado, 0));

const contar = (items: readonly ItemAdjudicado[]) => ({
  items_total: items.length,
  items_adjudicados: items.filter((i) => i.estado === 'ADJUDICADO').length,
  items_sin_adjudicar: items.filter((i) => i.estado === 'SIN_ADJUDICAR' || i.estado === 'POR_CONFIRMAR').length,
  items_sin_tipo_cambio: items.filter((i) => i.estado === 'SIN_TIPO_CAMBIO').length,
});

export function armarAdjudicado(filas: readonly FilaAdjudicado[]): PresupuestoAdjudicado {
  const fases: FaseAdjudicada[] = [];
  const todos: ItemAdjudicado[] = [];

  for (const f of filas) {
    let fase = fases.find((x) => x.id_fase === f.id_fase);
    if (!fase) {
      fase = { id_fase: f.id_fase, fase: f.fase, subfases: [], ...importes(0, 0) };
      fases.push(fase);
    }
    let sub = fase.subfases.find((x) => x.id_subfase === f.id_subfase);
    if (!sub) {
      sub = { id_subfase: f.id_subfase, subfase: f.subfase, items: [], ...importes(0, 0) };
      fase.subfases.push(sub);
    }
    const item = armarItem(f);
    sub.items.push(item);
    todos.push(item);
  }

  // Totales de abajo hacia arriba.
  for (const fase of fases) {
    for (const sub of fase.subfases) Object.assign(sub, sumar(sub.items));
    Object.assign(fase, sumar(fase.subfases));
  }
  return { fases, totales: sumar(fases), ...contar(todos) };
}

// ------------------------------------------------------------------ quiebre por categoría (plan 13, R-11)

export interface PaqueteDelAdjudicado {
  id: number;
  codigo: string;
  nombre: string;
  orden: number;
  modalidad: 'COTIZA' | 'PERSONAL_PROPIO' | 'OTRA_AREA' | 'ENVIOS';
  /** Tiene una propuesta pendiente de confirmación. */
  propuesta: boolean;
}

export interface FilaPorPaquete extends FilaAdjudicado {
  id_paquete: number | null;
}

export interface PaqueteAdjudicado extends Importes {
  id_paquete: number | null;
  codigo: string;
  paquete: string;
  modalidad: PaqueteDelAdjudicado['modalidad'];
  estado: 'ADJUDICADO' | 'PARCIAL' | 'POR_CONFIRMAR' | 'SIN_ADJUDICAR' | 'NO_COTIZA';
  proveedores: string[];
  items: ItemAdjudicado[];
}

export interface AdjudicadoPorPaquete {
  paquetes: PaqueteAdjudicado[];
  totales: Importes;
  items_total: number;
  items_adjudicados: number;
  items_sin_adjudicar: number;
  items_sin_tipo_cambio: number;
  /** Ítems de paquetes de personal propio u otra área: valen su Meta. */
  items_no_cotizan: number;
}

/**
 * Los mismos ítems que el Adjudicado por fase, agrupados por paquete. Lo que no se cotiza (personal propio, otra área) y lo que
 * todavía no se confirmó vale su Meta, así el total coincide con el del quiebre por fase.
 */
export function armarAdjudicadoPorPaquete(filas: readonly FilaPorPaquete[], paquetes: readonly PaqueteDelAdjudicado[]): AdjudicadoPorPaquete {
  const SIN: PaqueteDelAdjudicado = { id: 0, codigo: '', nombre: 'SIN PAQUETE', orden: Number.MAX_SAFE_INTEGER, modalidad: 'COTIZA', propuesta: false };
  const porId = new Map(paquetes.map((p) => [p.id, p]));
  const grupos = new Map<PaqueteDelAdjudicado, ItemAdjudicado[]>();
  for (const f of filas) {
    const p = (f.id_paquete === null ? undefined : porId.get(f.id_paquete)) ?? SIN;
    const item = armarItem(f, p.modalidad !== 'COTIZA' ? 'NO_COTIZA' : p.propuesta ? 'POR_CONFIRMAR' : 'SIN_ADJUDICAR');
    grupos.set(p, [...(grupos.get(p) ?? []), item]);
  }
  const resultado: PaqueteAdjudicado[] = [...grupos]
    .sort(([a], [b]) => a.orden - b.orden || a.codigo.localeCompare(b.codigo))
    .map(([p, items]) => {
      const adjudicados = items.filter((i) => i.estado === 'ADJUDICADO').length;
      return {
        id_paquete: p === SIN ? null : p.id,
        codigo: p.codigo,
        paquete: p.nombre,
        modalidad: p.modalidad,
        estado:
          p.modalidad !== 'COTIZA'
            ? 'NO_COTIZA'
            : adjudicados === items.length
              ? 'ADJUDICADO'
              : p.propuesta
                ? 'POR_CONFIRMAR'
                : adjudicados > 0
                  ? 'PARCIAL'
                  : 'SIN_ADJUDICAR',
        proveedores: [...new Set(items.map((i) => i.proveedor).filter((x): x is string => x !== null))],
        items,
        ...sumar(items),
      };
    });
  const todos = resultado.flatMap((p) => p.items);
  return { paquetes: resultado, totales: sumar(resultado), ...contar(todos), items_no_cotizan: todos.filter((i) => i.estado === 'NO_COTIZA').length };
}

// ------------------------------------------------------------------ situación (plan 14, RC-15)

export type SituacionAdjudicado = 'PARCIAL' | 'COMPLETO';

export interface PaqueteParaSituacion {
  modalidad: PaqueteDelAdjudicado['modalidad'];
  /** Ítems con cantidad. */
  items: number;
  /** Estado calculado de Procura: `ADJUDICADO` = todos sus ítems tienen orden registrada. */
  estado: string;
}

/**
 * «COMPLETO» cuando todo paquete que se cotiza (y tiene ítems) tiene sus órdenes y no queda ningún ítem sin paquete; si no, «PARCIAL».
 * Sin ningún paquete cotizado también es parcial: todavía no se adjudicó nada.
 */
export function situacionAdjudicado(paquetes: readonly PaqueteParaSituacion[], itemsSinPaquete: number): SituacionAdjudicado {
  const cotizables = paquetes.filter((p) => p.modalidad === 'COTIZA' && p.items > 0);
  return cotizables.length > 0 && itemsSinPaquete === 0 && cotizables.every((p) => p.estado === 'ADJUDICADO') ? 'COMPLETO' : 'PARCIAL';
}

export interface ConfirmacionDePaquete {
  codigo: string;
  paquete: string;
  por: string;
  en: string | null;
  /** Justificaciones con que se confirmaron sus ítems (con la marca «sobre el Meta» cuando la hubo). */
  justificaciones: string[];
}

