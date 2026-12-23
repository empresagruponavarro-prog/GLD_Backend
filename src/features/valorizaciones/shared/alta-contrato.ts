import { ConflictException } from '@nestjs/common';
import { AlmacenSql, I, IN, T, TN, sqlTag, type Tx } from '../../almacen/shared/almacen-sql.js';
import { hoyLima } from '../../operaciones-obra/shared/obra-shared.js';
import { contratoDeDocumento, leerDocumento } from './datos.js';
import { altaAutomatica as modoAutomatico } from './modo-alta.js';
import { resolverCondiciones, type CondicionTipoServicio } from './resolver-condiciones.js';

/**
 * Alta de un contrato de valorización para una orden de servicio (plan 12, D-3). Es una función libre —no un servicio de Nest— para que
 * `presupuestos` y `documentos` la usen sin importar el módulo de valorizaciones (evita ciclos). **Nunca lanza por reglas de negocio:**
 * devuelve el `motivo` por el que no se pudo; quien la llama a mano lo convierte en un error y la automática lo ignora.
 */

export interface ResultadoAlta {
  id: number | null;
  creado: boolean;
  motivo: string | null;
}

/** Condiciones con las que nace un contrato: las de la cotización ganadora y las del tipo de servicio (`resolver-condiciones.ts`). */
export interface CondicionesPropuestas extends CondicionTipoServicio {
  alcances: string | null;
}

/**
 * Plan 15 (RN-05): la cotización ganadora campo por campo y, donde no dice nada, el tipo de servicio de la categoría del paquete de la orden
 * (el suyo o el de su FUR); en una orden sin paquete, el de la categoría de la línea de mayor monto. Siempre con las generales de respaldo.
 */
export async function condicionesPorDefecto(sql: AlmacenSql, idDocumento: number, idCotizacion: number | null, tx?: Tx): Promise<CondicionesPropuestas> {
  const q = sqlTag(sql);
  const [o] = await q.rows<{ id_paquete: number | null; cat_paquete: number | null; cat_linea: number | null }>(
    { id_paquete: IN, cat_paquete: IN, cat_linea: IN },
    tx,
  )`
    SELECT pq.id AS id_paquete, pq.id_categoria AS cat_paquete,
           (SELECT p.id_categoria FROM "ordenCompraDetalle" od JOIN producto p ON p.id = od.id_producto
             WHERE od.id_orden_compra = d.id ORDER BY od.monto DESC NULLS LAST, od.id LIMIT 1) AS cat_linea
      FROM "documentosOrigen" d
      LEFT JOIN requerimiento r ON r.id = d.id_requerimiento
      LEFT JOIN ppto_paquete pq ON pq.id = COALESCE(d.id_ppto_paquete, r.id_ppto_paquete)
     WHERE d.id = ${idDocumento}::int`;
  const filas = await q.rows<Record<string, string | number | null>>(
    { id_categoria: IN, adelanto: T, garantia: T, numero: I, meses: I, fuera: T, generales: TN, comerciales: TN },
    tx,
  )`
    SELECT cs.id_categoria, cs.adelanto_porcentaje::text AS adelanto, cs.garantia_porcentaje::text AS garantia, cs.numero_valorizaciones AS numero,
           cs.meses_garantia AS meses, cs.descuento_fuera_lima::text AS fuera, cs.condiciones_generales AS generales, cs.condiciones_comerciales AS comerciales
      FROM condicion_servicio cs
     WHERE cs.estado AND (cs.id_categoria IS NULL OR cs.id_categoria IN (${o?.cat_paquete ?? 0}::int, ${o?.cat_linea ?? 0}::int))
     ORDER BY cs.id`;
  const filaDe = (idCategoria: number | null | undefined): CondicionTipoServicio | null => {
    if (idCategoria === undefined) return null;
    const f = filas.find((x) => x['id_categoria'] === idCategoria);
    return f
      ? {
          adelantoPorcentaje: Number(f['adelanto']),
          garantiaPorcentaje: Number(f['garantia']),
          numeroValorizaciones: f['numero'] as number,
          mesesGarantia: f['meses'] as number,
          descuentoFueraLima: Number(f['fuera']),
          condicionesGenerales: f['generales'] as string | null,
          condicionesComerciales: f['comerciales'] as string | null,
        }
      : null;
  };
  const [cot] =
    idCotizacion === null
      ? []
      : await q.rows<{ adelanto: string | null; garantia: string | null; numero: number | null; meses: number | null }>(
          { adelanto: TN, garantia: TN, numero: IN, meses: IN },
          tx,
        )`
          SELECT adelanto_porcentaje::text AS adelanto, garantia_porcentaje::text AS garantia, numero_valorizaciones AS numero, meses_garantia AS meses
            FROM cotizacion WHERE id = ${idCotizacion}::int`;
  const numero = (v: string | null): number | null => (v === null ? null : Number(v));
  const resuelta = resolverCondiciones(
    cot
      ? { adelantoPorcentaje: numero(cot.adelanto), garantiaPorcentaje: numero(cot.garantia), numeroValorizaciones: cot.numero, mesesGarantia: cot.meses }
      : null,
    {
      tienePaquete: o?.id_paquete != null,
      // Una categoría sin dato no debe caer en la fila general (que tiene `id_categoria` nulo): para eso está `generales`.
      porPaquete: filaDe(o?.cat_paquete ?? undefined),
      porLinea: filaDe(o?.cat_linea ?? undefined),
      generales: filaDe(null),
    },
  );
  return { ...resuelta, alcances: null };
}

