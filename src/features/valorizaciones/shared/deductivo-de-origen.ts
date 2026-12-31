import { ConflictException } from '@nestjs/common';
import { AlmacenSql, I, IN, T, TN, sqlTag, type Tx } from '../../almacen/shared/almacen-sql.js';
import { csv } from '../../almacen/shared/oc-saldos.js';
import { contratoDeFila, descuentoDeFila } from '../../caja-chica/reparto.js';
import { hoyLima } from '../../operaciones-obra/shared/obra-shared.js';
import { claveMoneda, tcVigente } from '../../tesoreria/shared/tipo-cambio.js';
import { esSoles } from '../../tesoreria/shared/tributos.js';
import { contratistasDePaquetes } from './contratistas-de-paquete.js';
import { redondear2 } from './cuota.js';
import type { OrigenDeductivo } from './datos.js';

/**
 * Descuentos al contratista que nacen de un gasto de caja chica (plan 23, RN-17 a RN-21). Funciones libres que corren en la transacción de
 * quien las llama; siempre bloquean las órdenes y luego los contratos, en orden de id, como el resto de valorizaciones.
 */

interface FilaDeducible {
  id_reparto: number;
  id_paquete: number | null;
  id_contrato: number | null;
  rendicion: string;
  fecha: string;
  comprobante: string | null;
  descripcion: string;
  obra: string | null;
  paquete: string | null;
  monto: string;
  porcentaje: string;
  /** La parte de la base (sin el IGV de la factura) que Gerencia carga a esta fila. */
  base: string;
}

/** Bloquea las órdenes de esos contratos y los contratos; devuelve la moneda de cada uno. */
async function bloquear(sql: AlmacenSql, tx: Tx, contratos: readonly number[]) {
  const q = sqlTag(sql);
  const lista = csv([...new Set(contratos)]);
  await q.rows<{ id: number }>({ id: I }, tx)`
    SELECT id FROM "documentosOrigen" WHERE id IN (SELECT id_documento_origen FROM contrato_valorizacion WHERE id = ANY(string_to_array(${lista}::text, ',')::int[]))
     ORDER BY id FOR UPDATE`;
  await q.rows<{ id: number }>({ id: I }, tx)`
    SELECT id FROM contrato_valorizacion WHERE id = ANY(string_to_array(${lista}::text, ',')::int[]) ORDER BY id FOR UPDATE`;
  const filas = await q.rows<{ id: number; id_doc: number; moneda_id: string | null; simbolo: string | null }>({ id: I, id_doc: I, moneda_id: TN, simbolo: TN }, tx)`
    SELECT c.id, o.id AS id_doc, o.moneda_id::text AS moneda_id, o.moneda_simbolo::text AS simbolo
      FROM contrato_valorizacion c JOIN "documentosOrigen" o ON o.id = c.id_documento_origen
     WHERE c.id = ANY(string_to_array(${lista}::text, ',')::int[])`;
  return new Map(filas.map((f) => [f.id, f]));
}

