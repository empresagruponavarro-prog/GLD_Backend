#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/53a84c9653b3be8def7670b5d1974ce461e3268977a8571eb1ba84cdc8a61649/contract';
import endContract from '../../snapshots/53a84c9653b3be8def7670b5d1974ce461e3268977a8571eb1ba84cdc8a61649/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/9743067e8bef4ae9c89e96ef8a13182412d4f0e5f58abfa1195479af65ddf2d4/contract';
import startContract from '../../snapshots/9743067e8bef4ae9c89e96ef8a13182412d4f0e5f58abfa1195479af65ddf2d4/contract.json' with { type: 'json' };
import {
  Migration,
  MigrationCLI,
  checkExpression,
  col,
  fn,
  primaryKey,
} from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'cotizacion_detalle_archivo',
        columns: [
          col('archivo_url', 'character varying(400)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 400 } },
          }),
          col('bytes', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('created_at', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_cotizacion_detalle', 'int4', {
            notNull: true,
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('nombre', 'character varying(200)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 200 } },
          }),
          col('registrado_por', 'character varying(255)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 255 } },
          }),
          col('tipo', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'cotizacion_detalle_archivo_tipo_check_e145a818',
            "\"tipo\" IN ('FOTO', 'FICHA')",
          ),
        ],
      }),
      this.addColumn({
        schema: 'public',
        table: 'cotizacion_detalle',
        column: col('especificaciones', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.createIndex({
        schema: 'public',
        table: 'cotizacion_detalle_archivo',
        index: 'cotizacion_detalle_archivo_id_cotizacion_detalle_idx_10494e5e',
        columns: ['id_cotizacion_detalle'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'cotizacion_detalle_archivo',
        foreignKey: {
          name: 'cotizacion_detalle_archivo_id_cotizacion_detalle_fkey',
          columns: ['id_cotizacion_detalle'],
          references: { schema: 'public', table: 'cotizacion_detalle', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
