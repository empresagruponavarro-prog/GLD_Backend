/**
 * Estado de un envío a la obra (plan 20, RN-36, T-D5). **Se calcula**, no se guarda: lo que una persona decide (aprobar, cerrar, anular)
 * llega como banderas y el resto sale de lo pedido, lo recibido en almacén y lo despachado. Puro: sin Nest ni base de datos.
 */
export type EstadoEnvio =
  | 'PROGRAMADO'
  | 'POR_DEFINIR_PRECIOS'
  | 'LISTO_PARA_APROBAR'
  | 'EN_COMPRA'
  | 'EN_ALMACEN'
  | 'DESPACHO_PARCIAL'
  | 'DESPACHADO'
  | 'CERRADO_CON_FALTANTES'
  | 'ANULADO';

export interface LineaEstadoEnvio {
  cantidad: number;
  /** Lo que sale del stock; el resto se compra (RN-37). */
  cantidadAlmacen: number;
  idProveedor: number | null;
  precio: number | null;
  /** Lo recibido en almacén de la OC del envío (ya no mayor que lo que se compra). */
  recibida: number;
  /** Lo que ya salió con PECOSA o como préstamo. */
  despachada: number;
}

export interface EntradaEstadoEnvio {
  anulado: boolean;
  cerrado: boolean;
  aprobado: boolean;
  lineas: readonly LineaEstadoEnvio[];
}

const EPS = 1e-9;

/** Lo que hay que comprar de una línea: lo pedido menos lo que sale del stock. */
export function aComprar(l: Pick<LineaEstadoEnvio, 'cantidad' | 'cantidadAlmacen'>): number {
  return Math.max(0, l.cantidad - l.cantidadAlmacen);
}

/** ¿A lo que se compra le falta proveedor o precio? (RN-39) */
export function faltaPrecio(l: Pick<LineaEstadoEnvio, 'cantidad' | 'cantidadAlmacen' | 'idProveedor' | 'precio'>): boolean {
  return aComprar(l) > EPS && (l.idProveedor === null || l.precio === null);
}

/** Lo que falta sacar de almacén en una línea. */
export function pendienteDeSalida(l: Pick<LineaEstadoEnvio, 'cantidad' | 'despachada'>): number {
  return Math.max(0, l.cantidad - l.despachada);
}

export function estadoEnvio(e: EntradaEstadoEnvio): EstadoEnvio {
  if (e.anulado) return 'ANULADO';
  const pedido = e.lineas.reduce((a, l) => a + l.cantidad, 0);
  const despachado = e.lineas.reduce((a, l) => a + Math.min(l.despachada, l.cantidad), 0);
  const completo = e.lineas.length > 0 && e.lineas.every((l) => pendienteDeSalida(l) <= EPS);
  if (e.cerrado) return completo || pedido <= EPS ? 'DESPACHADO' : 'CERRADO_CON_FALTANTES';
  if (!e.aprobado) {
    if (e.lineas.length === 0) return 'PROGRAMADO';
    return e.lineas.some(faltaPrecio) ? 'POR_DEFINIR_PRECIOS' : 'LISTO_PARA_APROBAR';
  }
  if (completo) return 'DESPACHADO';
  if (despachado > EPS) return 'DESPACHO_PARCIAL';
  const falta = e.lineas.some((l) => aComprar(l) - Math.min(l.recibida, aComprar(l)) > EPS);
  return falta ? 'EN_COMPRA' : 'EN_ALMACEN';
}

/** Un envío cuenta como atendido (RN-43) cuando está despachado o cerrado. */
export function envioAtendido(estado: EstadoEnvio): boolean {
  return estado === 'DESPACHADO' || estado === 'CERRADO_CON_FALTANTES';
}

/** Un envío que sigue abierto (RN-47): ni atendido ni anulado. */
export function envioAbierto(estado: EstadoEnvio): boolean {
  return estado !== 'ANULADO' && !envioAtendido(estado);
}

/** Envíos que tiene una obra por defecto (RN-33). */
export const ENVIOS_POR_DEFECTO = 3;

/**
 * Avance de los envíos de la empresa para un paquete «Por envíos» (RN-43): «1 de 3». Los del cliente no cuentan y uno anulado deja de
 * ser exigible; mientras no estén programados los tres, los que faltan cuentan como pendientes.
 */
export function progresoEnvios(envios: ReadonlyArray<{ origen: 'EMPRESA' | 'CLIENTE'; estado: EstadoEnvio }>): { total: number; atendidos: number } {
  const empresa = envios.filter((e) => e.origen === 'EMPRESA');
  const vigentes = empresa.filter((e) => e.estado !== 'ANULADO');
  const anulados = empresa.length - vigentes.length;
  return {
    total: Math.max(vigentes.length, ENVIOS_POR_DEFECTO - anulados),
    atendidos: vigentes.filter((e) => envioAtendido(e.estado)).length,
  };
}

/** Estado de una plantilla (RN-34): con alguna cantidad vacía es «Incompleta» y no se usa en una obra. */
export function estadoPlantilla(cantidades: ReadonlyArray<number | null>): 'COMPLETA' | 'INCOMPLETA' {
  return cantidades.length > 0 && cantidades.every((c) => c !== null && c > 0) ? 'COMPLETA' : 'INCOMPLETA';
}
