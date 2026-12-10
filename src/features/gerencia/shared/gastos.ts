import { CODIGO_RUBRO_DIRECTO, type BloqueRubro, type RubroClasificable, type GastoClasificable } from './clasificar.js';
import type { LineaGasto } from './resultado-obra.js';

/**
 * Del gasto «crudo» (lo que dicen los documentos, en soles y sin IGV) a las líneas clasificadas que suma el resultado de la obra
 * (plan 18, RN-03 y RN-10). Puro: lo que se lee de la BD está en `fuentes/gastos.ts`.
 */

export type OrigenGasto = 'ORDEN' | 'DOCUMENTO' | 'PECOSA_EXCESO' | 'DEDUCTIVO' | 'AJUSTE';

export interface GastoCrudo {
  origen: OrigenGasto;
  /** Soles, sin IGV; negativo en los descuentos a contratistas. */
  monto: number;
  idDocumento: number | null;
  /** Línea de la orden (`ordenCompraDetalle.id`), si el gasto es de una línea. */
  idLinea: number | null;
  /** Pago del que sale el gasto (en la bolsa del mes). */
  idPago?: number | null;
  claseDocumento: string | null;
  idProducto: number | null;
  idCategoria: number | null;
  idProveedor: number | null;
  /** Centro de costos al que se cargó el documento (para las reglas por CC). */
  idCentroCosto?: number | null;
  /** Orden de un paquete de Procura, orden interna, descuento o exceso de PECOSA: siempre costo directo (RN-03). */
  esDirecto: boolean;
  /** Orden de compra o servicio sin regla: se toma como costo directo sin avisar (RN-18 del análisis: «órdenes sin paquete»). */
  directoPorDefecto: boolean;
  /** Rubro fijo de un ajuste de cargo. */
  idRubroFijo?: number | null;
}

export interface RubroConNombre extends RubroClasificable {
  nombre: string;
}

export const claveReclasificacion = {
  linea: (id: number): string => `L:${id}`,
  documento: (id: number): string => `D:${id}`,
  pago: (id: number): string => `P:${id}`,
};

export interface ContextoClasificacion {
  clasificar: (gasto: GastoClasificable) => { idRubro: number | null };
  rubros: ReadonlyMap<number, RubroConNombre>;
  /** Reclasificaciones vigentes: `P:<pago>`, `L:<línea>` o `D:<documento>` → rubro. La del pago manda sobre la de la línea y esta sobre la del documento. */
  reclasificaciones: ReadonlyMap<string, number>;
}

export interface GastosClasificados {
  lineas: LineaGasto[];
  /** Gastos de documentos que no son órdenes y no cumplen ninguna regla: se cuentan como costo directo pero hay que clasificarlos. */
  sinRubro: number;
}

const redondear = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

/**
 * Lo que las salidas de almacén (PECOSA) suman por encima de los bienes comprados con OC a la obra. Lo que ya salió se cuenta una
 * sola vez: como OC; la PECOSA solo agrega la diferencia (igual que `gasto-subfase.ts`: `OC de bienes − indirecto`, sin bajar de 0).
 */
export function excesoDePecosa(bienesOc: number, pecosa: number): number {
  return redondear(Math.max(pecosa - bienesOc, 0));
}

export function clasificarGastos(crudos: readonly GastoCrudo[], ctx: ContextoClasificacion): GastosClasificados {
  const directo = [...ctx.rubros.values()].find((r) => r.codigo === CODIGO_RUBRO_DIRECTO);
  const lineas: LineaGasto[] = [];
  let sinRubro = 0;

  const aLinea = (rubro: RubroConNombre | undefined, monto: number): LineaGasto =>
    rubro
      ? { idRubro: rubro.id, codigo: rubro.codigo, nombre: rubro.nombre, bloque: rubro.bloque as BloqueRubro, monto }
      : { idRubro: null, codigo: 'SIN_RUBRO', nombre: 'SIN RUBRO', bloque: 'DIRECTO', monto };

  for (const g of crudos) {
    const fijo = g.idRubroFijo != null ? ctx.rubros.get(g.idRubroFijo) : undefined;
    if (fijo) {
      lineas.push(aLinea(fijo, g.monto));
      continue;
    }

    const idReclasificado =
      (g.idPago == null ? undefined : ctx.reclasificaciones.get(claveReclasificacion.pago(g.idPago))) ??
      (g.idLinea === null ? undefined : ctx.reclasificaciones.get(claveReclasificacion.linea(g.idLinea))) ??
      (g.idDocumento === null ? undefined : ctx.reclasificaciones.get(claveReclasificacion.documento(g.idDocumento)));

    const { idRubro } = ctx.clasificar({
      idRubroReclasificado: idReclasificado,
      esDirecto: g.esDirecto,
      idProducto: g.idProducto,
      idCategoria: g.idCategoria,
      idProveedor: g.idProveedor,
      idCentroCosto: g.idCentroCosto,
      claseDocumento: g.claseDocumento,
    });

    if (idRubro !== null) {
      lineas.push(aLinea(ctx.rubros.get(idRubro), g.monto));
      continue;
    }
    // Sin regla: una orden de compra o servicio es costo directo por defecto; cualquier otro documento se cuenta igual, pero se avisa.
    if (!g.directoPorDefecto) sinRubro += 1;
    lineas.push(aLinea(directo, g.monto));
  }
  return { lineas, sinRubro };
}
