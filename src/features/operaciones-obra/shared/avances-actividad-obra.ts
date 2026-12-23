import { AlmacenSql, I, IN, sqlTag, type Tx } from '../../almacen/shared/almacen-sql.js';
import { csv } from '../../almacen/shared/oc-saldos.js';
import { ESTADOS_APROBADOS } from '../../presupuestos/aprobacion/estados.js';
import {
  CODIGO_OTROS,
  acumuladoHastaSemana,
  actividadesCompartidas,
  actividadesDePaquete,
  avanceDePaquete,
  type ActividadDeObra,
} from './avances-actividad.js';
import { familiasDePaquetes } from './avances-paquete.js';
import { aDia, lunesDe, semanaDeFecha } from './control-avance/calendario.js';
import { cargarActividadesDeObras, cargarObra } from './control-avance/carga-obra.js';
import { SEMANAS_AVANCE } from './control-avance/control-avance.types.js';
import type { OrmObra } from './control-avance/orm.js';

/**
 * Avance de un paquete a partir de las actividades de Operaciones (plan 20, T-D2). Es el origen `ACTIVIDAD` de la valorización:
 * va después de lo escrito a mano y de lo escrito en el paquete, y antes del avance de la partida.
 */
export interface AvanceActividadesDePaquete {
  /** Promedio de sus actividades al corte; `null` si ninguna tiene dato. */
  avance: number | null;
  /** De qué actividades salió el porcentaje (RN-79). */
  detalle: ActividadDeObra[];
  /** RN-30: alguna de sus actividades alimenta también a otro paquete de la obra. */
  compartida: boolean;
}

interface PaqueteDeObra {
  id: number;
  id_categoria: number | null;
}

/** Paquetes vigentes con ítems de los presupuestos aprobados de la obra (la última versión de cada familia), más los pedidos. */
async function paquetesDeObra(sql: AlmacenSql, idCentroCosto: number, pedidos: readonly number[], tx?: Tx): Promise<PaqueteDeObra[]> {
  const q = sqlTag(sql);
  return await q.rows<PaqueteDeObra>({ id: I, id_categoria: IN }, tx)`
    SELECT pq.id, pq.id_categoria
      FROM ppto_paquete pq
      JOIN "ppto_Principal" p ON p.id = pq.id_presupuesto
     WHERE (p.id_centro_costo = ${idCentroCosto}::int
            AND p.estado_ppto::text = ANY(string_to_array(${ESTADOS_APROBADOS.join(',')}::text, ','))
            AND EXISTS (SELECT 1 FROM "ppto_DetalleItems" i WHERE i.id_paquete = pq.id)
            AND NOT EXISTS (SELECT 1 FROM ppto_paquete h WHERE h.id_paquete_origen = pq.id))
        OR pq.id = ANY(string_to_array(${csv([...pedidos])}::text, ',')::int[])
     ORDER BY pq.id`;
}

