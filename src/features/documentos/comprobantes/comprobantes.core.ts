/**
 * Acceso a datos común de los comprobantes (plan 20, F6). Son funciones libres, como `alta-contrato`: la recepción de compras, el ingreso
 * de almacén y la cuota de valorización las llaman dentro de su propia transacción sin importar el módulo HTTP de comprobantes.
 *
 * El comprobante se registra UNA sola vez (RN-18): las columnas `guia_remision`, `factura_numero` y `factura_fecha` de `almacen_documento`
 * y `factura_*` de `valorizacion` quedan como copia de lectura para las pantallas anteriores y las mantiene {@link espejarLegado}.
 */
import { ConflictException, NotFoundException } from '@nestjs/common';
import { AlmacenSql, I, IN, T, TN, sqlTag, type Tx } from '../../almacen/shared/almacen-sql.js';
import {
  anioDe,
  errorDeImporte,
  importeFirmado,
  llevaImporte,
  superaLaOrden,
  unirNumero,
  type TipoComprobante,
} from './comprobantes.reglas.js';

export interface DatosComprobante {
  idDocumentoOrigen: number;
  idAlmacenDocumento?: number | null;
  idValorizacion?: number | null;
  tipo: TipoComprobante;
  serie: string;
  numero: string;
  fechaEmision: string;
  importe?: number | null;
  observaciones?: string | null;
  registradoPor: string;
}

export interface OpcionesCrear {
  /** Si ya hay uno vigente igual en la MISMA orden, no se crea otro: se devuelve el existente (varias entregas con la misma factura). */
  reutilizarDeLaMismaOrden?: boolean;
  /** El importe es obligatorio en los tipos que lo llevan (el formulario de comprobantes); falso al copiar guías y facturas de la recepción. */
  exigirImporte?: boolean;
}

interface OrdenFila {
  id: number;
  id_anexo: number | null;
  estado: string;
  total: string | null;
}

/** Bloquea la orden y la devuelve; 404 si no existe y 409 si está anulada. */
async function bloquearOrden(sql: AlmacenSql, tx: Tx, idOrden: number): Promise<OrdenFila> {
  const q = sqlTag(sql);
  const [o] = await q.rows<OrdenFila>({ id: I, id_anexo: IN, estado: T, total: TN }, tx)`
    SELECT id, id_anexo, estado::text AS estado, total::text AS total FROM "documentosOrigen" WHERE id = ${idOrden}::int FOR UPDATE`;
  if (!o) throw new NotFoundException(`La orden ${idOrden} no existe`);
  if (o.estado === 'ANULADO') throw new ConflictException({ codigo: 'ORDEN_ANULADA', message: 'La orden está anulada: no admite comprobantes' });
  return o;
}

/** Busca un comprobante vigente con la misma clave (excepto `salvoId`). */
async function buscarDuplicado(
  sql: AlmacenSql,
  tx: Tx,
  d: { idProveedor: number | null; tipo: string; serie: string; numero: string },
  salvoId: number,
): Promise<{ id: number; id_documento_origen: number; numero_orden: string | null } | undefined> {
  const q = sqlTag(sql);
  const [dup] = await q.rows<{ id: number; id_documento_origen: number; numero_orden: string | null }>({ id: I, id_documento_origen: I, numero_orden: TN }, tx)`
    SELECT c.id, c.id_documento_origen, COALESCE(NULLIF(o.numero_documento, ''), NULLIF(o.numero_oc, ''))::text AS numero_orden
      FROM comprobante c JOIN "documentosOrigen" o ON o.id = c.id_documento_origen
     WHERE c.estado::text = 'VIGENTE' AND COALESCE(c.id_proveedor, 0) = ${d.idProveedor ?? 0}::int AND c.tipo::text = ${d.tipo}::text
       AND upper(c.serie) = upper(${d.serie}::text) AND upper(c.numero) = upper(${d.numero}::text) AND c.id <> ${salvoId}::int
     LIMIT 1`;
  return dup;
}

function errorDuplicado(tipo: string, serie: string, numero: string, enOrden: string | null): ConflictException {
  return new ConflictException({
    codigo: 'COMPROBANTE_DUPLICADO',
    message: `El comprobante ${unirNumero(serie, numero)} (${tipo}) ya está registrado${enOrden ? ` en la orden ${enOrden}` : ''}`,
  });
}

