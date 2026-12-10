/**
 * Tablero de resultados (plan 18, F6): compara las obras entre sí. Puro: recibe las obras ya calculadas (`ObrasHandler.listar`) y
 * arma los totales y el cuadro por cliente. Todo en soles y sin IGV; los importes se suman en céntimos.
 *
 * Sin Comercial no hay margen ni utilidad (RN-02): la obra aparece como «Comercial pendiente» y no entra en los porcentajes.
 */

export interface ObraTablero {
  id_centro_costo: number;
  centro_costo: string;
  /** Centro de costos principal (cliente / contrato). */
  principal: string | null;
  estado: string | null;
  fecha_inicio: string | null;
  fecha_fin_real: string | null;
  meta: number;
  comercial: number | null;
  costo_directo: number;
  costo_total: number;
  utilidad: number | null;
  utilidad_pct: number | null;
}

export type SituacionObra = 'GANANCIA' | 'PERDIDA' | 'COMERCIAL_PENDIENTE';

export interface FiltroTablero {
  /** `YYYY-MM-DD`: solo obras que estuvieron en ejecución desde esa fecha. */
  desde?: string;
  /** `YYYY-MM-DD`: solo obras que ya habían empezado hasta esa fecha. */
  hasta?: string;
  /** Nombre del cliente (centro de costos principal), sin distinguir mayúsculas. */
  cliente?: string;
}

export const SIN_CLIENTE = 'SIN CLIENTE';

export interface ObraDelTablero extends ObraTablero {
  cliente: string;
  situacion: SituacionObra;
}

export interface TotalesTablero {
  obras: number;
  con_comercial: number;
  comercial_pendiente: number;
  en_perdida: number;
  /** Suma del Comercial de las obras que lo tienen. */
  comercial: number;
  /** Costo total de las obras **con Comercial**: es lo que se compara con el Comercial. */
  costo_total: number;
  utilidad: number;
  /** Utilidad ÷ Comercial (1 decimal); `null` si ninguna obra tiene Comercial. */
  margen_pct: number | null;
  /** Costo total de todas las obras, también las que no tienen Comercial. */
  costo_total_general: number;
}

export interface FilaCliente extends Omit<TotalesTablero, 'costo_total_general'> {
  cliente: string;
}

export interface Tablero {
  filtro: FiltroTablero;
  /** Clientes disponibles para el filtro (de todas las obras, sin filtrar). */
  clientes: string[];
  totales: TotalesTablero;
  por_cliente: FilaCliente[];
  obras: ObraDelTablero[];
}

const cent = (n: number): number => Math.round(n * 100);
const soles = (c: number): number => c / 100;
const clienteDe = (o: ObraTablero): string => (o.principal ?? '').trim() || SIN_CLIENTE;

export function situacionDe(o: Pick<ObraTablero, 'comercial' | 'utilidad'>): SituacionObra {
  if (o.comercial === null || o.utilidad === null) return 'COMERCIAL_PENDIENTE';
  return o.utilidad < 0 ? 'PERDIDA' : 'GANANCIA';
}

/** La obra estuvo en ejecución dentro del rango: empezó antes del final y no terminó antes del comienzo (sin fin real, sigue abierta). */
export function enElRango(o: Pick<ObraTablero, 'fecha_inicio' | 'fecha_fin_real'>, desde?: string, hasta?: string): boolean {
  if (hasta && o.fecha_inicio !== null && o.fecha_inicio > hasta) return false;
  if (desde && o.fecha_fin_real !== null && o.fecha_fin_real < desde) return false;
  return true;
}

function totalizar(obras: readonly ObraDelTablero[]): TotalesTablero {
  let comercial = 0;
  let costoConComercial = 0;
  let utilidad = 0;
  let costoGeneral = 0;
  for (const o of obras) {
    costoGeneral += cent(o.costo_total);
    if (o.comercial === null || o.utilidad === null) continue;
    comercial += cent(o.comercial);
    costoConComercial += cent(o.costo_total);
    utilidad += cent(o.utilidad);
  }
  const conComercial = obras.filter((o) => o.situacion !== 'COMERCIAL_PENDIENTE').length;
  return {
    obras: obras.length,
    con_comercial: conComercial,
    comercial_pendiente: obras.length - conComercial,
    en_perdida: obras.filter((o) => o.situacion === 'PERDIDA').length,
    comercial: soles(comercial),
    costo_total: soles(costoConComercial),
    utilidad: soles(utilidad),
    margen_pct: comercial > 0 ? Math.round((utilidad / comercial) * 1000) / 10 : null,
    costo_total_general: soles(costoGeneral),
  };
}

export function armarTablero(todas: readonly ObraTablero[], filtro: FiltroTablero = {}): Tablero {
  const clientes = [...new Set(todas.map(clienteDe))].sort((a, b) => a.localeCompare(b));
  const pedido = (filtro.cliente ?? '').trim().toUpperCase();
  const obras: ObraDelTablero[] = todas
    .filter((o) => enElRango(o, filtro.desde, filtro.hasta) && (pedido === '' || clienteDe(o).toUpperCase() === pedido))
    .map((o) => ({ ...o, cliente: clienteDe(o), situacion: situacionDe(o) }))
    // Primero lo que preocupa: pérdidas, de la mayor a la menor; luego las ganancias y, al final, las que esperan su Comercial.
    .sort((a, b) => {
      const rango = (s: SituacionObra) => (s === 'PERDIDA' ? 0 : s === 'GANANCIA' ? 1 : 2);
      return rango(a.situacion) - rango(b.situacion) || (a.utilidad ?? 0) - (b.utilidad ?? 0) || a.centro_costo.localeCompare(b.centro_costo);
    });
  const porCliente = new Map<string, ObraDelTablero[]>();
  for (const o of obras) porCliente.set(o.cliente, [...(porCliente.get(o.cliente) ?? []), o]);
  return {
    filtro,
    clientes,
    totales: totalizar(obras),
    por_cliente: [...porCliente.entries()]
      .map(([cliente, lista]) => {
        const { costo_total_general: _general, ...t } = totalizar(lista);
        return { cliente, ...t };
      })
      .sort((a, b) => a.cliente.localeCompare(b.cliente)),
    obras,
  };
}
