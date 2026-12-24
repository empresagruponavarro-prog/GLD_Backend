import { AlmacenSql, B, I, IN, T, TN, sqlTag, type Tx } from '../../almacen/shared/almacen-sql.js';
import { csv } from '../../almacen/shared/oc-saldos.js';
import { hoyLima } from '../../operaciones-obra/shared/obra-shared.js';
import { preciosOferta } from '../../requerimientos/shared/precios-oferta.js';
import { claveMoneda, tcVigente } from '../../tesoreria/shared/tipo-cambio.js';
import { esSoles } from '../../tesoreria/shared/tributos.js';
import { coberturaPorOrigen } from '../compromisos/cobertura-origen.js';
import { compromisosDeItems, estaCubierto } from '../cotizaciones-ppto/contexto-ppto.js';
import { estaDesactualizada, perdioLineas, type LineaAlcance } from './shared/alcance.js';
import type { Modalidad } from './shared/paquetes.js';
import type { ItemEntrada, PaqueteEntrada } from './shared/resumen-paquetes.js';

/**
 * Lectura de todo lo que Procura necesita de uno o varios presupuestos, en lote (la bandeja pide muchos a la vez). Nada de lo que
 * devuelve se guarda: cubierto, adjudicado y desactualizado se calculan aquí.
 */

const EPS = 0.005;

export interface ItemProcura extends ItemEntrada {
  idFase: number | null;
  fase: string;
  idSubfase: number;
  subfase: string;
  numero: string | null;
  idProducto: number;
  codigo: string;
  descripcion: string;
  unidad: string;
  /** Su cantidad sale de una hoja de metrados (plan 21). */
  tieneMetrado: boolean;
  idCategoria: number;
  categoria: string;
  /** Precio unitario Meta efectivo, sin IGV. */
  puMeta: number;
  /** Proveedor ganador, si lo tiene. */
  proveedor: string | null;
}

export interface CotizacionProcura {
  id: number;
  idProveedor: number;
  proveedor: string | null;
  desactualizada: boolean;
}

export interface Firma {
  por: string;
  en: string | null;
}

export interface PaqueteProcura extends PaqueteEntrada {
  cotizaciones: CotizacionProcura[];
  /** Descripción de la categoría del paquete (su tipo de servicio). */
  categoria: string | null;
  /** Plan 16: una sola valorización y sin garantía. */
  pagoSimple: boolean;
  idArea: number | null;
  area: string | null;
  propuesta: (Firma & { comentario: string | null }) | null;
  /** Plan 18 (RN-16): orden interna propuesta de un paquete de personal propio, pendiente del jefe de procura. */
  ordenInterna: (Firma & { monto: number }) | null;
  observacionJefe: (Firma & { motivo: string | null }) | null;
  confirmacion: Firma | null;
}

export interface DatosProcura {
  paquetes: PaqueteProcura[];
  items: ItemProcura[];
  /** Meta efectivo de la cabecera del presupuesto. */
  metaPresupuesto: number;
}

interface ItemRow {
  id_ppto: number;
  id: number;
  numero: string | null;
  id_fase: number | null;
  fase: string | null;
  id_subfase: number;
  subfase: string;
  id_producto: number;
  codigo: string;
  descripcion: string;
  unidad: string | null;
  id_categoria: number;
  categoria: string | null;
  cantidad: string;
  pu_meta: string;
  total_meta: string;
  id_paquete: number | null;
  tiene_metrado: boolean;
  con_origen: boolean;
  proveedor: string | null;
  precio: string | null;
  moneda_id: string | null;
  simbolo: string | null;
  incluye_igv: boolean | null;
  afecto_igv: boolean | null;
  fecha: string | null;
}

const BN = { codecId: 'pg/bool@1', nullable: true } as const;

interface PaqueteRow {
  id: number;
  id_ppto: number;
  codigo: string;
  nombre: string;
  orden: number;
  modalidad: string;
  observacion: string | null;
  id_categoria: number | null;
  categoria: string | null;
  id_area: number | null;
  area: string | null;
  id_propuesta: number | null;
  propuesto_por: string | null;
  propuesto_en: string | null;
  comentario_propuesta: string | null;
  observado_por: string | null;
  observado_en: string | null;
  motivo_observacion: string | null;
  confirmado_por: string | null;
  confirmado_en: string | null;
  pago_simple: boolean;
  orden_interna_monto: string | null;
  orden_interna_por: string | null;
  orden_interna_en: string | null;
}