/** Descripción del deductivo que se carga solo a los contratos de obras fuera de Lima Metropolitana. */
export const DESCUENTO_FUERA_LIMA = 'DESCUENTO FIJO POR INSTALACIÓN FUERA DE LIMA METROPOLITANA';

/**
 * ¿La obra está fuera de Lima Metropolitana? Lima Metropolitana es la provincia de Lima (ubigeo 1501). Sin distrito en la ficha de la obra
 * no se sabe: no se descuenta nada.
 */
export async function obraFueraDeLima(sql: AlmacenSql, idCentroCosto: number | null, tx?: Tx): Promise<boolean> {
  if (idCentroCosto === null) return false;
  const q = sqlTag(sql);
  const [r] = await q.rows<{ id: string | null }>({ id: TN }, tx)`
    SELECT d.id_provincia::text AS id FROM obra_datos_generales og JOIN distrito d ON d.id = og.id_distrito WHERE og.id_centro_costo = ${idCentroCosto}::int`;
  return r?.id != null && r.id !== '1501';
}

/** Supervisor por defecto: el residente, si no el coordinador y si no el jefe de proyecto de la obra. */
async function supervisorPorDefecto(sql: AlmacenSql, idCentroCosto: number | null, tx?: Tx): Promise<number | null> {
  if (idCentroCosto === null) return null;
  const q = sqlTag(sql);
  const [r] = await q.rows<{ id: number | null }>({ id: IN }, tx)`
    SELECT COALESCE(id_residente, id_coordinador, id_jefe_proyecto) AS id FROM obra_datos_generales WHERE id_centro_costo = ${idCentroCosto}::int`;
  return r?.id ?? null;
}

/** Condiciones que se imponen al contrato en lugar de las del tipo de servicio (plan 20: la OS adicional de pago simple). */
export interface CondicionesFijas {
  adelantoPorcentaje: number;
  garantiaPorcentaje: number;
  numeroValorizaciones: number;
  mesesGarantia: number;
}

