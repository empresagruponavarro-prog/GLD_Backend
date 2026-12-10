import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { AuthUser } from '../../../platform/auth/jwt/auth-user.js';
import { DB, type Database } from '../../../prisma/prisma.module.js';
import { AlmacenSql, I, IN, T, TN, sqlTag, type Tx } from '../../almacen/shared/almacen-sql.js';
import { csv } from '../../almacen/shared/oc-saldos.js';
import { redondear } from '../../tesoreria/shared/tributos.js';
import type { GuardarRepartoCcDto, RepartoCcDto } from './reparto-cc.dto.js';

interface Cabecera {
  id: number;
  numero_documento: string | null;
  estado: string;
  id_centro_costo: number | null;
  moneda_simbolo: string | null;
  monto: string;
}

/**
 * Reparto del costo de una orden entre varios centros de costos (plan 18, RN-17): por ejemplo, el flete de un camión que reparte a tres
 * obras. La orden conserva su centro de costos principal para Tesorería y la recepción; el reparto solo cambia **a qué obras va el
 * costo** en Gerencia. Lo escribe quien registra la orden y se puede corregir mientras no esté anulada.
 */
@Injectable()
export class RepartoCcHandler {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly sql: AlmacenSql,
  ) {}

  async obtener(idDocumento: number, tx?: Tx): Promise<RepartoCcDto> {
    const q = sqlTag(this.sql);
    const [doc] = await q.rows<Cabecera>({ id: I, numero_documento: TN, estado: T, id_centro_costo: IN, moneda_simbolo: TN, monto: T }, tx)`
      SELECT id, COALESCE(NULLIF(numero_documento, ''), NULLIF(numero_oc, ''))::text AS numero_documento, estado::text AS estado, id_centro_costo,
             moneda_simbolo::text AS moneda_simbolo, COALESCE(monto, 0)::text AS monto
        FROM "documentosOrigen" WHERE id = ${idDocumento}::int`;
    if (!doc) throw new NotFoundException(`Documento de origen ${idDocumento} no encontrado`);
    const filas = await q.rows<{ id_centro_costo: number; centro_costo: string | null; monto: string; registrado_por: string | null; registrado_en: string | null }>(
      { id_centro_costo: I, centro_costo: TN, monto: T, registrado_por: TN, registrado_en: TN },
      tx,
    )`
      SELECT r.id_centro_costo, cc.centro_costo::text AS centro_costo, r.monto::text AS monto, r.registrado_por::text AS registrado_por, r.registrado_en::text AS registrado_en
        FROM documento_reparto_cc r LEFT JOIN "CentroCostos" cc ON cc.id = r.id_centro_costo
       WHERE r.id_documento_origen = ${idDocumento}::int ORDER BY r.id`;
    const total = Number(doc.monto);
    return {
      id_documento_origen: doc.id,
      numero_documento: doc.numero_documento,
      id_centro_costo: doc.id_centro_costo,
      moneda_simbolo: doc.moneda_simbolo,
      monto_documento: total,
      lineas: filas.map((f) => ({
        id_centro_costo: f.id_centro_costo,
        centro_costo: f.centro_costo,
        monto: Number(f.monto),
        porcentaje: total > 0 ? Math.round((Number(f.monto) / total) * 10000) / 100 : 0,
        registrado_por: f.registrado_por,
        registrado_en: f.registrado_en,
      })),
    };
  }

  async guardar(idDocumento: number, dto: GuardarRepartoCcDto, user?: AuthUser): Promise<RepartoCcDto> {
    await this.db.transaction(async (tx) => {
      const q = sqlTag(this.sql);
      const [doc] = await q.rows<{ estado: string; monto: string }>({ estado: T, monto: T }, tx)`
        SELECT estado::text AS estado, COALESCE(monto, 0)::text AS monto FROM "documentosOrigen" WHERE id = ${idDocumento}::int FOR UPDATE`;
      if (!doc) throw new NotFoundException(`Documento de origen ${idDocumento} no encontrado`);
      if (doc.estado === 'ANULADO') throw new ConflictException({ codigo: 'DOCUMENTO_ANULADO', message: 'La orden está anulada: no admite reparto' });

      const lineas = dto.lineas;
      if (lineas.length > 0) {
        const ids = lineas.map((l) => l.id_centro_costo);
        if (new Set(ids).size !== ids.length) throw new BadRequestException('Un centro de costos no puede repetirse en el reparto');
        const existentes = await q.rows<{ id: number }>({ id: I }, tx)`
          SELECT id FROM "CentroCostos" WHERE id = ANY(string_to_array(${csv(ids)}::text, ',')::int[])`;
        const faltan = ids.filter((id) => !existentes.some((e) => e.id === id));
        if (faltan.length > 0) throw new BadRequestException(`No existe el centro de costos ${faltan.join(', ')}`);
        const suma = lineas.reduce((acc, l) => acc + Math.round(l.monto * 100), 0);
        if (suma !== Math.round(redondear(Number(doc.monto)) * 100)) {
          throw new ConflictException({
            codigo: 'REPARTO_NO_CUADRA',
            message: `El reparto suma ${(suma / 100).toFixed(2)} y la orden vale ${redondear(Number(doc.monto)).toFixed(2)} sin IGV: deben ser iguales`,
          });
        }
      }

      await q.run(tx)`DELETE FROM documento_reparto_cc WHERE id_documento_origen = ${idDocumento}::int`;
      for (const l of lineas) {
        await q.run(tx)`
          INSERT INTO documento_reparto_cc (id_documento_origen, id_centro_costo, monto, registrado_por)
          VALUES (${idDocumento}::int, ${l.id_centro_costo}::int, ${l.monto.toFixed(2)}::numeric, ${user?.usuario ?? 'SISTEMA'}::text)`;
      }
    });
    return this.obtener(idDocumento);
  }
}
