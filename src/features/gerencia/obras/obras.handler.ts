import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { DB, type Database } from '../../../prisma/prisma.module.js';
import { AlmacenSql, sqlTag } from '../../almacen/shared/almacen-sql.js';
import { cargosPorObra } from '../ajustes/ajustes.handler.js';
import { CierreService } from '../cierre/cierre.service.js';
import { ClasificacionService } from '../configuracion/clasificacion.service.js';
import { cargarGastosObras } from '../fuentes/gastos.js';
import { buscarObra, historialComercial, listarObras, type ComercialHistorial, type ObraFila } from '../fuentes/obras.js';
import { clasificarGastos } from '../shared/gastos.js';
import { calcularResultadoObra, type ResultadoObra } from '../shared/resultado-obra.js';
import type { RegistrarComercialDto } from './obras.dto.js';

export interface ObraResumen {
  id_centro_costo: number;
  centro_costo: string;
  principal: string | null;
  estado: string | null;
  fecha_inicio: string | null;
  fecha_fin_real: string | null;
  id_tipo_obra: number | null;
  tipo_obra: string | null;
  meta: number;
  comercial: number | null;
  costo_directo: number;
  /** Costo directo + indirectos + GG fijos + GG variables. */
  costo_total: number;
  utilidad: number | null;
  utilidad_pct: number | null;
}

export interface ObraDetalle {
  obra: ObraFila;
  resultado: ResultadoObra;
  comercial: { vigente: ComercialHistorial | null; historial: ComercialHistorial[] };
  avisos: {
    /** Gastos de documentos que no cumplen ninguna regla: se cuentan como costo directo, hay que clasificarlos. */
    gastos_sin_rubro: number;
    /** Importes en otra moneda sin tipo de cambio: no están en las sumas. */
    importes_sin_tipo_cambio: number;
    /** Meses del reparto de gastos comunes que todavía no se cerraron: su parte es vista previa (RN-19). */
    meses_provisionales: string[];
  };
}

@Injectable()
export class ObrasHandler {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly sql: AlmacenSql,
    private readonly clasificacion: ClasificacionService,
    private readonly cierre: CierreService,
  ) {}

  private async calcular(obras: readonly ObraFila[]) {
    const ids = obras.map((o) => o.id_centro_costo);
    const [ctx, gastos, reparto, cargos] = await Promise.all([
      this.clasificacion.contexto(),
      cargarGastosObras(this.sql, ids),
      this.cierre.asignacionesPorObra(),
      cargosPorObra(this.sql, ids),
    ]);
    const resultados = new Map<number, { resultado: ResultadoObra; sinRubro: number }>();
    for (const o of obras) {
      const { lineas, sinRubro } = clasificarGastos(gastos.porObra.get(o.id_centro_costo) ?? [], ctx);
      // Lo que la obra carga por el reparto de gastos comunes (meses cerrados y vista previa de los abiertos, RN-19) y por los cargos a mano.
      const todas = [...lineas, ...(reparto.porObra.get(o.id_centro_costo) ?? []), ...(cargos.get(o.id_centro_costo) ?? [])];
      resultados.set(o.id_centro_costo, { resultado: calcularResultadoObra({ comercial: o.comercial, meta: o.meta, gastos: todas }), sinRubro });
    }
    return { resultados, sinTipoCambio: gastos.sinTipoCambio, mesesProvisionales: reparto.provisionales };
  }

  async listar(): Promise<{ obras: ObraResumen[] }> {
    const obras = await listarObras(this.sql);
    const { resultados } = await this.calcular(obras);
    return {
      obras: obras.map((o) => {
        const { resultado: r } = resultados.get(o.id_centro_costo)!;
        return {
          ...o,
          costo_directo: r.costo_directo.monto,
          costo_total: Math.round((r.costo_directo.monto + r.marginado_resultante.monto) * 100) / 100,
          utilidad: r.utilidad?.monto ?? null,
          utilidad_pct: r.utilidad?.pct ?? null,
        };
      }),
    };
  }

  async resultado(idCentroCosto: number): Promise<ObraDetalle> {
    const obra = await buscarObra(this.sql, idCentroCosto);
    if (!obra) throw new NotFoundException('La obra no existe o todavía no tiene un presupuesto aprobado');
    const [{ resultados, sinTipoCambio, mesesProvisionales }, historial] = await Promise.all([this.calcular([obra]), historialComercial(this.sql, idCentroCosto)]);
    const { resultado, sinRubro } = resultados.get(idCentroCosto)!;
    return {
      obra,
      resultado,
      comercial: { vigente: historial.find((h) => h.vigente) ?? null, historial },
      avisos: { gastos_sin_rubro: sinRubro, importes_sin_tipo_cambio: sinTipoCambio, meses_provisionales: mesesProvisionales },
    };
  }

  /**
   * Registra el Comercial de una obra (RN-02). El anterior queda en el historial; cambiar uno ya registrado exige motivo.
   * Lo escribe Gerencia a mano: el sistema no lo propone.
   */
  async registrarComercial(idCentroCosto: number, dto: RegistrarComercialDto, usuario?: string): Promise<ObraDetalle> {
    const obra = await buscarObra(this.sql, idCentroCosto);
    if (!obra) throw new NotFoundException('La obra no existe o todavía no tiene un presupuesto aprobado');
    const motivo = dto.motivo?.trim() ?? '';
    if (obra.comercial !== null && motivo === '') throw new BadRequestException('Indique el motivo del cambio del Comercial');

    await this.db.transaction(async (tx) => {
      const q = sqlTag(this.sql);
      // `vigente` NULL = histórico; el único (CC, vigente) deja un solo vigente por obra.
      await q.run(tx)`UPDATE gerencia_comercial SET vigente = NULL WHERE id_centro_costo = ${idCentroCosto}::int AND vigente IS TRUE`;
      await q.run(tx)`
        INSERT INTO gerencia_comercial (id_centro_costo, monto, referencia, motivo, por, vigente)
        VALUES (${idCentroCosto}::int, ${String(dto.monto)}::numeric, NULLIF(${dto.referencia?.trim() ?? ''}::text, ''), NULLIF(${motivo}::text, ''),
                NULLIF(${usuario ?? ''}::text, ''), true)`;
    });
    return this.resultado(idCentroCosto);
  }
}
