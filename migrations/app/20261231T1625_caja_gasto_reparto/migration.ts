#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/43346d2fc6dcfa63894ed34b1d408615e71a7126ec5575f2d34d5252bff7f339/contract';
import startContract from '../../snapshots/43346d2fc6dcfa63894ed34b1d408615e71a7126ec5575f2d34d5252bff7f339/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/e5be77db006ff2ac4c9c1f991d241df5e45073f0a83a3f000c48c8bd75b2739a/contract';
import endContract from '../../snapshots/e5be77db006ff2ac4c9c1f991d241df5e45073f0a83a3f000c48c8bd75b2739a/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, lit, primaryKey, rawSql } from '@prisma/orm-postgres/migration';

// Plan 23 (F1): reparto de un gasto de caja chica entre obras y paquetes. Los gastos que ya tienen centro de costos quedan con una fila por
// su monto completo y sin paquete, para que todas las lecturas por obra salgan del reparto. Los anteriores sin centro de costos no llevan fila.
const FILAS_EXISTENTES = rawSql({
  id: 'data.caja_gasto_reparto.existentes',
  label: 'Una fila de reparto por cada gasto que ya tiene centro de costos',
  summary: 'Copia obra y monto de caja_gasto a caja_gasto_reparto',
  operationClass: 'data',
  target: { id: 'postgres', details: { schema: 'public', objectType: 'table', name: 'caja_gasto_reparto' } },
  precheck: [],
  execute: [
    {
      description: 'Insertar la fila de cada gasto',
      sql: `INSERT INTO "public"."caja_gasto_reparto" ("id_gasto", "orden", "id_centro_costo", "monto")
            SELECT g."id", 0, g."id_centro_costo", g."monto" FROM "public"."caja_gasto" g
             WHERE g."id_centro_costo" IS NOT NULL
               AND NOT EXISTS (SELECT 1 FROM "public"."caja_gasto_reparto" r WHERE r."id_gasto" = g."id")
             ORDER BY g."id"`,
      params: [],
    },
  ],
  postcheck: [],
});

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'caja_gasto_reparto',
        columns: [
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_centro_costo', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_contrato', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('id_gasto', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_ppto_paquete', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('monto', 'numeric', { notNull: true, codecRef: { codecId: 'pg/numeric@1' } }),
          col('orden', 'int4', {
            notNull: true,
            default: lit(0),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('porcentaje_deducible', 'numeric', {
            notNull: true,
            default: lit('0'),
            codecRef: { codecId: 'pg/numeric@1' },
          }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createIndex({
        schema: 'public',
        table: 'caja_gasto_reparto',
        index: 'caja_gasto_reparto_id_centro_costo_idx_8c84570b',
        columns: ['id_centro_costo'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'caja_gasto_reparto',
        index: 'caja_gasto_reparto_id_gasto_idx_49186d3a',
        columns: ['id_gasto'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'caja_gasto_reparto',
        index: 'caja_gasto_reparto_id_ppto_paquete_idx_0712a876',
        columns: ['id_ppto_paquete'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'caja_gasto_reparto',
        foreignKey: {
          name: 'caja_gasto_reparto_id_gasto_fkey',
          columns: ['id_gasto'],
          references: { schema: 'public', table: 'caja_gasto', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'caja_gasto_reparto',
        foreignKey: {
          name: 'caja_gasto_reparto_id_ppto_paquete_fkey',
          columns: ['id_ppto_paquete'],
          references: { schema: 'public', table: 'ppto_paquete', columns: ['id'] },
          onDelete: 'setNull',
        },
      }),
      FILAS_EXISTENTES,
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
