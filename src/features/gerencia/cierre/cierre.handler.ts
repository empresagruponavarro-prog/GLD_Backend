import { BadRequestException, ConflictException, Inject, Injectable } from '@nestjs/common';
import { DB, type Database } from '../../../prisma/prisma.module.js';
import { AlmacenSql, I, T, TN, sqlTag } from '../../almacen/shared/almacen-sql.js';
import { FORMATO_MES, hoyLima, mesDe, primerDia, ultimoDia } from '../shared/fechas.js';
import { CierreService, type VistaMes } from './cierre.service.js';

export interface ResumenMes {
  mes: string;
  estado: 'ABIERTO' | 'CERRADO';
  provisional: boolean;
  bolsa_total: number;
  sin_rubro: number;
  cerrado_por: string | null;
  cerrado_en: string | null;
  /** Se puede cerrar ahora: el mes terminó, los anteriores están cerrados y no quedan gastos sin rubro. */
  puede_cerrar: boolean;
}

/** Cierre mensual de costos (plan 18, RN-11): vista previa, cerrar y reabrir. */
@Injectable()
export class CierreHandler {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly sql: AlmacenSql,
    private readonly cierre: CierreService,
  ) {}

  private validarMes(mes: string): void {
    if (!FORMATO_MES.test(mes)) throw new BadRequestException('El mes debe tener el formato AAAA-MM');
  }

  async listar(): Promise<{ mes_inicio: string; meses: ResumenMes[] }> {
    const [mesInicio, meses] = await Promise.all([this.cierre.mesInicio(), this.cierre.mesesVigentes()]);
    const vistas = await this.cierre.vistas(meses);
    const hoy = hoyLima();
    let anterioresCerrados = true;
    const filas: ResumenMes[] = [];
    for (const mes of meses) {
      const v = vistas.get(mes)!;
      filas.push({
        mes,
        estado: v.estado,
        provisional: v.provisional,
        bolsa_total: v.bolsa_total,
        sin_rubro: v.sin_rubro.length,
        cerrado_por: v.cerrado_por,
        cerrado_en: v.cerrado_en,
        puede_cerrar: v.estado === 'ABIERTO' && anterioresCerrados && ultimoDia(mes) < hoy && v.sin_rubro.length === 0,
      });
      if (v.estado !== 'CERRADO') anterioresCerrados = false;
    }
    return { mes_inicio: mesInicio, meses: filas.reverse() };
  }

  async detalle(mes: string): Promise<VistaMes> {
    this.validarMes(mes);
    const inicio = await this.cierre.mesInicio();
    if (mes < inicio) throw new BadRequestException(`El reparto empieza en ${inicio}`);
    if (mes > mesDe(hoyLima())) throw new BadRequestException('El mes todavía no empieza');
    return (await this.cierre.vistas([mes])).get(mes)!;
  }

  async cerrar(mes: string, usuario?: string): Promise<VistaMes> {
    const vista = await this.detalle(mes);
    if (vista.estado === 'CERRADO') throw new ConflictException({ message: 'El mes ya está cerrado', code: 'MES_CERRADO' });
    if (ultimoDia(mes) >= hoyLima()) throw new ConflictException({ message: 'El mes todavía no terminó', code: 'MES_NO_TERMINADO' });
    const inicio = await this.cierre.mesInicio();
    const meses = await this.cierre.mesesVigentes();
    const abiertoAntes = (await this.cierre.vistas(meses.filter((m) => m < mes && m >= inicio))).values();
    for (const v of abiertoAntes) {
      if (v.estado !== 'CERRADO') throw new ConflictException({ message: `Cierre primero ${v.mes}`, code: 'MES_ANTERIOR_ABIERTO', mes: v.mes });
    }
    if (vista.sin_rubro.length > 0) {
      throw new ConflictException({ message: 'Hay pagos sin rubro: clasifíquelos (reglas o reclasificación) antes de cerrar', code: 'GASTOS_SIN_RUBRO', pagos: vista.sin_rubro });
    }

    await this.db.transaction(async (tx) => {
      const q = sqlTag(this.sql);
      const [fila] = await q.rows<{ id: number }>({ id: I }, tx)`
        INSERT INTO gerencia_periodo (desde, hasta, estado, bolsa_total, cerrado_por, cerrado_en)
        VALUES (${primerDia(mes)}::date, ${ultimoDia(mes)}::date, 'CERRADO', ${String(vista.bolsa_total)}::numeric, NULLIF(${usuario ?? ''}::text, ''), now())
        ON CONFLICT (desde) DO UPDATE SET estado = 'CERRADO', hasta = EXCLUDED.hasta, bolsa_total = EXCLUDED.bolsa_total, cerrado_por = EXCLUDED.cerrado_por, cerrado_en = now()
        RETURNING id`;
      await q.run(tx)`DELETE FROM gerencia_asignacion WHERE id_periodo = ${fila.id}::int`;
      for (const a of vista.asignaciones) {
        await q.run(tx)`
          INSERT INTO gerencia_asignacion (id_periodo, id_centro_costo, id_rubro, id_anexo, peso, monto)
          VALUES (${fila.id}::int, ${a.id_centro_costo}::int, ${a.id_rubro}::int, NULLIF(${a.id_anexo ?? 0}::int, 0), ${String(a.peso)}::numeric, ${String(a.monto)}::numeric)`;
      }
    });
    return this.detalle(mes);
  }

  async reabrir(mes: string, motivo: string, usuario?: string): Promise<VistaMes> {
    this.validarMes(mes);
    const q = sqlTag(this.sql);
    const [periodo] = await q.rows<{ id: number; estado: string }>({ id: I, estado: T })`
      SELECT id, estado::text AS estado FROM gerencia_periodo WHERE desde = ${primerDia(mes)}::date`;
    if (!periodo || periodo.estado !== 'CERRADO') throw new ConflictException({ message: 'El mes no está cerrado', code: 'MES_ABIERTO' });
    const [posterior] = await q.rows<{ desde: string }>({ desde: T })`SELECT desde::text AS desde FROM gerencia_periodo WHERE estado = 'CERRADO' AND desde > ${primerDia(mes)}::date ORDER BY desde LIMIT 1`;
    if (posterior) throw new ConflictException({ message: `Reabra primero ${mesDe(posterior.desde)}`, code: 'MES_POSTERIOR_CERRADO', mes: mesDe(posterior.desde) });
    const liquidadas = await q.rows<{ centro_costo: string | null }>({ centro_costo: TN })`
      SELECT DISTINCT cc.centro_costo::text AS centro_costo
        FROM gerencia_asignacion a JOIN "CentroCostos" cc ON cc.id = a.id_centro_costo
       WHERE a.id_periodo = ${periodo.id}::int AND cc.fecha_liquidacion IS NOT NULL`;
    if (liquidadas.length > 0) {
      throw new ConflictException({
        message: `No se puede reabrir: ya se liquidó ${liquidadas.map((l) => l.centro_costo).join(', ')}`,
        code: 'OBRA_LIQUIDADA',
        obras: liquidadas.map((l) => l.centro_costo),
      });
    }
    await this.db.transaction(async (tx) => {
      const t = sqlTag(this.sql);
      await t.run(tx)`DELETE FROM gerencia_asignacion WHERE id_periodo = ${periodo.id}::int`;
      await t.run(tx)`UPDATE gerencia_periodo SET estado = 'ABIERTO', bolsa_total = NULL, cerrado_por = NULL, cerrado_en = NULL WHERE id = ${periodo.id}::int`;
      await t.run(tx)`INSERT INTO gerencia_reapertura (id_periodo, motivo, por) VALUES (${periodo.id}::int, ${motivo.trim()}::text, NULLIF(${usuario ?? ''}::text, ''))`;
    });
    return this.detalle(mes);
  }
}
