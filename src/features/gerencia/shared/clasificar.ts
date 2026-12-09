/**
 * Clasificación de un gasto en un rubro de costo (plan 18, RN-03). Puro: sin Nest ni BD.
 *
 * El rubro efectivo de un gasto se resuelve en este orden:
 *   1. la **reclasificación** que Gerencia hizo para ese gasto (un ajuste);
 *   2. la **regla** más específica que se cumpla: producto > categoría > proveedor > centro de costos > tipo de documento;
 *   3. `SIN_RUBRO` (el cierre mensual lo lista para clasificarlo).
 * Las órdenes de un paquete de Procura y las órdenes internas son siempre costo **directo**: si la regla que les toca no es de un rubro
 * directo, se les asigna `COSTO_DIRECTO`.
 */

export type BloqueRubro = 'DIRECTO' | 'INDIRECTO' | 'GG_FIJO' | 'GG_VARIABLE';
export type FormaRubro = 'OBRA' | 'COMUN' | 'PERSONA';
export type TipoRegla = 'PRODUCTO' | 'CATEGORIA' | 'PROVEEDOR' | 'CENTRO_COSTO' | 'CLASE_DOCUMENTO';

/** De la más específica a la más general. */
export const PRECEDENCIA_REGLAS: readonly TipoRegla[] = ['PRODUCTO', 'CATEGORIA', 'PROVEEDOR', 'CENTRO_COSTO', 'CLASE_DOCUMENTO'];

/** Código del rubro que reciben las órdenes de Procura e internas cuando ninguna regla les da un rubro directo. */
export const CODIGO_RUBRO_DIRECTO = 'COSTO_DIRECTO';

export interface RubroClasificable {
  id: number;
  codigo: string;
  bloque: BloqueRubro;
}

export interface ReglaClasificable {
  tipo: TipoRegla;
  /** Id (como texto) del producto, categoría, proveedor o centro de costos; o la clase de documento. */
  valor: string;
  idRubro: number;
}

export interface GastoClasificable {
  /** Rubro de la reclasificación vigente que Gerencia hizo para este gasto. */
  idRubroReclasificado?: number | null;
  /** Orden de un paquete de Procura u orden interna: costo directo de la obra. */
  esDirecto?: boolean;
  idProducto?: number | null;
  idCategoria?: number | null;
  idProveedor?: number | null;
  idCentroCosto?: number | null;
  claseDocumento?: string | null;
}

export type OrigenRubro = 'RECLASIFICACION' | 'REGLA' | 'DIRECTO' | 'SIN_RUBRO';

export interface Clasificacion {
  idRubro: number | null;
  origen: OrigenRubro;
  /** Tipo de la regla que decidió, si fue una regla. */
  regla: TipoRegla | null;
}

const SIN_RUBRO: Clasificacion = Object.freeze({ idRubro: null, origen: 'SIN_RUBRO', regla: null });

const clave = (tipo: TipoRegla, valor: string): string => `${tipo}:${valor}`;

function valorDe(gasto: GastoClasificable, tipo: TipoRegla): string | null {
  switch (tipo) {
    case 'PRODUCTO':
      return gasto.idProducto == null ? null : String(gasto.idProducto);
    case 'CATEGORIA':
      return gasto.idCategoria == null ? null : String(gasto.idCategoria);
    case 'PROVEEDOR':
      return gasto.idProveedor == null ? null : String(gasto.idProveedor);
    case 'CENTRO_COSTO':
      return gasto.idCentroCosto == null ? null : String(gasto.idCentroCosto);
    case 'CLASE_DOCUMENTO': {
      const clase = gasto.claseDocumento?.trim();
      return clase ? clase : null;
    }
  }
}

/**
 * Arma el clasificador una sola vez (índice de reglas) y lo aplica a cada gasto en O(1). Las reglas cuyo rubro no existe en el catálogo
 * se ignoran. Con dos reglas para el mismo tipo y valor gana la primera.
 */
export function construirClasificador(
  reglas: readonly ReglaClasificable[],
  rubros: readonly RubroClasificable[],
): (gasto: GastoClasificable) => Clasificacion {
  const rubroPorId = new Map(rubros.map((r) => [r.id, r]));
  const rubroDirecto = rubros.find((r) => r.codigo === CODIGO_RUBRO_DIRECTO);
  const indice = new Map<string, number>();
  for (const r of reglas) {
    if (!rubroPorId.has(r.idRubro)) continue;
    const k = clave(r.tipo, r.valor);
    if (!indice.has(k)) indice.set(k, r.idRubro);
  }

  return (gasto) => {
    const reclasificado = gasto.idRubroReclasificado;
    if (reclasificado != null && rubroPorId.has(reclasificado)) {
      return { idRubro: reclasificado, origen: 'RECLASIFICACION', regla: null };
    }

    let porRegla: Clasificacion | null = null;
    for (const tipo of PRECEDENCIA_REGLAS) {
      const valor = valorDe(gasto, tipo);
      if (valor === null) continue;
      const idRubro = indice.get(clave(tipo, valor));
      if (idRubro !== undefined) {
        porRegla = { idRubro, origen: 'REGLA', regla: tipo };
        break;
      }
    }

    if (gasto.esDirecto) {
      const esDeRubroDirecto = porRegla !== null && rubroPorId.get(porRegla.idRubro as number)?.bloque === 'DIRECTO';
      if (esDeRubroDirecto) return porRegla as Clasificacion;
      if (rubroDirecto) return { idRubro: rubroDirecto.id, origen: 'DIRECTO', regla: null };
    }
    return porRegla ?? SIN_RUBRO;
  };
}
