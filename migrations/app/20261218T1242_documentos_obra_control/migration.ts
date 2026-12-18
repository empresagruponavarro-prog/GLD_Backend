#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/7f79188b95868d68db460ce57d17d2c368b24513800768e449ae53ba8b0641c7/contract';
import endContract from '../../snapshots/7f79188b95868d68db460ce57d17d2c368b24513800768e449ae53ba8b0641c7/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/f9519fdf7b7c3a7caeb91638a9f5c17157ad8a7ea878eb4b25a1ec50aef1b238/contract';
import startContract from '../../snapshots/f9519fdf7b7c3a7caeb91638a9f5c17157ad8a7ea878eb4b25a1ec50aef1b238/contract.json' with { type: 'json' };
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

// Plan 20 (F7, RN-59 y RN-61): la lista de documentos exigidos de cada cliente, con la regla del plazo de cada uno. Tambo sale de las dos hojas
// de «LISTA DE DOCUMENTOS.xlsx»; Aruma y Mass (que piden lo mismo) de sus hojas. Cada lista se carga a los anexos de ese cliente que ya existan;
// un cliente nuevo la copia desde la pantalla.
const LISTAS = `(VALUES
  ('TAMBO', 'EXP_ELECTRICO', 'Expediente eléctrico', '5 primeros días: inicio de obra', 'DIAS_DESDE_INICIO', 5, 1),
  ('TAMBO', 'EXP_F1', 'Expediente F1', 'Depende de la solicitud de Tambo', 'MANUAL', NULL::int, 2),
  ('TAMBO', 'INDECI', 'INDECI', 'Listado de Excel', 'ANTES_ENTREGA', NULL::int, 3),
  ('TAMBO', 'INFORME_F1', 'Informe F1', 'Antes de la entrega', 'ANTES_ENTREGA', NULL::int, 4),
  ('TAMBO', 'DOSSIER_FISICO', 'Dossier físico', 'Preentrega en tienda', 'PRE_ENTREGA', NULL::int, 5),
  ('TAMBO', 'DOSSIER_DIGITAL', 'Dossier digital', '5 días después de la entrega de la tienda', 'DIAS_DESPUES_ENTREGA', 5, 6),
  ('ARUMA', 'PLANOS', 'Planos', 'Planos de especialidad a detalle', 'SIN_PLAZO', NULL::int, 1),
  ('ARUMA', 'ESTADO_ACTUAL', 'Estado actual', 'Informe de estado actual de la tienda', 'SIN_PLAZO', NULL::int, 2),
  ('ARUMA', 'INDECI', 'INDECI', 'Solo en tienda nueva', 'SIN_PLAZO', NULL::int, 3),
  ('ARUMA', 'DOSSIER_DIGITAL', 'Dossier digital', 'Antes de la fecha de entrega', 'ANTES_ENTREGA', NULL::int, 4),
  ('ARUMA', 'DOSSIER_FISICO', 'Dossier físico', 'Solicitud de proyectos', 'SIN_PLAZO', NULL::int, 5),
  ('MASS', 'PLANOS', 'Planos', 'Planos de especialidad a detalle', 'SIN_PLAZO', NULL::int, 1),
  ('MASS', 'ESTADO_ACTUAL', 'Estado actual', 'Informe de estado actual de la tienda', 'SIN_PLAZO', NULL::int, 2),
  ('MASS', 'INDECI', 'INDECI', 'Solo en tienda nueva', 'SIN_PLAZO', NULL::int, 3),
  ('MASS', 'DOSSIER_DIGITAL', 'Dossier digital', 'Antes de la fecha de entrega', 'ANTES_ENTREGA', NULL::int, 4),
  ('MASS', 'DOSSIER_FISICO', 'Dossier físico', 'Solicitud de proyectos', 'SIN_PLAZO', NULL::int, 5)
) AS l("lista", "codigo", "nombre", "descripcion", "regla", "dias", "orden")`;

const CLIENTE_DE_LISTA = `(CASE l."lista"
    WHEN 'TAMBO' THEN a."Anexo" ILIKE 'TIENDAS TAMBO%'
    WHEN 'ARUMA' THEN a."Anexo" ILIKE 'TIENDAS ARUMA%'
    ELSE a."Anexo" ILIKE 'TIENDAS MASS%' END)`;

