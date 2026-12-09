import { Injectable } from '@nestjs/common';
import { AlmacenSql, I, IN, T, TN, sqlTag } from '../../almacen/shared/almacen-sql.js';
import { ClasificacionService, type ContextoConFormas } from '../configuracion/clasificacion.service.js';
import { ConfiguracionHandler } from '../configuracion/configuracion.handler.js';
import { cargarPagosComunes, type PagoDeLaBolsa } from '../fuentes/pagos.js';
import { listarObrasParaReparto, type ObraParaReparto } from '../fuentes/obras.js';
import { claveReclasificacion } from '../shared/gastos.js';
import { hoyLima, mesDe, mesDelPago, mesesEntre, primerDia, ultimoDia, type CierreDeMes } from '../shared/fechas.js';
import { pesoObra } from '../shared/peso-obra.js';
import { repartir, type Asignacion, type GastoARepartir } from '../shared/reparto.js';
import type { BloqueRubro } from '../shared/clasificar.js';
import type { LineaGasto } from '../shared/resultado-obra.js';

export interface RubroDeLaBolsa {
  id_rubro: number;
  codigo: string;
  nombre: string;
  bloque: BloqueRubro;
  forma: 'COMUN' | 'PERSONA';
  monto: number;
  pagos: number;
}

export interface PagoSinRubro {
  id_pago: number;
  id_documento: number;
  clase_documento: string | null;
  fecha_pago: string;
  monto: number;
}

export interface ObraDelMes {
  id_centro_costo: number;
  centro_costo: string;
  dias: number;
  peso: number;
  recibe: boolean;
}

export interface AsignacionDelMes {
  id_centro_costo: number;
  id_rubro: number;
  id_anexo: number | null;
  /** Fracción del gasto del rubro que recibe la obra (referencia; el monto es lo que manda). */
  peso: number;
  monto: number;
  centro_costo: string;
  rubro_codigo: string;
  rubro_nombre: string;
  bloque: BloqueRubro;
}

export interface VistaMes {
  mes: string;
  desde: string;
  hasta: string;
  estado: 'ABIERTO' | 'CERRADO';
  /** Mes abierto: lo que se muestra es una vista previa. */
  provisional: boolean;
  bolsa_total: number;
  rubros: RubroDeLaBolsa[];
  sin_rubro: PagoSinRubro[];
  obras: ObraDelMes[];
  asignaciones: AsignacionDelMes[];
  cerrado_por: string | null;
  cerrado_en: string | null;
  avisos: {
    /** Soles de la bolsa que no se pudieron repartir porque ninguna obra recibe en el mes. */
    monto_sin_asignar: number;
    /** Gastos por persona cuya persona no figura en ninguna obra: se repartieron como comunes. */
    personas_sin_obra: number;
    importes_sin_tipo_cambio: number;
  };
}

interface Periodo {
  id: number;
  mes: string;
  estado: 'ABIERTO' | 'CERRADO';
  bolsa_total: number | null;
  cerrado_por: string | null;
  cerrado_en: string | null;
}

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/**
 * Cálculo del reparto mensual de gastos comunes (plan 18, RN-05 a RN-11, RN-19, RN-20). Un mes **cerrado** se lee tal como se guardó; un
 * mes **abierto** se calcula al leer (vista previa «provisional»). Los pagos registrados después del cierre de su mes entran en el
 * siguiente mes abierto.
 */
@Injectable()
export class CierreService {
  constructor(
    private readonly sql: AlmacenSql,
    private readonly clasificacion: ClasificacionService,
    private readonly configuracion: ConfiguracionHandler,
  ) {}

  async mesInicio(): Promise<string> {
    return (await this.configuracion.leerParametros()).reparto_mes_inicio;
  }

  async periodos(): Promise<Periodo[]> {
    const q = sqlTag(this.sql);
    const filas = await q.rows<{ id: number; desde: string; estado: string; bolsa_total: string | null; cerrado_por: string | null; cerrado_en: string | null }>({
      id: I,
      desde: T,
      estado: T,
      bolsa_total: TN,
      cerrado_por: TN,
      cerrado_en: TN,
    })`SELECT id, desde::text AS desde, estado::text AS estado, bolsa_total::text AS bolsa_total, cerrado_por::text AS cerrado_por, cerrado_en::text AS cerrado_en FROM gerencia_periodo ORDER BY desde`;
    return filas.map((f) => ({
      id: f.id,
      mes: mesDe(f.desde),
      estado: f.estado as Periodo['estado'],
      bolsa_total: f.bolsa_total === null ? null : Number(f.bolsa_total),
      cerrado_por: f.cerrado_por,
      cerrado_en: f.cerrado_en,
    }));
  }

  /** Meses que corresponde mostrar: desde el de inicio hasta el mes actual (Lima). */
  async mesesVigentes(): Promise<string[]> {
    return mesesEntre(await this.mesInicio(), mesDe(hoyLima()));
  }

