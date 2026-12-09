#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/603670ac6a7b20115af4364c824782a24a5c5a631c76285812a4966c76a20ef9/contract';
import startContract from '../../snapshots/603670ac6a7b20115af4364c824782a24a5c5a631c76285812a4966c76a20ef9/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/68b9834d0721c527923dcedb48de4da6da9cd9bc12fe56098f943a6754f19d40/contract';
import endContract from '../../snapshots/68b9834d0721c527923dcedb48de4da6da9cd9bc12fe56098f943a6754f19d40/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, fn, primaryKey } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'ppto_paquete_reversion',
        columns: [
          col('adjudicado', 'numeric', { notNull: true, codecRef: { codecId: 'pg/numeric@1' } }),
          col('cotizaciones', 'json', { notNull: true, codecRef: { codecId: 'pg/json@1' } }),
          col('creado_en', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('documentos', 'json', { notNull: true, codecRef: { codecId: 'pg/json@1' } }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_paquete', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('id_presupuesto', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('motivo', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('paquete', 'character varying(140)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 140 } },
          }),
          col('revisado_en', 'timestamptz', { codecRef: { codecId: 'pg/timestamptz-temporal@1' } }),
          col('revisado_por', 'character varying(255)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 255 } },
          }),
          col('usuario', 'character varying(255)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 255 } },
          }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createIndex({
        schema: 'public',
        table: 'ppto_paquete_reversion',
        index: 'ppto_paquete_reversion_id_paquete_idx_8ad43c5c',
        columns: ['id_paquete'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'ppto_paquete_reversion',
        index: 'ppto_paquete_reversion_id_presupuesto_idx_c44c4c50',
        columns: ['id_presupuesto'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'ppto_paquete_reversion',
        foreignKey: {
          name: 'ppto_paquete_reversion_id_presupuesto_fkey',
          columns: ['id_presupuesto'],
          references: { schema: 'public', table: 'ppto_Principal', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'ppto_paquete_reversion',
        foreignKey: {
          name: 'ppto_paquete_reversion_id_paquete_fkey',
          columns: ['id_paquete'],
          references: { schema: 'public', table: 'ppto_paquete', columns: ['id'] },
          onDelete: 'setNull',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
