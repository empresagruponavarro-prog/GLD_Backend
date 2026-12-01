#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/4b913d2781fcb9bd890286560cd8a4edfd1b530ba976dbae2143a00cc15f3555/contract';
import startContract from '../../snapshots/4b913d2781fcb9bd890286560cd8a4edfd1b530ba976dbae2143a00cc15f3555/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/eb69bebb299ffabb1a1de0f65532753b9f85e2cd0f3e44daf3723d30ae933518/contract';
import endContract from '../../snapshots/eb69bebb299ffabb1a1de0f65532753b9f85e2cd0f3e44daf3723d30ae933518/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, primaryKey, rawSql } from '@prisma/orm-postgres/migration';

/**
 * Plan 15 — Condiciones del contratista en las cotizaciones (garantía %, n.º de valorizaciones y meses de garantía; NULL = las del tipo
 * de servicio), avance semanal por paquete (`obra_paquete_semana`) y paquete en los documentos de origen, que los existentes toman de su FUR.
 * Las cotizaciones y los contratos que ya existen no se reescriben.
 */
export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'obra_paquete_semana',
        columns: [
          col('avance', 'numeric', { codecRef: { codecId: 'pg/numeric@1' } }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_centro_costo', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_paquete', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('numero_semana', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('registrado_en', 'timestamptz', {
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('registrado_por', 'character varying(255)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 255 } },
          }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.addColumn({
        schema: 'public',
        table: 'cotizacion',
        column: col('garantia_porcentaje', 'numeric', { codecRef: { codecId: 'pg/numeric@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'cotizacion',
        column: col('meses_garantia', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'cotizacion',
        column: col('numero_valorizaciones', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'documentosOrigen',
        column: col('id_ppto_paquete', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'ppto_cotizacion',
        column: col('garantia_porcentaje', 'numeric', { codecRef: { codecId: 'pg/numeric@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'ppto_cotizacion',
        column: col('meses_garantia', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'ppto_cotizacion',
        column: col('numero_valorizaciones', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
      this.addUnique({
        schema: 'public',
        table: 'obra_paquete_semana',
        constraint: 'obra_paquete_semana_id_paquete_numero_semana_key',
        columns: ['id_paquete', 'numero_semana'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'documentosOrigen',
        index: 'documentosOrigen_id_ppto_paquete_idx_0712a876',
        columns: ['id_ppto_paquete'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'obra_paquete_semana',
        index: 'obra_paquete_semana_id_centro_costo_idx_8c84570b',
        columns: ['id_centro_costo'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'obra_paquete_semana',
        index: 'obra_paquete_semana_id_paquete_idx_8ad43c5c',
        columns: ['id_paquete'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'documentosOrigen',
        foreignKey: {
          name: 'documentosOrigen_id_ppto_paquete_fkey',
          columns: ['id_ppto_paquete'],
          references: { schema: 'public', table: 'ppto_paquete', columns: ['id'] },
          onDelete: 'setNull',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'obra_paquete_semana',
        foreignKey: {
          name: 'obra_paquete_semana_id_centro_costo_fkey',
          columns: ['id_centro_costo'],
          references: { schema: 'public', table: 'CentroCostos', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'obra_paquete_semana',
        foreignKey: {
          name: 'obra_paquete_semana_id_paquete_fkey',
          columns: ['id_paquete'],
          references: { schema: 'public', table: 'ppto_paquete', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      rawSql({
        id: 'data.procura-condiciones.documentos-paquete',
        label: 'Los documentos de origen toman el paquete de su FUR',
        summary: 'documentosOrigen.id_ppto_paquete desde requerimiento.id_ppto_paquete',
        operationClass: 'data',
        target: { id: 'postgres', details: { schema: 'public', objectType: 'table', name: 'documentosOrigen' } },
        precheck: [],
        execute: [
          {
            description: 'documentos sin paquete cuyo FUR sí lo tiene',
            sql: `UPDATE "public"."documentosOrigen" d
                     SET "id_ppto_paquete" = r."id_ppto_paquete"
                    FROM "public"."requerimiento" r
                   WHERE r."id" = d."id_requerimiento" AND r."id_ppto_paquete" IS NOT NULL AND d."id_ppto_paquete" IS NULL`,
            params: [],
          },
        ],
        postcheck: [
          {
            description: 'ningún documento con FUR con paquete queda sin paquete',
            sql: `SELECT NOT EXISTS (
                    SELECT 1 FROM "public"."documentosOrigen" d JOIN "public"."requerimiento" r ON r."id" = d."id_requerimiento"
                     WHERE r."id_ppto_paquete" IS NOT NULL AND d."id_ppto_paquete" IS NULL
                  ) AS "result"`,
            params: [],
          },
        ],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
