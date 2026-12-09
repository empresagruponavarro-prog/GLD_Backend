#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/5a2b7d05672ece5cbf8c545127fbd911d2b07adb111b1932f75050465abdc638/contract';
import endContract from '../../snapshots/5a2b7d05672ece5cbf8c545127fbd911d2b07adb111b1932f75050465abdc638/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/eb69bebb299ffabb1a1de0f65532753b9f85e2cd0f3e44daf3723d30ae933518/contract';
import startContract from '../../snapshots/eb69bebb299ffabb1a1de0f65532753b9f85e2cd0f3e44daf3723d30ae933518/contract.json' with { type: 'json' };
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
        table: 'caja_fondo',
        columns: [
          col('created_at', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('empresa', 'character varying(120)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 120 } },
          }),
          col('estado', 'text', {
            notNull: true,
            default: lit('ABIERTO'),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('fecha', 'date', { notNull: true, codecRef: { codecId: 'pg/date-string@1' } }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_responsable', 'character varying(255)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 255 } },
          }),
          col('monto_entregado', 'numeric', {
            notNull: true,
            codecRef: { codecId: 'pg/numeric@1' },
          }),
          col('registrado_por', 'character varying(255)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 255 } },
          }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'caja_fondo_estado_check_f65d2af0',
            "\"estado\" IN ('ABIERTO', 'CERRADO')",
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'caja_fondo_ajuste',
        columns: [
          col('created_at', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_fondo', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('monto_anterior', 'numeric', {
            notNull: true,
            codecRef: { codecId: 'pg/numeric@1' },
          }),
          col('monto_nuevo', 'numeric', { notNull: true, codecRef: { codecId: 'pg/numeric@1' } }),
          col('motivo', 'character varying(300)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 300 } },
          }),
          col('registrado_por', 'character varying(255)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 255 } },
          }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'caja_gasto',
        columns: [
          col('comprobante', 'character varying(60)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 60 } },
          }),
          col('created_at', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('descripcion', 'character varying(300)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 300 } },
          }),
          col('destino', 'character varying(160)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 160 } },
          }),
          col('fecha', 'date', { notNull: true, codecRef: { codecId: 'pg/date-string@1' } }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_centro_costo', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('id_fondo', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_rendicion', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('monto', 'numeric', { notNull: true, codecRef: { codecId: 'pg/numeric@1' } }),
          col('nota', 'character varying(300)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 300 } },
          }),
          col('registrado_por', 'character varying(255)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 255 } },
          }),
          col('repuesto', 'bool', {
            notNull: true,
            default: lit(false),
            codecRef: { codecId: 'pg/bool@1' },
          }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'caja_rendicion',
        columns: [
          col('aprobado_en', 'timestamptz', { codecRef: { codecId: 'pg/timestamptz-temporal@1' } }),
          col('aprobado_por', 'character varying(255)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 255 } },
          }),
          col('comentario', 'character varying(300)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 300 } },
          }),
          col('created_at', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('desde', 'date', { notNull: true, codecRef: { codecId: 'pg/date-string@1' } }),
          col('elaborado_por', 'character varying(255)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 255 } },
          }),
          col('estado', 'text', {
            notNull: true,
            default: lit('BORRADOR'),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('hasta', 'date', { notNull: true, codecRef: { codecId: 'pg/date-string@1' } }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_fondo', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('numero', 'character varying(20)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 20 } },
          }),
          col('pagado_en', 'timestamptz', { codecRef: { codecId: 'pg/timestamptz-temporal@1' } }),
          col('pagado_por', 'character varying(255)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 255 } },
          }),
          col('total', 'numeric', {
            notNull: true,
            default: lit('0'),
            codecRef: { codecId: 'pg/numeric@1' },
          }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'caja_rendicion_estado_check_53248a7b',
            "\"estado\" IN ('BORRADOR', 'EN_REVISION', 'OBSERVADA', 'APROBADA', 'PAGADA', 'ANULADA')",
          ),
        ],
      }),
      this.addUnique({
        schema: 'public',
        table: 'caja_rendicion',
        constraint: 'caja_rendicion_numero_key',
        columns: ['numero'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'caja_fondo',
        index: 'caja_fondo_id_responsable_idx_f28b2d33',
        columns: ['id_responsable'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'caja_fondo_ajuste',
        index: 'caja_fondo_ajuste_id_fondo_idx_3a2d94ed',
        columns: ['id_fondo'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'caja_gasto',
        index: 'caja_gasto_id_centro_costo_idx_8c84570b',
        columns: ['id_centro_costo'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'caja_gasto',
        index: 'caja_gasto_id_fondo_idx_3a2d94ed',
        columns: ['id_fondo'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'caja_gasto',
        index: 'caja_gasto_id_rendicion_idx_c4f14894',
        columns: ['id_rendicion'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'caja_rendicion',
        index: 'caja_rendicion_id_fondo_idx_3a2d94ed',
        columns: ['id_fondo'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'caja_fondo_ajuste',
        foreignKey: {
          name: 'caja_fondo_ajuste_id_fondo_fkey',
          columns: ['id_fondo'],
          references: { schema: 'public', table: 'caja_fondo', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'caja_gasto',
        foreignKey: {
          name: 'caja_gasto_id_fondo_fkey',
          columns: ['id_fondo'],
          references: { schema: 'public', table: 'caja_fondo', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'caja_gasto',
        foreignKey: {
          name: 'caja_gasto_id_rendicion_fkey',
          columns: ['id_rendicion'],
          references: { schema: 'public', table: 'caja_rendicion', columns: ['id'] },
          onDelete: 'setNull',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'caja_rendicion',
        foreignKey: {
          name: 'caja_rendicion_id_fondo_fkey',
          columns: ['id_fondo'],
          references: { schema: 'public', table: 'caja_fondo', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
