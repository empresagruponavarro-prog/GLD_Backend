#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/0cb0ae2e331a22cccb6160ce314340c858ba75c664c8e7aa00abfb06842edcfe/contract';
import startContract from '../../snapshots/0cb0ae2e331a22cccb6160ce314340c858ba75c664c8e7aa00abfb06842edcfe/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/f9519fdf7b7c3a7caeb91638a9f5c17157ad8a7ea878eb4b25a1ec50aef1b238/contract';
import endContract from '../../snapshots/f9519fdf7b7c3a7caeb91638a9f5c17157ad8a7ea878eb4b25a1ec50aef1b238/contract.json' with { type: 'json' };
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

// Plan 20 (F6, M5): registro unico de comprobantes. Se copian las guias y facturas que hoy viven en `almacen_documento` (recepciones de
// compra) y en `valorizacion` (facturas de cuotas). `F001-4567` se separa en el primer guion; sin guion todo va a `numero` y la serie queda
// vacia. Lo copiado no lleva importe. Los ingresos que no nacen de una orden (no tienen documento de origen) se quedan solo en sus columnas.
const SERIE = (c: string) =>
  `CASE WHEN position('-' in trim(${c})) > 0 THEN left(split_part(trim(${c}), '-', 1), 20) ELSE '' END`;
const NUMERO = (c: string) =>
  `left(CASE WHEN position('-' in trim(${c})) > 0 THEN substr(trim(${c}), position('-' in trim(${c})) + 1) ELSE trim(${c}) END, 30)`;

const INDICE_UNICO = rawSql({
  id: 'index.comprobante.unico_vigente',
  label: 'Un comprobante vigente por proveedor, tipo, serie y numero (RN-17)',
  summary: 'Unico parcial: no se repite un comprobante vigente; uno anulado libera su numero',
  operationClass: 'additive',
  target: { id: 'postgres', details: { schema: 'public', objectType: 'index', name: 'comprobante_unico_vigente' } },
  precheck: [],
  execute: [
    {
      description: 'crear el indice unico parcial',
      sql: `CREATE UNIQUE INDEX IF NOT EXISTS "comprobante_unico_vigente" ON "public"."comprobante" (COALESCE("id_proveedor", 0), "tipo", "serie", "numero") WHERE "estado" = 'VIGENTE'`,
      params: [],
    },
  ],
  postcheck: [
    {
      description: 'el indice existe',
      sql: `SELECT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'comprobante_unico_vigente') AS "result"`,
      params: [],
    },
  ],
});

const COPIAR = (id: string, label: string, sql: string) =>
  rawSql({
    id,
    label,
    summary: label,
    operationClass: 'data',
    target: { id: 'postgres', details: { schema: 'public', objectType: 'table', name: 'comprobante' } },
    precheck: [],
    execute: [{ description: label, sql, params: [] }],
    postcheck: [],
  });

const COPIA_GUIAS = COPIAR(
  'data.comprobante.guias',
  'Copiar las guias de remision de las recepciones de compra',
  `INSERT INTO "public"."comprobante" ("id_documento_origen", "id_almacen_documento", "id_proveedor", "tipo", "serie", "numero", "fecha_emision", "anio", "estado", "registrado_por")
   SELECT o."id", d."id", o."id_anexo", 'GUIA_REMISION', ${SERIE('d."guia_remision"')}, ${NUMERO('d."guia_remision"')}, d."fecha", EXTRACT(YEAR FROM d."fecha")::int, 'VIGENTE', 'MIGRACION'
     FROM "public"."almacen_documento" d JOIN "public"."documentosOrigen" o ON o."id" = d."id_orden_compra"
    WHERE d."naturaleza" = 'INGRESO' AND d."motivo" = 'COMPRA' AND d."estado" = 'REGISTRADO' AND trim(COALESCE(d."guia_remision", '')) <> ''
    ORDER BY d."id"
   ON CONFLICT DO NOTHING`,
);