  private cierresDe(periodos: readonly Periodo[]): CierreDeMes[] {
    return periodos.filter((p) => p.estado === 'CERRADO' && p.cerrado_en).map((p) => ({ mes: p.mes, cerradoEn: new Date(p.cerrado_en as string).toISOString() }));
  }

  /** Vista de uno o varios meses. Los cerrados salen de lo guardado; los abiertos se calculan con una sola lectura de pagos y obras. */
  async vistas(meses: readonly string[]): Promise<Map<string, VistaMes>> {
    const salida = new Map<string, VistaMes>();
    if (meses.length === 0) return salida;
    const periodos = await this.periodos();
    const cerrados = new Set(periodos.filter((p) => p.estado === 'CERRADO').map((p) => p.mes));
    const abiertos = meses.filter((m) => !cerrados.has(m));

    const obras = await listarObrasParaReparto(this.sql);
    const nombres = new Map(obras.map((o) => [o.idCentroCosto, o.centroCosto]));
    const ctx = await this.clasificacion.contexto();

    if (abiertos.length > 0) {
      const inicio = await this.mesInicio();
      const bolsa = await cargarPagosComunes(this.sql, primerDia(inicio), ultimoDia(abiertos[abiertos.length - 1]));
      const cierres = this.cierresDe(periodos);
      for (const mes of abiertos) salida.set(mes, this.previa(mes, bolsa.pagos, bolsa.sinTipoCambio, cierres, obras, ctx));
    }
    for (const mes of meses.filter((m) => cerrados.has(m))) {
      const p = periodos.find((x) => x.mes === mes)!;
      salida.set(mes, await this.guardada(p, obras, nombres, ctx));
    }
    return salida;
  }

  private previa(mes: string, pagosTodos: readonly PagoDeLaBolsa[], sinTipoCambio: number, cierres: readonly CierreDeMes[], obras: readonly ObraParaReparto[], ctx: ContextoConFormas): VistaMes {
    const pagos = pagosTodos.filter((p) => mesDelPago(p.fechaPago, new Date(p.registradoEn).toISOString(), cierres) === mes);
    const rubros = new Map<number, RubroDeLaBolsa>();
    const gastos: GastoARepartir[] = [];
    const sinRubro: PagoSinRubro[] = [];
    for (const p of pagos) {
      const reclasificado = ctx.reclasificaciones.get(claveReclasificacion.pago(p.idPago)) ?? ctx.reclasificaciones.get(claveReclasificacion.documento(p.idDocumento));
      const { idRubro } = ctx.clasificar({
        idRubroReclasificado: reclasificado,
        idCategoria: p.idCategoria,
        idProveedor: p.idAnexo,
        idCentroCosto: p.idCentroCosto,
        claseDocumento: p.claseDocumento,
      });
      const rubro = idRubro === null ? undefined : ctx.rubros.get(idRubro);
      if (!rubro || idRubro === null) {
        sinRubro.push({ id_pago: p.idPago, id_documento: p.idDocumento, clase_documento: p.claseDocumento, fecha_pago: p.fechaPago, monto: p.monto });
        continue;
      }
      const forma: 'COMUN' | 'PERSONA' = ctx.formas.get(idRubro) === 'PERSONA' ? 'PERSONA' : 'COMUN';
      gastos.push({ idRubro, forma, idAnexo: p.idAnexo, monto: p.monto });
      const fila = rubros.get(idRubro) ?? { id_rubro: idRubro, codigo: rubro.codigo, nombre: rubro.nombre, bloque: rubro.bloque as BloqueRubro, forma, monto: 0, pagos: 0 };
      fila.monto = r2(fila.monto + p.monto);
      fila.pagos += 1;
      rubros.set(idRubro, fila);
    }

    const pesos = obras.map((o) => ({ obra: o, ...pesoObra({ inicio: o.inicio, finReal: o.finReal, enEjecucion: o.enEjecucion, meta: o.meta }, mes) }));
    const reparto = repartir(gastos, pesos.map((x) => ({ idCentroCosto: x.obra.idCentroCosto, peso: x.peso, personas: x.obra.personas })));
    const nombres = new Map(obras.map((o) => [o.idCentroCosto, o.centroCosto]));
    return {
      mes,
      desde: primerDia(mes),
      hasta: ultimoDia(mes),
      estado: 'ABIERTO',
      provisional: true,
      bolsa_total: r2(gastos.reduce((a, g) => a + g.monto, 0)),
      rubros: [...rubros.values()].sort((a, b) => b.monto - a.monto),
      sin_rubro: sinRubro,
      obras: pesos.filter((x) => x.dias > 0).map((x) => ({ id_centro_costo: x.obra.idCentroCosto, centro_costo: x.obra.centroCosto, dias: x.dias, peso: r2(x.peso), recibe: x.peso > 0 })),
      asignaciones: reparto.asignaciones.map((a) => this.conNombres(a, nombres, ctx)),
      cerrado_por: null,
      cerrado_en: null,
      avisos: {
        monto_sin_asignar: r2(reparto.sinReceptor.reduce((a, g) => a + g.monto, 0)),
        personas_sin_obra: reparto.personasSinObra.length,
        importes_sin_tipo_cambio: sinTipoCambio,
      },
    };
  }

