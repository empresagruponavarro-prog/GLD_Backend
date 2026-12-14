#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/abf26056f2446571fd28c3f75fa36efefb390ebd20d31430a9506a0a1d026a74/contract';
import endContract from '../../snapshots/abf26056f2446571fd28c3f75fa36efefb390ebd20d31430a9506a0a1d026a74/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/ac7c469c7ae8b2398294ffe1d80fd4fe24f6abc3ce0982e4e7d62cd515a98825/contract';
import startContract from '../../snapshots/ac7c469c7ae8b2398294ffe1d80fd4fe24f6abc3ce0982e4e7d62cd515a98825/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, fn, lit, primaryKey, rawSql } from '@prisma/orm-postgres/migration';

/** Operación de datos sobre una tabla: se omite si su comprobación final ya se cumple (p. ej. tabla vacía). */
const datos = (id: string, tabla: string, label: string, sql: string, comprobacion: string) =>
  rawSql({
    id: `data.caja-gasto-ampliado.${id}`,
    label,
    summary: label,
    operationClass: 'data',
    target: { id: 'postgres', details: { schema: 'public', objectType: 'table', name: tabla } },
    precheck: [],
    execute: [{ description: label, sql, params: [] }],
    postcheck: [{ description: label, sql: comprobacion, params: [] }],
  });

/** Parámetros que indica Contabilidad (plan 19): los vacíos están por definir. */
const PARAMETROS = `(VALUES ('FONDO_FIJO_MONTO', '300'), ('FONDO_FIJO_TOPE_GASTO', '100'), ('MOVILIDAD_TOPE_DIARIO', ''), ('FORMATO_CODIGO', ''), ('FORMATO_VERSION', '')) AS p("clave", "valor")`;

const sembrarParametros = datos(
  'parametros',
  'caja_parametro',
  'Sembrar los parámetros de caja chica',
  `INSERT INTO "public"."caja_parametro" ("clave", "valor") SELECT p."clave", p."valor" FROM ${PARAMETROS} ON CONFLICT ("clave") DO NOTHING`,
  `SELECT NOT EXISTS (SELECT 1 FROM ${PARAMETROS} WHERE NOT EXISTS (SELECT 1 FROM "public"."caja_parametro" x WHERE x."clave" = p."clave")) AS "result"`,
);

/** El texto «empresa» del fondo que coincide con una empresa del grupo pasa a ser su id; el resto queda sin empresa. */
const COINCIDE = `UPPER(TRIM(e."razon_social")) = UPPER(TRIM(f."empresa"))`;
const empresaDelFondo = datos(
  'empresa-fondo',
  'caja_fondo',
  'Ligar cada fondo con su empresa del grupo',
  `UPDATE "public"."caja_fondo" f SET "id_empresa" = e."id_empresa" FROM "public"."empresas" e WHERE f."id_empresa" IS NULL AND ${COINCIDE}`,
  `SELECT NOT EXISTS (SELECT 1 FROM "public"."caja_fondo" f JOIN "public"."empresas" e ON ${COINCIDE} WHERE f."id_empresa" IS NULL) AS "result"`,
);

/** Cada gasto anterior toma la empresa de su centro de costos o, si no tiene, la de su fondo. */
const EMPRESA_DEL_GASTO = `COALESCE(
  (SELECT c."id_empresa" FROM "public"."CentroCostos" c WHERE c."id" = g."id_centro_costo"),
  (SELECT f."id_empresa" FROM "public"."caja_fondo" f WHERE f."id" = g."id_fondo")
)`;
const empresaDelGasto = datos(
  'empresa-gasto',
  'caja_gasto',
  'Poner la empresa de cada gasto',
  `UPDATE "public"."caja_gasto" g SET "id_empresa" = ${EMPRESA_DEL_GASTO} WHERE g."id_empresa" IS NULL`,
  `SELECT NOT EXISTS (SELECT 1 FROM "public"."caja_gasto" g WHERE g."id_empresa" IS NULL AND ${EMPRESA_DEL_GASTO} IS NOT NULL) AS "result"`,
);

const tipoSinComprobante = datos(
  'sin-comprobante',
  'caja_gasto',
  'Marcar como «sin comprobante» los gastos anteriores que no tienen número',
  `UPDATE "public"."caja_gasto" SET "tipo_comprobante" = 'SIN_COMPROBANTE' WHERE "tipo_comprobante" IS NULL AND COALESCE(TRIM("comprobante"), '') = ''`,
  `SELECT NOT EXISTS (SELECT 1 FROM "public"."caja_gasto" WHERE "tipo_comprobante" IS NULL AND COALESCE(TRIM("comprobante"), '') = '') AS "result"`,
);

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'caja_gasto_archivo',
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
          col('id_gasto', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('nombre', 'character varying(200)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 200 } },
          }),
          col('registrado_por', 'character varying(255)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 255 } },
          }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'caja_parametro',
        columns: [
          col('clave', 'character varying(60)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 60 } },
          }),
          col('valor', 'character varying(120)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 120 } },
          }),
        ],
        constraints: [primaryKey(['clave'])],
      }),
      this.addColumn({
        schema: 'public',
        table: 'caja_fondo',
        column: col('id_empresa', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'caja_gasto',
        column: col('base', 'numeric', { codecRef: { codecId: 'pg/numeric@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'caja_gasto',
        column: col('destino_movilidad', 'character varying(160)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 160 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'caja_gasto',
        column: col('es_movilidad', 'bool', {
          notNull: true,
          default: lit(false),
          codecRef: { codecId: 'pg/bool@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'caja_gasto',
        column: col('id_empresa', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'caja_gasto',
        column: col('id_proveedor', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'caja_gasto',
        column: col('igv', 'numeric', { codecRef: { codecId: 'pg/numeric@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'caja_gasto',
        column: col('medio_pago', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'caja_gasto',
        column: col('motivo_movilidad', 'character varying(300)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 300 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'caja_gasto',
        column: col('nro_operacion', 'character varying(40)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 40 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'caja_gasto',
        column: col('origen', 'character varying(160)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 160 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'caja_gasto',
        column: col('proveedor_nombre', 'character varying(160)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 160 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'caja_gasto',
        column: col('proveedor_ruc', 'character varying(11)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 11 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'caja_gasto',
        column: col('sin_evidencia_nota', 'character varying(300)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 300 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'caja_gasto',
        column: col('tipo_comprobante', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'caja_gasto',
        constraint: 'caja_gasto_medio_pago_check_07afcc34',
        expression: "\"medio_pago\" IN ('EFECTIVO', 'YAPE', 'PLIN', 'TARJETA', 'TRANSFERENCIA')",
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'caja_gasto',
        constraint: 'caja_gasto_tipo_comprobante_check_de257474',
        expression:
          "\"tipo_comprobante\" IN ('FACTURA', 'BOLETA', 'TICKET', 'RECIBO_HONORARIOS', 'SIN_COMPROBANTE')",
      }),
      this.createIndex({
        schema: 'public',
        table: 'caja_gasto_archivo',
        index: 'caja_gasto_archivo_id_gasto_idx_49186d3a',
        columns: ['id_gasto'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'caja_gasto_archivo',
        foreignKey: {
          name: 'caja_gasto_archivo_id_gasto_fkey',
          columns: ['id_gasto'],
          references: { schema: 'public', table: 'caja_gasto', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      sembrarParametros,
      empresaDelFondo,
      empresaDelGasto,
      tipoSinComprobante,
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