/** Importes con signo de los comprobantes vigentes de la orden (salvo `salvoId`). */
async function importesVigentes(sql: AlmacenSql, tx: Tx, idOrden: number, salvoId: number): Promise<number[]> {
  const q = sqlTag(sql);
  const filas = await q.rows<{ tipo: string; importe: string }>({ tipo: T, importe: T }, tx)`
    SELECT tipo::text AS tipo, importe::text AS importe FROM comprobante
     WHERE id_documento_origen = ${idOrden}::int AND estado::text = 'VIGENTE' AND importe IS NOT NULL AND id <> ${salvoId}::int`;
  return filas.map((f) => importeFirmado(f.tipo as TipoComprobante, Number(f.importe)));
}

/** Validaciones comunes de crear y editar. */
async function validar(sql: AlmacenSql, tx: Tx, orden: OrdenFila, d: DatosComprobante, salvoId: number, exigirImporte: boolean): Promise<void> {
  const errImporte = errorDeImporte(d.tipo, d.importe, exigirImporte);
  if (errImporte) throw new ConflictException({ codigo: 'IMPORTE_INVALIDO', message: errImporte });
  if (d.importe !== null && d.importe !== undefined && llevaImporte(d.tipo)) {
    const vigentes = await importesVigentes(sql, tx, orden.id, salvoId);
    if (superaLaOrden(orden.total === null ? null : Number(orden.total), vigentes, importeFirmado(d.tipo, d.importe))) {
      throw new ConflictException({
        codigo: 'COMPROBANTE_SUPERA_ORDEN',
        message: `Los comprobantes de la orden no pueden sumar más que su total (${orden.total})`,
      });
    }
  }
}

/** Crea un comprobante dentro de `tx`. Con `reutilizarDeLaMismaOrden`, un duplicado de la misma orden devuelve el existente. */
export async function crearComprobante(sql: AlmacenSql, tx: Tx, d: DatosComprobante, opciones: OpcionesCrear = {}): Promise<{ id: number; creado: boolean }> {
  const orden = await bloquearOrden(sql, tx, d.idDocumentoOrigen);
  const dup = await buscarDuplicado(sql, tx, { idProveedor: orden.id_anexo, tipo: d.tipo, serie: d.serie, numero: d.numero }, 0);
  if (dup) {
    if (opciones.reutilizarDeLaMismaOrden && dup.id_documento_origen === orden.id) return { id: dup.id, creado: false };
    throw errorDuplicado(d.tipo, d.serie, d.numero, dup.numero_orden);
  }
  await validar(sql, tx, orden, d, 0, opciones.exigirImporte ?? false);
  const q = sqlTag(sql);
  const importe = d.importe === null || d.importe === undefined ? '' : String(d.importe);
  const [fila] = await q.rows<{ id: number }>({ id: I }, tx)`
    INSERT INTO comprobante (id_documento_origen, id_almacen_documento, id_valorizacion, id_proveedor, tipo, serie, numero, fecha_emision, anio, importe, observaciones, registrado_por)
    VALUES (${orden.id}::int, NULLIF(${d.idAlmacenDocumento ?? 0}::int, 0), NULLIF(${d.idValorizacion ?? 0}::int, 0), NULLIF(${orden.id_anexo ?? 0}::int, 0),
            ${d.tipo}::text, ${d.serie.trim()}::text, ${d.numero.trim()}::text, ${d.fechaEmision}::date, ${anioDe(d.fechaEmision)}::int,
            NULLIF(${importe}::text, '')::numeric, NULLIF(${d.observaciones?.trim() ?? ''}::text, ''), ${d.registradoPor}::text)
    RETURNING id`;
  await espejarLegado(sql, tx, { idAlmacenDocumento: d.idAlmacenDocumento, idValorizacion: d.idValorizacion });
  return { id: fila.id, creado: true };
}

export interface CambiosComprobante {
  tipo: TipoComprobante;
  serie: string;
  numero: string;
  fechaEmision: string;
  importe: number | null;
  observaciones: string | null;
}

