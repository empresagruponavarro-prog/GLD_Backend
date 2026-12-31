import { BadRequestException, ConflictException } from '@nestjs/common';
import { AlmacenSql, B, I, IN, T, TN, sqlTag, type Tx } from '../../almacen/shared/almacen-sql.js';
import { csv } from '../../almacen/shared/oc-saldos.js';
import { contratoDeFila, descuentoDeFila } from '../../caja-chica/reparto.js';
import { hoyLima } from '../../operaciones-obra/shared/obra-shared.js';
import { claveMoneda, tcVigente } from '../../tesoreria/shared/tipo-cambio.js';
import { esSoles } from '../../tesoreria/shared/tributos.js';
import { contratistasDePaquetes } from './contratistas-de-paquete.js';
import { redondear2 } from './cuota.js';
import type { OrigenDeductivo } from './datos.js';

/**
 * Descuentos al contratista que nacen de un gasto de caja chica o de una orden (plan 23, RN-13 a RN-22). Funciones libres que corren en la transacción de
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

/** Tipo de cambio de venta de hoy, o `null` si es en soles. 409 si no hay. */
async function cambioDeHoy(sql: AlmacenSql, tx: Tx, monedaId: string | null, simbolo: string | null, de: string): Promise<number | null> {
  if (esSoles(monedaId, simbolo)) return null;
  const moneda = claveMoneda(monedaId, simbolo);
  const vigente = await tcVigente(sql, moneda, hoyLima(), tx);
  if (!vigente) {
    throw new ConflictException({
      codigo: 'SIN_TIPO_CAMBIO',
      message: `${de} está en ${moneda} y no hay tipo de cambio: regístrelo en Tesorería y vuelva a intentarlo.`,
    });
  }
  return Number(vigente.venta);
}

