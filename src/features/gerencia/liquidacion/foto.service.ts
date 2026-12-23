import { Injectable, NotFoundException } from '@nestjs/common';
import { AlmacenSql, T, TN, sqlTag, type Tx } from '../../almacen/shared/almacen-sql.js';
import { CierreService } from '../cierre/cierre.service.js';
import { buscarObra } from '../fuentes/obras.js';
import { ObrasHandler, type ObraDetalle } from '../obras/obras.handler.js';
import { OperativoHandler, type OperativoObra } from '../obras/operativo.handler.js';
import { mesesPendientes, mesesRequeridos } from './costos.js';

/** Lo que se guarda al liquidar: el resultado completo y el resultado por paquete, tal como estaban ese día. */
export interface DatosFoto {
  resultado: ObraDetalle;
  operativo: OperativoObra;
}

export interface FotoEconomica {
  id_centro_costo: number;
  /** ISO del momento en que se liquidó. */
  en: string;
  por: string | null;
  comercial: number | null;
  costo_total: number;
  utilidad: number | null;
  /** La obra no tenía Comercial al liquidar: la foto no trae margen ni utilidad. */
  comercial_pendiente: boolean;
  datos: DatosFoto;
}

/** Lo que cambió después de liquidar: lo vivo menos lo congelado. */
export interface PosteriorALaLiquidacion {
  costo_total: number;
  utilidad: number | null;
}

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/**
 * Costos al liquidar (plan 18, RN-15): qué meses faltan cerrar y la **foto económica**, que se guarda al liquidar y ya no cambia. Lo que
 * llegue después se muestra aparte como «posterior a la liquidación».
 */
@Injectable()
export class FotoService {
  constructor(
    private readonly sql: AlmacenSql,
    private readonly cierre: CierreService,
    private readonly obras: ObrasHandler,
    private readonly operativo: OperativoHandler,
  ) {}

  /** Meses sin cerrar entre el inicio de la obra y el de su fin real. Una obra sin presupuesto aprobado no tiene análisis y no exige nada. */
  async costosPendientes(idCentroCosto: number): Promise<string[]> {
    const obra = await buscarObra(this.sql, idCentroCosto);
    if (!obra) return [];
    const requeridos = mesesRequeridos({ mesInicioReparto: await this.cierre.mesInicio(), inicioObra: obra.fecha_inicio, finReal: obra.fecha_fin_real });
    if (requeridos.length === 0) return [];
    const cerrados = new Set((await this.cierre.periodos()).filter((p) => p.estado === 'CERRADO').map((p) => p.mes));
    return mesesPendientes(requeridos, cerrados);
  }

  /** Guarda la foto de la obra dentro de la transacción de «Liquidar». Una obra sin análisis (sin presupuesto aprobado) no tiene foto. */
  async congelar(tx: Tx, idCentroCosto: number, usuario?: string): Promise<boolean> {
    if (!(await buscarObra(this.sql, idCentroCosto))) return false;
    const [resultado, operativo] = await Promise.all([this.obras.resultado(idCentroCosto), this.operativo.operativo(idCentroCosto)]);
    const r = resultado.resultado;
    const costoTotal = r2(r.costo_directo.monto + r.marginado_resultante.monto);
    const datos: DatosFoto = { resultado, operativo };
    await sqlTag(this.sql).run(tx)`
      INSERT INTO gerencia_foto_obra (id_centro_costo, datos, comercial, costo_total, utilidad, por, en)
      VALUES (${idCentroCosto}::int, ${JSON.stringify(datos)}::jsonb, NULLIF(${r.comercial === null ? '' : String(r.comercial)}::text, '')::numeric,
              ${String(costoTotal)}::numeric, NULLIF(${r.utilidad === null ? '' : String(r.utilidad.monto)}::text, '')::numeric, NULLIF(${usuario ?? ''}::text, ''), now())
      ON CONFLICT (id_centro_costo) DO UPDATE
         SET datos = EXCLUDED.datos, comercial = EXCLUDED.comercial, costo_total = EXCLUDED.costo_total, utilidad = EXCLUDED.utilidad, por = EXCLUDED.por, en = now()`;
    return true;
  }

  async leer(idCentroCosto: number): Promise<FotoEconomica | null> {
    const q = sqlTag(this.sql);
    const [f] = await q.rows<{ datos: string; comercial: string | null; costo_total: string; utilidad: string | null; por: string | null; en: string }>({
      datos: T,
      comercial: TN,
      costo_total: T,
      utilidad: TN,
      por: TN,
      en: T,
    })`SELECT datos::text AS datos, comercial::text AS comercial, costo_total::text AS costo_total, utilidad::text AS utilidad, por::text AS por, en::text AS en
         FROM gerencia_foto_obra WHERE id_centro_costo = ${idCentroCosto}::int`;
    if (!f) return null;
    return {
      id_centro_costo: idCentroCosto,
      en: f.en,
      por: f.por,
      comercial: f.comercial === null ? null : Number(f.comercial),
      costo_total: Number(f.costo_total),
      utilidad: f.utilidad === null ? null : Number(f.utilidad),
      comercial_pendiente: f.comercial === null,
      datos: JSON.parse(f.datos) as DatosFoto,
    };
  }

  /** Lo vivo menos lo congelado: lo que llegó después de liquidar. */
  async posterior(foto: FotoEconomica): Promise<PosteriorALaLiquidacion> {
    const vivo = await this.obras.resultado(foto.id_centro_costo).catch((e: unknown) => {
      if (e instanceof NotFoundException) return null;
      throw e;
    });
    if (!vivo) return { costo_total: 0, utilidad: null };
    const costoVivo = r2(vivo.resultado.costo_directo.monto + vivo.resultado.marginado_resultante.monto);
    const utilidadVivo = vivo.resultado.utilidad?.monto ?? null;
    return {
      costo_total: r2(costoVivo - foto.costo_total),
      utilidad: utilidadVivo !== null && foto.utilidad !== null ? r2(utilidadVivo - foto.utilidad) : null,
    };
  }
}
