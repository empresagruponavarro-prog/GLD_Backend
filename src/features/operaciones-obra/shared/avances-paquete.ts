import { AlmacenSql, I, T, sqlTag, type Tx } from '../../almacen/shared/almacen-sql.js';
import { csv } from '../../almacen/shared/oc-saldos.js';
import { aDia, lunesDe, semanaDeFecha } from './control-avance/calendario.js';
import { cargarObra } from './control-avance/carga-obra.js';
import { SEMANAS_AVANCE } from './control-avance/control-avance.types.js';
import type { OrmObra } from './control-avance/orm.js';

/**
 * Avance semanal por paquete de procura (plan 15, RN-10 a RN-14). Un paquete y los de sus otras versiones del presupuesto (cadena
 * `id_paquete_origen`) forman una **familia** que comparte el avance: la orden de una versión anterior ve lo que se registra en la vigente
 * y la vigente hereda lo anterior. Si dos de la familia tienen dato en la misma semana, manda el del paquete más nuevo.
 */

export interface FilaAvancePaquete {
  id_paquete: number;
  numero_semana: number;
  avance: number;
}

export interface SerieDeAvance {
  /** Avance de cada semana (solo esa semana); `null` = sin dato. */
  avance: (number | null)[];
  /** Paquete de la familia del que sale cada semana. */
  origen: (number | null)[];
}

/** Puro: la serie semanal de una familia. */
export function serieDeFamilia(filas: readonly FilaAvancePaquete[], familia: readonly number[]): SerieDeAvance {
  const avance = Array<number | null>(SEMANAS_AVANCE).fill(null);
  const origen = Array<number | null>(SEMANAS_AVANCE).fill(null);
  const miembros = new Set(familia);
  for (const f of filas) {
    const i = f.numero_semana - 1;
    if (!miembros.has(f.id_paquete) || i < 0 || i >= SEMANAS_AVANCE) continue;
    const actual = origen[i];
    if (actual === null || f.id_paquete > actual) {
      avance[i] = f.avance;
      origen[i] = f.id_paquete;
    }
  }
  return { avance, origen };
}

/** Puro: acumulado (tope 100) hasta la semana indicada, inclusive; `null` si hasta ahí no se registró nada. */
export function acumuladoHasta(serie: readonly (number | null)[], semana: number = SEMANAS_AVANCE): number | null {
  const datos = serie.slice(0, Math.max(semana, 0)).filter((v): v is number => v !== null);
  if (datos.length === 0) return null;
  return Math.min(Math.round(datos.reduce((a, v) => a + v, 0) * 100) / 100, 100);
}

/** Familia de cada paquete pedido (él incluido): se sube hasta el primero de la cadena y se bajan todos sus descendientes. */
export async function familiasDePaquetes(sql: AlmacenSql, ids: readonly number[], tx?: Tx): Promise<Map<number, number[]>> {
  const familias = new Map<number, number[]>();
  if (ids.length === 0) return familias;
  const q = sqlTag(sql);
  const filas = await q.rows<{ base: number; id: number }>({ base: I, id: I }, tx)`
    WITH RECURSIVE arriba(base, id, origen) AS (
      SELECT id, id, id_paquete_origen FROM ppto_paquete WHERE id = ANY(string_to_array(${csv([...ids])}::text, ',')::int[])
      UNION
      SELECT a.base, p.id, p.id_paquete_origen FROM arriba a JOIN ppto_paquete p ON p.id = a.origen
    ), familia(base, id) AS (
      SELECT base, id FROM arriba WHERE origen IS NULL
      UNION
      SELECT f.base, p.id FROM familia f JOIN ppto_paquete p ON p.id_paquete_origen = f.id
    )
    SELECT base, id FROM familia ORDER BY base, id`;
  for (const f of filas) {
    const lista = familias.get(f.base) ?? [];
    lista.push(f.id);
    familias.set(f.base, lista);
  }
  return familias;
}

/** Avance registrado en la obra para esos paquetes. */
export async function leerAvancesDePaquetes(sql: AlmacenSql, idCentroCosto: number, ids: readonly number[], tx?: Tx): Promise<FilaAvancePaquete[]> {
  if (ids.length === 0) return [];
  const q = sqlTag(sql);
  const filas = await q.rows<{ id_paquete: number; numero_semana: number; avance: string }>({ id_paquete: I, numero_semana: I, avance: T }, tx)`
    SELECT id_paquete, numero_semana, avance::text AS avance FROM obra_paquete_semana
     WHERE id_centro_costo = ${idCentroCosto}::int AND avance IS NOT NULL AND id_paquete = ANY(string_to_array(${csv([...ids])}::text, ',')::int[])`;
  return filas.map((f) => ({ id_paquete: f.id_paquete, numero_semana: f.numero_semana, avance: Number(f.avance) }));
}

/**
 * Avance acumulado (0-100) de cada paquete **al corte** (`YYYY-MM-DD`; sin él, todo lo registrado). Un paquete sin nada registrado hasta
 * esa semana no aparece: quien valoriza usa entonces el avance de la partida.
 */
export async function avancesPorPaquete(sql: AlmacenSql, orm: OrmObra, idCentroCosto: number, ids: readonly number[], corte?: string, tx?: Tx): Promise<Map<number, number>> {
  const resultado = new Map<number, number>();
  const familias = await familiasDePaquetes(sql, ids, tx);
  const filas = await leerAvancesDePaquetes(sql, idCentroCosto, [...new Set([...familias.values()].flat())], tx);
  if (filas.length === 0) return resultado;
  let semana = SEMANAS_AVANCE;
  if (corte !== undefined) {
    const inicio = (await cargarObra(orm, idCentroCosto).catch(() => null))?.inicio;
    if (!inicio) return resultado;
    semana = Math.min(semanaDeFecha(lunesDe(aDia(inicio)), aDia(corte)), SEMANAS_AVANCE);
  }
  for (const [id, familia] of familias) {
    const acumulado = acumuladoHasta(serieDeFamilia(filas, familia).avance, semana);
    if (acumulado !== null) resultado.set(id, acumulado);
  }
  return resultado;
}
