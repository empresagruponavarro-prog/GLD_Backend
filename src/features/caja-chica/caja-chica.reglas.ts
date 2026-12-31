/**
 * Reglas de la caja chica (sin base de datos ni HTTP, para poder probarlas solas).
 * Un fondo lo constituye Administración a cargo de un responsable; el saldo baja con cada gasto y vuelve a subir cuando
 * la rendición se aprueba y Tesorería la paga (el gasto queda «repuesto»).
 */

export const ESTADOS_RENDICION = ['BORRADOR', 'EN_REVISION', 'OBSERVADA', 'APROBADA', 'PAGADA', 'ANULADA'] as const;
export type EstadoRendicion = (typeof ESTADOS_RENDICION)[number];

export const ESTADOS_FONDO = ['ABIERTO', 'CERRADO'] as const;
export type EstadoFondo = (typeof ESTADOS_FONDO)[number];

/** Rendiciones que todavía se están revisando: mientras haya una, no se ajusta el monto del fondo. */
export const REND_SIN_APROBAR: readonly EstadoRendicion[] = ['BORRADOR', 'EN_REVISION', 'OBSERVADA'];

export const r2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

export const soles = (n: number): string => `S/ ${r2(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Fecha de hoy en Lima, `AAAA-MM-DD`. */
export const hoyLima = (): string => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Lima' });

/** Saldo = lo entregado menos lo gastado que todavía no se repuso. */
export const saldoDelFondo = (entregado: number, gastadoSinReponer: number): number => r2(entregado - gastadoSinReponer);

/** El número de operación se compara sin espacios ni mayúsculas, para que «Op 123» y «OP123» sean el mismo. */
export const normalizarOperacion = (o: string | null | undefined): string => (o ?? '').replace(/\s+/g, '').toUpperCase();
export const normalizarComprobante = (c: string | null | undefined): string => (c ?? '').replace(/\s+/g, ' ').trim().toUpperCase();

export const TIPOS_COMPROBANTE = ['FACTURA', 'BOLETA', 'TICKET', 'RECIBO_HONORARIOS', 'SIN_COMPROBANTE'] as const;
export type TipoComprobante = (typeof TIPOS_COMPROBANTE)[number];

export const MEDIOS_PAGO = ['EFECTIVO', 'YAPE', 'PLIN', 'TARJETA', 'TRANSFERENCIA'] as const;
export type MedioPago = (typeof MEDIOS_PAGO)[number];

/** Comprobantes que identifican al proveedor con RUC y razón social (RN-41). */
const CON_RUC: readonly TipoComprobante[] = ['FACTURA', 'RECIBO_HONORARIOS'];

export const IGV_TASA = 0.18;

/** Base e IGV de un total con IGV (RN-38). Se calcula la base y el IGV es la diferencia: así siempre suman el total. */
export function desglosarIgv(total: number): { base: number; igv: number } {
  const base = r2(total / (1 + IGV_TASA));
  return { base, igv: r2(total - base) };
}

export interface DatosGasto {
  fecha: string;
  monto: number;
  descripcion: string;
  id_centro_costo?: number | null;
  tipo_comprobante: TipoComprobante;
  comprobante?: string | null;
  nota?: string | null;
  proveedor_ruc?: string | null;
  proveedor_nombre?: string | null;
  base?: number | null;
  igv?: number | null;
  es_movilidad?: boolean;
  origen?: string | null;
  destino_movilidad?: string | null;
  motivo_movilidad?: string | null;
}

export interface ContextoGasto {
  hoy: string;
  saldo: number;
  fondoAbierto: boolean;
  /** Otro gasto de CUALQUIER fondo (también de uno ya cerrado) tiene el mismo comprobante, con el mismo proveedor. */
  comprobanteRepetido: boolean;
  /** Dónde está el gasto repetido, para decírselo al usuario (p. ej. «la caja chica de Renzo, gasto del 22/12/2026»). */
  repetidoEn?: string | null;
  /** Otro gasto de cualquier fondo tiene el mismo número de operación (Yape, Plin, tarjeta o transferencia). */
  operacionRepetida?: boolean;
  /** Caja del modelo nuevo: se puede gastar más de lo entregado; el exceso se le devuelve al trabajador al rendir. */
  permiteExceso?: boolean;
  /** El número de operación que se está registrando, ya normalizado. */
  operacion?: string;
  operacionRepetidaEn?: string | null;
  /** Solo en el fondo fijo: el tope por gasto y la obra del fondo (RN-22, RN-28). */
  tope?: number | null;
  id_centro_costo_fondo?: number | null;
}

const vacio = (t: string | null | undefined): boolean => !(t ?? '').trim();

/** Primer problema del gasto, o `null` si se puede registrar. */
export function errorGasto(g: DatosGasto, c: ContextoGasto): string | null {
  if (!c.fondoAbierto) return 'El fondo está cerrado: no admite más gastos.';
  if (!(g.monto > 0)) return 'El monto debe ser mayor que cero.';
  if (vacio(g.descripcion)) return 'Escriba qué se compró o pagó.';
  if (!g.id_centro_costo) return 'Elija el centro de costos del gasto. Lo que no es de una obra (oficina, taller, visitas) usa su propio centro de costos.';
  if (c.id_centro_costo_fondo && g.id_centro_costo !== c.id_centro_costo_fondo) return 'Los gastos del fondo fijo van a su obra: elija ese centro de costos.';
  if (c.tope != null && r2(g.monto) > c.tope) return `El gasto supera el tope por gasto del fondo (${soles(c.tope)}): pídalo por FUR.`;
  if (g.fecha > c.hoy) return 'La fecha del gasto no puede ser futura.';
  if (g.tipo_comprobante !== 'SIN_COMPROBANTE' && vacio(g.comprobante)) return 'Escriba el número del comprobante.';
  if (CON_RUC.includes(g.tipo_comprobante)) {
    if (!/^\d{11}$/.test((g.proveedor_ruc ?? '').trim())) return 'Escriba el RUC (11 dígitos) del proveedor.';
    if (vacio(g.proveedor_nombre)) return 'Escriba la razón social del proveedor.';
  } else if (g.tipo_comprobante !== 'SIN_COMPROBANTE' && vacio(g.proveedor_nombre)) {
    return 'Escriba el nombre del comercio.';
  }
  if (g.tipo_comprobante === 'FACTURA' && (g.base != null || g.igv != null)) {
    const base = g.base ?? 0;
    const igv = g.igv ?? 0;
    if (!(base > 0) || igv < 0 || r2(base + igv) !== r2(g.monto)) return `La base más el IGV debe dar el total de la factura (${soles(g.monto)}).`;
  }
  if (g.es_movilidad && (vacio(g.origen) || vacio(g.destino_movilidad) || vacio(g.motivo_movilidad))) return 'Un gasto de movilidad lleva origen, destino y motivo.';
  if (c.comprobanteRepetido) return `El comprobante ${normalizarComprobante(g.comprobante)} ya existe: está registrado${c.repetidoEn ? ` en ${c.repetidoEn}` : ' en otro gasto'}. No se puede ingresar dos veces.`;
  if (c.operacionRepetida) return `El número de operación ${c.operacion ?? ''} ya existe: está registrado${c.operacionRepetidaEn ? ` en ${c.operacionRepetidaEn}` : ' en otro gasto'}. No se puede ingresar dos veces.`;
  if (!c.permiteExceso && r2(g.monto) > c.saldo && vacio(g.nota)) return `El gasto supera el saldo disponible (${soles(c.saldo)}). Explique el motivo en la nota.`;
  return null;
}

/** Lo que se necesita de cada gasto de una rendición para dejarla pasar. */
export interface GastoARendir {
  descripcion: string;
  id_centro_costo: number | null;
  /** Cantidad de evidencias subidas. */
  archivos: number;
  /** Autorización de Administración para rendirlo sin evidencia. */
  sin_evidencia_nota: string | null;
}

/** Enviar o aprobar una rendición (RN-34, RN-42): todo gasto con su centro de costos y su evidencia (o la autorización escrita). */
export function errorRendicion(gastos: readonly GastoARendir[]): string | null {
  const sinCc = gastos.filter((g) => !g.id_centro_costo);
  if (sinCc.length > 0) return `Hay ${sinCc.length} gasto(s) sin centro de costos («${sinCc[0].descripcion}»). Edítelos antes de continuar.`;
  const sinPrueba = gastos.filter((g) => g.archivos === 0 && vacio(g.sin_evidencia_nota));
  if (sinPrueba.length > 0) {
    return `Hay ${sinPrueba.length} gasto(s) sin evidencia («${sinPrueba[0].descripcion}»). Suba la foto o el PDF, o pida a Administración que autorice rendirlo sin ella.`;
  }
  return null;
}

export interface ContextoAvisos {
  /** Otro gasto usa el mismo número de operación de Yape o Plin. */
  operacionRepetida: boolean;
  /** Fecha final de la rendición donde está el gasto, si está en una. */
  cierreRendicion: string | null;
  archivos: number;
  /** Movilidad de la misma persona en ese día, incluido este gasto. */
  movilidadDelDia: number;
  /** Tope diario de movilidad; `null` = Contabilidad aún no lo definió. */
  topeMovilidad: number | null;
  /** El gasto se reparte y alguna de sus obras es de otra empresa (plan 23, RN-09). */
  otraEmpresa?: boolean;
}

/** Cosas que conviene revisar del gasto; no bloquean (RN-37, RN-43). */
export function avisosGasto(g: { fecha: string; es_movilidad: boolean }, c: ContextoAvisos): string[] {
  const avisos: string[] = [];
  if (c.archivos === 0) avisos.push('Falta la evidencia.');
  if (c.operacionRepetida) avisos.push('El número de operación está repetido en otro gasto.');
  if (c.cierreRendicion && g.fecha > c.cierreRendicion) avisos.push('La fecha del gasto es posterior al cierre de la rendición.');
  if (g.es_movilidad && c.topeMovilidad !== null && r2(c.movilidadDelDia) > c.topeMovilidad) {
    avisos.push(`La movilidad del día (${soles(c.movilidadDelDia)}) pasa el tope de ${soles(c.topeMovilidad)}.`);
  }
  if (c.otraEmpresa) avisos.push('El reparto incluye obras de otra empresa.');
  return avisos;
}

export interface ContextoAjuste {
  estado: EstadoFondo;
  entregado: number;
  gastadoSinReponer: number;
  rendicionesSinAprobar: number;
}

/** Primer problema del ajuste de monto, o `null`. */
export function errorAjuste(nuevo: number, motivo: string, c: ContextoAjuste): string | null {
  if (c.estado !== 'ABIERTO') return 'El fondo está cerrado.';
  if (!(nuevo > 0)) return 'El nuevo monto debe ser mayor que cero.';
  if (r2(nuevo) === r2(c.entregado)) return 'El nuevo monto es igual al actual.';
  if (!motivo.trim()) return 'Escriba el motivo del ajuste.';
  if (c.rendicionesSinAprobar > 0) return 'Hay una rendición sin aprobar. Termine su revisión antes de ajustar el monto.';
  if (r2(nuevo) < r2(c.gastadoSinReponer)) return `El nuevo monto no puede ser menor a lo ya gastado sin reponer (${soles(c.gastadoSinReponer)}).`;
  return null;
}

/** Un fondo solo se cierra cuando no queda nada gastado sin reponer. */
export function errorCierre(estado: EstadoFondo, gastadoSinReponer: number): string | null {
  if (estado !== 'ABIERTO') return 'El fondo ya está cerrado.';
  if (r2(gastadoSinReponer) > 0) return 'El fondo tiene gastos que aún no se reponen. Rinda, apruebe y pague antes de cerrarlo.';
  return null;
}

export const MODELOS_CAJA = ['ANTERIOR', 'NUEVO'] as const;
export type ModeloCaja = (typeof MODELOS_CAJA)[number];

/** Lo gastado de más (modelo nuevo): el documento aparte que Tesorería le devuelve al trabajador. */
export const excesoDeCaja = (entregado: number, gastado: number): number => Math.max(0, r2(gastado - entregado));

/** Lo que sobra y el trabajador debe depositar (modelo nuevo). */
export const sobranteDeCaja = (entregado: number, gastado: number): number => Math.max(0, r2(entregado - gastado));

export interface ContextoCierreNuevo {
  estado: EstadoFondo;
  aperturaPagada: boolean;
  gastosSinRendir: number;
  rendicionesSinTerminar: number;
  sobrante: number;
  depositado: boolean;
}

/** Una caja del modelo nuevo cierra cuando todo está rendido, la apertura pagada, el exceso devuelto y el sobrante depositado. */
export function errorCierreNuevo(c: ContextoCierreNuevo): string | null {
  if (c.estado !== 'ABIERTO') return 'El fondo ya está cerrado.';
  if (!c.aperturaPagada) return 'El documento de apertura aún no está pagado por Tesorería.';
  if (c.gastosSinRendir > 0) return `Hay ${c.gastosSinRendir} gasto(s) sin rendir. Arme y apruebe la rendición antes de cerrar.`;
  if (c.rendicionesSinTerminar > 0) return 'Hay rendiciones sin terminar (sin aprobar, o con el exceso sin devolver al trabajador). Termínelas antes de cerrar.';
  if (c.sobrante > 0 && !c.depositado) return `Falta el depósito del sobrante (${soles(c.sobrante)}) que debe registrar el trabajador.`;
  return null;
}

export interface ContextoDeposito {
  estado: EstadoFondo;
  gastosSinRendir: number;
  rendicionesSinTerminar: number;
  sobrante: number;
  yaDepositado: boolean;
}

/** El trabajador registra el depósito del sobrante: por el monto exacto, con fecha no futura y su número de operación. */
export function errorDeposito(monto: number, fecha: string, operacion: string, hoy: string, c: ContextoDeposito): string | null {
  if (c.estado !== 'ABIERTO') return 'El fondo está cerrado.';
  if (c.yaDepositado) return 'El depósito de este fondo ya fue registrado.';
  if (c.gastosSinRendir > 0 || c.rendicionesSinTerminar > 0) return 'Primero rinda y apruebe todos los gastos: el sobrante se conoce al terminar la rendición.';
  if (!(c.sobrante > 0)) return 'Este fondo no tiene sobrante que depositar.';
  if (r2(monto) !== r2(c.sobrante)) return `El depósito debe ser igual al sobrante (${soles(c.sobrante)}).`;
  if (fecha > hoy) return 'La fecha del depósito no puede ser futura.';
  if (!operacion.trim()) return 'Escriba el número de operación del depósito.';
  return null;
}

export const TIPOS_FONDO = ['CAJA_CHICA', 'FONDO_FIJO', 'REEMBOLSO'] as const;
export type TipoFondo = (typeof TIPOS_FONDO)[number];

/** Título del formato impreso (RN-39). */
export const TITULO_RENDICION: Readonly<Record<TipoFondo, string>> = {
  CAJA_CHICA: 'RENDICIÓN DE CAJA CHICA',
  FONDO_FIJO: 'RENDICIÓN DE FONDO FIJO',
  REEMBOLSO: 'REEMBOLSO DE GASTOS',
};

/** «Solicitado por» es el jefe que ordenó el gasto, no quien lo rinde (RN-35). */
export function errorSolicitante(idSolicitante: number, idResponsable: number): string | null {
  return idSolicitante === idResponsable ? '«Solicitado por» es el jefe que ordenó el gasto: no puede ser quien lo rinde.' : null;
}

/** Administración marca las boletas como revisadas mientras la rendición está en revisión (RN-36). */
export function errorRevision(estado: EstadoRendicion, revisado: boolean): string | null {
  if (estado !== 'EN_REVISION') return 'Solo se revisa una rendición enviada y aún sin aprobar.';
  return revisado ? 'La rendición ya está marcada como revisada.' : null;
}

/** En la caja chica y el reembolso no se aprueba sin la marca de revisado; en el fondo fijo aprueba el jefe y la marca no bloquea. */
export function errorAprobacion(tipo: TipoFondo, revisado: boolean): string | null {
  return tipo !== 'FONDO_FIJO' && !revisado ? 'Falta la revisión de Administración: marque la rendición como revisada antes de aprobarla.' : null;
}

export interface GastoPorPagar {
  id_empresa: number | null;
  id_centro_costo: number | null;
  monto: number;
}

export interface GrupoEmpresa {
  id_empresa: number | null;
  monto: number;
  /** El centro de costos, solo si todos los gastos de la empresa son del mismo. */
  id_centro_costo: number | null;
}

/** Un documento CCH por empresa (RN-40), en orden de empresa; los gastos sin empresa van al final. */
export function agruparPorEmpresa(gastos: readonly GastoPorPagar[]): GrupoEmpresa[] {
  const grupos = new Map<number | null, { centimos: number; obras: Set<number | null> }>();
  for (const g of gastos) {
    const grupo = grupos.get(g.id_empresa) ?? { centimos: 0, obras: new Set<number | null>() };
    grupo.centimos += Math.round(g.monto * 100);
    grupo.obras.add(g.id_centro_costo);
    grupos.set(g.id_empresa, grupo);
  }
  return [...grupos]
    .sort(([a], [b]) => (a ?? Number.MAX_SAFE_INTEGER) - (b ?? Number.MAX_SAFE_INTEGER))
    .map(([id_empresa, g]) => ({ id_empresa, monto: g.centimos / 100, id_centro_costo: g.obras.size === 1 ? ([...g.obras][0] ?? null) : null }));
}

export type EstadoPagoDocumento = 'SIN_PROGRAMAR' | 'PROGRAMADO' | 'PARCIAL' | 'PAGADO' | 'ANULADO';

/** Estado del pago de una rendición a partir de sus documentos: «Pagada» solo cuando se pagaron todos. */
export function estadoPagoRendicion(estados: readonly EstadoPagoDocumento[]): EstadoPagoDocumento | null {
  if (estados.length === 0) return null;
  if (estados.every((e) => e === 'PAGADO')) return 'PAGADO';
  if (estados.every((e) => e === 'ANULADO')) return 'ANULADO';
  if (estados.some((e) => e === 'PAGADO' || e === 'PARCIAL')) return 'PARCIAL';
  return estados.includes('PROGRAMADO') ? 'PROGRAMADO' : 'SIN_PROGRAMAR';
}

export type AccionRendicion = 'enviar' | 'observar' | 'aprobar' | 'anular' | 'pagar';

const TRANSICIONES: Readonly<Record<AccionRendicion, { desde: readonly EstadoRendicion[]; hacia: EstadoRendicion }>> = {
  enviar: { desde: ['BORRADOR', 'OBSERVADA'], hacia: 'EN_REVISION' },
  observar: { desde: ['EN_REVISION'], hacia: 'OBSERVADA' },
  aprobar: { desde: ['EN_REVISION'], hacia: 'APROBADA' },
  anular: { desde: ['EN_REVISION', 'APROBADA'], hacia: 'ANULADA' },
  pagar: { desde: ['APROBADA'], hacia: 'PAGADA' },
};

/** Estado al que pasa la rendición con esa acción, o el texto del problema. */
export function transicion(estado: EstadoRendicion, accion: AccionRendicion): { hacia: EstadoRendicion } | { error: string } {
  const t = TRANSICIONES[accion];
  if (t.desde.includes(estado)) return { hacia: t.hacia };
  if (estado === 'PAGADA') return { error: 'La rendición ya está pagada; no admite más cambios.' };
  if (estado === 'ANULADA') return { error: 'La rendición está anulada.' };
  return { error: `No se puede ${accion} una rendición en estado ${estado}.` };
}

/** Siguiente número de rendición a partir de los existentes (`RC-0001`). */
export function siguienteNumeroRendicion(existentes: readonly string[]): string {
  const max = existentes.reduce((m, n) => Math.max(m, Number.parseInt(n.split('-')[1] ?? '0', 10) || 0), 0);
  return `RC-${String(max + 1).padStart(4, '0')}`;
}

/**
 * Número del documento de exceso ligado a la apertura (p. ej. `CCH-000018` → `CCH-000018-A`, luego `-B`, …).
 * Salta números ya usados (incluidos los anulados).
 */
export function siguienteNumeroExceso(numeroApertura: string, existentes: readonly string[]): string {
  const base = numeroApertura.trim();
  const usados = new Set(existentes.map((n) => n.trim().toUpperCase()));
  for (let i = 0; i < 26; i++) {
    const candidato = `${base}-${String.fromCharCode(65 + i)}`;
    if (!usados.has(candidato.toUpperCase())) return candidato;
  }
  let n = 27;
  while (usados.has(`${base}-${n}`.toUpperCase())) n++;
  return `${base}-${n}`;
}

// ─── Fondo fijo de la obra (plan 19, AJ-4) ──────────────────────────────────

/** RN-25: se constituye con la obra en ejecución; antes (o fuera de ella), solo por emergencia y con su motivo. */
export function errorConstitucion(estadoObra: string | null, emergencia: string | null | undefined, centroCerrado: boolean): string | null {
  if (centroCerrado) return 'El centro de costos está cerrado: no admite un fondo fijo.';
  if (estadoObra !== 'EN_EJECUCION' && vacio(emergencia)) {
    return 'La obra no está «En ejecución»: el fondo fijo solo se constituye antes por emergencia, con su motivo.';
  }
  return null;
}

/** RN-29: para cerrar el fondo fijo debe estar rendido y repuesto, y se devuelve exactamente su saldo. */
export function errorDevolucion(c: { estado: EstadoFondo; saldo: number; gastadoSinReponer: number; rendicionesSinTerminar: number }, monto: number): string | null {
  const cierre = errorCierre(c.estado, c.gastadoSinReponer);
  if (cierre) return cierre;
  if (c.rendicionesSinTerminar > 0) return 'Hay rendiciones sin terminar (sin aprobar o sin pagar). Termínelas antes de cerrar el fondo.';
  return r2(monto) !== r2(c.saldo) ? `El saldo a devolver es ${soles(c.saldo)}.` : null;
}

export interface SemanaPendiente {
  /** Lunes de la semana pendiente más antigua y domingo de la última semana cerrada. */
  desde: string;
  hasta: string;
  cantidad: number;
  total: number;
}

const diaDe = (iso: string): Date => new Date(`${iso}T00:00:00Z`);
const sumarDias = (d: Date, n: number): string => new Date(d.getTime() + n * 86_400_000).toISOString().slice(0, 10);
/** Lunes de la semana (de lunes a domingo) de una fecha `AAAA-MM-DD`. */
export const lunesDeSemana = (iso: string): string => sumarDias(diaDe(iso), -((diaDe(iso).getUTCDay() + 6) % 7));

/** RN-26: gastos sin rendir de semanas ya cerradas; `null` si no hay ninguno. */
export function rendicionSemanalPendiente(sinRendir: readonly { fecha: string; monto: number }[], hoy: string): SemanaPendiente | null {
  const estaSemana = lunesDeSemana(hoy);
  const atrasados = sinRendir.filter((g) => g.fecha < estaSemana);
  if (atrasados.length === 0) return null;
  const primera = atrasados.map((g) => g.fecha).sort()[0];
  return {
    desde: lunesDeSemana(primera),
    hasta: sumarDias(diaDe(estaSemana), -1),
    cantidad: atrasados.length,
    total: atrasados.reduce((s, g) => s + Math.round(g.monto * 100), 0) / 100,
  };
}
