#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/3c3f38218a124dc0da47a04ea07a015733b3cd49097778f5868d4986c1bebfec/contract';
import startContract from '../../snapshots/3c3f38218a124dc0da47a04ea07a015733b3cd49097778f5868d4986c1bebfec/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/40ebbf330dc28f49a24bfe06d44f6f43a8a43f3d2bd3b6d7fc8766d732a2ad7e/contract';
import endContract from '../../snapshots/40ebbf330dc28f49a24bfe06d44f6f43a8a43f3d2bd3b6d7fc8766d732a2ad7e/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, fn, primaryKey } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'itemizado_equivalencia',
        columns: [
          col('descripcion', 'character varying(500)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 500 } },
          }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_producto', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('unidad', 'character varying(40)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 40 } },
          }),
          col('updated_at', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('usuario', 'character varying(255)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 255 } },
          }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.addUnique({
        schema: 'public',
        table: 'itemizado_equivalencia',
        constraint: 'itemizado_equivalencia_descripcion_unidad_key',
        columns: ['descripcion', 'unidad'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'itemizado_equivalencia',
        index: 'itemizado_equivalencia_id_producto_idx_f4d96d2e',
        columns: ['id_producto'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'itemizado_equivalencia',
        foreignKey: {
          name: 'itemizado_equivalencia_id_producto_fkey',
          columns: ['id_producto'],
          references: { schema: 'public', table: 'producto', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
