#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/ac7c469c7ae8b2398294ffe1d80fd4fe24f6abc3ce0982e4e7d62cd515a98825/contract';
import endContract from '../../snapshots/ac7c469c7ae8b2398294ffe1d80fd4fe24f6abc3ce0982e4e7d62cd515a98825/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/c428f7ef2513df5914043df8394bc0917865eab0a1a8dbf20b830893e11d3f66/contract';
import startContract from '../../snapshots/c428f7ef2513df5914043df8394bc0917865eab0a1a8dbf20b830893e11d3f66/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, fn, lit, primaryKey, rawSql } from '@prisma/orm-postgres/migration';

/** Fecha de creación que le corresponde a un CC anterior (plan 19, RN-04): la de su ficha de obra y, si no tiene, su fecha de siempre. */
const FECHA_CREACION_ESPERADA = `COALESCE(
  (SELECT (o."created_at" AT TIME ZONE 'America/Lima')::date FROM "public"."obra_datos_generales" o WHERE o."id_centro_costo" = c."id"),
  c."fecha_inicio",
  c."fecha_creacion"
)`;

const TIPOS_OBRA = `(VALUES ('OBRA', 1), ('REFORZAMIENTO', 2), ('IMPLEMENTACIÓN', 3)) AS t("nombre", "orden")`;

const sembrarTiposObra = rawSql({
  id: 'data.cc-fechas-tipo-obra.tipos-obra',
  label: 'Sembrar el catálogo de tipos de obra',
  summary: 'Obra, Reforzamiento e Implementación',
  operationClass: 'data',
  target: { id: 'postgres', details: { schema: 'public', objectType: 'table', name: 'tipo_obra' } },
  precheck: [],
  execute: [
    {
      description: 'alta de los tres tipos que faltan',
      sql: `INSERT INTO "public"."tipo_obra" ("nombre", "orden") SELECT t."nombre", t."orden" FROM ${TIPOS_OBRA} ON CONFLICT ("nombre") DO NOTHING`,
      params: [],
    },
  ],
  postcheck: [
    {
      description: 'los tres tipos están',
      sql: `SELECT NOT EXISTS (SELECT 1 FROM ${TIPOS_OBRA} WHERE NOT EXISTS (SELECT 1 FROM "public"."tipo_obra" x WHERE x."nombre" = t."nombre")) AS "result"`,
      params: [],
    },
  ],
});

const rellenarFechaCreacion = rawSql({
  id: 'data.cc-fechas-tipo-obra.fecha-creacion',
  label: 'Rellenar la fecha de creación de los centros de costos anteriores',
  summary: 'CentroCostos.fecha_creacion desde la ficha de obra o la fecha de inicio; fecha_inicio queda como inicio de obra',
  operationClass: 'data',
  target: { id: 'postgres', details: { schema: 'public', objectType: 'table', name: 'CentroCostos' } },
  precheck: [],
  execute: [
    {
      description: 'fecha de creación de cada centro de costos',
      sql: `UPDATE "public"."CentroCostos" c SET "fecha_creacion" = ${FECHA_CREACION_ESPERADA}`,
      params: [],
    },
  ],
  postcheck: [
    {
      description: 'ningún centro de costos queda con otra fecha',
      sql: `SELECT NOT EXISTS (SELECT 1 FROM "public"."CentroCostos" c WHERE c."fecha_creacion" IS DISTINCT FROM ${FECHA_CREACION_ESPERADA}) AS "result"`,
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
        table: 'tipo_obra',
        columns: [
          col('activo', 'bool', {
            notNull: true,
            default: lit(true),
            codecRef: { codecId: 'pg/bool@1' },
          }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('nombre', 'character varying(80)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 80 } },
          }),
          col('orden', 'int4', {
            notNull: true,
            default: lit(0),
            codecRef: { codecId: 'pg/int4@1' },
          }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.addColumn({
        schema: 'public',
        table: 'CentroCostos',
        column: col('fecha_creacion', 'date', {
          notNull: true,
          default: fn('CURRENT_DATE'),
          codecRef: { codecId: 'pg/date-string@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'CentroCostos',
        column: col('id_tipo_obra', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
      this.addUnique({
        schema: 'public',
        table: 'tipo_obra',
        constraint: 'tipo_obra_nombre_key',
        columns: ['nombre'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'CentroCostos',
        index: 'CentroCostos_id_tipo_obra_idx_ef2464b9',
        columns: ['id_tipo_obra'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'CentroCostos',
        foreignKey: {
          name: 'CentroCostos_id_tipo_obra_fkey',
          columns: ['id_tipo_obra'],
          references: { schema: 'public', table: 'tipo_obra', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      sembrarTiposObra,
      rellenarFechaCreacion,
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
