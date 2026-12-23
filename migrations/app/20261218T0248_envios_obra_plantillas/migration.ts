#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/70b2bb42cf9f2e30c8b6ef8ed160e1f1eab8ca6fee91e9328f2efb1a2fd6be52/contract';
import startContract from '../../snapshots/70b2bb42cf9f2e30c8b6ef8ed160e1f1eab8ca6fee91e9328f2efb1a2fd6be52/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/7ef3e982a964a5455ba16bdc95d4d9c52060ff593b361d9ddf41329e0da0d65c/contract';
import endContract from '../../snapshots/7ef3e982a964a5455ba16bdc95d4d9c52060ff593b361d9ddf41329e0da0d65c/contract.json' with { type: 'json' };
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

// Plan 20 (F3, RN-71): los titulos de los cuadros de materiales son grupos que usa Logistica para ordenar.
// Con categoria (por codigo), el grupo avisa si otro paquete ya lo suministra (RN-45); si la base no la tiene, queda sin ella.
const GRUPOS = `(VALUES
  ('Check list · Equipos y herramientas', NULL, 1),
  ('Check list · EPP', NULL, 2),
  ('Climatización', 'CPDU', 10),
  ('Luminarias', 'ELEC', 11),
  ('Sanitarios', 'SANI', 12),
  ('Otros materiales de la tienda', NULL, 13),
  ('Activos', NULL, 20),
  ('Botiquín', NULL, 21),
  ('Candados', NULL, 22),
  ('Señalización', NULL, 23),
  ('Espejos', NULL, 24),
  ('Tachos', NULL, 25),
  ('Perfiles', NULL, 26),
  ('Tableros eléctricos', NULL, 27),
  ('Almacén', NULL, 28),
  ('Consumibles', NULL, 29)
) AS g("nombre", "categoria", "orden")`;

