#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/9743067e8bef4ae9c89e96ef8a13182412d4f0e5f58abfa1195479af65ddf2d4/contract';
import endContract from '../../snapshots/9743067e8bef4ae9c89e96ef8a13182412d4f0e5f58abfa1195479af65ddf2d4/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/a43958ae68179045b0b6bcc2cad37d7548349421196c35e7b6e721919b376d2f/contract';
import startContract from '../../snapshots/a43958ae68179045b0b6bcc2cad37d7548349421196c35e7b6e721919b376d2f/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, fn, lit, primaryKey, rawSql } from '@prisma/orm-postgres/migration';

/** Operación de datos sobre una tabla: se omite si su comprobación final ya se cumple. */
const datos = (id: string, tabla: string, label: string, sql: string, comprobacion: string) =>
  rawSql({
    id: `data.fondo-fijo.${id}`,
    label,
    summary: label,
    operationClass: 'data',
    target: { id: 'postgres', details: { schema: 'public', objectType: 'table', name: tabla } },
    precheck: [],
    execute: [{ description: label, sql, params: [] }],
    postcheck: [{ description: label, sql: comprobacion, params: [] }],
  });

/** RN-30: en Gerencia los gastos del fondo fijo van a la obra en un rubro propio (GG variable, forma OBRA). */
const rubro = datos(
  'rubro',
  'gerencia_rubro',
  'Rubro de Gerencia «Fondo fijo»',
  `INSERT INTO "public"."gerencia_rubro" ("codigo", "nombre", "bloque", "forma", "activo", "orden")
   SELECT 'FONDO_FIJO', 'FONDO FIJO', 'GG_VARIABLE', 'OBRA', true, COALESCE(MAX("orden"), 0) + 1 FROM "public"."gerencia_rubro"
   ON CONFLICT ("codigo") DO NOTHING`,
  `SELECT EXISTS (SELECT 1 FROM "public"."gerencia_rubro" WHERE "codigo" = 'FONDO_FIJO') AS "result"`,
);
const regla = datos(
  'regla',
  'gerencia_regla',
  'Regla: los gastos del fondo fijo van al rubro «Fondo fijo»',
  `INSERT INTO "public"."gerencia_regla" ("tipo", "valor", "id_rubro", "activo", "creado_por")
   SELECT 'CLASE_DOCUMENTO', 'FONDO_FIJO', r."id", true, 'MIGRACION' FROM "public"."gerencia_rubro" r WHERE r."codigo" = 'FONDO_FIJO'
   ON CONFLICT ("tipo", "valor") DO NOTHING`,
  `SELECT EXISTS (SELECT 1 FROM "public"."gerencia_regla" WHERE "tipo" = 'CLASE_DOCUMENTO' AND "valor" = 'FONDO_FIJO') AS "result"`,
);

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.dropCheckConstraint({
        schema: 'public',
        table: 'obra_evento',
        constraint: 'obra_evento_tipo_check_c24c3323',
      }),
      this.createTable({
        schema: 'public',
        table: 'caja_fondo_devolucion',
        columns: [
          col('created_at', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('fecha', 'date', { notNull: true, codecRef: { codecId: 'pg/date-string@1' } }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_fondo', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('monto', 'numeric', { notNull: true, codecRef: { codecId: 'pg/numeric@1' } }),
          col('nro_operacion', 'character varying(40)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 40 } },
          }),
          col('registrado_por', 'character varying(255)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 255 } },
          }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.addColumn({
        schema: 'public',
        table: 'caja_fondo',
        column: col('emergencia_motivo', 'character varying(300)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 300 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'caja_fondo',
        column: col('id_centro_costo', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'caja_fondo',
        column: col('tope_gasto', 'numeric', { codecRef: { codecId: 'pg/numeric@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'caja_fondo_ajuste',
        column: col('concepto', 'text', {
          notNull: true,
          default: lit('MONTO'),
          codecRef: { codecId: 'pg/text@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'caja_gasto',
        column: col('id_obra_incidencia', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'caja_fondo_ajuste',
        constraint: 'caja_fondo_ajuste_concepto_check_cc597fa7',
        expression: "\"concepto\" IN ('MONTO', 'TOPE')",
      }),
      this.addUnique({
        schema: 'public',
        table: 'caja_fondo_devolucion',
        constraint: 'caja_fondo_devolucion_id_fondo_key',
        columns: ['id_fondo'],
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'obra_evento',
        constraint: 'obra_evento_tipo_check_96091a67',
        expression:
          "\"tipo\" IN ('ALTA', 'ESTADO', 'AVANCE', 'PLAZO', 'EQUIPO', 'REPROGRAMACION', 'SITUACION', 'VENCIDO', 'SOBRECARGA', 'FONDO_FIJO')",
      }),
      this.createIndex({
        schema: 'public',
        table: 'caja_fondo',
        index: 'caja_fondo_id_centro_costo_idx_8c84570b',
        columns: ['id_centro_costo'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'caja_fondo_devolucion',
        foreignKey: {
          name: 'caja_fondo_devolucion_id_fondo_fkey',
          columns: ['id_fondo'],
          references: { schema: 'public', table: 'caja_fondo', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      rubro,
      regla,
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