const COPIA_FACTURAS_INGRESO = COPIAR(
  'data.comprobante.facturas_ingresos',
  'Copiar las facturas anotadas en los ingresos de compra',
  `INSERT INTO "public"."comprobante" ("id_documento_origen", "id_almacen_documento", "id_proveedor", "tipo", "serie", "numero", "fecha_emision", "anio", "estado", "registrado_por")
   SELECT o."id", d."id", o."id_anexo", 'FACTURA', ${SERIE('d."factura_numero"')}, ${NUMERO('d."factura_numero"')}, COALESCE(d."factura_fecha", d."fecha"), EXTRACT(YEAR FROM COALESCE(d."factura_fecha", d."fecha"))::int, 'VIGENTE', 'MIGRACION'
     FROM "public"."almacen_documento" d JOIN "public"."documentosOrigen" o ON o."id" = d."id_orden_compra"
    WHERE d."naturaleza" = 'INGRESO' AND d."motivo" = 'COMPRA' AND d."estado" = 'REGISTRADO' AND trim(COALESCE(d."factura_numero", '')) <> ''
    ORDER BY d."id"
   ON CONFLICT DO NOTHING`,
);

const COPIA_FACTURAS_CUOTAS = COPIAR(
  'data.comprobante.facturas_cuotas',
  'Copiar las facturas anotadas en las cuotas de valorizacion',
  `INSERT INTO "public"."comprobante" ("id_documento_origen", "id_valorizacion", "id_proveedor", "tipo", "serie", "numero", "fecha_emision", "anio", "estado", "registrado_por")
   SELECT o."id", v."id", o."id_anexo", 'FACTURA', ${SERIE('v."factura_numero"')}, ${NUMERO('v."factura_numero"')}, COALESCE(v."factura_fecha", v."fecha_corte", v."created_at"::date),
          EXTRACT(YEAR FROM COALESCE(v."factura_fecha", v."fecha_corte", v."created_at"::date))::int, 'VIGENTE', 'MIGRACION'
     FROM "public"."valorizacion" v
     JOIN "public"."contrato_valorizacion" c ON c."id" = v."id_contrato"
     JOIN "public"."documentosOrigen" o ON o."id" = c."id_documento_origen"
    WHERE v."estado" = 'APROBADA' AND trim(COALESCE(v."factura_numero", '')) <> ''
    ORDER BY v."id"
   ON CONFLICT DO NOTHING`,
);

const MODULO_COMPROBANTES = rawSql({
  id: 'data.modulo.comprobantes',
  label: 'Modulo «Comprobantes» (50.º): sin permisos por defecto, solo el Administrador',
  summary: 'Inserta documentos.comprobantes en la tabla modulo (T-D9)',
  operationClass: 'data',
  target: { id: 'postgres', details: { schema: 'public', objectType: 'table', name: 'modulo' } },
  precheck: [],
  execute: [
    {
      description: 'Modulo documentos.comprobantes',
      sql: `INSERT INTO "public"."modulo" ("clave", "nombre", "grupo", "ruta", "orden", "admite_aprobar", "admite_anular")
            VALUES ('documentos.comprobantes', 'Comprobantes', 'Documentos', '/documentos/comprobantes', 49, false, false)
            ON CONFLICT ("clave") DO NOTHING`,
      params: [],
    },
  ],
  postcheck: [
    {
      description: 'el modulo existe',
      sql: `SELECT EXISTS (SELECT 1 FROM "public"."modulo" WHERE "clave" = 'documentos.comprobantes') AS "result"`,
      params: [],
    },
  ],
});