/** Corrige un comprobante vigente (dentro de `tx`): vuelve a validar el duplicado y el tope de la orden. */
export async function actualizarComprobante(sql: AlmacenSql, tx: Tx, id: number, c: CambiosComprobante): Promise<void> {
  const q = sqlTag(sql);
  const [actual] = await q.rows<{ id_documento_origen: number; id_almacen_documento: number | null; id_valorizacion: number | null; estado: string }>(
    { id_documento_origen: I, id_almacen_documento: IN, id_valorizacion: IN, estado: T },
    tx,
  )`SELECT id_documento_origen, id_almacen_documento, id_valorizacion, estado::text AS estado FROM comprobante WHERE id = ${id}::int FOR UPDATE`;
  if (!actual) throw new NotFoundException(`Comprobante ${id} no encontrado`);
  if (actual.estado !== 'VIGENTE') throw new ConflictException({ codigo: 'COMPROBANTE_ANULADO', message: 'El comprobante está anulado: no se puede editar' });
  const orden = await bloquearOrden(sql, tx, actual.id_documento_origen);
  const dup = await buscarDuplicado(sql, tx, { idProveedor: orden.id_anexo, tipo: c.tipo, serie: c.serie, numero: c.numero }, id);
  if (dup) throw errorDuplicado(c.tipo, c.serie, c.numero, dup.numero_orden);
  await validar(
    sql,
    tx,
    orden,
    { idDocumentoOrigen: orden.id, tipo: c.tipo, serie: c.serie, numero: c.numero, fechaEmision: c.fechaEmision, importe: c.importe, registradoPor: '' },
    id,
    false,
  );
  const importe = c.importe === null ? '' : String(c.importe);
  await q.run(tx)`
    UPDATE comprobante SET tipo = ${c.tipo}::text, serie = ${c.serie.trim()}::text, numero = ${c.numero.trim()}::text, fecha_emision = ${c.fechaEmision}::date,
           anio = ${anioDe(c.fechaEmision)}::int, importe = NULLIF(${importe}::text, '')::numeric, observaciones = NULLIF(${c.observaciones?.trim() ?? ''}::text, '')
     WHERE id = ${id}::int`;
  await espejarLegado(sql, tx, { idAlmacenDocumento: actual.id_almacen_documento, idValorizacion: actual.id_valorizacion });
}

/** Anula un comprobante (no se borra): queda el motivo y libera su número (RN-17). */
export async function anularComprobante(sql: AlmacenSql, tx: Tx, id: number, motivo: string, quien: string): Promise<void> {
  const q = sqlTag(sql);
  const [actual] = await q.rows<{ id_almacen_documento: number | null; id_valorizacion: number | null; estado: string }>(
    { id_almacen_documento: IN, id_valorizacion: IN, estado: T },
    tx,
  )`SELECT id_almacen_documento, id_valorizacion, estado::text AS estado FROM comprobante WHERE id = ${id}::int FOR UPDATE`;
  if (!actual) throw new NotFoundException(`Comprobante ${id} no encontrado`);
  if (actual.estado === 'ANULADO') throw new ConflictException({ codigo: 'COMPROBANTE_ANULADO', message: 'El comprobante ya está anulado' });
  await q.run(tx)`
    UPDATE comprobante SET estado = 'ANULADO', motivo_anulacion = ${motivo.trim()}::text, anulado_por = ${quien}::text, anulado_en = now() WHERE id = ${id}::int`;
  await espejarLegado(sql, tx, { idAlmacenDocumento: actual.id_almacen_documento, idValorizacion: actual.id_valorizacion });
}

/**
 * Deja en las columnas anteriores (guía y factura del ingreso, factura de la cuota) lo que dice el último comprobante vigente, o NULL si ya
 * no hay ninguno: las pantallas que todavía las leen siguen mostrando lo mismo que el registro único.
 */