const SEMBRAR_LISTAS = rawSql({
  id: 'data.documentos-obra.listas',
  label: 'Listas de documentos exigidos de Tambo, Aruma y Mass',
  summary: 'Carga la lista de cada cliente a sus anexos existentes (RN-59, RN-61)',
  operationClass: 'data',
  target: { id: 'postgres', details: { schema: 'public', objectType: 'table', name: 'documento_exigido' } },
  precheck: [],
  execute: [
    {
      description: 'alta de los documentos que faltan',
      sql: `INSERT INTO "public"."documento_exigido" ("id_cliente", "codigo", "nombre", "descripcion", "regla", "dias", "orden")
            SELECT a."id", l."codigo", l."nombre", l."descripcion", l."regla", l."dias", l."orden"
              FROM ${LISTAS} CROSS JOIN "public"."anexos" a WHERE ${CLIENTE_DE_LISTA}
            ON CONFLICT ("id_cliente", "codigo") DO NOTHING`,
      params: [],
    },
  ],
  postcheck: [
    {
      description: 'cada anexo de esos clientes tiene su lista',
      sql: `SELECT NOT EXISTS (SELECT 1 FROM ${LISTAS} CROSS JOIN "public"."anexos" a WHERE ${CLIENTE_DE_LISTA}
              AND NOT EXISTS (SELECT 1 FROM "public"."documento_exigido" d WHERE d."id_cliente" = a."id" AND d."codigo" = l."codigo")) AS "result"`,
      params: [],
    },
  ],
});

