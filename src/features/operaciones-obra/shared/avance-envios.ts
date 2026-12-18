import { toInstantString } from '../../../platform/db/temporal.js';
import { ENVIOS_POR_DEFECTO } from '../envios/shared/estado-envio.js';
import { aDia, deDia, lunesDe, semanaDeFecha } from './control-avance/calendario.js';
import type { OrmObra } from './control-avance/orm.js';
import { SEMANAS_AVANCE } from './control-avance/control-avance.types.js';

/**
 * Avance automático de «Implementación de tienda» (plan 20, RN-32): avanza sola según los envíos de la empresa despachados o cerrados
 * (1 de 3 = 33 %). Cada envío cuenta en la **semana de su último despacho** (o de su cierre). Lo que Operaciones escriba a mano en una
 * semana manda sobre lo automático y lo automático nunca baja un acumulado ya informado.
 */

/** Actividad del catálogo que avanza sola con los envíos. */
export const CODIGO_ACTIVIDAD_ENVIOS = 'IMPLEMENTACION_TIENDA';

export interface EnvioParaAvance {
  anulado: boolean;
  /** Día en que quedó despachado o cerrado; `null` mientras siga abierto. */
  atendidoEn: string | null;
  /** Para el cuadro de Logística (RN-56). */
  numero?: number;
  fechaProgramada?: string | null;
  /** Sin aprobar y a lo que se compra le falta proveedor o precio («Por definir precios»). */
  sinPrecio?: boolean;
}

const redondear2 = (n: number): number => Math.round(n * 100) / 100;
const esNumero = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Acumulado por semana (1-16) que dan los envíos: solo en las semanas donde algún envío quedó atendido. Puro. */
export function acumuladoPorEnvios(envios: readonly EnvioParaAvance[], inicioObra: string, semanas: number = SEMANAS_AVANCE): (number | null)[] {
  const vigentes = envios.filter((e) => !e.anulado);
  // Mientras no estén programados los tres, los que faltan cuentan como pendientes; uno anulado deja de exigirse (RN-33).
  const total = Math.max(vigentes.length, ENVIOS_POR_DEFECTO - (envios.length - vigentes.length));
  const serie = Array<number | null>(semanas).fill(null);
  const w1 = lunesDe(aDia(inicioObra));
  const fechas = vigentes.flatMap((e) => (e.atendidoEn ? [e.atendidoEn] : [])).sort();
  fechas.forEach((f, i) => {
    const semana = Math.max(1, semanaDeFecha(w1, aDia(f)));
    if (semana <= semanas) serie[semana - 1] = redondear2(((i + 1) / total) * 100);
  });
  return serie;
}

/**
 * Une lo escrito a mano con lo automático. Una semana con valor a mano lo conserva (aunque baje); si no, toma el automático solo cuando
 * supera lo ya informado hasta esa semana. Puro.
 */
export function combinarConAutomatico(manual: readonly (number | null)[], automatico: readonly (number | null)[]): (number | null)[] {
  let previo: number | null = null;
  return manual.map((m, i) => {
    const a = automatico[i] ?? null;
    const valor = esNumero(m) ? m : esNumero(a) && (previo === null || a > previo) ? a : null;
    if (valor !== null) previo = valor;
    return valor;
  });
}

type Dec = { toString(): string } | number | string | null | undefined;
const num = (v: Dec): number => (v == null ? 0 : Number(v.toString()));
const dia = (v: unknown): string | null => {
  if (v == null) return null;
  const s = typeof v === 'string' ? v : v instanceof Date ? toInstantString(v) : String(v);
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null;
};
/** Día (en Lima, UTC−5) de un instante guardado. */
const diaLima = (v: unknown): string | null => {
  if (!(v instanceof Date)) return dia(v);
  return deDia(Math.floor((v.getTime() - 5 * 3_600_000) / 86_400_000));
};
const mayor = (a: string | null, b: string | null): string | null => (a === null ? b : b === null ? a : a > b ? a : b);

async function porLotes<T>(ids: readonly number[], consulta: (lote: number[]) => Promise<T[]>, tamano = 5000): Promise<T[]> {
  const salida: T[] = [];
  for (let i = 0; i < ids.length; i += tamano) salida.push(...(await consulta(ids.slice(i, i + tamano))));
  return salida;
}

/**
 * Los envíos de la empresa de cada obra y el día en que quedó atendido cada uno (misma regla que `estadoEnvio`: cerrado, o aprobado con
 * todas sus líneas despachadas; lo que retorna se cuenta por el préstamo del envío). Una consulta por tabla, sin importar cuántas obras.
 */