export async function altaContrato(sql: AlmacenSql, tx: Tx, idDocumento: number, quien: string, fijas?: CondicionesFijas): Promise<ResultadoAlta> {
  const no = (motivo: string): ResultadoAlta => ({ id: null, creado: false, motivo });
  const doc = await leerDocumento(sql, idDocumento, tx);
  if (!doc) return no('La orden no existe');
  const existente = await contratoDeDocumento(sql, idDocumento, tx);
  if (existente) return { id: existente.id, creado: false, motivo: 'La orden ya tiene contrato de valorización' };
  if (doc.clase !== 'ORDEN_SERVICIO') return no('Solo una orden de servicio lleva contrato de valorización');
  if (doc.estado !== 'REGISTRADO') return no(`La orden está ${doc.estado}: debe estar registrada`);
  if (doc.id_anexo === null) return no('La orden no tiene proveedor');
  if (doc.id_centro_costo === null) return no('La orden no tiene centro de costo');
  if (doc.lineas === 0) return no('La orden no tiene líneas');
  if (doc.descuentos > 0.005) return no('La orden tiene descuentos sueltos: con contrato se descuentan con deductivos; quítelos primero');

  const propuestas = await condicionesPorDefecto(sql, idDocumento, doc.id_cotizacion, tx);
  // Con condiciones fijas (pago simple, plan 20) no corre el descuento fijo fuera de Lima: es del servicio de obra, no de horas extra.
  const c = fijas ? { ...propuestas, ...fijas, descuentoFueraLima: 0 } : propuestas;
  const supervisor = await supervisorPorDefecto(sql, doc.id_centro_costo, tx);
  const q = sqlTag(sql);
  const [fila] = await q.rows<{ id: number }>({ id: I }, tx)`
    INSERT INTO contrato_valorizacion (id_documento_origen, estado, adelanto_porcentaje, garantia_porcentaje, numero_valorizaciones, meses_garantia,
                                       id_supervisor, condiciones_generales, condiciones_comerciales, registrado_por)
    VALUES (${idDocumento}::int, 'BORRADOR', ${String(c.adelantoPorcentaje)}::numeric, ${String(c.garantiaPorcentaje)}::numeric, ${c.numeroValorizaciones}::int,
            ${c.mesesGarantia}::int, NULLIF(${supervisor ?? 0}::int, 0), NULLIF(${c.condicionesGenerales ?? ''}::text, ''), NULLIF(${c.condicionesComerciales ?? ''}::text, ''), ${quien}::text)
    ON CONFLICT (id_documento_origen) DO NOTHING
    RETURNING id`;
  if (!fila) return no('La orden ya tiene contrato de valorización');
  if (c.descuentoFueraLima > 0.005 && (await obraFueraDeLima(sql, doc.id_centro_costo, tx))) {
    await q.run(tx)`
      INSERT INTO deductivo_proveedor (id_documento_origen, motivo, fecha, descripcion, monto, estado, registrado_por)
      VALUES (${idDocumento}::int, 'OTRO', ${hoyLima()}::date, ${DESCUENTO_FUERA_LIMA}::text, ${String(c.descuentoFueraLima)}::numeric, 'PENDIENTE', ${quien}::text)`;
  }
  return { id: fila.id, creado: true, motivo: null };
}

/** Alta automática: solo con `VALORIZACIONES_ALTA=automatica`. No falla nunca; se usa dentro de la transacción que registra las órdenes. */
export async function altaAutomaticaDeOrdenes(sql: AlmacenSql, tx: Tx, idsDocumento: readonly number[], quien: string): Promise<number> {
  if (!modoAutomatico()) return 0;
  let creados = 0;
  for (const id of idsDocumento) if ((await altaContrato(sql, tx, id, quien)).creado) creados += 1;
  return creados;
}

/**
 * Alta **obligatoria** (plan 14, RC-17): la orden de servicio que nace al confirmar en Procura abre siempre su contrato en borrador, que
 * es su plan de pagos, sin mirar `VALORIZACIONES_ALTA`. Si no se puede crear, 409 `SIN_PLAN_DE_PAGOS` y la confirmación no se aplica.
 */
export async function exigirContratoDeOrden(sql: AlmacenSql, tx: Tx, idDocumento: number, numero: string, quien: string): Promise<void> {
  const r = await altaContrato(sql, tx, idDocumento, quien);
  if (r.id !== null) return;
  throw new ConflictException({ codigo: 'SIN_PLAN_DE_PAGOS', message: `No se pudo crear el plan de pagos de la orden ${numero}: ${r.motivo}` });
}

