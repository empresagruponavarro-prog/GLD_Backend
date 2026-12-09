/**
 * Informe de gastos por tienda (plan 18, F6; «RAD 415»): lo que compraron varias tiendas (obras) en conjunto. Puro: recibe las órdenes ya
 * leídas, con su monto en soles sin IGV, y arma el cuadro por tienda. Los importes se suman en céntimos.
 *
 *  - **Compartida**: una orden cuyo costo se reparte entre centros de costos (`documento_reparto_cc`, RN-17) y toca alguna de las tiendas pedidas.
 *  - **Propia**: una orden sin reparto que pertenece a una de las tiendas.
 */

export interface Tienda {
  id_centro_costo: number;
  nombre: string;
}

export interface ParteDeOrden {
  id_centro_costo: number;
  /** Soles, sin IGV. */
  monto: number;
}

export interface OrdenCompartida {
  id_documento: number;
  numero: string | null;
  fecha: string;
  proveedor: string | null;
  clase: string | null;
  concepto: string | null;
  /** Monto de la orden entera, en soles y sin IGV. */
  monto: number;
  partes: ParteDeOrden[];
}

export interface FilaCompartida {
  id_documento: number;
  numero: string | null;
  fecha: string;
  proveedor: string | null;
  clase: string | null;
  concepto: string | null;
  monto: number;
  /** Parte de cada tienda pedida, en el orden en que se pidieron (0 si no participa). */
  partes: number[];
  /** Lo que se repartió a centros de costos que no son de las tiendas pedidas. */
  otras: number;
}

export interface TotalTienda {
  id_centro_costo: number;
  nombre: string;
  /** Costo de las órdenes sin reparto de la tienda. */
  propio: number;
  /** Su parte de las órdenes compartidas. */
  compartido: number;
  total: number;
}

export interface GastosTienda {
  tiendas: Tienda[];
  compartidas: FilaCompartida[];
  totales: TotalTienda[];
  /** Suma de las órdenes compartidas (enteras). */
  total_compartido: number;
  total_general: number;
}

const cent = (n: number): number => Math.round(n * 100);
const soles = (c: number): number => c / 100;

export function armarGastosTienda(tiendas: readonly Tienda[], compartidas: readonly OrdenCompartida[], propios: ReadonlyMap<number, number>): GastosTienda {
  const ids = tiendas.map((t) => t.id_centro_costo);
  const compartido = new Map<number, number>(ids.map((id) => [id, 0]));
  const filas: FilaCompartida[] = [];
  for (const o of compartidas) {
    const partes = ids.map((id) => cent(o.partes.filter((p) => p.id_centro_costo === id).reduce((a, p) => a + p.monto, 0)));
    // Una orden que no toca ninguna de las tiendas pedidas no es de este informe.
    if (partes.every((p) => p === 0)) continue;
    ids.forEach((id, i) => compartido.set(id, (compartido.get(id) ?? 0) + partes[i]));
    const enTiendas = partes.reduce((a, b) => a + b, 0);
    filas.push({
      id_documento: o.id_documento,
      numero: o.numero,
      fecha: o.fecha,
      proveedor: o.proveedor,
      clase: o.clase,
      concepto: o.concepto,
      monto: o.monto,
      partes: partes.map(soles),
      otras: soles(Math.max(cent(o.partes.reduce((a, p) => a + p.monto, 0)) - enTiendas, 0)),
    });
  }
  filas.sort((a, b) => a.fecha.localeCompare(b.fecha) || (a.numero ?? '').localeCompare(b.numero ?? '') || a.id_documento - b.id_documento);
  const totales: TotalTienda[] = tiendas.map((t) => {
    const propio = cent(propios.get(t.id_centro_costo) ?? 0);
    const comp = compartido.get(t.id_centro_costo) ?? 0;
    return { ...t, propio: soles(propio), compartido: soles(comp), total: soles(propio + comp) };
  });
  return {
    tiendas: [...tiendas],
    compartidas: filas,
    totales,
    total_compartido: soles(filas.reduce((a, f) => a + cent(f.monto), 0)),
    total_general: soles(totales.reduce((a, t) => a + cent(t.total), 0)),
  };
}