export async function cargarProcura(
  sql: AlmacenSql,
  presupuestos: ReadonlyArray<{ id: number; codigo: string }>,
  tx?: Tx,
): Promise<Map<number, DatosProcura>> {
  const resultado = new Map<number, DatosProcura>();
  if (presupuestos.length === 0) return resultado;
  const ids = csv(presupuestos.map((p) => p.id));
  const q = sqlTag(sql);

  const cabeceras = await q.rows<{ id: number; meta: string }>({ id: I, meta: T }, tx)`
    SELECT id, COALESCE("CostoDirectoMeta", "CostoDirecto", 0)::text AS meta
      FROM "ppto_Principal" WHERE id = ANY(string_to_array(${ids}::text, ',')::int[])`;
  for (const c of cabeceras) resultado.set(c.id, { paquetes: [], items: [], metaPresupuesto: Number(c.meta) });

  const filas = await q.rows<ItemRow>(
    {
      id_ppto: I, id: I, numero: TN, id_fase: IN, fase: TN, id_subfase: I, subfase: T, id_producto: I, codigo: T, descripcion: T, unidad: TN,
      id_categoria: I, categoria: TN, cantidad: T, pu_meta: T, total_meta: T, id_paquete: IN, con_origen: B, tiene_metrado: B, proveedor: TN, precio: TN,
      moneda_id: TN, simbolo: TN, incluye_igv: BN, afecto_igv: BN, fecha: TN,
    },
    tx,
  )`
    SELECT p.id AS id_ppto, i.id, i."Item"::text AS numero, df.id AS id_fase,
           COALESCE(m."FaseProyecto", df."IdpptoFase")::text AS fase, c.id AS id_subfase,
           COALESCE((SELECT fc."Descripcion" FROM "ppto_FasesCategorias" fc WHERE fc."IdpptoFaseCategoria" = c."IdpptoFaseCategoria" LIMIT 1),
                    'Subfase #' || c.id::text)::text AS subfase,
           i.id_producto, pr.codigo::text AS codigo, pr.descripcion::text AS descripcion, COALESCE(u.simbolo, u.codigo)::text AS unidad,
           pr.id_categoria, cat.descripcion::text AS categoria, COALESCE(i."Cantidad", 0)::text AS cantidad,
           COALESCE(i."CostoUnitarioMeta", i."CostoUnitario", 0)::text AS pu_meta, i."CostoTotalMeta"::text AS total_meta, i.id_paquete,
           EXISTS (SELECT 1 FROM ppto_item_metrado im WHERE im.id_item = i.id) AS tiene_metrado,
           (i.id_item_origen IS NOT NULL) AS con_origen, COALESCE(a."NombreComercial", a."Anexo")::text AS proveedor,
           g.precio_unitario::text AS precio, co.moneda_id::text AS moneda_id, co.moneda_simbolo::text AS simbolo, co.incluye_igv, co.afecto_igv,
           co.fecha::text AS fecha
      FROM "ppto_DetalleItems" i
      JOIN "ppto_Principal" p ON p."IdPresupuesto" = i."IdPresupuesto"
      JOIN "ppto_DetalleFasesCate" c ON c.id = i.id_detalle_categoria
      LEFT JOIN "ppto_DetalleFases" df ON df."IdPresupuestoDetalle" = c."IdPresupuestoDetalle" AND df."IdPresupuesto" = i."IdPresupuesto"
      LEFT JOIN "ppto_Fases" m ON m."IdpptoFase" = df."IdpptoFase"
      JOIN producto pr ON pr.id = i.id_producto
      JOIN categoria cat ON cat.id = pr.id_categoria
      LEFT JOIN unidad_medida u ON u.id = i.id_unidad_medida
      LEFT JOIN ppto_cotizacion_detalle g ON g.id = i.id_ppto_cot_detalle_ganadora
      LEFT JOIN ppto_cotizacion co ON co.id = g.id_cotizacion
      LEFT JOIN anexos a ON a.id = co.id_proveedor
     WHERE p.id = ANY(string_to_array(${ids}::text, ',')::int[])
     ORDER BY p.id, df.id, c.id, i."Orden", i.id`;

  const compromisos = await compromisosDeItems(
    sql,
    filas.map((f) => f.id),
    tx,
  );
  // Lo que una versión anterior ya pidió con una orden registrada también está cubierto (plan 09, §3.7).
  const cobertura = new Map<number, number>();
  for (const p of presupuestos) {
    if (!filas.some((f) => f.id_ppto === p.id && f.con_origen)) continue;
    for (const [idItem, c] of await coberturaPorOrigen(sql, p.codigo, tx)) cobertura.set(idItem, c.cantidad);
  }

  const tipoCambio = new Map<string, number | null>();
  const aSoles = async (monto: number, monedaId: string, simbolo: string | null, fecha: string): Promise<number | null> => {
    if (esSoles(monedaId, simbolo)) return monto;
    const moneda = claveMoneda(monedaId, simbolo);
    const clave = `${moneda}|${fecha}`;
    if (!tipoCambio.has(clave)) {
      const tc = await tcVigente(sql, moneda, fecha, tx);
      tipoCambio.set(clave, tc ? Number(tc.venta) : null);
    }
    const venta = tipoCambio.get(clave);
    return venta === null || venta === undefined ? null : monto * venta;
  };

  for (const f of filas) {
    const cantidad = Number(f.cantidad);
    let adjudicado: number | null = null;
    if (f.precio !== null && f.moneda_id !== null) {
      const sin = preciosOferta(Number(f.precio), f.incluye_igv ?? false, f.afecto_igv ?? true).sin;
      const unitario = await aSoles(sin, f.moneda_id, f.simbolo, f.fecha ?? hoyLima());
      adjudicado = unitario === null ? null : Math.round(cantidad * unitario * 100) / 100;
    }
    const cubiertoAntes = cantidad > 0 && (cobertura.get(f.id) ?? 0) >= cantidad - EPS;
    resultado.get(f.id_ppto)?.items.push({
      id: f.id,
      idPaquete: f.id_paquete,
      cantidad,
      totalMeta: Number(f.total_meta),
      cubierto: estaCubierto(compromisos.get(f.id)) || cubiertoAntes,
      adjudicado,
      idFase: f.id_fase,
      fase: f.fase ?? 'SIN FASE',
      idSubfase: f.id_subfase,
      subfase: f.subfase,
      numero: f.numero,
      idProducto: f.id_producto,
      codigo: f.codigo,
      descripcion: f.descripcion,
      unidad: f.unidad ?? '',
      tieneMetrado: f.tiene_metrado,
      idCategoria: f.id_categoria,
      categoria: f.categoria ?? '',
      puMeta: Number(f.pu_meta),
      proveedor: f.precio === null ? null : f.proveedor,
    });
  }

  const paquetes = await q.rows<PaqueteRow>(
    {
      id: I, id_ppto: I, codigo: T, nombre: T, orden: I, modalidad: T, observacion: TN, id_categoria: IN, id_area: IN, area: TN,
      id_propuesta: IN, propuesto_por: TN, propuesto_en: TN, comentario_propuesta: TN, observado_por: TN, observado_en: TN,
      motivo_observacion: TN, confirmado_por: TN, confirmado_en: TN, categoria: TN, pago_simple: B,
      orden_interna_monto: TN, orden_interna_por: TN, orden_interna_en: TN,
    },
    tx,
  )`
    SELECT pq.id, pq.id_presupuesto AS id_ppto, pq.codigo::text AS codigo, pq.nombre::text AS nombre, pq.orden, pq.modalidad::text AS modalidad,
           (SELECT ca.descripcion::text FROM categoria ca WHERE ca.id = pq.id_categoria) AS categoria,
           pq.observacion, pq.id_categoria, pq.id_area, ar.nombre::text AS area, pq.id_cotizacion_propuesta AS id_propuesta,
           pq.propuesto_por::text AS propuesto_por, pq.propuesto_en::text AS propuesto_en, pq.comentario_propuesta,
           pq.observado_por::text AS observado_por, pq.observado_en::text AS observado_en, pq.motivo_observacion,
           pq.confirmado_por::text AS confirmado_por, pq.confirmado_en::text AS confirmado_en, pq.pago_simple,
           pq.orden_interna_monto::text AS orden_interna_monto, pq.orden_interna_por::text AS orden_interna_por, pq.orden_interna_en::text AS orden_interna_en
      FROM ppto_paquete pq LEFT JOIN area ar ON ar.id = pq.id_area
     WHERE pq.id_presupuesto = ANY(string_to_array(${ids}::text, ',')::int[])
     ORDER BY pq.id_presupuesto, pq.orden, pq.codigo`;

  const cotizaciones = await q.rows<{ id: number; id_paquete: number; id_proveedor: number; proveedor: string | null; total: string | null }>(
    { id: I, id_paquete: I, id_proveedor: I, proveedor: TN, total: TN },
    tx,
  )`
    SELECT c.id, c.id_paquete, c.id_proveedor, COALESCE(a."NombreComercial", a."Anexo")::text AS proveedor,
           CASE WHEN c.prorrateada THEN c.total_global::text END AS total
      FROM ppto_cotizacion c LEFT JOIN anexos a ON a.id = c.id_proveedor
     WHERE c.id_presupuesto = ANY(string_to_array(${ids}::text, ',')::int[]) AND c.id_paquete IS NOT NULL
     ORDER BY c.id`;
  const lineas = cotizaciones.length
    ? await q.rows<{ id_cotizacion: number; id_ppto_item: number; cotiza: boolean; cantidad: string; precio_unitario: string }>(
        { id_cotizacion: I, id_ppto_item: I, cotiza: B, cantidad: T, precio_unitario: T },
        tx,
      )`
        SELECT id_cotizacion, id_ppto_item, cotiza, cantidad::text AS cantidad, precio_unitario::text AS precio_unitario
          FROM ppto_cotizacion_detalle
         WHERE id_cotizacion = ANY(string_to_array(${csv(cotizaciones.map((c) => c.id))}::text, ',')::int[])`
    : [];
  const lineasDe = new Map<number, (LineaAlcance & { precioUnitario: number })[]>();
  for (const l of lineas) {
    const lista = lineasDe.get(l.id_cotizacion) ?? [];
    lista.push({ id_ppto_item: l.id_ppto_item, cotiza: l.cotiza, cantidad: Number(l.cantidad), precioUnitario: Number(l.precio_unitario) });
    lineasDe.set(l.id_cotizacion, lista);
  }

  for (const p of paquetes) {
    const datos = resultado.get(p.id_ppto);
    if (!datos) continue;
    const suyos = datos.items.filter((i) => i.idPaquete === p.id);
    // Lo que ya tiene orden registrada no se cotiza de nuevo: el alcance se compara sobre lo que falta.
    const porCotizar = suyos.filter((i) => !i.cubierto);
    const cubiertos = new Set(suyos.filter((i) => i.cubierto).map((i) => i.id));
    datos.paquetes.push({
      id: p.id,
      codigo: p.codigo,
      nombre: p.nombre,
      orden: p.orden,
      modalidad: p.modalidad as Modalidad,
      observacion: p.observacion,
      idCategoria: p.id_categoria,
      categoria: p.categoria,
      pagoSimple: p.pago_simple,
      idPropuesta: p.id_propuesta,
      ordenInternaPendiente: p.orden_interna_monto !== null,
      ordenInterna: p.orden_interna_monto === null ? null : { monto: Number(p.orden_interna_monto), por: p.orden_interna_por ?? '', en: p.orden_interna_en },
      cotizaciones: cotizaciones
        .filter((c) => c.id_paquete === p.id)
        .map((c) => {
          const suyas = lineasDe.get(c.id) ?? [];
          return {
            id: c.id,
            idProveedor: c.id_proveedor,
            proveedor: c.proveedor,
            desactualizada:
              estaDesactualizada(porCotizar, suyas.filter((l) => !cubiertos.has(l.id_ppto_item))) ||
              perdioLineas(c.total === null ? null : Number(c.total), suyas),
          };
        }),
      idArea: p.id_area,
      area: p.area,
      propuesta: p.id_propuesta === null ? null : { por: p.propuesto_por ?? '', en: p.propuesto_en, comentario: p.comentario_propuesta },
      observacionJefe: p.observado_por === null ? null : { por: p.observado_por, en: p.observado_en, motivo: p.motivo_observacion },
      confirmacion: p.confirmado_por === null ? null : { por: p.confirmado_por, en: p.confirmado_en },
    });
  }
  return resultado;
}