export async function cargarEnviosParaAvance(orm: OrmObra, idsCc: readonly number[]): Promise<Map<number, EnvioParaAvance[]>> {
  const salida = new Map<number, EnvioParaAvance[]>();
  if (idsCc.length === 0) return salida;
  const todos = await porLotes(idsCc, async (l) => await orm.obra_envio.where((e) => e.id_centro_costo.in(l)).all());
  const envios = todos.filter((e) => String(e.origen) === 'EMPRESA');
  if (envios.length === 0) return salida;
  const idsEnvio = envios.map((e) => e.id);
  const lineas = await porLotes(idsEnvio, async (l) => await orm.obra_envio_detalle.where((d) => d.id_envio.in(l)).all());
  const detalles = await porLotes(
    lineas.map((l) => l.id),
    async (l) => await orm.almacen_documento_detalle.where((d) => d.id_envio_detalle.in(l)).all(),
  );
  const documentos = new Map(
    (
      await porLotes(
        [...new Set(detalles.map((d) => d.id_documento))],
        async (l) => await orm.almacen_documento.where((d) => d.id.in(l)).all(),
      )
    )
      .filter((d) => String(d.estado) === 'REGISTRADO' && String(d.naturaleza) === 'SALIDA')
      .map((d) => [d.id, d]),
  );
  const prestamos = (await porLotes(idsEnvio, async (l) => await orm.almacen_prestamo.where((p) => p.id_obra_envio.in(l)).all())).filter((p) => String(p.estado) !== 'ANULADO');
  const prestados = await porLotes(
    prestamos.map((p) => p.id),
    async (l) => await orm.almacen_prestamo_detalle.where((d) => d.id_prestamo.in(l)).all(),
  );

  const salidaPorLinea = new Map<number, number>();
  const ultimaSalida = new Map<number, string>(); // por envío
  const envioDeLinea = new Map(lineas.map((l) => [l.id, l.id_envio]));
  for (const d of detalles) {
    const doc = documentos.get(d.id_documento);
    if (!doc || d.id_envio_detalle == null) continue;
    salidaPorLinea.set(d.id_envio_detalle, (salidaPorLinea.get(d.id_envio_detalle) ?? 0) + num(d.cantidad));
    const envio = envioDeLinea.get(d.id_envio_detalle);
    const f = dia(doc.fecha);
    if (envio !== undefined && f) ultimaSalida.set(envio, mayor(ultimaSalida.get(envio) ?? null, f) as string);
  }
  const prestamoDe = new Map(prestamos.map((p) => [p.id, p]));
  const prestadoPorProducto = new Map<string, number>(); // `${envio}:${producto}`
  for (const d of prestados) {
    const p = prestamoDe.get(d.id_prestamo);
    if (!p || p.id_obra_envio == null) continue;
    const clave = `${p.id_obra_envio}:${d.id_producto}`;
    prestadoPorProducto.set(clave, (prestadoPorProducto.get(clave) ?? 0) + num(d.cantidad));
    const f = dia(p.fecha_prestamo);
    if (f) ultimaSalida.set(p.id_obra_envio, mayor(ultimaSalida.get(p.id_obra_envio) ?? null, f) as string);
  }

  for (const e of envios) {
    const suyas = lineas.filter((l) => l.id_envio === e.id);
    const completo =
      suyas.length > 0 &&
      suyas.every((l) => {
        const despachada = l.retorna ? (prestadoPorProducto.get(`${e.id}:${l.id_producto}`) ?? 0) : (salidaPorLinea.get(l.id) ?? 0);
        return despachada >= num(l.cantidad) - 1e-9;
      });
    const cerrado = e.cerrado_en != null;
    const anulado = e.anulado_en != null;
    const atendido = !anulado && (cerrado || (e.aprobado_en != null && completo));
    const atendidoEn = atendido ? mayor(cerrado ? diaLima(e.cerrado_en) : null, ultimaSalida.get(e.id) ?? null) : null;
    const lista = salida.get(e.id_centro_costo) ?? [];
    const sinPrecio =
      !anulado &&
      !cerrado &&
      e.aprobado_en == null &&
      suyas.some((l) => num(l.cantidad) - num(l.cantidad_almacen) > 1e-9 && (l.id_proveedor == null || l.precio == null));
    lista.push({ anulado, atendidoEn, numero: e.numero, fechaProgramada: dia(e.fecha_programada), sinPrecio });
    salida.set(e.id_centro_costo, lista);
  }
  return salida;
}

/** Serie automática de cada obra (solo las que tienen envíos y fecha de inicio). */
export async function cargarAvanceAutomatico(orm: OrmObra, inicios: ReadonlyMap<number, string | null>): Promise<Map<number, (number | null)[]>> {
  const envios = await cargarEnviosParaAvance(orm, [...inicios.keys()]);
  const salida = new Map<number, (number | null)[]>();
  for (const [idCc, lista] of envios) {
    const inicio = inicios.get(idCc);
    if (inicio) salida.set(idCc, acumuladoPorEnvios(lista, inicio));
  }
  return salida;
}