/** Dónde están aplicados los descuentos vigentes de un origen, aunque sea en un borrador; vacío = se pueden cambiar o anular. */
async function usosEnValorizaciones(sql: AlmacenSql, tx: Tx, origen: { rendicion?: number; orden?: number }): Promise<string> {
  const usos = await sqlTag(sql).rows<{ orden: string | null; valorizacion: string }>({ orden: TN, valorizacion: T }, tx)`
    SELECT DISTINCT COALESCE(o.numero_documento, o.numero_oc)::text AS orden,
           COALESCE(v.numero_documento::text, 'la valorización ' || v.numero::text || ' en borrador')::text AS valorizacion
      FROM deductivo_proveedor d
      JOIN valorizacion_deductivo a ON a.id_deductivo = d.id
      JOIN valorizacion v ON v.id = a.id_valorizacion
      JOIN "documentosOrigen" o ON o.id = d.id_documento_origen
     WHERE (d.id_caja_rendicion = ${origen.rendicion ?? 0}::int OR d.id_orden_gasto = ${origen.orden ?? 0}::int) AND d.estado::text <> 'ANULADO'`;
  return usos.map((u) => `${u.valorizacion} (${u.orden ?? 'orden'})`).join(', ');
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
  const cambios = new Map<number, number | null>();
  for (const f of filas) {
    const c = contratos.get(f.id_contrato!)!;
    const porcentaje = Number(f.porcentaje);
    const soles = descuentoDeFila(Number(f.monto), porcentaje);
    if (!cambios.has(c.id)) cambios.set(c.id, await cambioDeHoy(sql, tx, c.moneda_id, c.simbolo, 'El contrato del contratista'));
    const tc = cambios.get(c.id) ?? null;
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
  const usos = await usosEnValorizaciones(sql, tx, { rendicion: idRendicion });
  if (usos) {
    throw new ConflictException({
      codigo: 'DEDUCTIVO_APLICADO',
      message:
        `La rendición tiene descuentos que ya están en ${usos}. ` +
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
}

interface SaldoContrato {
  liquidado: boolean;
  /** Lo que falta pagarle por valorizar menos los descuentos pendientes, en soles; `null` = sin tipo de cambio. */
  saldo: number | null;
  garantia: number;
}

async function saldosDeContratos(sql: AlmacenSql, ids: readonly number[]): Promise<Map<number, SaldoContrato>> {
  if (ids.length === 0) return new Map();
  const filas = await sqlTag(sql).rows<{ id: number; estado: string; por_valorizar: string; garantia: string; pendientes: string; moneda_id: string | null; simbolo: string | null }>({
    id: I, estado: T, por_valorizar: T, garantia: T, pendientes: T, moneda_id: TN, simbolo: TN,
  })`
    SELECT c.id, c.estado::text AS estado, ((COALESCE(o.total, 0) - COALESCE(v.valorizado, 0)) * (100 - COALESCE(c.adelanto_porcentaje, 0)) / 100)::text AS por_valorizar,
           COALESCE(v.garantia, 0)::text AS garantia, COALESCE(p.monto, 0)::text AS pendientes, o.moneda_id::text AS moneda_id, o.moneda_simbolo::text AS simbolo
      FROM contrato_valorizacion c
      JOIN "documentosOrigen" o ON o.id = c.id_documento_origen
      LEFT JOIN LATERAL (SELECT SUM(x.valorizado) AS valorizado, SUM(x.garantia) AS garantia FROM valorizacion x
                          WHERE x.id_contrato = c.id AND x.estado::text = 'APROBADA') v ON true
      LEFT JOIN LATERAL (SELECT SUM(d.monto - COALESCE((SELECT SUM(y.monto) FROM valorizacion_deductivo y JOIN valorizacion z ON z.id = y.id_valorizacion
                                                         WHERE y.id_deductivo = d.id AND z.estado::text = 'APROBADA'), 0)) AS monto
                           FROM deductivo_proveedor d WHERE d.id_documento_origen = o.id AND d.estado::text = 'PENDIENTE') p ON true
     WHERE c.id = ANY(string_to_array(${csv([...ids])}::text, ',')::int[])`;
  const saldos = new Map<number, SaldoContrato>();
  for (const f of filas) {
    const cambio = esSoles(f.moneda_id, f.simbolo) ? 1 : Number((await tcVigente(sql, claveMoneda(f.moneda_id, f.simbolo), hoyLima()))?.venta ?? 0);
    saldos.set(f.id, {
      liquidado: f.estado === 'LIQUIDADO',
      saldo: cambio > 0 ? (Number(f.por_valorizar) - Number(f.pendientes)) * cambio : null,
      garantia: Number(f.garantia),
    });
  }
  return saldos;
}

export async function descuentosPorContratista(sql: AlmacenSql, idRendicion: number): Promise<DescuentoContratistaDto[]> {
  const filas = await sqlTag(sql).rows<FilaDescuento>({
    id_contrato: IN, proveedor: TN, numero_orden: TN, id_gasto: I, monto: T, porcentaje: T, estado: TN,
  })`
    SELECT rp.id_contrato, COALESCE(NULLIF(a."Anexo", ''), a."NombreComercial")::text AS proveedor, COALESCE(o.numero_documento, o.numero_oc)::text AS numero_orden,
           rp.id_gasto, rp.monto::text AS monto, rp.porcentaje_deducible::text AS porcentaje, dd.estado::text AS estado
      FROM caja_gasto_reparto rp
      JOIN caja_gasto g ON g.id = rp.id_gasto
      LEFT JOIN contrato_valorizacion c ON c.id = rp.id_contrato
      LEFT JOIN "documentosOrigen" o ON o.id = c.id_documento_origen
      LEFT JOIN anexos a ON a.id = o.id_anexo
      LEFT JOIN LATERAL (SELECT d.estado FROM deductivo_proveedor d WHERE d.id_caja_gasto_reparto = rp.id ORDER BY d.id DESC LIMIT 1) dd ON true
     WHERE g.id_rendicion = ${idRendicion}::int AND rp.porcentaje_deducible > 0
     ORDER BY 2, rp.id_contrato, rp.id`;
  const grupos = new Map<number, FilaDescuento[]>();
  for (const f of filas) grupos.set(f.id_contrato ?? 0, [...(grupos.get(f.id_contrato ?? 0) ?? []), f]);

  const saldos = await saldosDeContratos(sql, [...grupos.keys()].filter((id) => id > 0));

  const suma = (lista: readonly FilaDescuento[]) => redondear2(lista.reduce((s, x) => s + descuentoDeFila(Number(x.monto), Number(x.porcentaje)), 0));
  const resultado: DescuentoContratistaDto[] = [];
  for (const [idContrato, suyas] of grupos) {
    const f = suyas[0];
    const vigentes = suyas.filter((x) => x.estado !== 'ANULADO');
    // Los ya registrados están restados del saldo; los previstos (sin aprobar) se restan aquí.
    const c = saldos.get(idContrato);
    const previstos = suma(vigentes.filter((x) => x.estado === null));
    const porCubrir = vigentes.some((x) => x.estado !== 'APLICADO');
    resultado.push({
      id_contrato: idContrato || null,
      proveedor: f.proveedor ?? 'SIN CONTRATISTA',
      numero_orden: f.numero_orden,
      gastos: new Set(suyas.map((x) => x.id_gasto)).size,
      monto: suma(vigentes).toFixed(2),
      anulado: suma(suyas.filter((x) => x.estado === 'ANULADO')).toFixed(2),
      aviso: c && c.saldo !== null && porCubrir ? avisoDeSaldo({ ...c, saldo: c.saldo - previstos }) : null,
    });
  }
  return resultado;
}

// ───────────────────────────────────────────────────────────── órdenes de compra y de servicio (F3)

/** RN-13 y RN-14: a qué contrato se descuenta una orden deducible. 409 o 400 si no se puede. */
export async function contratoParaOrden(
  sql: AlmacenSql,
  tx: Tx,
  orden: { id_ppto_paquete: number | null; id_anexo: number | null; id_contrato: number | null },
): Promise<number> {
  const lista = orden.id_ppto_paquete === null ? [] : ((await contratistasDePaquetes(sql, [orden.id_ppto_paquete], tx)).get(orden.id_ppto_paquete) ?? []);
  const r = contratoDeFila({ porcentaje_deducible: 1, id_contrato: orden.id_contrato }, lista);
  if ('codigo' in r) {
    if (r.codigo === 'CONTRATISTA_REQUERIDO') throw new BadRequestException(r);
    throw new ConflictException(r);
  }
  const contratista = lista.find((c) => c.id_contrato === r.id_contrato);
  if (contratista && contratista.id_proveedor === orden.id_anexo) {
    throw new ConflictException({
      codigo: 'CONTRATISTA_ES_PROVEEDOR',
      message: `La orden es para ${contratista.nombre}, el mismo contratista del paquete: sería pagarle y descontarle lo mismo.`,
    });
  }
  return r.id_contrato!;
}

interface OrdenGasto {
  numero: string;
  estado: string;
  fecha: string;
  descripcion: string | null;
  obra: string | null;
  id_paquete: number | null;
  paquete: string | null;
  monto: string;
  total: string;
  moneda_id: string | null;
  simbolo: string | null;
  porcentaje: string;
  id_contrato: number | null;
}

/** La orden como la ve su descuento; léala antes y después de editar para saber si hay que rehacerlo. */
export async function leerOrdenGasto(sql: AlmacenSql, tx: Tx, idOrden: number): Promise<OrdenGasto> {
  const [o] = await sqlTag(sql).rows<OrdenGasto>(
    {
      numero: T, estado: T, fecha: T, descripcion: TN, obra: TN, id_paquete: IN, paquete: TN, monto: T, total: T, moneda_id: TN, simbolo: TN, porcentaje: T,
      id_contrato: IN,
    },
    tx,
  )`
    SELECT COALESCE(NULLIF(o.numero_documento, ''), NULLIF(o.numero_oc, ''), 'orden ' || o.id::text)::text AS numero, o.estado::text AS estado,
           COALESCE(o.fecha_emision, o.fecha_creacion, now())::date::text AS fecha,
           COALESCE(NULLIF(trim(o.comentarios), ''), (SELECT string_agg(p.descripcion, ', ' ORDER BY l.id) FROM "ordenCompraDetalle" l JOIN producto p ON p.id = l.id_producto
                                                       WHERE l.id_orden_compra = o.id))::text AS descripcion,
           c.centro_costo::text AS obra, o.id_ppto_paquete AS id_paquete, p.nombre::text AS paquete, round(COALESCE(o.monto, 0), 2)::text AS monto,
           round(COALESCE(o.total, 0), 2)::text AS total, o.moneda_id::text AS moneda_id, o.moneda_simbolo::text AS simbolo,
           COALESCE(o.porcentaje_deducible, 0)::text AS porcentaje, o.id_contrato_deducible AS id_contrato
      FROM "documentosOrigen" o LEFT JOIN "CentroCostos" c ON c.id = o.id_centro_costo LEFT JOIN ppto_paquete p ON p.id = o.id_ppto_paquete
     WHERE o.id = ${idOrden}::int`;
  return o;
}

/**
 * RN-17 y RN-22: deja el descuento de la orden como pide su % (lo crea, lo rehace o lo anula). `antes` = `leerOrdenGasto` previo a la
 * edición (`null` al crearla): si nada de lo que se descuenta cambió, no toca nada. Un descuento anulado desde Valorizaciones solo vuelve si
 * se cambia el % o el contratista. 409 `DEDUCTIVO_APLICADO` si ya está en una valorización, aunque sea un borrador.
 */
export async function sincronizarDeductivoDeOrden(sql: AlmacenSql, tx: Tx, idOrden: number, quien: string, antes: OrdenGasto | null): Promise<void> {
  const o = await leerOrdenGasto(sql, tx, idOrden);
  const igual = (campos: readonly (keyof OrdenGasto)[]) => antes !== null && campos.every((c) => String(antes[c] ?? '') === String(o[c] ?? ''));
  const mismoPedido = igual(['id_contrato']) && Number(antes?.porcentaje) === Number(o.porcentaje);
  if (mismoPedido && igual(['monto', 'total', 'moneda_id', 'simbolo', 'id_paquete'])) return;

  const q = sqlTag(sql);
  const vigente = async () =>
    (await q.rows<{ id: number; id_contrato: number | null }>({ id: I, id_contrato: IN }, tx)`
      SELECT d.id, c.id AS id_contrato FROM deductivo_proveedor d LEFT JOIN contrato_valorizacion c ON c.id_documento_origen = d.id_documento_origen
       WHERE d.id_orden_gasto = ${idOrden}::int AND d.estado::text <> 'ANULADO'`)[0];
  const porcentaje = Number(o.porcentaje);
  const descuenta = o.estado === 'REGISTRADO' && porcentaje > 0 && o.id_contrato !== null;
  const previo = await vigente();
  if (!previo && (!descuenta || (mismoPedido && antes !== null))) return;

  const contratos = await bloquear(sql, tx, [previo?.id_contrato, descuenta ? o.id_contrato : null].flatMap((id) => (id ? [id] : [])));
  const actual = previo ? await vigente() : undefined;
  if (actual) {
    const usos = await usosEnValorizaciones(sql, tx, { orden: idOrden });
    if (usos) {
      throw new ConflictException({
        codigo: 'DEDUCTIVO_APLICADO',
        message: `Lo que se descuenta de ${o.numero} ya está en ${usos}. Anule esa valorización, o quite el descuento de su borrador, y vuelva a intentarlo.`,
      });
    }
  }
  const anular = (motivo: string) =>
    q.run(tx)`UPDATE deductivo_proveedor SET estado = 'ANULADO', motivo_anulacion = ${motivo}::text WHERE id_orden_gasto = ${idOrden}::int AND estado::text <> 'ANULADO'`;
  if (!descuenta) return void (await anular(`Se quitó el descuento de ${o.numero}`));

  const c = contratos.get(o.id_contrato!);
  if (!c) throw new ConflictException({ codigo: 'PAQUETE_SIN_CONTRATISTA', message: 'El contrato del contratista ya no existe: elija de nuevo.' });
  const [tcOrden, tcContrato] = [
    await cambioDeHoy(sql, tx, o.moneda_id, o.simbolo, 'La orden'),
    await cambioDeHoy(sql, tx, c.moneda_id, c.simbolo, 'El contrato del contratista'),
  ];
  const importe = redondear2(Number(o.total) * (tcOrden ?? 1));
  const soles = descuentoDeFila(importe, porcentaje);
  const mismaMoneda = tcOrden !== null && tcContrato !== null && claveMoneda(o.moneda_id, o.simbolo) === claveMoneda(c.moneda_id, c.simbolo);
  const monto = mismaMoneda ? descuentoDeFila(Number(o.total), porcentaje) : redondear2(soles / (tcContrato ?? 1));
  if (monto <= 0) return void (await anular(`${o.numero} quedó sin importe que descontar`));
  // Gerencia suma la orden sin IGV y al cambio de su fecha: se resta por lo mismo (RN-28).
  const tcBase = tcOrden === null ? 1 : Number((await tcVigente(sql, claveMoneda(o.moneda_id, o.simbolo), o.fecha, tx))?.venta ?? tcOrden);
  const base = redondear2((Number(o.monto) * tcBase * porcentaje) / 100);
  const descripcion = o.descripcion ?? 'SIN DETALLE';
  const detalle: OrigenDeductivo = {
    rendicion: null, orden: o.numero, fecha: o.fecha, comprobante: null, descripcion, obra: o.obra, paquete: o.paquete, importe: importe.toFixed(2), porcentaje,
    descontado: soles.toFixed(2), tipo_cambio: tcContrato,
  };
  const texto = `${o.numero} · ${descripcion}`.slice(0, 300);
  const hoy = hoyLima();
  if (actual) {
    await q.run(tx)`
      UPDATE deductivo_proveedor SET id_documento_origen = ${c.id_doc}::int, fecha = ${hoy}::date, descripcion = ${texto}::text, monto = ${String(monto)}::numeric,
             monto_base = ${String(base)}::numeric, origen_detalle = ${JSON.stringify(detalle)}::text::json
       WHERE id = ${actual.id}::int`;
    return;
  }
  await q.run(tx)`
    INSERT INTO deductivo_proveedor (id_documento_origen, motivo, fecha, descripcion, monto, estado, registrado_por, id_orden_gasto, monto_base, origen_detalle)
    VALUES (${c.id_doc}::int, 'COMPRA', ${hoy}::date, ${texto}::text, ${String(monto)}::numeric, 'PENDIENTE', ${quien}::text, ${idOrden}::int, ${String(base)}::numeric,
            ${JSON.stringify(detalle)}::text::json)`;
}

/** RN-21: al anular o eliminar la orden se anula su descuento; 409 si ya está en una valorización. */
export async function anularDeductivoDeOrden(sql: AlmacenSql, tx: Tx, idOrden: number, accion: 'anuló' | 'eliminó'): Promise<void> {
  const q = sqlTag(sql);
  const [d] = await q.rows<{ id_contrato: number | null; numero: string | null }>({ id_contrato: IN, numero: TN }, tx)`
    SELECT c.id AS id_contrato, (d.origen_detalle->>'orden')::text AS numero
      FROM deductivo_proveedor d LEFT JOIN contrato_valorizacion c ON c.id_documento_origen = d.id_documento_origen
     WHERE d.id_orden_gasto = ${idOrden}::int AND d.estado::text <> 'ANULADO'`;
  if (!d) return;
  if (d.id_contrato !== null) await bloquear(sql, tx, [d.id_contrato]);
  const usos = await usosEnValorizaciones(sql, tx, { orden: idOrden });
  if (usos) {
    throw new ConflictException({
      codigo: 'DEDUCTIVO_APLICADO',
      message: `Lo que se descuenta de ${d.numero ?? 'la orden'} ya está en ${usos}. Anule esa valorización, o quite el descuento de su borrador, y vuelva a intentarlo.`,
    });
  }
  await q.run(tx)`
    UPDATE deductivo_proveedor SET estado = 'ANULADO', motivo_anulacion = ${`Se ${accion} ${d.numero ?? 'la orden'}`}::text
     WHERE id_orden_gasto = ${idOrden}::int AND estado::text <> 'ANULADO'`;
}

/** Lo que se le descuenta al contratista por una orden (el último descuento, aunque esté anulado). */
export interface DescuentoOrdenDto {
  id_deductivo: number;
  id_contrato: number | null;
  proveedor: string;
  numero_orden: string | null;
  /** En soles. */
  monto: string;
  estado: string;
  motivo_anulacion: string | null;
  /** Ya está en una valorización, aunque sea un borrador: no se puede cambiar. */
  aplicado: boolean;
  /** RN-19: el contratista no tiene saldo suficiente del que descontar. */
  aviso: string | null;
}

export async function descuentoDeOrden(sql: AlmacenSql, idOrden: number): Promise<DescuentoOrdenDto | null> {
  const [d] = await sqlTag(sql).rows<Omit<DescuentoOrdenDto, 'aviso'>>({
    id_deductivo: I, id_contrato: IN, proveedor: T, numero_orden: TN, monto: T, estado: T, motivo_anulacion: TN, aplicado: B,
  })`
    SELECT d.id AS id_deductivo, c.id AS id_contrato, COALESCE(NULLIF(a."Anexo", ''), a."NombreComercial", 'SIN CONTRATISTA')::text AS proveedor,
           COALESCE(o.numero_documento, o.numero_oc)::text AS numero_orden, (d.origen_detalle->>'descontado')::text AS monto, d.estado::text AS estado, d.motivo_anulacion,
           EXISTS (SELECT 1 FROM valorizacion_deductivo x WHERE x.id_deductivo = d.id) AS aplicado
      FROM deductivo_proveedor d
      JOIN "documentosOrigen" o ON o.id = d.id_documento_origen
      LEFT JOIN contrato_valorizacion c ON c.id_documento_origen = o.id
      LEFT JOIN anexos a ON a.id = o.id_anexo
     WHERE d.id_orden_gasto = ${idOrden}::int ORDER BY d.id DESC LIMIT 1`;
  if (!d) return null;
  const c = d.estado === 'PENDIENTE' && d.id_contrato ? (await saldosDeContratos(sql, [d.id_contrato])).get(d.id_contrato) : undefined;
  return { ...d, aviso: c && c.saldo !== null ? avisoDeSaldo({ ...c, saldo: c.saldo }) : null };
}

/** RN-16: por producto, las órdenes de esa obra que ya se le descuentan al contratista (para avisar al descontar una PECOSA). */
export async function ordenesYaDescontadas(sql: AlmacenSql, idCentroCosto: number, idProveedor: number | null): Promise<Map<number, string>> {
  if (idProveedor === null) return new Map();
  const filas = await sqlTag(sql).rows<{ id: number; ordenes: string }>({ id: I, ordenes: T })`
    SELECT l.id_producto AS id, string_agg(DISTINCT COALESCE(g.numero_documento, g.numero_oc), ', ')::text AS ordenes
      FROM deductivo_proveedor d
      JOIN "documentosOrigen" g ON g.id = d.id_orden_gasto
      JOIN "ordenCompraDetalle" l ON l.id_orden_compra = g.id AND l.id_producto IS NOT NULL
      JOIN "documentosOrigen" o ON o.id = d.id_documento_origen
     WHERE d.estado::text <> 'ANULADO' AND g.id_centro_costo = ${idCentroCosto}::int AND o.id_anexo = ${idProveedor}::int
     GROUP BY l.id_producto`;
  return new Map(filas.map((f) => [f.id, f.ordenes]));
}