/** Qué actividades de Operaciones le tocan a cada paquete de la obra (T-D2): lo cambiado en la obra, la equivalencia de su categoría o «Otros». */
export async function actividadesDePaquetesDeObra(
  sql: AlmacenSql,
  orm: OrmObra,
  idCentroCosto: number,
  ids: readonly number[],
  tx?: Tx,
): Promise<{ actividadesPorPaquete: Map<number, number[]>; paquetes: Map<number, number | null> } | null> {
  const [paquetes, equivalencias, generales, catalogo, propias, familias] = await Promise.all([
    paquetesDeObra(sql, idCentroCosto, ids, tx),
    orm.actividad_equivalencia.all(),
    orm.actividad_paquete_general.all(),
    orm.actividad_operacion.all(),
    orm.obra_paquete_actividad.where({ id_centro_costo: idCentroCosto }).all(),
    familiasDePaquetes(sql, ids, tx),
  ]);
  const otros = catalogo.find((a) => a.codigo === CODIGO_OTROS)?.id;
  if (otros === undefined) return null;

  const equivalenciaDe = new Map(equivalencias.map((e) => [e.id_categoria, e.id_actividad]));
  const generalesDe = new Map<number, number[]>();
  for (const g of generales) generalesDe.set(g.id_categoria, [...(generalesDe.get(g.id_categoria) ?? []), g.id_actividad]);
  const propiasDe = new Map<number, number[]>();
  for (const p of propias) propiasDe.set(p.id_paquete, [...(propiasDe.get(p.id_paquete) ?? []), p.id_actividad]);

  const actividadesPorPaquete = new Map<number, number[]>();
  for (const p of paquetes) {
    // Los cambios de la obra los puede haber hecho cualquier versión de la familia del paquete.
    const propiasFamilia = (familias.get(p.id) ?? [p.id]).flatMap((f) => propiasDe.get(f) ?? []);
    const categoria = p.id_categoria;
    actividadesPorPaquete.set(
      p.id,
      actividadesDePaquete({
        propias: propiasFamilia,
        equivalencia: categoria === null ? null : (equivalenciaDe.get(categoria) ?? null),
        generales: categoria === null ? [] : (generalesDe.get(categoria) ?? []),
        otros,
      }),
    );
  }
  return { actividadesPorPaquete, paquetes: new Map(paquetes.map((p) => [p.id, p.id_categoria])) };
}

/** Paquetes vigentes de la obra (sin pedir ninguno más), útil para armar las actividades que le tocan por defecto (RN-70). */
export async function paquetesVigentesDeObra(sql: AlmacenSql, idCentroCosto: number, tx?: Tx): Promise<{ id: number; id_categoria: number | null }[]> {
  return await paquetesDeObra(sql, idCentroCosto, [], tx);
}

/**
 * Avance al corte (`YYYY-MM-DD`; sin él, lo último registrado) de los paquetes pedidos según las actividades de su obra. Un paquete cuyas
 * actividades no tienen dato no aparece: quien valoriza usa entonces el avance de la partida.
 */
export async function avancesPorActividadDePaquetes(
  sql: AlmacenSql,
  orm: OrmObra,
  idCentroCosto: number,
  ids: readonly number[],
  corte?: string,
  tx?: Tx,
): Promise<Map<number, AvanceActividadesDePaquete>> {
  const salida = new Map<number, AvanceActividadesDePaquete>();
  if (ids.length === 0) return salida;
  const deObra = (await cargarActividadesDeObras(orm, [idCentroCosto])).get(idCentroCosto) ?? [];
  if (deObra.every((a) => a.acumulados.every((v) => v === null))) return salida;

  let semana = SEMANAS_AVANCE;
  if (corte !== undefined) {
    const inicio = (await cargarObra(orm, idCentroCosto).catch(() => null))?.inicio;
    if (!inicio) return salida;
    semana = Math.min(semanaDeFecha(lunesDe(aDia(inicio)), aDia(corte)), SEMANAS_AVANCE);
  }
  const actividades = new Map<number, ActividadDeObra>(
    deObra.map((a) => [a.id, { id: a.id, codigo: a.codigo, nombre: a.nombre, peso: a.peso, acumulado: acumuladoHastaSemana(a.acumulados, semana) }]),
  );

  const resuelto = await actividadesDePaquetesDeObra(sql, orm, idCentroCosto, ids, tx);
  if (!resuelto) return salida;
  const { actividadesPorPaquete, paquetes: categoriaDe } = resuelto;
  const compartidas = actividadesCompartidas(actividadesPorPaquete);

  for (const id of ids) {
    if (!categoriaDe.has(id)) continue;
    const idsActividad = actividadesPorPaquete.get(id) ?? [];
    const r = avanceDePaquete(idsActividad, actividades);
    if (r.avance === null) continue;
    salida.set(id, { avance: r.avance, detalle: r.detalle, compartida: idsActividad.some((a) => compartidas.has(a)) });
  }
  return salida;
}
