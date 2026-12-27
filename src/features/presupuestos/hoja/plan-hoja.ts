import { calcularTotalesItem } from '../plantillas-items/plantillas-items.handler.js';
import { puMetaEfectivo, redondear2 } from '../shared/costos-meta.js';

/**
 * Guardado de la hoja del presupuesto (plan 22). Puro: sin Nest ni BD. Compara lo que la persona vio (`antes`) con lo guardado y decide qué
 * se escribe, qué choca con el cambio de otra persona y qué cantidades no se pueden escribir porque salen de un metrado.
 */

export const CAMPOS_HOJA = ['Cantidad', 'CostoUnitario', 'CostoUnitarioMeta', 'CostoUnitarioBaseMod', 'Acotacion', 'Subtitulo'] as const;
export type CampoHoja = (typeof CAMPOS_HOJA)[number];

/** Valores editables de un ítem. `null` = vacío (en los precios del Meta, igual al Base). */
export interface ValoresHoja {
  Cantidad: number;
  CostoUnitario: number;
  CostoUnitarioMeta: number | null;
  CostoUnitarioBaseMod: number | null;
  Acotacion: string | null;
  Subtitulo: string | null;
}

export interface ItemHoja extends ValoresHoja {
  id: number;
  id_subfase: number;
  id_paquete: number | null;
  PrecioVenta: number;
  tiene_metrado: boolean;
  descripcion: string;
}

export type CambioHoja = { id: number; antes: Partial<ValoresHoja> } & Partial<ValoresHoja>;

type Valor = string | number | null;

export interface CampoEnConflicto {
  campo: CampoHoja;
  antes: Valor;
  actual: Valor;
  nuevo: Valor;
}

export interface ConflictoHoja {
  id: number;
  descripcion: string | null;
  /** El ítem ya no está en el presupuesto. */
  eliminado: boolean;
  campos: CampoEnConflicto[];
}

/** Fila lista para el UPDATE por lote: el ítem completo, con sus totales Base. */
export interface FilaHoja extends ValoresHoja {
  id: number;
  CostoTotal: number;
  VentaTotal: number;
}

export interface PlanHoja {
  filas: FilaHoja[];
  conflictos: ConflictoHoja[];
  /** Ítems cuya cantidad se quiso cambiar a mano y sale de su hoja de metrados. */
  conMetrado: Array<{ id: number; descripcion: string }>;
  /** Campos enviados sin su valor anterior: no se puede saber si alguien más los cambió. */
  sinAntes: Array<{ id: number; campo: CampoHoja }>;
  /** Subfases cuyo costo directo Base se movió. */
  subfases: number[];
  /** Paquetes con algún ítem cuyo precio Meta efectivo cambió: sus cotizaciones se vuelven a repartir. */
  paquetes: number[];
}

/** Precio o cantidad a 2 decimales; texto sin espacios sobrantes; vacío = `null`. Así se compara igual lo guardado y lo que llega. */
function normalizar(valor: Valor): Valor {
  if (valor === null) return null;
  return typeof valor === 'number' ? redondear2(valor) : valor.trim() || null;
}

export function planificarHoja(actuales: ReadonlyMap<number, ItemHoja>, cambios: readonly CambioHoja[]): PlanHoja {
  const plan: PlanHoja = { filas: [], conflictos: [], conMetrado: [], sinAntes: [], subfases: [], paquetes: [] };
  const subfases = new Set<number>();
  const paquetes = new Set<number>();

  for (const cambio of cambios) {
    const item = actuales.get(cambio.id);
    if (!item) {
      plan.conflictos.push({ id: cambio.id, descripcion: null, eliminado: true, campos: [] });
      continue;
    }
    const escribir: Partial<Record<CampoHoja, Valor>> = {};
    const choques: CampoEnConflicto[] = [];
    for (const campo of CAMPOS_HOJA) {
      const enviado = cambio[campo];
      if (enviado === undefined) continue;
      const previo = cambio.antes[campo];
      if (previo === undefined) {
        plan.sinAntes.push({ id: item.id, campo });
        continue;
      }
      const [actual, antes, nuevo] = [normalizar(item[campo]), normalizar(previo), normalizar(enviado)];
      // Ya vale lo que se quiere escribir: nada que hacer (p. ej. se reintenta un guardado que sí llegó).
      if (actual === nuevo) continue;
      if (actual !== antes) choques.push({ campo, antes, actual, nuevo });
      else escribir[campo] = nuevo;
    }
    if (choques.length > 0) {
      plan.conflictos.push({ id: item.id, descripcion: item.descripcion, eliminado: false, campos: choques });
      continue;
    }
    if (escribir.Cantidad !== undefined && item.tiene_metrado) {
      plan.conMetrado.push({ id: item.id, descripcion: item.descripcion });
      continue;
    }
    if (Object.keys(escribir).length === 0) continue;

    const { Cantidad, CostoUnitario, CostoUnitarioMeta, CostoUnitarioBaseMod, Acotacion, Subtitulo } = item;
    const v = { Cantidad, CostoUnitario, CostoUnitarioMeta, CostoUnitarioBaseMod, Acotacion, Subtitulo, ...escribir } as ValoresHoja;
    // Misma regla que `PUT …/items-meta`: un P.U. Base modificado sin precio Meta escrito es el punto de partida del Meta (ajuste 0 %).
    if (escribir.CostoUnitarioBaseMod != null && v.CostoUnitarioMeta === null) v.CostoUnitarioMeta = v.CostoUnitarioBaseMod;
    plan.filas.push({ id: item.id, ...v, ...calcularTotalesItem(v.Cantidad, v.CostoUnitario, item.PrecioVenta) });

    if (escribir.Cantidad !== undefined || escribir.CostoUnitario !== undefined) subfases.add(item.id_subfase);
    const metaAntes = redondear2(puMetaEfectivo(CostoUnitario, CostoUnitarioMeta));
    const metaDespues = redondear2(puMetaEfectivo(v.CostoUnitario, v.CostoUnitarioMeta));
    if (item.id_paquete !== null && metaAntes !== metaDespues) paquetes.add(item.id_paquete);
  }
  plan.subfases = [...subfases].sort((a, b) => a - b);
  plan.paquetes = [...paquetes].sort((a, b) => a - b);
  return plan;
}