/** Al aprobar la rendición: un descuento pendiente por cada fila deducible de sus gastos. 409 si algún contratista dejó de ser válido. */
export async function crearDeductivosDeRendicion(sql: AlmacenSql, tx: Tx, idRendicion: number, quien: string): Promise<void> {
  const q = sqlTag(sql);
  const filas = await q.rows<FilaDeducible>(
    { id_reparto: I, id_paquete: IN, id_contrato: IN, rendicion: T, fecha: T, comprobante: TN, descripcion: T, obra: TN, paquete: TN, monto: T, porcentaje: T, base: T },
    tx,
  )`
    SELECT x.id AS id_reparto, x.id_ppto_paquete AS id_paquete, x.id_contrato, x.rendicion, x.fecha, x.comprobante, x.descripcion,
           (SELECT c.centro_costo FROM "CentroCostos" c WHERE c.id = x.id_centro_costo)::text AS obra,
           (SELECT p.nombre FROM ppto_paquete p WHERE p.id = x.id_ppto_paquete)::text AS paquete,
           x.monto::text AS monto, x.porcentaje_deducible::text AS porcentaje,
           (round(x.total * x.hasta / x.pagado, 2) - round(x.total * (x.hasta - x.monto) / x.pagado, 2))::text AS base
      FROM (SELECT rp.*, SUM(rp.monto) OVER (PARTITION BY rp.id_gasto ORDER BY rp.orden, rp.id) AS hasta, g.monto AS pagado, COALESCE(g.base, g.monto) AS total,
                   r.numero::text AS rendicion, g.fecha::text AS fecha, g.comprobante::text AS comprobante, g.descripcion::text AS descripcion
              FROM caja_gasto_reparto rp JOIN caja_gasto g ON g.id = rp.id_gasto JOIN caja_rendicion r ON r.id = g.id_rendicion
             WHERE r.id = ${idRendicion}::int) x
     WHERE x.porcentaje_deducible > 0
     ORDER BY x.fecha, x.id_gasto, x.orden, x.id`;
  if (filas.length === 0) return;

  const contratos = await bloquear(sql, tx, filas.flatMap((f) => (f.id_contrato === null ? [] : [f.id_contrato])));
  const contratistas = await contratistasDePaquetes(sql, [...new Set(filas.flatMap((f) => (f.id_paquete === null ? [] : [f.id_paquete])))], tx);
  const invalidos = filas.filter(
    (f) => f.id_contrato === null || 'codigo' in contratoDeFila({ porcentaje_deducible: 1, id_contrato: f.id_contrato }, contratistas.get(f.id_paquete ?? 0) ?? []),
  );
  if (invalidos.length > 0) {
    const gastos = [...new Set(invalidos.map((f) => `«${f.descripcion}» (${f.comprobante ?? 'sin comprobante'}, ${f.paquete ?? 'sin paquete'})`))];
    throw new ConflictException({
      codigo: 'PAQUETE_SIN_CONTRATISTA',
      message: `Ya no se puede descontar al contratista de: ${gastos.join('; ')}. Observe la rendición para que se corrija.`,
      gastos,
    });
  }

  const hoy = hoyLima();
  const cambios = new Map<string, number>();
  for (const f of filas) {
    const c = contratos.get(f.id_contrato!)!;
    const porcentaje = Number(f.porcentaje);
    const soles = descuentoDeFila(Number(f.monto), porcentaje);
    let tc: number | null = null;
    if (!esSoles(c.moneda_id, c.simbolo)) {
      const moneda = claveMoneda(c.moneda_id, c.simbolo);
      if (!cambios.has(moneda)) {
        const vigente = await tcVigente(sql, moneda, hoy, tx);
        if (!vigente) {
          throw new ConflictException({
            codigo: 'SIN_TIPO_CAMBIO',
            message: `El contrato del contratista está en ${moneda} y no hay tipo de cambio: regístrelo en Tesorería y vuelva a aprobar.`,
          });
        }
        cambios.set(moneda, Number(vigente.venta));
      }
      tc = cambios.get(moneda)!;
    }
    const monto = tc === null ? soles : redondear2(soles / tc);
    if (monto <= 0) continue;
    const base = porcentaje === 100 ? Number(f.base) : redondear2((Number(f.base) * porcentaje) / 100);
    const detalle: OrigenDeductivo = {
      rendicion: f.rendicion,
      fecha: f.fecha,
      comprobante: f.comprobante,
      descripcion: f.descripcion,
      obra: f.obra,
      paquete: f.paquete,
      importe: Number(f.monto).toFixed(2),
      porcentaje,
      descontado: soles.toFixed(2),
      tipo_cambio: tc,
    };
    const texto = `CAJA CHICA ${f.rendicion} · ${f.comprobante ?? 'SIN COMPROBANTE'} · ${f.descripcion}`.slice(0, 300);
    await q.run(tx)`
      INSERT INTO deductivo_proveedor (id_documento_origen, motivo, fecha, descripcion, monto, estado, registrado_por, id_caja_gasto_reparto, id_caja_rendicion, monto_base, origen_detalle)
      VALUES (${c.id_doc}::int, 'CAJA_CHICA', ${hoy}::date, ${texto}::text, ${String(monto)}::numeric, 'PENDIENTE', ${quien}::text, ${f.id_reparto}::int, ${idRendicion}::int,
              ${String(base)}::numeric, ${JSON.stringify(detalle)}::text::json)`;
  }
}

