import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { DB, type Database } from '../../../prisma/prisma.module.js';
import { AlmacenSql, I, IN, T, TN, sqlTag } from '../../almacen/shared/almacen-sql.js';
import { InventarioLedger } from '../../almacen/shared/inventario-ledger.js';
import { buscarObra } from '../fuentes/obras.js';
import { mesDe, hoyLima, primerDia } from '../shared/fechas.js';
import type { BloqueRubro } from '../shared/clasificar.js';
import type { LineaGasto } from '../shared/resultado-obra.js';
import { ClasificacionService } from '../configuracion/clasificacion.service.js';
import { CierreService } from '../cierre/cierre.service.js';
import type { AnularAjusteDto, CrearAjusteDto } from './ajustes.dto.js';

export interface AjusteFila {
  id: number;
  numero: string;
  tipo: 'CARGO' | 'RECLASIFICACION';
  mes: string;
  estado: 'VIGENTE' | 'ANULADO';
  id_rubro: number | null;
  rubro_codigo: string | null;
  rubro_nombre: string | null;
  id_centro_costo: number | null;
  centro_costo: string | null;
  monto: number | null;
  id_pago: number | null;
  id_linea_documento: number | null;
  id_documento_origen: number | null;
  motivo: string;
  motivo_anulacion: string | null;
  por: string | null;
  en: string;
}

export interface FiltroAjustes {
  mes?: string;
  tipo?: string;
  estado?: string;
  id_centro_costo?: number;
}

/**
 * Cargos de un conjunto de obras: costo sin documento que Gerencia anota a mano (plan 18). Solo los vigentes; entran al resultado de
 * la obra en el rubro indicado.
 */
export async function cargosPorObra(sql: AlmacenSql, ids: readonly number[]): Promise<Map<number, LineaGasto[]>> {
  const salida = new Map<number, LineaGasto[]>();
  if (ids.length === 0) return salida;
  const q = sqlTag(sql);
  const filas = await q.rows<{ cc: number; id_rubro: number; codigo: string; nombre: string; bloque: string; monto: string }>({ cc: I, id_rubro: I, codigo: T, nombre: T, bloque: T, monto: T })`
    SELECT a.id_centro_costo AS cc, r.id AS id_rubro, r.codigo::text AS codigo, r.nombre::text AS nombre, r.bloque::text AS bloque, a.monto::text AS monto
      FROM gerencia_ajuste a JOIN gerencia_rubro r ON r.id = a.id_rubro
     WHERE a.tipo = 'CARGO' AND a.estado = 'VIGENTE' AND a.id_centro_costo = ANY(string_to_array(${ids.join(',')}::text, ',')::int[])
     ORDER BY a.id`;
  for (const f of filas) {
    const lista = salida.get(f.cc) ?? [];
    lista.push({ idRubro: f.id_rubro, codigo: f.codigo, nombre: f.nombre, bloque: f.bloque as BloqueRubro, monto: Number(f.monto) });
    salida.set(f.cc, lista);
  }
  return salida;
}

