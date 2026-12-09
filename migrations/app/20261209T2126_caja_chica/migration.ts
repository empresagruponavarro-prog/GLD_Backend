#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/9e312d3f0411b584305272eeee6a3aef3d55a4283c968e7008f63758613e939b/contract';
import startContract from '../../snapshots/9e312d3f0411b584305272eeee6a3aef3d55a4283c968e7008f63758613e939b/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/c428f7ef2513df5914043df8394bc0917865eab0a1a8dbf20b830893e11d3f66/contract';
import endContract from '../../snapshots/c428f7ef2513df5914043df8394bc0917865eab0a1a8dbf20b830893e11d3f66/contract.json' with { type: 'json' };
import {
  Migration,
  MigrationCLI,
  checkExpression,
  col,
  fn,
  lit,
  primaryKey,
  rawSql,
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
          col('id_trabajador', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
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
          col('adjunto_nombre', 'character varying(200)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 200 } },
          }),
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
          col('id_documento_origen', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('id_fondo', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('numero', 'character varying(20)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 20 } },
          }),
          col('numero_documento', 'character varying(20)', {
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
        index: 'caja_fondo_id_trabajador_idx_efbff78d',
        columns: ['id_trabajador'],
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
      rawSql({
        id: 'data.modulo.caja_chica',
        label: 'Módulo «Caja chica» (47.º): sin permisos por defecto, solo el Administrador',
        summary: 'Inserta el módulo caja-chica en la tabla modulo',
        operationClass: 'data',
        target: { id: 'postgres', details: { schema: 'public', objectType: 'table', name: 'modulo' } },
        precheck: [],
        execute: [
          {
            description: 'Módulo caja-chica',
            sql: `INSERT INTO "public"."modulo" ("clave", "nombre", "grupo", "ruta", "orden", "admite_aprobar", "admite_anular")
                  VALUES ('caja-chica', 'Caja chica', 'Documentos', '/caja-chica', 46, true, true)
                  ON CONFLICT ("clave") DO NOTHING`,
            params: [],
          },
        ],
        postcheck: [
          {
            description: 'el módulo existe',
            sql: `SELECT EXISTS (SELECT 1 FROM "public"."modulo" WHERE "clave" = 'caja-chica') AS "result"`,
            params: [],
          },
        ],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
