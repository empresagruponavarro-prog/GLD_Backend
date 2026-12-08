import { esSoles, redondear } from '../../tesoreria/shared/tributos.js';

/** Lo que la agrupación necesita de cada documento de la consulta. */
export interface DocumentoAgrupable {
  estado: string;
  id_centro_costo: number | null;
  centro_costo: string | null;
  id_ppto_paquete: number | null;
  paquete_codigo: string | null;
  paquete_nombre: string | null;
  paquete_presupuesto: string | null;
  moneda_id: string | null;
  moneda_simbolo: string | null;
  total: string;
  neto_proveedor: string;
  saldo_por_pagar_proveedor: string;
}

export interface GrupoDocumentos {
  id_centro_costo: number | null;
  centro_costo: string | null;
  id_ppto_paquete: number | null;
  paquete_codigo: string | null;
  paquete_nombre: string | null;
  paquete_presupuesto: string | null;
  /** Los importes de monedas distintas no se suman: cada grupo es de una. */
  moneda_simbolo: string;
  /** Documentos del grupo, anulados incluidos (los mismos que muestra la lista). */
  cantidad: number;
  anulados: number;
  /** Importes de los documentos no anulados. */
  total: string;
  neto: string;
  saldo: string;
}

/** Los que no tienen dato van al final. */
const porTexto = (a: string | null, b: string | null): number => (a === null ? (b === null ? 0 : 1) : b === null ? -1 : a.localeCompare(b, 'es'));

/**
 * Subtotales de los documentos de origen por centro de costo → paquete (plan 15, RN-22). **Puro**: recibe las filas de la consulta única de
 * documentos, así el grupo cuadra con la lista de los mismos filtros.
 */
export function agruparDocumentos(documentos: readonly DocumentoAgrupable[]): GrupoDocumentos[] {
  const grupos = new Map<string, GrupoDocumentos & { t: number; n: number; s: number }>();
  for (const d of documentos) {
    const moneda = esSoles(d.moneda_id, d.moneda_simbolo) ? 'S/' : (d.moneda_simbolo || d.moneda_id || '?');
    const clave = `${d.id_centro_costo ?? ''}|${d.id_ppto_paquete ?? ''}|${moneda}`;
    let g = grupos.get(clave);
    if (!g) {
      g = {
        id_centro_costo: d.id_centro_costo,
        centro_costo: d.centro_costo,
        id_ppto_paquete: d.id_ppto_paquete,
        paquete_codigo: d.paquete_codigo,
        paquete_nombre: d.paquete_nombre,
        paquete_presupuesto: d.paquete_presupuesto,
        moneda_simbolo: moneda,
        cantidad: 0,
        anulados: 0,
        total: '0.00',
        neto: '0.00',
        saldo: '0.00',
        t: 0,
        n: 0,
        s: 0,
      };
      grupos.set(clave, g);
    }
    g.cantidad += 1;
    if (d.estado === 'ANULADO') {
      g.anulados += 1;
      continue;
    }
    g.t = redondear(g.t + Number(d.total));
    g.n = redondear(g.n + Number(d.neto_proveedor));
    g.s = redondear(g.s + Number(d.saldo_por_pagar_proveedor));
  }
  return [...grupos.values()]
    .sort(
      (a, b) =>
        porTexto(a.centro_costo, b.centro_costo) ||
        (a.id_centro_costo ?? 0) - (b.id_centro_costo ?? 0) ||
        porTexto(a.paquete_codigo, b.paquete_codigo) ||
        (a.id_ppto_paquete ?? 0) - (b.id_ppto_paquete ?? 0) ||
        Number(b.moneda_simbolo === 'S/') - Number(a.moneda_simbolo === 'S/') ||
        a.moneda_simbolo.localeCompare(b.moneda_simbolo),
    )
    .map(({ t, n, s, ...g }) => ({ ...g, total: t.toFixed(2), neto: n.toFixed(2), saldo: s.toFixed(2) }));
}