const APROBAR_RECEPCIONES = rawSql({
  id: 'data.modulo.aprobar.recepciones',
  label: 'Recepciones admite «Aprobar»: Gerencia autoriza recibir una compra sin guia (RN-69)',
  summary: 'admite_aprobar = true en almacen.recepciones; ningun rol lo recibe por defecto',
  operationClass: 'data',
  target: { id: 'postgres', details: { schema: 'public', objectType: 'table', name: 'modulo' } },
  precheck: [],
  execute: [
    {
      description: 'almacen.recepciones admite aprobar',
      sql: `UPDATE "public"."modulo" SET "admite_aprobar" = true WHERE "clave" = 'almacen.recepciones'`,
      params: [],
    },
  ],
  postcheck: [
    {
      description: 'el modulo admite aprobar',
      sql: `SELECT EXISTS (SELECT 1 FROM "public"."modulo" WHERE "clave" = 'almacen.recepciones' AND "admite_aprobar") AS "result"`,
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
        table: 'comprobante',
        columns: [
          col('anio', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('anulado_en', 'timestamptz', { codecRef: { codecId: 'pg/timestamptz-temporal@1' } }),
          col('anulado_por', 'character varying(255)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 255 } },
          }),
          col('created_at', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('estado', 'text', {
            notNull: true,
            default: lit('VIGENTE'),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('fecha_emision', 'date', {
            notNull: true,
            codecRef: { codecId: 'pg/date-string@1' },
          }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_almacen_documento', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('id_documento_origen', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_proveedor', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('id_valorizacion', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('importe', 'numeric', { codecRef: { codecId: 'pg/numeric@1' } }),
          col('motivo_anulacion', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('numero', 'character varying(30)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 30 } },
          }),
          col('observaciones', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('registrado_por', 'character varying(255)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 255 } },
          }),
          col('serie', 'character varying(20)', {
            notNull: true,
            default: lit(''),
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 20 } },
          }),
          col('tipo', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'comprobante_estado_check_7c7f68a9',
            "\"estado\" IN ('VIGENTE', 'ANULADO')",
          ),
          checkExpression(
            'comprobante_tipo_check_0501160a',
            "\"tipo\" IN ('FACTURA', 'BOLETA', 'RECIBO_HONORARIOS', 'NOTA_CREDITO', 'GUIA_REMISION', 'GUIA_TRANSPORTISTA')",
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'comprobante_archivo',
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
          col('id_comprobante', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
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
        table: 'conformidad_servicio',
        columns: [
          col('cerro_contrato', 'bool', {
            notNull: true,
            default: lit(false),
            codecRef: { codecId: 'pg/bool@1' },
          }),
          col('created_at', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('dada_por', 'character varying(255)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 255 } },
          }),
          col('fecha', 'date', { notNull: true, codecRef: { codecId: 'pg/date-string@1' } }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_documento_origen', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_trabajador', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('numero', 'character varying(20)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 20 } },
          }),
          col('observacion', 'text', { codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.addColumn({
        schema: 'public',
        table: 'documentosOrigen',
        column: col('recepcion_sin_guia_en', 'timestamptz', {
          codecRef: { codecId: 'pg/timestamptz-temporal@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'documentosOrigen',
        column: col('recepcion_sin_guia_motivo', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'documentosOrigen',
        column: col('recepcion_sin_guia_por', 'character varying(255)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 255 } },
        }),
      }),
      this.addUnique({
        schema: 'public',
        table: 'conformidad_servicio',
        constraint: 'conformidad_servicio_numero_key',
        columns: ['numero'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'conformidad_servicio',
        constraint: 'conformidad_servicio_id_documento_origen_key',
        columns: ['id_documento_origen'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'comprobante',
        index: 'comprobante_fecha_emision_idx_eda9ce3d',
        columns: ['fecha_emision'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'comprobante',
        index: 'comprobante_id_almacen_documento_idx_f96a9f1b',
        columns: ['id_almacen_documento'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'comprobante',
        index: 'comprobante_id_documento_origen_idx_90e8b67c',
        columns: ['id_documento_origen'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'comprobante',
        index: 'comprobante_id_valorizacion_idx_5f92de6f',
        columns: ['id_valorizacion'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'comprobante_archivo',
        index: 'comprobante_archivo_id_comprobante_idx_75da8077',
        columns: ['id_comprobante'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'comprobante',
        foreignKey: {
          name: 'comprobante_id_documento_origen_fkey',
          columns: ['id_documento_origen'],
          references: { schema: 'public', table: 'documentosOrigen', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'comprobante',
        foreignKey: {
          name: 'comprobante_id_almacen_documento_fkey',
          columns: ['id_almacen_documento'],
          references: { schema: 'public', table: 'almacen_documento', columns: ['id'] },
          onDelete: 'setNull',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'comprobante',
        foreignKey: {
          name: 'comprobante_id_valorizacion_fkey',
          columns: ['id_valorizacion'],
          references: { schema: 'public', table: 'valorizacion', columns: ['id'] },
          onDelete: 'setNull',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'comprobante_archivo',
        foreignKey: {
          name: 'comprobante_archivo_id_comprobante_fkey',
          columns: ['id_comprobante'],
          references: { schema: 'public', table: 'comprobante', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'conformidad_servicio',
        foreignKey: {
          name: 'conformidad_servicio_id_documento_origen_fkey',
          columns: ['id_documento_origen'],
          references: { schema: 'public', table: 'documentosOrigen', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      INDICE_UNICO,
      COPIA_GUIAS,
      COPIA_FACTURAS_INGRESO,
      COPIA_FACTURAS_CUOTAS,
      MODULO_COMPROBANTES,
      APROBAR_RECEPCIONES,
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
