#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/a43958ae68179045b0b6bcc2cad37d7548349421196c35e7b6e721919b376d2f/contract';
import endContract from '../../snapshots/a43958ae68179045b0b6bcc2cad37d7548349421196c35e7b6e721919b376d2f/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/abf26056f2446571fd28c3f75fa36efefb390ebd20d31430a9506a0a1d026a74/contract';
import startContract from '../../snapshots/abf26056f2446571fd28c3f75fa36efefb390ebd20d31430a9506a0a1d026a74/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, lit, primaryKey, rawSql } from '@prisma/orm-postgres/migration';

/** Operación de datos sobre una tabla: se omite si su comprobación final ya se cumple (p. ej. tabla vacía). */
const datos = (id: string, tabla: string, label: string, sql: string, comprobacion: string) =>
  rawSql({
    id: `data.caja-rendicion-empresas.${id}`,
    label,
    summary: label,
    operationClass: 'data',
    target: { id: 'postgres', details: { schema: 'public', objectType: 'table', name: tabla } },
    precheck: [],
    execute: [{ description: label, sql, params: [] }],
    postcheck: [{ description: label, sql: comprobacion, params: [] }],
  });

/** Las rendiciones ya aprobadas tenían un solo CCH: pasa a la tabla nueva con la empresa de sus gastos (o la del fondo si hay varias). */
const CON_DOCUMENTO = `FROM "public"."caja_rendicion" r JOIN "public"."documentosOrigen" d ON d."id" = r."id_documento_origen"`;
const SIN_PASAR = `NOT EXISTS (SELECT 1 FROM "public"."caja_rendicion_documento" x WHERE x."id_documento_origen" = r."id_documento_origen")`;
const documentosAnteriores = datos(
  'documentos',
  'caja_rendicion_documento',
  'Pasar el CCH de cada rendición a la tabla de documentos',
  `INSERT INTO "public"."caja_rendicion_documento" ("id_rendicion", "id_empresa", "id_documento_origen", "numero_documento", "monto")
   SELECT r."id",
          COALESCE((SELECT CASE WHEN COUNT(DISTINCT g."id_empresa") = 1 THEN MAX(g."id_empresa") END FROM "public"."caja_gasto" g WHERE g."id_rendicion" = r."id"),
                   (SELECT f."id_empresa" FROM "public"."caja_fondo" f WHERE f."id" = r."id_fondo")),
          d."id", COALESCE(r."numero_documento", d."numero_documento", ''), d."total"
     ${CON_DOCUMENTO} WHERE ${SIN_PASAR}`,
  `SELECT NOT EXISTS (SELECT 1 ${CON_DOCUMENTO} WHERE ${SIN_PASAR}) AS "result"`,
);

const PENDIENTES_DE_EMPRESA = `"public"."caja_rendicion_documento" x WHERE x."id_documento_origen" = d."id" AND x."id_empresa" IS NOT NULL AND d."id_empresa" IS NULL`;
const empresaDelDocumento = datos(
  'empresa-documento',
  'documentosOrigen',
  'Poner la empresa en los CCH anteriores',
  `UPDATE "public"."documentosOrigen" d SET "id_empresa" = x."id_empresa" FROM ${PENDIENTES_DE_EMPRESA}`,
  `SELECT NOT EXISTS (SELECT 1 FROM "public"."documentosOrigen" d, ${PENDIENTES_DE_EMPRESA}) AS "result"`,
);

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'caja_rendicion_documento',
        columns: [
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_documento_origen', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_empresa', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('id_rendicion', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('monto', 'numeric', { notNull: true, codecRef: { codecId: 'pg/numeric@1' } }),
          col('numero_documento', 'character varying(20)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 20 } },
          }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.addColumn({
        schema: 'public',
        table: 'caja_fondo',
        column: col('tipo', 'text', {
          notNull: true,
          default: lit('CAJA_CHICA'),
          codecRef: { codecId: 'pg/text@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'caja_rendicion',
        column: col('id_solicitado_por', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'caja_rendicion',
        column: col('motivo', 'character varying(200)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 200 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'caja_rendicion',
        column: col('revisado_en', 'timestamptz', {
          codecRef: { codecId: 'pg/timestamptz-temporal@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'caja_rendicion',
        column: col('revisado_por', 'character varying(255)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 255 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'documentosOrigen',
        column: col('id_empresa', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'caja_fondo',
        constraint: 'caja_fondo_tipo_check_171cca8a',
        expression: "\"tipo\" IN ('CAJA_CHICA', 'FONDO_FIJO', 'REEMBOLSO')",
      }),
      this.addUnique({
        schema: 'public',
        table: 'caja_rendicion_documento',
        constraint: 'caja_rendicion_documento_id_documento_origen_key',
        columns: ['id_documento_origen'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'caja_rendicion_documento',
        index: 'caja_rendicion_documento_id_rendicion_idx_c4f14894',
        columns: ['id_rendicion'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'caja_rendicion_documento',
        foreignKey: {
          name: 'caja_rendicion_documento_id_rendicion_fkey',
          columns: ['id_rendicion'],
          references: { schema: 'public', table: 'caja_rendicion', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      documentosAnteriores,
      empresaDelDocumento,
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