export async function espejarLegado(sql: AlmacenSql, tx: Tx, vinculo: { idAlmacenDocumento?: number | null; idValorizacion?: number | null }): Promise<void> {
  const q = sqlTag(sql);
  if (vinculo.idAlmacenDocumento) {
    // Lo vinculado a este ingreso manda. Si no hay nada vinculado se conserva el texto anterior mientras siga respaldado por un comprobante
    // vigente de la misma orden (una factura o guía reutilizada en otra entrega); si ya no lo respalda ninguno, queda en NULL.
    await q.run(tx)`
      UPDATE almacen_documento d SET
        guia_remision = COALESCE(
          (SELECT left(CASE WHEN c.serie = '' THEN c.numero ELSE c.serie || '-' || c.numero END, 30) FROM comprobante c
            WHERE c.id_almacen_documento = d.id AND c.estado::text = 'VIGENTE' AND c.tipo::text = 'GUIA_REMISION' ORDER BY c.id DESC LIMIT 1),
          (SELECT d.guia_remision WHERE EXISTS (SELECT 1 FROM comprobante c WHERE c.id_documento_origen = d.id_orden_compra AND c.estado::text = 'VIGENTE'
              AND c.tipo::text = 'GUIA_REMISION' AND upper(left(CASE WHEN c.serie = '' THEN c.numero ELSE c.serie || '-' || c.numero END, 30)) = upper(d.guia_remision)))),
        factura_numero = COALESCE(
          (SELECT left(CASE WHEN c.serie = '' THEN c.numero ELSE c.serie || '-' || c.numero END, 30) FROM comprobante c
            WHERE c.id_almacen_documento = d.id AND c.estado::text = 'VIGENTE' AND c.tipo::text = 'FACTURA' ORDER BY c.id DESC LIMIT 1),
          (SELECT d.factura_numero WHERE EXISTS (SELECT 1 FROM comprobante c WHERE c.id_documento_origen = d.id_orden_compra AND c.estado::text = 'VIGENTE'
              AND c.tipo::text = 'FACTURA' AND upper(left(CASE WHEN c.serie = '' THEN c.numero ELSE c.serie || '-' || c.numero END, 30)) = upper(d.factura_numero))))
       WHERE d.id = ${vinculo.idAlmacenDocumento}::int`;
    await q.run(tx)`
      UPDATE almacen_documento d SET
        factura_fecha = CASE WHEN d.factura_numero IS NULL THEN NULL ELSE COALESCE(
          (SELECT c.fecha_emision FROM comprobante c WHERE c.id_almacen_documento = d.id AND c.estado::text = 'VIGENTE' AND c.tipo::text = 'FACTURA' ORDER BY c.id DESC LIMIT 1),
          d.factura_fecha) END
       WHERE d.id = ${vinculo.idAlmacenDocumento}::int`;
  }
  if (vinculo.idValorizacion) {
    await q.run(tx)`
      UPDATE valorizacion v SET
        factura_numero = (SELECT left(CASE WHEN c.serie = '' THEN c.numero ELSE c.serie || '-' || c.numero END, 30) FROM comprobante c
                           WHERE c.id_valorizacion = v.id AND c.estado::text = 'VIGENTE' AND c.tipo::text = 'FACTURA' ORDER BY c.id DESC LIMIT 1),
        factura_fecha = (SELECT c.fecha_emision FROM comprobante c
                          WHERE c.id_valorizacion = v.id AND c.estado::text = 'VIGENTE' AND c.tipo::text = 'FACTURA' ORDER BY c.id DESC LIMIT 1)
       WHERE v.id = ${vinculo.idValorizacion}::int`;
  }
}

/** Existe un comprobante vigente de la clave dada en esa orden (para no repetir lo que ya está). */
export async function ultimoDeIngreso(sql: AlmacenSql, tx: Tx, idAlmacenDocumento: number, tipo: TipoComprobante): Promise<number | null> {
  const q = sqlTag(sql);
  const [c] = await q.rows<{ id: number }>({ id: I }, tx)`
    SELECT id FROM comprobante WHERE id_almacen_documento = ${idAlmacenDocumento}::int AND tipo::text = ${tipo}::text AND estado::text = 'VIGENTE' ORDER BY id DESC LIMIT 1`;
  return c?.id ?? null;
}

export async function ultimoDeCuota(sql: AlmacenSql, tx: Tx, idValorizacion: number, tipo: TipoComprobante): Promise<number | null> {
  const q = sqlTag(sql);
  const [c] = await q.rows<{ id: number }>({ id: I }, tx)`
    SELECT id FROM comprobante WHERE id_valorizacion = ${idValorizacion}::int AND tipo::text = ${tipo}::text AND estado::text = 'VIGENTE' ORDER BY id DESC LIMIT 1`;
  return c?.id ?? null;
}