/** Ajustes gerenciales (plan 18, `AJG-`): cargos y reclasificaciones que corrigen el análisis sin tocar ningún documento. */
@Injectable()
export class AjustesHandler {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly sql: AlmacenSql,
    private readonly ledger: InventarioLedger,
    private readonly cierre: CierreService,
    private readonly clasificacion: ClasificacionService,
  ) {}

  async listar(f: FiltroAjustes): Promise<{ ajustes: AjusteFila[] }> {
    const q = sqlTag(this.sql);
    const mes = f.mes && /^\d{4}-(0[1-9]|1[0-2])$/.test(f.mes) ? primerDia(f.mes) : '';
    const filas = await q.rows<{
      id: number;
      numero: string;
      tipo: string;
      mes: string;
      estado: string;
      id_rubro: number | null;
      rubro_codigo: string | null;
      rubro_nombre: string | null;
      id_centro_costo: number | null;
      centro_costo: string | null;
      monto: string | null;
      id_pago: number | null;
      id_linea_documento: number | null;
      id_documento_origen: number | null;
      motivo: string;
      motivo_anulacion: string | null;
      por: string | null;
      en: string;
    }>({
      id: I, numero: T, tipo: T, mes: T, estado: T, id_rubro: IN, rubro_codigo: TN, rubro_nombre: TN, id_centro_costo: IN, centro_costo: TN, monto: TN,
      id_pago: IN, id_linea_documento: IN, id_documento_origen: IN, motivo: T, motivo_anulacion: TN, por: TN, en: T,
    })`
      SELECT a.id, a.numero::text AS numero, a.tipo::text AS tipo, a.mes::text AS mes, a.estado::text AS estado, a.id_rubro, r.codigo::text AS rubro_codigo,
             r.nombre::text AS rubro_nombre, a.id_centro_costo, cc.centro_costo::text AS centro_costo, a.monto::text AS monto, a.id_pago,
             a.id_linea_documento, a.id_documento_origen, a.motivo::text AS motivo, a.motivo_anulacion::text AS motivo_anulacion,
             a.por::text AS por, a.en::text AS en
        FROM gerencia_ajuste a
        LEFT JOIN gerencia_rubro r ON r.id = a.id_rubro
        LEFT JOIN "CentroCostos" cc ON cc.id = a.id_centro_costo
       WHERE (${mes}::text = '' OR a.mes = NULLIF(${mes}::text, '')::date)
         AND (${f.tipo ?? ''}::text = '' OR a.tipo::text = ${f.tipo ?? ''}::text)
         AND (${f.estado ?? ''}::text = '' OR a.estado::text = ${f.estado ?? ''}::text)
         AND (${f.id_centro_costo ?? 0}::int = 0 OR a.id_centro_costo = ${f.id_centro_costo ?? 0}::int)
       ORDER BY a.id DESC`;
    return {
      ajustes: filas.map((a) => ({
        ...a,
        tipo: a.tipo as AjusteFila['tipo'],
        estado: a.estado as AjusteFila['estado'],
        mes: mesDe(a.mes),
        monto: a.monto === null ? null : Number(a.monto),
      })),
    };
  }

  /** Un mes cerrado está fijo: para ajustarlo hay que reabrirlo. */
  private async exigirMesAbierto(mes: string): Promise<void> {
    const inicio = await this.cierre.mesInicio();
    if (mes < inicio) throw new BadRequestException(`El análisis empieza en ${inicio}`);
    if (mes > mesDe(hoyLima())) throw new BadRequestException('El mes todavía no empieza');
    const q = sqlTag(this.sql);
    const [p] = await q.rows<{ estado: string }>({ estado: T })`SELECT estado::text AS estado FROM gerencia_periodo WHERE desde = ${primerDia(mes)}::date`;
    if (p?.estado === 'CERRADO') throw new ConflictException({ message: `El mes ${mes} está cerrado: reábralo para ajustarlo`, code: 'MES_CERRADO' });
  }

  async crear(dto: CrearAjusteDto, usuario?: string): Promise<AjusteFila> {
    await this.exigirMesAbierto(dto.mes);
    const ctx = await this.clasificacion.contexto();
    const rubro = ctx.rubros.get(dto.id_rubro);
    if (!rubro) throw new BadRequestException('El rubro no existe');
    const q = sqlTag(this.sql);
    const [activo] = await q.rows<{ activo: boolean }>({ activo: { codecId: 'pg/bool@1', nullable: false } })`SELECT activo FROM gerencia_rubro WHERE id = ${dto.id_rubro}::int`;
    if (!activo?.activo) throw new BadRequestException('El rubro está inactivo');

    if (dto.tipo === 'CARGO') {
      if (!dto.id_centro_costo) throw new BadRequestException('Indique la obra que carga el costo');
      if (!dto.monto) throw new BadRequestException('Indique el importe del cargo');
      if (dto.id_pago || dto.id_linea_documento || dto.id_documento_origen) throw new BadRequestException('Un cargo no se refiere a un pago ni a un documento');
      if (!(await buscarObra(this.sql, dto.id_centro_costo))) throw new NotFoundException('La obra no existe o todavía no tiene un presupuesto aprobado');
    } else {
      const blancos = [dto.id_pago, dto.id_linea_documento, dto.id_documento_origen].filter((x) => x);
      if (blancos.length !== 1) throw new BadRequestException('Indique exactamente uno: el pago, la línea o el documento que se reclasifica');
      if (dto.id_centro_costo || dto.monto) throw new BadRequestException('Una reclasificación no lleva obra ni importe');
      await this.exigirExistencia(dto);
    }

    const id = await this.db.transaction(async (tx) => {
      const t = sqlTag(this.sql);
      const numero = await this.ledger.siguienteNumeroAnual(tx, 'AJG');
      if (dto.tipo === 'RECLASIFICACION') {
        // Una sola reclasificación vigente por pago, línea o documento: la nueva reemplaza a la anterior.
        await t.run(tx)`
          UPDATE gerencia_ajuste SET estado = 'ANULADO', motivo_anulacion = ${`Reemplazada por ${numero}`}::text
           WHERE tipo = 'RECLASIFICACION' AND estado = 'VIGENTE'
             AND COALESCE(id_pago, 0) = ${dto.id_pago ?? 0}::int AND COALESCE(id_linea_documento, 0) = ${dto.id_linea_documento ?? 0}::int
             AND COALESCE(id_documento_origen, 0) = ${dto.id_documento_origen ?? 0}::int`;
      }
      const [fila] = await t.rows<{ id: number }>({ id: I }, tx)`
        INSERT INTO gerencia_ajuste (numero, tipo, mes, id_centro_costo, id_rubro, monto, id_documento_origen, id_linea_documento, id_pago, motivo, estado, por)
        VALUES (${numero}::text, ${dto.tipo}::text, ${primerDia(dto.mes)}::date, NULLIF(${dto.id_centro_costo ?? 0}::int, 0), ${dto.id_rubro}::int,
                NULLIF(${dto.monto === undefined ? '' : String(dto.monto)}::text, '')::numeric, NULLIF(${dto.id_documento_origen ?? 0}::int, 0),
                NULLIF(${dto.id_linea_documento ?? 0}::int, 0), NULLIF(${dto.id_pago ?? 0}::int, 0), ${dto.motivo.trim()}::text, 'VIGENTE', NULLIF(${usuario ?? ''}::text, ''))
        RETURNING id`;
      return fila.id;
    });
    return this.obtener(id);
  }

  private async exigirExistencia(dto: CrearAjusteDto): Promise<void> {
    const q = sqlTag(this.sql);
    let existe = false;
    if (dto.id_pago) existe = (await q.rows<{ id: number }>({ id: I })`SELECT id FROM pago WHERE id = ${dto.id_pago}::int`).length > 0;
    else if (dto.id_linea_documento) existe = (await q.rows<{ id: number }>({ id: I })`SELECT id FROM "ordenCompraDetalle" WHERE id = ${dto.id_linea_documento}::int`).length > 0;
    else if (dto.id_documento_origen) existe = (await q.rows<{ id: number }>({ id: I })`SELECT id FROM "documentosOrigen" WHERE id = ${dto.id_documento_origen}::int`).length > 0;
    if (!existe) throw new NotFoundException('El pago, la línea o el documento no existe');
  }

  async obtener(id: number): Promise<AjusteFila> {
    const todos = (await this.listar({})).ajustes;
    const fila = todos.find((a) => a.id === id);
    if (!fila) throw new NotFoundException('El ajuste no existe');
    return fila;
  }

  async anular(id: number, dto: AnularAjusteDto): Promise<AjusteFila> {
    const actual = await this.obtener(id);
    if (actual.estado === 'ANULADO') throw new ConflictException({ message: 'El ajuste ya está anulado', code: 'AJUSTE_ANULADO' });
    await this.exigirMesAbierto(actual.mes);
    await this.db.transaction(async (tx) => {
      await sqlTag(this.sql).run(tx)`UPDATE gerencia_ajuste SET estado = 'ANULADO', motivo_anulacion = ${dto.motivo.trim()}::text WHERE id = ${id}::int`;
    });
    return this.obtener(id);
  }
}
