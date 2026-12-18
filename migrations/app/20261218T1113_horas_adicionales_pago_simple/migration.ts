#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/0cb0ae2e331a22cccb6160ce314340c858ba75c664c8e7aa00abfb06842edcfe/contract';
import endContract from '../../snapshots/0cb0ae2e331a22cccb6160ce314340c858ba75c664c8e7aa00abfb06842edcfe/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/2a3d7fab1f7b9c9f32b1c4b6288918463cf92eedb488b023bdf4f3a67add986d/contract';
import startContract from '../../snapshots/2a3d7fab1f7b9c9f32b1c4b6288918463cf92eedb488b023bdf4f3a67add986d/contract.json' with { type: 'json' };
import {
  Migration,
  MigrationCLI,
  checkExpression,
  col,
  fn,
  lit,
  primaryKey,
} from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'orden_hora_adicional',
        columns: [
          col('anulado_en', 'timestamptz', { codecRef: { codecId: 'pg/timestamptz-temporal@1' } }),
          col('anulado_por', 'character varying(255)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 255 } },
          }),
          col('aprobado_en', 'timestamptz', { codecRef: { codecId: 'pg/timestamptz-temporal@1' } }),
          col('aprobado_por', 'character varying(255)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 255 } },
          }),
          col('created_at', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('estado', 'text', {
            notNull: true,
            default: lit('REGISTRADA'),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('fecha', 'date', { notNull: true, codecRef: { codecId: 'pg/date-string@1' } }),
          col('horas', 'numeric', { notNull: true, codecRef: { codecId: 'pg/numeric@1' } }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_aprobado_por', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('id_documento_origen', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_orden_adicional', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('id_registrado_por', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('monto', 'numeric', { notNull: true, codecRef: { codecId: 'pg/numeric@1' } }),
          col('motivo', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('motivo_anulacion', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('motivo_sobre_meta', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('registrado_por', 'character varying(255)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 255 } },
          }),
          col('tarifa', 'numeric', { notNull: true, codecRef: { codecId: 'pg/numeric@1' } }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'orden_hora_adicional_estado_check_d6a38a7d',
            "\"estado\" IN ('REGISTRADA', 'APROBADA', 'ANULADA')",
          ),
        ],
      }),
      this.addColumn({
        schema: 'public',
        table: 'cotizacion',
        column: col('tarifa_hora', 'numeric', { codecRef: { codecId: 'pg/numeric@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'documentosOrigen',
        column: col('id_orden_base', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'ppto_cotizacion',
        column: col('tarifa_hora', 'numeric', { codecRef: { codecId: 'pg/numeric@1' } }),
      }),
      this.addUnique({
        schema: 'public',
        table: 'orden_hora_adicional',
        constraint: 'orden_hora_adicional_id_orden_adicional_key',
        columns: ['id_orden_adicional'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'documentosOrigen',
        index: 'documentosOrigen_id_orden_base_idx_c2da70f3',
        columns: ['id_orden_base'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'orden_hora_adicional',
        index: 'orden_hora_adicional_id_documento_origen_idx_90e8b67c',
        columns: ['id_documento_origen'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'documentosOrigen',
        foreignKey: {
          name: 'documentosOrigen_id_orden_base_fkey',
          columns: ['id_orden_base'],
          references: { schema: 'public', table: 'documentosOrigen', columns: ['id'] },
          onDelete: 'setNull',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'orden_hora_adicional',
        foreignKey: {
          name: 'orden_hora_adicional_id_documento_origen_fkey',
          columns: ['id_documento_origen'],
          references: { schema: 'public', table: 'documentosOrigen', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'orden_hora_adicional',
        foreignKey: {
          name: 'orden_hora_adicional_id_orden_adicional_fkey',
          columns: ['id_orden_adicional'],
          references: { schema: 'public', table: 'documentosOrigen', columns: ['id'] },
          onDelete: 'setNull',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