/** Al anular la rendición se anulan sus descuentos; 409 si alguno ya está en una valorización, aunque sea un borrador (RN-21). */
export async function anularDeductivosDeRendicion(sql: AlmacenSql, tx: Tx, idRendicion: number, numero: string): Promise<void> {
  const q = sqlTag(sql);
  const contratos = await q.rows<{ id: number }>({ id: I }, tx)`
    SELECT DISTINCT c.id FROM deductivo_proveedor d JOIN contrato_valorizacion c ON c.id_documento_origen = d.id_documento_origen
     WHERE d.id_caja_rendicion = ${idRendicion}::int`;
  if (contratos.length > 0) await bloquear(sql, tx, contratos.map((c) => c.id));
  const usos = await q.rows<{ orden: string | null; valorizacion: string }>({ orden: TN, valorizacion: T }, tx)`
    SELECT DISTINCT COALESCE(o.numero_documento, o.numero_oc)::text AS orden,
           COALESCE(v.numero_documento::text, 'la valorización ' || v.numero::text || ' en borrador')::text AS valorizacion
      FROM deductivo_proveedor d
      JOIN valorizacion_deductivo a ON a.id_deductivo = d.id
      JOIN valorizacion v ON v.id = a.id_valorizacion
      JOIN "documentosOrigen" o ON o.id = d.id_documento_origen
     WHERE d.id_caja_rendicion = ${idRendicion}::int AND d.estado::text <> 'ANULADO'`;
  if (usos.length > 0) {
    throw new ConflictException({
      codigo: 'DEDUCTIVO_APLICADO',
      message:
        `La rendición tiene descuentos que ya están en ${usos.map((u) => `${u.valorizacion} (${u.orden ?? 'orden'})`).join(', ')}. ` +
        'Anule esa valorización, o quite el descuento de su borrador, y vuelva a intentarlo.',
    });
  }
  await q.run(tx)`
    UPDATE deductivo_proveedor SET estado = 'ANULADO', motivo_anulacion = ${`Se anuló la rendición ${numero}`}::text
     WHERE id_caja_rendicion = ${idRendicion}::int AND estado::text <> 'ANULADO'`;
  // Los gastos quedan libres para corregirse: se suelta la fila del reparto (la foto del gasto se conserva en el descuento).
  await q.run(tx)`UPDATE deductivo_proveedor SET id_caja_gasto_reparto = NULL WHERE id_caja_rendicion = ${idRendicion}::int`;
}

/** Lo que se descuenta a cada contratista en una rendición: lo previsto antes de aprobar y lo registrado después (RN-20). */
export interface DescuentoContratistaDto {
  id_contrato: number | null;
  proveedor: string;
  numero_orden: string | null;
  gastos: number;
  /** En soles, sin lo anulado. */
  monto: string;
  anulado: string;
  /** RN-19: el contratista no tiene saldo suficiente del que descontar. */
  aviso: string | null;
}

/** Puro. `saldo` = lo que falta pagarle por valorizar una vez restados los descuentos pendientes. */
export function avisoDeSaldo(c: { liquidado: boolean; saldo: number; garantia: number }): string | null {
  if (!c.liquidado && c.saldo >= -0.005) return null;
  return c.garantia > 0.005
    ? 'No le queda saldo por valorizar para cubrirlo: lo que falte se toma de la garantía al devolverla o se cobra aparte.'
    : 'No le queda saldo por valorizar ni garantía retenida para cubrirlo: lo que falte se cobra aparte.';
}

interface FilaDescuento {
  id_contrato: number | null;
  proveedor: string | null;
  numero_orden: string | null;
  id_gasto: number;
  monto: string;
  porcentaje: string;
  estado: string | null;
  estado_contrato: string | null;
  por_valorizar: string;
  garantia: string;
  pendientes: string;
  moneda_id: string | null;
  simbolo: string | null;
}