  private conNombres(a: Asignacion, nombres: ReadonlyMap<number, string>, ctx: ContextoConFormas): AsignacionDelMes {
    const rubro = ctx.rubros.get(a.idRubro);
    return {
      id_centro_costo: a.idCentroCosto,
      id_rubro: a.idRubro,
      id_anexo: a.idAnexo,
      peso: a.peso,
      monto: a.monto,
      centro_costo: nombres.get(a.idCentroCosto) ?? `CC ${a.idCentroCosto}`,
      rubro_codigo: rubro?.codigo ?? '',
      rubro_nombre: rubro?.nombre ?? '',
      bloque: (rubro?.bloque ?? 'DIRECTO') as BloqueRubro,
    };
  }

  private async guardada(p: Periodo, obras: readonly ObraParaReparto[], nombres: ReadonlyMap<number, string>, ctx: ContextoConFormas): Promise<VistaMes> {
    const q = sqlTag(this.sql);
    const filas = await q.rows<{ id_centro_costo: number; id_rubro: number; id_anexo: number | null; peso: string; monto: string }>({
      id_centro_costo: I,
      id_rubro: I,
      id_anexo: IN,
      peso: T,
      monto: T,
    })`SELECT id_centro_costo, id_rubro, id_anexo, peso::text AS peso, monto::text AS monto FROM gerencia_asignacion WHERE id_periodo = ${p.id}::int ORDER BY id_centro_costo, id_rubro, id_anexo`;
    const asignaciones = filas.map((f) =>
      this.conNombres({ idCentroCosto: f.id_centro_costo, idRubro: f.id_rubro, idAnexo: f.id_anexo, peso: Number(f.peso), monto: Number(f.monto) }, nombres, ctx),
    );
    const rubros = new Map<number, RubroDeLaBolsa>();
    for (const a of asignaciones) {
      const fila = rubros.get(a.id_rubro) ?? { id_rubro: a.id_rubro, codigo: a.rubro_codigo, nombre: a.rubro_nombre, bloque: a.bloque, forma: ctx.formas.get(a.id_rubro) === 'PERSONA' ? 'PERSONA' : 'COMUN', monto: 0, pagos: 0 } as RubroDeLaBolsa;
      fila.monto = r2(fila.monto + a.monto);
      rubros.set(a.id_rubro, fila);
    }
    const pesos = obras.map((o) => ({ o, ...pesoObra({ inicio: o.inicio, finReal: o.finReal, enEjecucion: o.enEjecucion, meta: o.meta }, p.mes) }));
    return {
      mes: p.mes,
      desde: primerDia(p.mes),
      hasta: ultimoDia(p.mes),
      estado: 'CERRADO',
      provisional: false,
      bolsa_total: p.bolsa_total ?? r2(asignaciones.reduce((a, x) => a + x.monto, 0)),
      rubros: [...rubros.values()].sort((a, b) => b.monto - a.monto),
      sin_rubro: [],
      obras: pesos.filter((x) => asignaciones.some((a) => a.id_centro_costo === x.o.idCentroCosto)).map((x) => ({ id_centro_costo: x.o.idCentroCosto, centro_costo: x.o.centroCosto, dias: x.dias, peso: r2(x.peso), recibe: true })),
      asignaciones,
      cerrado_por: p.cerrado_por,
      cerrado_en: p.cerrado_en,
      avisos: { monto_sin_asignar: 0, personas_sin_obra: 0, importes_sin_tipo_cambio: 0 },
    };
  }

  /**
   * Lo que cada obra carga por el reparto: meses cerrados y vista previa de los abiertos, desde el mes de inicio hasta hoy (RN-19).
   * `provisionales` lista los meses que todavía son vista previa.
   */
  async asignacionesPorObra(): Promise<{ porObra: Map<number, LineaGasto[]>; provisionales: string[] }> {
    const vistas = await this.vistas(await this.mesesVigentes());
    const porObra = new Map<number, LineaGasto[]>();
    for (const v of vistas.values()) {
      for (const a of v.asignaciones) {
        const lista = porObra.get(a.id_centro_costo) ?? [];
        lista.push({ idRubro: a.id_rubro, codigo: a.rubro_codigo, nombre: a.rubro_nombre, bloque: a.bloque, monto: a.monto });
        porObra.set(a.id_centro_costo, lista);
      }
    }
    return { porObra, provisionales: [...vistas.values()].filter((v) => v.provisional).map((v) => v.mes) };
  }
}
