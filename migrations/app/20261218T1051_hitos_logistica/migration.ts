#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/2a3d7fab1f7b9c9f32b1c4b6288918463cf92eedb488b023bdf4f3a67add986d/contract';
import endContract from '../../snapshots/2a3d7fab1f7b9c9f32b1c4b6288918463cf92eedb488b023bdf4f3a67add986d/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/7ef3e982a964a5455ba16bdc95d4d9c52060ff593b361d9ddf41329e0da0d65c/contract';
import startContract from '../../snapshots/7ef3e982a964a5455ba16bdc95d4d9c52060ff593b361d9ddf41329e0da0d65c/contract.json' with { type: 'json' };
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

// Plan 20 (F4, RN-56): las 14 columnas del cuadro «Logística y proveedores». La fecha de entrega y los tres envíos se llenan solos
// (RN-57); los otros diez los anota Logística. Las tres columnas de envíos del Excel pasan a ser Envío 1 · check list, 2 y 3 (RN-80).
const HITOS = `(VALUES
  ('ENTREGA', 'Fecha de entrega', 'ENTREGA', NULL::int, 1),
  ('ENVIO_1', 'Envío 1 · check list', 'ENVIO', 1, 2),
  ('ENVIO_2', 'Envío 2 · materiales de la tienda', 'ENVIO', 2, 3),
  ('ENVIO_3', 'Envío 3 · activos y acabados', 'ENVIO', 3, 4),
  ('PORCELANATO', 'Porcelanato', 'MANUAL', NULL::int, 5),
  ('TABLERO', 'Tablero', 'MANUAL', NULL::int, 6),
  ('MATERIAL_LIDERMAN', 'Material de Liderman', 'MANUAL', NULL::int, 7),
  ('VIDRIO', 'Vidrio', 'MANUAL', NULL::int, 8),
  ('BARRA_ALTO_VALOR', 'Barra de alto valor', 'MANUAL', NULL::int, 9),
  ('JAULA_ALTO_VALOR', 'Jaula de alto valor', 'MANUAL', NULL::int, 10),
  ('PUERTAS', 'Puertas', 'MANUAL', NULL::int, 11),
  ('MOBILIARIO', 'Mobiliario', 'MANUAL', NULL::int, 12),
  ('PLACA', 'Placa', 'MANUAL', NULL::int, 13),
  ('ACTIVOS_TAMBO', 'Activos de Tambo', 'MANUAL', NULL::int, 14)
) AS h("codigo", "nombre", "tipo", "numero_envio", "orden")`;

const sembrarHitos = rawSql({
  id: 'data.hitos-logistica.catalogo',
  label: 'Sembrar los hitos del cuadro de Logística',
  summary: 'Las 14 columnas de «Logística y proveedores» (RN-56)',
  operationClass: 'data',
  target: { id: 'postgres', details: { schema: 'public', objectType: 'table', name: 'hito_logistica' } },
  precheck: [],
  execute: [
    {
      description: 'alta de los hitos que faltan',
      sql: `INSERT INTO "public"."hito_logistica" ("codigo", "nombre", "tipo", "numero_envio", "orden") SELECT h."codigo", h."nombre", h."tipo", h."numero_envio", h."orden" FROM ${HITOS} ON CONFLICT ("codigo") DO NOTHING`,
      params: [],
    },
  ],
  postcheck: [
    {
      description: 'los hitos están',
      sql: `SELECT NOT EXISTS (SELECT 1 FROM ${HITOS} WHERE NOT EXISTS (SELECT 1 FROM "public"."hito_logistica" x WHERE x."codigo" = h."codigo")) AS "result"`,
      params: [],
    },
  ],
});

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'hito_logistica',
        columns: [
          col('activo', 'bool', {
            notNull: true,
            default: lit(true),
            codecRef: { codecId: 'pg/bool@1' },
          }),
          col('codigo', 'character varying(40)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 40 } },
          }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('nombre', 'character varying(120)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 120 } },
          }),
          col('numero_envio', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('orden', 'int4', {
            notNull: true,
            default: lit(0),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('tipo', 'text', {
            notNull: true,
            default: lit('MANUAL'),
            codecRef: { codecId: 'pg/text@1' },
          }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'hito_logistica_tipo_check_42fba1d6',
            "\"tipo\" IN ('MANUAL', 'ENTREGA', 'ENVIO')",
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'obra_hito_logistica',
        columns: [
          col('actualizado_por', 'character varying(255)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 255 } },
          }),
          col('cerrado_en', 'date', { codecRef: { codecId: 'pg/date-string@1' } }),
          col('fecha_programada', 'date', { codecRef: { codecId: 'pg/date-string@1' } }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_centro_costo', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_hito', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('observaciones', 'character varying(300)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 300 } },
          }),
          col('updated_at', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.addUnique({
        schema: 'public',
        table: 'hito_logistica',
        constraint: 'hito_logistica_codigo_key',
        columns: ['codigo'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'obra_hito_logistica',
        constraint: 'obra_hito_logistica_id_centro_costo_id_hito_key',
        columns: ['id_centro_costo', 'id_hito'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'obra_hito_logistica',
        index: 'obra_hito_logistica_id_centro_costo_idx_8c84570b',
        columns: ['id_centro_costo'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'obra_hito_logistica',
        index: 'obra_hito_logistica_id_hito_idx_0a1cccf3',
        columns: ['id_hito'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'obra_hito_logistica',
        foreignKey: {
          name: 'obra_hito_logistica_id_centro_costo_fkey',
          columns: ['id_centro_costo'],
          references: { schema: 'public', table: 'CentroCostos', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'obra_hito_logistica',
        foreignKey: {
          name: 'obra_hito_logistica_id_hito_fkey',
          columns: ['id_hito'],
          references: { schema: 'public', table: 'hito_logistica', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      sembrarHitos,
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