const MODULO_DOCUMENTOS = rawSql({
  id: 'data.modulo.obra-documentos',
  label: 'Modulo «Documentos por obra» (51.º): sin permisos por defecto, solo el Administrador',
  summary: 'Inserta obra.documentos en la tabla modulo',
  operationClass: 'data',
  target: { id: 'postgres', details: { schema: 'public', objectType: 'table', name: 'modulo' } },
  precheck: [],
  execute: [
    {
      description: 'Modulo obra.documentos',
      sql: `INSERT INTO "public"."modulo" ("clave", "nombre", "grupo", "ruta", "orden", "admite_aprobar", "admite_anular")
            VALUES ('obra.documentos', 'Documentos por obra', 'Proyectos', '/operaciones/documentos', 50, false, false)
            ON CONFLICT ("clave") DO NOTHING`,
      params: [],
    },
  ],
  postcheck: [
    {
      description: 'el modulo existe',
      sql: `SELECT EXISTS (SELECT 1 FROM "public"."modulo" WHERE "clave" = 'obra.documentos') AS "result"`,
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
        table: 'documento_exigido',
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
          col('descripcion', 'character varying(200)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 200 } },
          }),
          col('dias', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_cliente', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('nombre', 'character varying(120)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 120 } },
          }),
          col('orden', 'int4', {
            notNull: true,
            default: lit(0),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('regla', 'text', {
            notNull: true,
            default: lit('SIN_PLAZO'),
            codecRef: { codecId: 'pg/text@1' },
          }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'documento_exigido_regla_check_077d8221',
            "\"regla\" IN ('DIAS_DESDE_INICIO', 'DIAS_DESPUES_ENTREGA', 'ANTES_ENTREGA', 'PRE_ENTREGA', 'MANUAL', 'SIN_PLAZO')",
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'obra_documento_control',
        columns: [
          col('actualizado_por', 'character varying(255)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 255 } },
          }),
          col('codigo', 'character varying(40)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 40 } },
          }),
          col('dias', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('enlace', 'character varying(500)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 500 } },
          }),
          col('estado', 'text', {
            notNull: true,
            default: lit('PENDIENTE'),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('fecha_estado', 'date', { codecRef: { codecId: 'pg/date-string@1' } }),
          col('fecha_limite_manual', 'date', { codecRef: { codecId: 'pg/date-string@1' } }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_centro_costo', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_documento_exigido', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('id_responsable', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('motivo_no_aplica', 'character varying(200)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 200 } },
          }),
          col('nombre', 'character varying(120)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 120 } },
          }),
          col('orden', 'int4', {
            notNull: true,
            default: lit(0),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('regla', 'text', {
            notNull: true,
            default: lit('SIN_PLAZO'),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('updated_at', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'obra_documento_control_estado_check_5797fe1f',
            "\"estado\" IN ('PENDIENTE', 'ENVIADO', 'OBSERVADO', 'APROBADO', 'NO_APLICA')",
          ),
          checkExpression(
            'obra_documento_control_regla_check_077d8221',
            "\"regla\" IN ('DIAS_DESDE_INICIO', 'DIAS_DESPUES_ENTREGA', 'ANTES_ENTREGA', 'PRE_ENTREGA', 'MANUAL', 'SIN_PLAZO')",
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'obra_documento_evento',
        columns: [
          col('comentario', 'character varying(500)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 500 } },
          }),
          col('created_at', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('estado_anterior', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('estado_nuevo', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_control', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('usuario', 'character varying(255)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 255 } },
          }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'obra_documento_evento_estado_anterior_check_3cf7b709',
            "\"estado_anterior\" IN ('PENDIENTE', 'ENVIADO', 'OBSERVADO', 'APROBADO', 'NO_APLICA')",
          ),
          checkExpression(
            'obra_documento_evento_estado_nuevo_check_976eea7c',
            "\"estado_nuevo\" IN ('PENDIENTE', 'ENVIADO', 'OBSERVADO', 'APROBADO', 'NO_APLICA')",
          ),
        ],
      }),
      this.addColumn({
        schema: 'public',
        table: 'obra_datos_generales',
        column: col('id_resp_oficina_tecnica', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
      this.addUnique({
        schema: 'public',
        table: 'documento_exigido',
        constraint: 'documento_exigido_id_cliente_codigo_key',
        columns: ['id_cliente', 'codigo'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'obra_documento_control',
        constraint: 'obra_documento_control_id_centro_costo_codigo_key',
        columns: ['id_centro_costo', 'codigo'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'documento_exigido',
        index: 'documento_exigido_id_cliente_idx_87686a70',
        columns: ['id_cliente'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'obra_datos_generales',
        index: 'obra_datos_generales_id_resp_oficina_tecnica_idx_dfceb27c',
        columns: ['id_resp_oficina_tecnica'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'obra_documento_control',
        index: 'obra_documento_control_id_centro_costo_idx_8c84570b',
        columns: ['id_centro_costo'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'obra_documento_control',
        index: 'obra_documento_control_id_documento_exigido_idx_489d0d71',
        columns: ['id_documento_exigido'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'obra_documento_control',
        index: 'obra_documento_control_id_responsable_idx_f28b2d33',
        columns: ['id_responsable'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'obra_documento_evento',
        index: 'obra_documento_evento_id_control_idx_0819f8ca',
        columns: ['id_control'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'documento_exigido',
        foreignKey: {
          name: 'documento_exigido_id_cliente_fkey',
          columns: ['id_cliente'],
          references: { schema: 'public', table: 'anexos', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'obra_datos_generales',
        foreignKey: {
          name: 'obra_datos_generales_id_resp_oficina_tecnica_fkey',
          columns: ['id_resp_oficina_tecnica'],
          references: { schema: 'public', table: 'anexos', columns: ['id'] },
          onDelete: 'setNull',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'obra_documento_control',
        foreignKey: {
          name: 'obra_documento_control_id_centro_costo_fkey',
          columns: ['id_centro_costo'],
          references: { schema: 'public', table: 'CentroCostos', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'obra_documento_control',
        foreignKey: {
          name: 'obra_documento_control_id_documento_exigido_fkey',
          columns: ['id_documento_exigido'],
          references: { schema: 'public', table: 'documento_exigido', columns: ['id'] },
          onDelete: 'setNull',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'obra_documento_control',
        foreignKey: {
          name: 'obra_documento_control_id_responsable_fkey',
          columns: ['id_responsable'],
          references: { schema: 'public', table: 'anexos', columns: ['id'] },
          onDelete: 'setNull',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'obra_documento_evento',
        foreignKey: {
          name: 'obra_documento_evento_id_control_fkey',
          columns: ['id_control'],
          references: { schema: 'public', table: 'obra_documento_control', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      SEMBRAR_LISTAS,
      MODULO_DOCUMENTOS,
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
