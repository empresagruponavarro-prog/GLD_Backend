#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/8da0c6c98832c5731560dcef4be0eb3f789810020e77e58074bd47504a347c28/contract';
import endContract from '../../snapshots/8da0c6c98832c5731560dcef4be0eb3f789810020e77e58074bd47504a347c28/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/d35b2d6275d56fe2c42ac214277e7baf41a2873158ee2685a076c3f64ec3842a/contract';
import startContract from '../../snapshots/d35b2d6275d56fe2c42ac214277e7baf41a2873158ee2685a076c3f64ec3842a/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, rawSql } from '@prisma/orm-postgres/migration';

// Plan 23 (F3): descuento al contratista que nace de una orden. Una orden da un solo descuento vigente; el anulado no estorba para volver a
// crearlo. Prisma Next no expresa indices parciales, por eso va en SQL.
const INDICE_UNICO = rawSql({
  id: 'index.deductivo_proveedor.unico_por_orden',
  label: 'Un descuento vigente por cada orden',
  summary: 'Unico parcial sobre id_orden_gasto mientras el deductivo no este anulado',
  operationClass: 'additive',
  target: { id: 'postgres', details: { schema: 'public', objectType: 'index', name: 'deductivo_unico_por_orden' } },
  precheck: [],
  execute: [
    {
      description: 'crear el indice unico parcial',
      sql: `CREATE UNIQUE INDEX IF NOT EXISTS "deductivo_unico_por_orden" ON "public"."deductivo_proveedor" ("id_orden_gasto") WHERE "id_orden_gasto" IS NOT NULL AND "estado" <> 'ANULADO'`,
      params: [],
    },
  ],
  postcheck: [
    {
      description: 'el indice existe',
      sql: `SELECT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'deductivo_unico_por_orden') AS "result"`,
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
        constraint: 'deductivo_proveedor_motivo_check_b364eed8',
      }),
      this.addColumn({
        schema: 'public',
        table: 'deductivo_proveedor',
        column: col('id_orden_gasto', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'documentosOrigen',
        column: col('id_contrato_deducible', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'documentosOrigen',
        column: col('porcentaje_deducible', 'numeric', { codecRef: { codecId: 'pg/numeric@1' } }),
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'deductivo_proveedor',
        constraint: 'deductivo_proveedor_motivo_check_0d577425',
        expression:
          "\"motivo\" IN ('MATERIAL', 'INCIDENCIA', 'PENALIDAD', 'INCUMPLIMIENTO', 'APOYO', 'ADICIONAL', 'OTRO', 'CAJA_CHICA', 'COMPRA')",
      }),
      this.createIndex({
        schema: 'public',
        table: 'deductivo_proveedor',
        index: 'deductivo_proveedor_id_orden_gasto_idx_b89c9531',
        columns: ['id_orden_gasto'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'deductivo_proveedor',
        foreignKey: {
          name: 'deductivo_proveedor_id_orden_gasto_fkey',
          columns: ['id_orden_gasto'],
          references: { schema: 'public', table: 'documentosOrigen', columns: ['id'] },
          onDelete: 'setNull',
        },
      }),
      INDICE_UNICO,
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