export async function descuentosPorContratista(sql: AlmacenSql, idRendicion: number): Promise<DescuentoContratistaDto[]> {
  const filas = await sqlTag(sql).rows<FilaDescuento>({
    id_contrato: IN, proveedor: TN, numero_orden: TN, id_gasto: I, monto: T, porcentaje: T, estado: TN, estado_contrato: TN, por_valorizar: T, garantia: T,
    pendientes: T, moneda_id: TN, simbolo: TN,
  })`
    SELECT rp.id_contrato, COALESCE(NULLIF(a."Anexo", ''), a."NombreComercial")::text AS proveedor, COALESCE(o.numero_documento, o.numero_oc)::text AS numero_orden,
           rp.id_gasto, rp.monto::text AS monto, rp.porcentaje_deducible::text AS porcentaje, dd.estado::text AS estado, c.estado::text AS estado_contrato,
           ((COALESCE(o.total, 0) - COALESCE(v.valorizado, 0)) * (100 - COALESCE(c.adelanto_porcentaje, 0)) / 100)::text AS por_valorizar,
           COALESCE(v.garantia, 0)::text AS garantia, COALESCE(p.monto, 0)::text AS pendientes, o.moneda_id::text AS moneda_id, o.moneda_simbolo::text AS simbolo
      FROM caja_gasto_reparto rp
      JOIN caja_gasto g ON g.id = rp.id_gasto
      LEFT JOIN contrato_valorizacion c ON c.id = rp.id_contrato
      LEFT JOIN "documentosOrigen" o ON o.id = c.id_documento_origen
      LEFT JOIN anexos a ON a.id = o.id_anexo
      LEFT JOIN LATERAL (SELECT d.estado FROM deductivo_proveedor d WHERE d.id_caja_gasto_reparto = rp.id ORDER BY d.id DESC LIMIT 1) dd ON true
      LEFT JOIN LATERAL (SELECT SUM(x.valorizado) AS valorizado, SUM(x.garantia) AS garantia FROM valorizacion x
                          WHERE x.id_contrato = c.id AND x.estado::text = 'APROBADA') v ON true
      LEFT JOIN LATERAL (SELECT SUM(d.monto - COALESCE((SELECT SUM(y.monto) FROM valorizacion_deductivo y JOIN valorizacion z ON z.id = y.id_valorizacion
                                                         WHERE y.id_deductivo = d.id AND z.estado::text = 'APROBADA'), 0)) AS monto
                           FROM deductivo_proveedor d WHERE d.id_documento_origen = o.id AND d.estado::text = 'PENDIENTE') p ON true
     WHERE g.id_rendicion = ${idRendicion}::int AND rp.porcentaje_deducible > 0
     ORDER BY 2, rp.id_contrato, rp.id`;
  const grupos = new Map<number, FilaDescuento[]>();
  for (const f of filas) grupos.set(f.id_contrato ?? 0, [...(grupos.get(f.id_contrato ?? 0) ?? []), f]);

  const suma = (lista: readonly FilaDescuento[]) => redondear2(lista.reduce((s, x) => s + descuentoDeFila(Number(x.monto), Number(x.porcentaje)), 0));
  const resultado: DescuentoContratistaDto[] = [];
  for (const [idContrato, suyas] of grupos) {
    const f = suyas[0];
    const vigentes = suyas.filter((x) => x.estado !== 'ANULADO');
    let cambio = 1;
    if (!esSoles(f.moneda_id, f.simbolo)) cambio = Number((await tcVigente(sql, claveMoneda(f.moneda_id, f.simbolo), hoyLima()))?.venta ?? 0);
    // Los ya registrados están en `pendientes`; los previstos (sin aprobar) se restan aquí.
    const saldo = (Number(f.por_valorizar) - Number(f.pendientes)) * cambio - suma(vigentes.filter((x) => x.estado === null));
    const porCubrir = vigentes.some((x) => x.estado !== 'APLICADO');
    resultado.push({
      id_contrato: idContrato || null,
      proveedor: f.proveedor ?? 'SIN CONTRATISTA',
      numero_orden: f.numero_orden,
      gastos: new Set(suyas.map((x) => x.id_gasto)).size,
      monto: suma(vigentes).toFixed(2),
      anulado: suma(suyas.filter((x) => x.estado === 'ANULADO')).toFixed(2),
      aviso: idContrato && porCubrir && cambio > 0 ? avisoDeSaldo({ liquidado: f.estado_contrato === 'LIQUIDADO', saldo, garantia: Number(f.garantia) }) : null,
    });
  }
  return resultado;
}
