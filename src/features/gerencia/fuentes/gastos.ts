import { AlmacenSql, B, IN, T, TN, sqlTag } from '../../almacen/shared/almacen-sql.js';
import { ConversorSoles } from '../../tesoreria/shared/conversor-soles.js';
import { IGV_PCT } from '../../tesoreria/shared/tributos.js';
import { excesoDePecosa, type GastoCrudo } from '../shared/gastos.js';

/**
 * Lectura de lo que cuesta cada obra (plan 18, RN-03, RN-10, RN-18). Todo en soles y sin IGV. Un solo recorrido por origen para
 * todas las obras pedidas; el aislamiento de Gerencia permite leer otras tablas solo desde `fuentes/`.
 *
 * Orígenes del costo de una obra:
 *  - **Órdenes** (OC/OS registradas): por línea, con su producto y categoría; sin líneas, el monto de la cabecera. Una orden repartida entre
 *    centros de costos (`documento_reparto_cc`, RN-17) va a cada obra en la proporción de su parte; sin reparto, todo al principal.
 *  - **Otros documentos** del CC (planillas, gastos financieros…): el monto de la cabecera.
 *  - **Fondo fijo de la obra** (plan 19): igual que la caja chica, con la clase `FONDO_FIJO` (su propio rubro).
 *  - **Caja chica** (plan 18, F7): cada parte de un gasto (`caja_gasto_reparto`, plan 23) de una rendición aprobada o pagada va a **su** obra, sin IGV cuando es factura (su base), no a la del
 *    documento CCH, que solo toma una obra cuando todos sus gastos son de la misma. Los gastos sin obra no cargan a ninguna.
 *  - **PECOSA**: solo lo que sale de almacén por encima de lo comprado con OC (si no, se contaría dos veces).
 *  - **Deductivos** a contratistas: restan (monto sin IGV).
 */

const CLASES_ORDEN = ['ORDEN_COMPRA', 'ORDEN_SERVICIO'];

export interface GastosPorObra {
  /** Gastos crudos de cada obra pedida (sin entrada = sin gastos). */
  porObra: Map<number, GastoCrudo[]>;
  /** Importes en otra moneda que no se pudieron convertir por no haber tipo de cambio: no están en las sumas. */
  sinTipoCambio: number;
}

interface FilaOrden {
  cc: number;
  id_doc: number;
  id_linea: number | null;
  clase: string | null;
  tipo: string | null;
  id_producto: number | null;
  id_categoria: number | null;
  id_proveedor: number | null;
  monto: string;
  moneda_id: string | null;
  simbolo: string | null;
  fecha: string;
  es_directo: boolean;
}

const csv = (ids: readonly number[]): string => ids.join(',');