const sembrarGrupos = rawSql({
  id: 'data.envios-obra.grupos',
  label: 'Sembrar los grupos de materiales de los envíos',
  summary: 'Los títulos de los cuadros del check list y de los envíos 2 y 3 (RN-71)',
  operationClass: 'data',
  target: { id: 'postgres', details: { schema: 'public', objectType: 'table', name: 'grupo_envio' } },
  precheck: [],
  execute: [
    {
      description: 'alta de los grupos que faltan',
      sql: `INSERT INTO "public"."grupo_envio" ("nombre", "id_categoria", "orden") SELECT g."nombre", (SELECT c."id" FROM "public"."categoria" c WHERE c."codigo" = g."categoria" LIMIT 1), g."orden" FROM ${GRUPOS} ON CONFLICT ("nombre") DO NOTHING`,
      params: [],
    },
  ],
  postcheck: [
    {
      description: 'los grupos están',
      sql: `SELECT NOT EXISTS (SELECT 1 FROM ${GRUPOS} WHERE NOT EXISTS (SELECT 1 FROM "public"."grupo_envio" x WHERE x."nombre" = g."nombre")) AS "result"`,
      params: [],
    },
  ],
});

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.dropCheckConstraint({
        schema: 'public',
        table: 'almacen_prestamo_retorno',
        constraint: 'almacen_prestamo_retorno_condicion_check_2386ef64',
      }),
      this.dropCheckConstraint({
        schema: 'public',
        table: 'obra_evento',
        constraint: 'obra_evento_tipo_check_96091a67',
      }),
      this.dropCheckConstraint({
        schema: 'public',
        table: 'ppto_paquete',
        constraint: 'ppto_paquete_modalidad_check_29b80e99',
      }),
      this.dropCheckConstraint({
        schema: 'public',
        table: 'requerimiento',
        constraint: 'requerimiento_origen_check_6c1ac36d',
      }),
      this.createTable({
        schema: 'public',
        table: 'grupo_envio',
        columns: [
          col('activo', 'bool', {
            notNull: true,
            default: lit(true),
            codecRef: { codecId: 'pg/bool@1' },
          }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_categoria', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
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
      this.createTable({
        schema: 'public',
        table: 'obra_envio',
        columns: [
          col('anulado_en', 'timestamptz', { codecRef: { codecId: 'pg/timestamptz-temporal@1' } }),
          col('anulado_por', 'character varying(255)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 255 } },
          }),
          col('aprobado_en', 'timestamptz', { codecRef: { codecId: 'pg/timestamptz-temporal@1' } }),
          col('aprobado_por', 'character varying(255)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 255 } },
          }),
          col('cerrado_en', 'timestamptz', { codecRef: { codecId: 'pg/timestamptz-temporal@1' } }),
          col('cerrado_por', 'character varying(255)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 255 } },
          }),
          col('created_at', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('fecha_programada', 'date', {
            notNull: true,
            codecRef: { codecId: 'pg/date-string@1' },
          }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_aprobador', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('id_centro_costo', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_plantilla', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('motivo_agregado', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('motivo_anulacion', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('motivo_cierre', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('motivo_sobre_meta', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('nombre', 'character varying(120)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 120 } },
          }),
          col('numero', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('origen', 'text', {
            notNull: true,
            default: lit('EMPRESA'),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('preparado_por', 'character varying(255)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 255 } },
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
            'obra_envio_origen_check_515a812a',
            "\"origen\" IN ('EMPRESA', 'CLIENTE')",
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'obra_envio_detalle',
        columns: [
          col('agregado', 'bool', {
            notNull: true,
            default: lit(false),
            codecRef: { codecId: 'pg/bool@1' },
          }),
          col('cantidad', 'numeric', { notNull: true, codecRef: { codecId: 'pg/numeric@1' } }),
          col('cantidad_almacen', 'numeric', {
            notNull: true,
            default: lit('0'),
            codecRef: { codecId: 'pg/numeric@1' },
          }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_envio', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_grupo', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('id_producto', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_proveedor', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('observaciones', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('precio', 'numeric', { codecRef: { codecId: 'pg/numeric@1' } }),
          col('retorna', 'bool', {
            notNull: true,
            default: lit(false),
            codecRef: { codecId: 'pg/bool@1' },
          }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'plantilla_fur',
        columns: [
          col('activa', 'bool', {
            notNull: true,
            default: lit(true),
            codecRef: { codecId: 'pg/bool@1' },
          }),
          col('creado_por', 'character varying(255)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 255 } },
          }),
          col('created_at', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_cliente', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('nombre', 'character varying(120)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 120 } },
          }),
          col('numero_envio', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('updated_at', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'plantilla_fur_detalle',
        columns: [
          col('cantidad', 'numeric', { codecRef: { codecId: 'pg/numeric@1' } }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_grupo', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('id_plantilla', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_producto', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_proveedor', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('orden', 'int4', {
            notNull: true,
            default: lit(0),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('precio', 'numeric', { codecRef: { codecId: 'pg/numeric@1' } }),
          col('retorna', 'bool', {
            notNull: true,
            default: lit(false),
            codecRef: { codecId: 'pg/bool@1' },
          }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.addColumn({
        schema: 'public',
        table: 'almacen_documento',
        column: col('id_obra_envio', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'almacen_documento_detalle',
        column: col('id_envio_detalle', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'almacen_prestamo',
        column: col('id_obra_envio', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'almacen_prestamo_retorno',
        column: col('id_prestamo_destino', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'obra_datos_generales',
        column: col('fecha_pre_entrega', 'date', { codecRef: { codecId: 'pg/date-string@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'requerimiento',
        column: col('id_obra_envio', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'almacen_prestamo_retorno',
        constraint: 'almacen_prestamo_retorno_condicion_check_8903c1c0',
        expression:
          "\"condicion\" IN ('OPERATIVO', 'NO_OPERATIVO', 'CON_FALTANTES', 'DANADO', 'NO_RETORNADO', 'OTRA_OBRA')",
      }),
      this.addUnique({
        schema: 'public',
        table: 'grupo_envio',
        constraint: 'grupo_envio_nombre_key',
        columns: ['nombre'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'obra_envio',
        constraint: 'obra_envio_id_centro_costo_numero_key',
        columns: ['id_centro_costo', 'numero'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'obra_envio_detalle',
        constraint: 'obra_envio_detalle_id_envio_id_producto_key',
        columns: ['id_envio', 'id_producto'],
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'obra_evento',
        constraint: 'obra_evento_tipo_check_11e9278f',
        expression:
          "\"tipo\" IN ('ALTA', 'ESTADO', 'AVANCE', 'PLAZO', 'EQUIPO', 'REPROGRAMACION', 'SITUACION', 'VENCIDO', 'SOBRECARGA', 'FONDO_FIJO', 'ENVIO')",
      }),
      this.addUnique({
        schema: 'public',
        table: 'plantilla_fur',
        constraint: 'plantilla_fur_id_cliente_numero_envio_key',
        columns: ['id_cliente', 'numero_envio'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'plantilla_fur_detalle',
        constraint: 'plantilla_fur_detalle_id_plantilla_id_producto_key',
        columns: ['id_plantilla', 'id_producto'],
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'ppto_paquete',
        constraint: 'ppto_paquete_modalidad_check_89149433',
        expression: "\"modalidad\" IN ('COTIZA', 'PERSONAL_PROPIO', 'OTRA_AREA', 'ENVIOS')",
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'requerimiento',
        constraint: 'requerimiento_origen_check_32ddf964',
        expression: "\"origen\" IN ('MANUAL', 'PPTO_FASE', 'PPTO_ADJUDICACION', 'ENVIO_OBRA')",
      }),
      this.createIndex({
        schema: 'public',
        table: 'almacen_documento',
        index: 'almacen_documento_id_obra_envio_idx_12ee3eed',
        columns: ['id_obra_envio'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'almacen_documento_detalle',
        index: 'almacen_documento_detalle_id_envio_detalle_idx_fa367cdd',
        columns: ['id_envio_detalle'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'almacen_prestamo',
        index: 'almacen_prestamo_id_obra_envio_idx_12ee3eed',
        columns: ['id_obra_envio'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'grupo_envio',
        index: 'grupo_envio_id_categoria_idx_dc879264',
        columns: ['id_categoria'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'obra_envio',
        index: 'obra_envio_id_aprobador_idx_450234e5',
        columns: ['id_aprobador'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'obra_envio',
        index: 'obra_envio_id_centro_costo_idx_8c84570b',
        columns: ['id_centro_costo'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'obra_envio',
        index: 'obra_envio_id_plantilla_idx_b880aabe',
        columns: ['id_plantilla'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'obra_envio_detalle',
        index: 'obra_envio_detalle_id_envio_idx_6f9dd450',
        columns: ['id_envio'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'obra_envio_detalle',
        index: 'obra_envio_detalle_id_grupo_idx_e9f31339',
        columns: ['id_grupo'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'obra_envio_detalle',
        index: 'obra_envio_detalle_id_producto_idx_f4d96d2e',
        columns: ['id_producto'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'obra_envio_detalle',
        index: 'obra_envio_detalle_id_proveedor_idx_4edef4d1',
        columns: ['id_proveedor'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'plantilla_fur',
        index: 'plantilla_fur_id_cliente_idx_87686a70',
        columns: ['id_cliente'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'plantilla_fur_detalle',
        index: 'plantilla_fur_detalle_id_grupo_idx_e9f31339',
        columns: ['id_grupo'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'plantilla_fur_detalle',
        index: 'plantilla_fur_detalle_id_plantilla_idx_b880aabe',
        columns: ['id_plantilla'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'plantilla_fur_detalle',
        index: 'plantilla_fur_detalle_id_producto_idx_f4d96d2e',
        columns: ['id_producto'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'plantilla_fur_detalle',
        index: 'plantilla_fur_detalle_id_proveedor_idx_4edef4d1',
        columns: ['id_proveedor'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'requerimiento',
        index: 'requerimiento_id_obra_envio_idx_12ee3eed',
        columns: ['id_obra_envio'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'grupo_envio',
        foreignKey: {
          name: 'grupo_envio_id_categoria_fkey',
          columns: ['id_categoria'],
          references: { schema: 'public', table: 'categoria', columns: ['id'] },
          onDelete: 'setNull',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'obra_envio',
        foreignKey: {
          name: 'obra_envio_id_centro_costo_fkey',
          columns: ['id_centro_costo'],
          references: { schema: 'public', table: 'CentroCostos', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'obra_envio',
        foreignKey: {
          name: 'obra_envio_id_plantilla_fkey',
          columns: ['id_plantilla'],
          references: { schema: 'public', table: 'plantilla_fur', columns: ['id'] },
          onDelete: 'setNull',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'obra_envio',
        foreignKey: {
          name: 'obra_envio_id_aprobador_fkey',
          columns: ['id_aprobador'],
          references: { schema: 'public', table: 'anexos', columns: ['id'] },
          onDelete: 'setNull',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'almacen_documento',
        foreignKey: {
          name: 'almacen_documento_id_obra_envio_fkey',
          columns: ['id_obra_envio'],
          references: { schema: 'public', table: 'obra_envio', columns: ['id'] },
          onDelete: 'setNull',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'almacen_prestamo',
        foreignKey: {
          name: 'almacen_prestamo_id_obra_envio_fkey',
          columns: ['id_obra_envio'],
          references: { schema: 'public', table: 'obra_envio', columns: ['id'] },
          onDelete: 'setNull',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'obra_envio_detalle',
        foreignKey: {
          name: 'obra_envio_detalle_id_envio_fkey',
          columns: ['id_envio'],
          references: { schema: 'public', table: 'obra_envio', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'obra_envio_detalle',
        foreignKey: {
          name: 'obra_envio_detalle_id_producto_fkey',
          columns: ['id_producto'],
          references: { schema: 'public', table: 'producto', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'obra_envio_detalle',
        foreignKey: {
          name: 'obra_envio_detalle_id_grupo_fkey',
          columns: ['id_grupo'],
          references: { schema: 'public', table: 'grupo_envio', columns: ['id'] },
          onDelete: 'setNull',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'obra_envio_detalle',
        foreignKey: {
          name: 'obra_envio_detalle_id_proveedor_fkey',
          columns: ['id_proveedor'],
          references: { schema: 'public', table: 'anexos', columns: ['id'] },
          onDelete: 'setNull',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'almacen_documento_detalle',
        foreignKey: {
          name: 'almacen_documento_detalle_id_envio_detalle_fkey',
          columns: ['id_envio_detalle'],
          references: { schema: 'public', table: 'obra_envio_detalle', columns: ['id'] },
          onDelete: 'setNull',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'plantilla_fur',
        foreignKey: {
          name: 'plantilla_fur_id_cliente_fkey',
          columns: ['id_cliente'],
          references: { schema: 'public', table: 'anexos', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'plantilla_fur_detalle',
        foreignKey: {
          name: 'plantilla_fur_detalle_id_plantilla_fkey',
          columns: ['id_plantilla'],
          references: { schema: 'public', table: 'plantilla_fur', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'plantilla_fur_detalle',
        foreignKey: {
          name: 'plantilla_fur_detalle_id_producto_fkey',
          columns: ['id_producto'],
          references: { schema: 'public', table: 'producto', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'plantilla_fur_detalle',
        foreignKey: {
          name: 'plantilla_fur_detalle_id_grupo_fkey',
          columns: ['id_grupo'],
          references: { schema: 'public', table: 'grupo_envio', columns: ['id'] },
          onDelete: 'setNull',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'plantilla_fur_detalle',
        foreignKey: {
          name: 'plantilla_fur_detalle_id_proveedor_fkey',
          columns: ['id_proveedor'],
          references: { schema: 'public', table: 'anexos', columns: ['id'] },
          onDelete: 'setNull',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'requerimiento',
        foreignKey: {
          name: 'requerimiento_id_obra_envio_fkey',
          columns: ['id_obra_envio'],
          references: { schema: 'public', table: 'obra_envio', columns: ['id'] },
          onDelete: 'setNull',
        },
      }),
      sembrarGrupos,
      rawSql({
        id: 'data.modulo.envios',
        label: 'Módulos «Plantillas de FUR» (48.º) y «Logística» (49.º): sin permisos por defecto, solo el Administrador',
        summary: 'Inserta requerimientos.plantillas y operaciones.logistica en la tabla modulo (T-D9)',
        operationClass: 'data',
        target: { id: 'postgres', details: { schema: 'public', objectType: 'table', name: 'modulo' } },
        precheck: [],
        execute: [
          {
            description: 'Módulos requerimientos.plantillas y operaciones.logistica',
            sql: `INSERT INTO "public"."modulo" ("clave", "nombre", "grupo", "ruta", "orden", "admite_aprobar", "admite_anular")
                  VALUES ('requerimientos.plantillas', 'Plantillas de FUR', 'Documentos', '/requerimientos/plantillas', 47, false, false),
                         ('operaciones.logistica', 'Logística y proveedores', 'Proyectos', '/operaciones/logistica', 48, false, false)
                  ON CONFLICT ("clave") DO NOTHING`,
            params: [],
          },
        ],
        postcheck: [
          {
            description: 'los módulos existen',
            sql: `SELECT (SELECT count(*) FROM "public"."modulo" WHERE "clave" IN ('requerimientos.plantillas', 'operaciones.logistica')) = 2 AS "result"`,
            params: [],
          },
        ],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
