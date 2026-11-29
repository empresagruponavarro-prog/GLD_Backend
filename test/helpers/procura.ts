import { hoyLima } from '../../src/features/operaciones-obra/shared/obra-shared.js';
import type { apiConSesion } from './sesion.js';

/** Lo único que el ayudante necesita del cliente `pg` de cada spec. */
interface ClienteSql {
  query(text: string, values?: unknown[]): Promise<{ rows: Array<Record<string, any>> }>;
}

type Api = ReturnType<typeof apiConSesion>;

/**
 * Plan 13 (RN-21): al aprobar, el presupuesto queda con sus paquetes y lo que se cotiza lo pide Procura. Las pruebas del recorrido
 * manual («Generar FURs» → FUR → orden) marcan todos los paquetes como «personal propio», que es como se piden esas compras.
 */
export async function pedirPorGenerarFurs(api: Api, db: ClienteSql, codigo: string): Promise<void> {
  const ppto = (await db.query(`select id from "ppto_Principal" where "IdPresupuesto" = $1`, [codigo])).rows[0];
  if (!ppto) throw new Error(`Presupuesto ${codigo} no existe`);
  const { body } = await api.get(`/presupuestos/${ppto.id}/paquetes`).expect(200);
  for (const p of body.paquetes) await api.patch(`/presupuestos/${ppto.id}/paquetes/${p.id}`).send({ modalidad: 'PERSONAL_PROPIO' }).expect(200);
}

/**
 * Deja las órdenes de un centro de costo **sin plan de pagos** y devuelve cuántos contratos quitó. Desde el plan 14 toda orden de
 * servicio de Procura nace con su contrato; el «tope de pago por avance» sigue rigiendo las órdenes que no lo tienen (las anteriores), y
 * así se prueba.
 */
export async function quitarPlanDePagos(db: ClienteSql, idCentroCosto: number): Promise<number> {
  const r = await db.query(
    `delete from contrato_valorizacion where id_documento_origen in (select id from "documentosOrigen" where id_centro_costo = $1) returning id`,
    [idCentroCosto],
  );
  return r.rows.length;
}

/** Arma un paquete con los ítems de una subpartida (el presupuesto debe estar aprobado y sus ítems sin cotizar). */
export async function paqueteDeSubpartida(api: Api, idPpto: number, idSubpartida: number): Promise<number> {
  const res = await api.post(`/presupuestos/${idPpto}/paquetes`).send({ id_detalle_categoria: idSubpartida });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.id_paquete as number;
}

/** Cuerpo de una cotización de paquete en soles, al contado. */
export function cuerpoCotizacion(idPaquete: number, idProveedor: number, total: string, extra: Record<string, unknown> = {}) {
  return { id_paquete: idPaquete, id_proveedor: idProveedor, total, fecha: hoyLima(), moneda_id: 'PEN', moneda_simbolo: 'S/', forma_pago: 'Contado', ...extra };
}

/** Registra la cotización y devuelve su respuesta. */
export async function cotizarPaquete(api: Api, idPpto: number, idPaquete: number, idProveedor: number, total: string, extra: Record<string, unknown> = {}) {
  const res = await api.post(`/presupuestos/${idPpto}/cotizaciones`).send(cuerpoCotizacion(idPaquete, idProveedor, total, extra));
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body;
}

/**
 * Propone y confirma una cotización ya registrada. La regla de las ofertas sobre el Meta se prueba aparte: aquí se propone «con motivo».
 * Quien confirma necesita un trabajador vinculado.
 */
export async function confirmarGanador(api: Api, idPpto: number, idPaquete: number, idCotizacion: number) {
  const base = `/presupuestos/${idPpto}/paquetes/${idPaquete}`;
  const propuesta = await api.put(`${base}/propuesta`).send({ id_cotizacion: idCotizacion, motivo: 'PRUEBA E2E' });
  expect(propuesta.status, JSON.stringify(propuesta.body)).toBe(200);
  const res = await api.post(`${base}/confirmar`).send({ id_cotizacion: idCotizacion });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body;
}

/** Cotiza el paquete con un proveedor y lo confirma como ganador. */
export async function adjudicarPaquete(api: Api, idPpto: number, idPaquete: number, idProveedor: number, total: string, extra: Record<string, unknown> = {}) {
  const cotizacion = await cotizarPaquete(api, idPpto, idPaquete, idProveedor, total, extra);
  return { cotizacion, confirmacion: await confirmarGanador(api, idPpto, idPaquete, cotizacion.id) };
}