export async function cargarGastosObras(sql: AlmacenSql, ids: readonly number[]): Promise<GastosPorObra> {
  const porObra = new Map<number, GastoCrudo[]>(ids.map((id) => [id, []]));
  if (ids.length === 0) return { porObra, sinTipoCambio: 0 };
  const q = sqlTag(sql);
  const lista = csv(ids);
  const conversor = new ConversorSoles(sql);

  const columnasOrden = {
    cc: { codecId: 'pg/int4@1', nullable: false },
    id_doc: { codecId: 'pg/int4@1', nullable: false },
    id_linea: IN,
    clase: TN,
    tipo: TN,
    id_producto: IN,
    id_categoria: IN,
    id_proveedor: IN,
    monto: T,
    moneda_id: TN,
    simbolo: TN,
    fecha: T,
    es_directo: B,
  } as const;

  // Líneas de las órdenes (la categoría sale del producto).
  const lineas = await q.rows<FilaOrden>(columnasOrden)`
    SELECT COALESCE(rp.id_centro_costo, o.id_centro_costo) AS cc, o.id AS id_doc, od.id AS id_linea, o.clase_documento::text AS clase, od."TipoProducto"::text AS tipo,
           od.id_producto, p.id_categoria, o.id_anexo AS id_proveedor, (COALESCE(od.monto, 0) * CASE WHEN rp.id IS NULL THEN 1 ELSE rp.monto / NULLIF(o.monto, 0) END)::text AS monto,
           o.moneda_id::text AS moneda_id, o.moneda_simbolo::text AS simbolo,
           COALESCE(o.fecha_emision, o.fecha_creacion, now())::date::text AS fecha,
           (o.id_ppto_paquete IS NOT NULL OR o.interna) AS es_directo
      FROM "ordenCompraDetalle" od
      JOIN "documentosOrigen" o ON o.id = od.id_orden_compra
      LEFT JOIN documento_reparto_cc rp ON rp.id_documento_origen = o.id
      LEFT JOIN producto p ON p.id = od.id_producto
     WHERE COALESCE(rp.id_centro_costo, o.id_centro_costo) = ANY(string_to_array(${lista}::text, ',')::int[]) AND o.estado::text = 'REGISTRADO'`;

  // Documentos sin líneas: planillas, caja chica, gastos financieros y órdenes sin detalle (valen su monto sin IGV).
  const cabeceras = await q.rows<FilaOrden>(columnasOrden)`
    SELECT COALESCE(rp.id_centro_costo, o.id_centro_costo) AS cc, o.id AS id_doc, NULL::int AS id_linea, o.clase_documento::text AS clase, NULL::text AS tipo,
           NULL::int AS id_producto, o.id_categoria, o.id_anexo AS id_proveedor, (COALESCE(o.monto, 0) * CASE WHEN rp.id IS NULL THEN 1 ELSE rp.monto / NULLIF(o.monto, 0) END)::text AS monto,
           o.moneda_id::text AS moneda_id, o.moneda_simbolo::text AS simbolo,
           COALESCE(o.fecha_emision, o.fecha_creacion, now())::date::text AS fecha,
           (o.id_ppto_paquete IS NOT NULL OR o.interna) AS es_directo
      FROM "documentosOrigen" o
      LEFT JOIN documento_reparto_cc rp ON rp.id_documento_origen = o.id
     WHERE COALESCE(rp.id_centro_costo, o.id_centro_costo) = ANY(string_to_array(${lista}::text, ',')::int[]) AND o.estado::text = 'REGISTRADO'
       AND NOT EXISTS (SELECT 1 FROM "ordenCompraDetalle" od WHERE od.id_orden_compra = o.id)
       AND NOT EXISTS (SELECT 1 FROM caja_rendicion_documento cr WHERE cr.id_documento_origen = o.id)`;

  // Caja chica: cada parte del gasto a su obra; la base de una factura se reparte en proporción al monto y cuadra al céntimo (el documento CCH de una rendición no se cuenta, sería doble; un CCH sin rendición, anterior al módulo, sigue valiendo su cabecera). Sin IGV y en soles.
  const cajas = await q.rows<FilaOrden>(columnasOrden)`
    SELECT g.cc,
           COALESCE((SELECT rd.id_documento_origen FROM caja_rendicion_documento rd WHERE rd.id_rendicion = r.id
                      ORDER BY (rd.id_empresa IS NOT DISTINCT FROM g.id_empresa) DESC, rd.id LIMIT 1), 0) AS id_doc, NULL::int AS id_linea,
           CASE WHEN f.tipo::text = 'FONDO_FIJO' THEN 'FONDO_FIJO' ELSE 'CAJA_CHICA' END::text AS clase, NULL::text AS tipo,
           NULL::int AS id_producto, NULL::int AS id_categoria, f.id_trabajador AS id_proveedor, (round(g.total * g.hasta / g.pagado, 2) - round(g.total * (g.hasta - g.parte) / g.pagado, 2))::text AS monto,
           'PEN'::text AS moneda_id, 'S/'::text AS simbolo, g.fecha::text AS fecha, FALSE AS es_directo
      FROM (SELECT rp.id_centro_costo AS cc, rp.monto AS parte, SUM(rp.monto) OVER (PARTITION BY rp.id_gasto ORDER BY rp.orden, rp.id) AS hasta,
                   x.monto AS pagado, COALESCE(x.base, x.monto) AS total, x.fecha, x.id_fondo, x.id_rendicion, x.id_empresa
              FROM caja_gasto_reparto rp JOIN caja_gasto x ON x.id = rp.id_gasto
             WHERE x.id_rendicion IS NOT NULL
               AND EXISTS (SELECT 1 FROM caja_gasto_reparto mia WHERE mia.id_gasto = rp.id_gasto AND mia.id_centro_costo = ANY(string_to_array(${lista}::text, ',')::int[]))) g
      JOIN caja_rendicion r ON r.id = g.id_rendicion
      JOIN caja_fondo f ON f.id = g.id_fondo
     WHERE g.cc = ANY(string_to_array(${lista}::text, ',')::int[]) AND r.estado::text IN ('APROBADA', 'PAGADA')`;

  const bienesOc = new Map<number, number>();
  for (const f of [...lineas, ...cabeceras, ...cajas]) {
    const monto = await conversor.aSoles(Number(f.monto), f.moneda_id, f.simbolo, f.fecha);
    if (monto === 0 && Number(f.monto) === 0) continue;
    const esOrden = f.clase === null || CLASES_ORDEN.includes(f.clase);
    if (esOrden && f.id_linea !== null && (f.tipo ?? '').toUpperCase() !== 'SERVICIO') bienesOc.set(f.cc, (bienesOc.get(f.cc) ?? 0) + monto);
    porObra.get(f.cc)?.push({
      origen: esOrden ? 'ORDEN' : 'DOCUMENTO',
      monto,
      idDocumento: f.id_doc,
      idLinea: f.id_linea,
      claseDocumento: f.clase,
      idProducto: f.id_producto,
      idCategoria: f.id_categoria,
      idProveedor: f.id_proveedor,
      idCentroCosto: f.cc,
      esDirecto: f.es_directo,
      directoPorDefecto: esOrden,
    });
  }

  // PECOSA: cantidad × costo de las salidas CONSUMO; solo cuenta lo que pasa de los bienes comprados con OC.
  const pecosas = await q.rows<{ cc: number; costo: string }>({ cc: { codecId: 'pg/int4@1', nullable: false }, costo: T })`
    SELECT d.id_centro_costo AS cc, SUM(l.cantidad * COALESCE(l.costo_unitario, 0))::text AS costo
      FROM almacen_documento_detalle l
      JOIN almacen_documento d ON d.id = l.id_documento
     WHERE d.id_centro_costo = ANY(string_to_array(${lista}::text, ',')::int[])
       AND d.naturaleza::text = 'SALIDA' AND d.motivo::text = 'CONSUMO' AND d.estado::text <> 'ANULADO'
     GROUP BY d.id_centro_costo`;
  for (const p of pecosas) {
    const exceso = excesoDePecosa(bienesOc.get(p.cc) ?? 0, Number(p.costo));
    if (exceso > 0) {
      porObra.get(p.cc)?.push({
        origen: 'PECOSA_EXCESO',
        monto: exceso,
        idDocumento: null,
        idLinea: null,
        claseDocumento: null,
        idProducto: null,
        idCategoria: null,
        idProveedor: null,
        esDirecto: true,
        directoPorDefecto: true,
      });
    }
  }

  // Deductivos a contratistas: restan, sin IGV. El que nace de un gasto resta la misma base (en soles) con la que ese gasto se sumó (plan 23, RN-28).
  const deductivos = await q.rows<{
    cc: number;
    id_doc: number;
    monto: string;
    afecto_igv: boolean;
    moneda_id: string | null;
    simbolo: string | null;
    fecha: string;
    base: string | null;
  }>({ base: TN, cc: { codecId: 'pg/int4@1', nullable: false }, id_doc: { codecId: 'pg/int4@1', nullable: false }, monto: T, afecto_igv: B, moneda_id: TN, simbolo: TN, fecha: T })`
    SELECT o.id_centro_costo AS cc, o.id AS id_doc, d.monto::text AS monto, d.monto_base::text AS base, o.afecto_igv, o.moneda_id::text AS moneda_id, o.moneda_simbolo::text AS simbolo,
           COALESCE(d.fecha, o.fecha_emision::date)::text AS fecha
      FROM deductivo_proveedor d
      JOIN "documentosOrigen" o ON o.id = d.id_documento_origen
     WHERE o.id_centro_costo = ANY(string_to_array(${lista}::text, ',')::int[])
       AND o.estado::text = 'REGISTRADO' AND d.estado::text <> 'ANULADO'`;
  for (const d of deductivos) {
    const bruto = Number(d.monto);
    const sinIgv = d.afecto_igv ? bruto / (1 + IGV_PCT / 100) : bruto;
    const monto = d.base === null ? await conversor.aSoles(sinIgv, d.moneda_id, d.simbolo, d.fecha) : Number(d.base);
    if (monto === 0) continue;
    porObra.get(d.cc)?.push({
      origen: 'DEDUCTIVO',
      monto: -monto,
      idDocumento: d.id_doc,
      idLinea: null,
      claseDocumento: 'ORDEN_SERVICIO',
      idProducto: null,
      idCategoria: null,
      idProveedor: null,
      esDirecto: true,
      directoPorDefecto: true,
    });
  }

  return { porObra, sinTipoCambio: conversor.sinTipoCambio };
}
