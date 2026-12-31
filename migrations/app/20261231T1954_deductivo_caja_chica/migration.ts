#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/d35b2d6275d56fe2c42ac214277e7baf41a2873158ee2685a076c3f64ec3842a/contract';
import endContract from '../../snapshots/d35b2d6275d56fe2c42ac214277e7baf41a2873158ee2685a076c3f64ec3842a/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/e5be77db006ff2ac4c9c1f991d241df5e45073f0a83a3f000c48c8bd75b2739a/contract';
import startContract from '../../snapshots/e5be77db006ff2ac4c9c1f991d241df5e45073f0a83a3f000c48c8bd75b2739a/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, rawSql } from '@prisma/orm-postgres/migration';

// Plan 23 (F2): descuento al contratista que nace de un gasto de caja chica. Una fila del reparto da un solo descuento vigente; el anulado no
// estorba para volver a crearlo. Prisma Next no expresa indices parciales, por eso va en SQL.
const INDICE_UNICO = rawSql({
  id: 'index.deductivo_proveedor.unico_por_reparto',
  label: 'Un descuento vigente por cada fila del reparto de un gasto',
  summary: 'Unico parcial sobre id_caja_gasto_reparto mientras el deductivo no este anulado',
  operationClass: 'additive',
  target: { id: 'postgres', details: { schema: 'public', objectType: 'index', name: 'deductivo_unico_por_reparto' } },
  precheck: [],
  execute: [
    {
      description: 'crear el indice unico parcial',
      sql: `CREATE UNIQUE INDEX IF NOT EXISTS "deductivo_unico_por_reparto" ON "public"."deductivo_proveedor" ("id_caja_gasto_reparto") WHERE "id_caja_gasto_reparto" IS NOT NULL AND "estado" <> 'ANULADO'`,
      params: [],
    },
  ],
  postcheck: [
    {
      description: 'el indice existe',
      sql: `SELECT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'deductivo_unico_por_reparto') AS "result"`,
      params: [],
    },
  ],
});

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.dropCheckConstraint({
        schema: 'public',
        table: 'deductivo_proveedor',
        constraint: 'deductivo_proveedor_motivo_check_949afadb',
      }),
      this.addColumn({
        schema: 'public',
        table: 'deductivo_proveedor',
        column: col('id_caja_gasto_reparto', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'deductivo_proveedor',
        column: col('id_caja_rendicion', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'deductivo_proveedor',
        column: col('monto_base', 'numeric', { codecRef: { codecId: 'pg/numeric@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'deductivo_proveedor',
        column: col('origen_detalle', 'json', { codecRef: { codecId: 'pg/json@1' } }),
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'deductivo_proveedor',
        constraint: 'deductivo_proveedor_motivo_check_b364eed8',
        expression:
          "\"motivo\" IN ('MATERIAL', 'INCIDENCIA', 'PENALIDAD', 'INCUMPLIMIENTO', 'APOYO', 'ADICIONAL', 'OTRO', 'CAJA_CHICA')",
      }),
      this.createIndex({
        schema: 'public',
        table: 'deductivo_proveedor',
        index: 'deductivo_proveedor_id_caja_gasto_reparto_idx_504d57f5',
        columns: ['id_caja_gasto_reparto'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'deductivo_proveedor',
        index: 'deductivo_proveedor_id_caja_rendicion_idx_ebd4dcc7',
        columns: ['id_caja_rendicion'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'deductivo_proveedor',
        foreignKey: {
          name: 'deductivo_proveedor_id_caja_gasto_reparto_fkey',
          columns: ['id_caja_gasto_reparto'],
          references: { schema: 'public', table: 'caja_gasto_reparto', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'deductivo_proveedor',
        foreignKey: {
          name: 'deductivo_proveedor_id_caja_rendicion_fkey',
          columns: ['id_caja_rendicion'],
          references: { schema: 'public', table: 'caja_rendicion', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      INDICE_UNICO,
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
