#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/53a84c9653b3be8def7670b5d1974ce461e3268977a8571eb1ba84cdc8a61649/contract';
import startContract from '../../snapshots/53a84c9653b3be8def7670b5d1974ce461e3268977a8571eb1ba84cdc8a61649/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/70b2bb42cf9f2e30c8b6ef8ed160e1f1eab8ca6fee91e9328f2efb1a2fd6be52/contract';
import endContract from '../../snapshots/70b2bb42cf9f2e30c8b6ef8ed160e1f1eab8ca6fee91e9328f2efb1a2fd6be52/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, lit, primaryKey, rawSql } from '@prisma/orm-postgres/migration';

// Plan 20 (F2, RN-23 a RN-25 y RN-31): el catálogo de actividades, la tabla de equivalencias de la lámina 6 y las asociaciones.
// Las categorías se buscan por su código: si una base no la tiene, esa fila se omite (la categoría que no figure va a «Otros» al leer).
const ACTIVIDADES = `(VALUES
  ('OBRAS_PRELIMINARES', 'Obras preliminares', false, true, 1),
  ('DEMOLICION', 'Demolición', false, true, 2),
  ('OBRA_CIVIL', 'Obra civil', false, true, 3),
  ('ESTRUCTURAS', 'Estructuras', false, true, 4),
  ('INST_ELECTRICAS', 'Inst. eléctricas', false, true, 5),
  ('INST_SANITARIAS', 'Inst. sanitarias', false, true, 6),
  ('ACABADOS', 'Acabados', false, true, 7),
  ('SELLADOS', 'Sellados', false, true, 8),
  ('LIDERMAN', 'Liderman', true, true, 9),
  ('COLD_IMPORT', 'Cold Import', true, true, 10),
  ('LETRERO', 'Letrero', true, true, 11),
  ('FIBRA_OPTICA', 'Fibra óptica', true, true, 12),
  ('GONDOLAS_EXHIBICIONES', 'Góndolas y exhibiciones', true, true, 13),
  ('ORDEN_LIMPIEZA', 'Orden y limpieza', false, false, 14),
  ('PREVENCIONISTA', 'Prevencionista', false, false, 15),
  ('IMPLEMENTACION_TIENDA', 'Implementación de tienda', false, false, 16),
  ('TRANSPORTE', 'Transporte', false, false, 17),
  ('DOSSIER', 'Dossier', false, false, 18),
  ('OTROS', 'Otros', false, false, 19)
) AS a("codigo", "nombre", "de_terceros", "de_cuadro", "orden")`;

// Categoría (por código) → actividad. Las tres últimas filas son las de «Otros» que la tabla no traía (RN-25).
const EQUIVALENCIAS = `(VALUES
  ('CONS', 'OBRA_CIVIL'), ('SANI', 'INST_SANITARIAS'), ('ENC', 'OBRA_CIVIL'), ('DRYW', 'OBRA_CIVIL'), ('PINT', 'OBRA_CIVIL'),
  ('ESTR', 'ESTRUCTURAS'), ('ESTRUC', 'ESTRUCTURAS'), ('ELEC', 'INST_ELECTRICAS'), ('MAVI', 'GONDOLAS_EXHIBICIONES'),
  ('CPDU', 'COLD_IMPORT'), ('CAMA', 'GONDOLAS_EXHIBICIONES'), ('GLIMP', 'ORDEN_LIMPIEZA'), ('PUERTAS', 'ACABADOS'),
  ('SSOMA', 'PREVENCIONISTA'), ('IMPACT', 'IMPLEMENTACION_TIENDA'), ('TRANS', 'TRANSPORTE'), ('IMPCAL', 'DOSSIER'),
  ('GUARD', 'LIDERMAN'), ('AUCA', 'OBRA_CIVIL'), ('CERRA', 'SELLADOS'),
  ('EDMT', 'OTROS'), ('ECIN', 'OTROS'), ('MUNIG', 'OTROS')
) AS e("categoria", "actividad")`;

// RN-31: las actividades sin paquete propio alimentan el de otra categoría.
const GENERALES = `(VALUES
  ('OBRAS_PRELIMINARES', 'CONS'), ('DEMOLICION', 'CONS'), ('LETRERO', 'IMPACT'), ('FIBRA_OPTICA', 'ELEC')
) AS g("actividad", "categoria")`;

const sembrarActividades = rawSql({
  id: 'data.avance-actividades.catalogo',
  label: 'Sembrar las 19 actividades de Operaciones',
  summary: 'Las 13 del cuadro de los residentes y las 6 que se suman (RN-23, RN-24)',
  operationClass: 'data',
  target: { id: 'postgres', details: { schema: 'public', objectType: 'table', name: 'actividad_operacion' } },
  precheck: [],
  execute: [
    {
      description: 'alta de las actividades que faltan',
      sql: `INSERT INTO "public"."actividad_operacion" ("codigo", "nombre", "de_terceros", "de_cuadro", "orden") SELECT a."codigo", a."nombre", a."de_terceros", a."de_cuadro", a."orden" FROM ${ACTIVIDADES} ON CONFLICT ("codigo") DO NOTHING`,
      params: [],
    },
  ],
  postcheck: [
    {
      description: 'las 19 actividades están',
      sql: `SELECT NOT EXISTS (SELECT 1 FROM ${ACTIVIDADES} WHERE NOT EXISTS (SELECT 1 FROM "public"."actividad_operacion" x WHERE x."codigo" = a."codigo")) AS "result"`,
      params: [],
    },
  ],
});

const sembrarEquivalencias = rawSql({
  id: 'data.avance-actividades.equivalencias',
  label: 'Sembrar la tabla de equivalencias paquete → actividad',
  summary: 'La lámina 6 del pedido más las tres categorías de «Otros» (RN-25)',
  operationClass: 'data',
  target: { id: 'postgres', details: { schema: 'public', objectType: 'table', name: 'actividad_equivalencia' } },
  precheck: [],
  execute: [
    {
      description: 'alta de las equivalencias de las categorías que existen',
      sql: `INSERT INTO "public"."actividad_equivalencia" ("id_categoria", "id_actividad") SELECT c."id", a."id" FROM ${EQUIVALENCIAS} JOIN "public"."categoria" c ON c."codigo" = e."categoria" JOIN "public"."actividad_operacion" a ON a."codigo" = e."actividad" ON CONFLICT ("id_categoria") DO NOTHING`,
      params: [],
    },
  ],
  postcheck: [
    {
      description: 'cada categoría que existe tiene su actividad',
      sql: `SELECT NOT EXISTS (SELECT 1 FROM ${EQUIVALENCIAS} JOIN "public"."categoria" c ON c."codigo" = e."categoria" WHERE NOT EXISTS (SELECT 1 FROM "public"."actividad_equivalencia" x WHERE x."id_categoria" = c."id")) AS "result"`,
      params: [],
    },
  ],
});

const sembrarAsociaciones = rawSql({
  id: 'data.avance-actividades.asociaciones',
  label: 'Asociar las actividades sin paquete a su paquete',
  summary: 'Preliminares y demolición → civil; letrero → implementación de tienda; fibra óptica → eléctricos y datos (RN-31)',
  operationClass: 'data',
  target: { id: 'postgres', details: { schema: 'public', objectType: 'table', name: 'actividad_paquete_general' } },
  precheck: [],
  execute: [
    {
      description: 'alta de las cuatro asociaciones',
      sql: `INSERT INTO "public"."actividad_paquete_general" ("id_actividad", "id_categoria") SELECT a."id", c."id" FROM ${GENERALES} JOIN "public"."actividad_operacion" a ON a."codigo" = g."actividad" JOIN "public"."categoria" c ON c."codigo" = g."categoria" ON CONFLICT ("id_actividad", "id_categoria") DO NOTHING`,
      params: [],
    },
  ],
  postcheck: [
    {
      description: 'cada asociación de una categoría que existe quedó registrada',
      sql: `SELECT NOT EXISTS (SELECT 1 FROM ${GENERALES} JOIN "public"."actividad_operacion" a ON a."codigo" = g."actividad" JOIN "public"."categoria" c ON c."codigo" = g."categoria" WHERE NOT EXISTS (SELECT 1 FROM "public"."actividad_paquete_general" x WHERE x."id_actividad" = a."id" AND x."id_categoria" = c."id")) AS "result"`,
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
        table: 'actividad_equivalencia',
        columns: [
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_actividad', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_categoria', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'actividad_operacion',
        columns: [
          col('activo', 'bool', {
            notNull: true,
            default: lit(true),
            codecRef: { codecId: 'pg/bool@1' },
          }),
          col('codigo', 'character varying(30)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 30 } },
          }),
          col('de_cuadro', 'bool', {
            notNull: true,
            default: lit(false),
            codecRef: { codecId: 'pg/bool@1' },
          }),
          col('de_terceros', 'bool', {
            notNull: true,
            default: lit(false),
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
      this.createTable({
        schema: 'public',
        table: 'actividad_paquete_general',
        columns: [
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_actividad', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_categoria', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'obra_actividad',
        columns: [
          col('fecha_fin', 'date', { codecRef: { codecId: 'pg/date-string@1' } }),
          col('fecha_inicio', 'date', { codecRef: { codecId: 'pg/date-string@1' } }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_actividad', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_centro_costo', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('peso', 'numeric', {
            notNull: true,
            default: lit('1'),
            codecRef: { codecId: 'pg/numeric@1' },
          }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'obra_actividad_semana',
        columns: [
          col('actividades_a_realizar', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('avance', 'numeric', { codecRef: { codecId: 'pg/numeric@1' } }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_obra_actividad', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('motivo_correccion', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('numero_semana', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('registrado_en', 'timestamptz', {
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('registrado_por', 'character varying(255)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 255 } },
          }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'obra_paquete_actividad',
        columns: [
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_actividad', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_centro_costo', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_paquete', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.addColumn({
        schema: 'public',
        table: 'obra_datos_generales',
        column: col('modo_avance', 'text', {
          notNull: true,
          default: lit('PARTIDAS'),
          codecRef: { codecId: 'pg/text@1' },
        }),
      }),
      this.addUnique({
        schema: 'public',
        table: 'actividad_equivalencia',
        constraint: 'actividad_equivalencia_id_categoria_key',
        columns: ['id_categoria'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'actividad_operacion',
        constraint: 'actividad_operacion_codigo_key',
        columns: ['codigo'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'actividad_paquete_general',
        constraint: 'actividad_paquete_general_id_actividad_id_categoria_key',
        columns: ['id_actividad', 'id_categoria'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'obra_actividad',
        constraint: 'obra_actividad_id_centro_costo_id_actividad_key',
        columns: ['id_centro_costo', 'id_actividad'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'obra_actividad_semana',
        constraint: 'obra_actividad_semana_id_obra_actividad_numero_semana_key',
        columns: ['id_obra_actividad', 'numero_semana'],
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'obra_datos_generales',
        constraint: 'obra_datos_generales_modo_avance_check_fd595f65',
        expression: "\"modo_avance\" IN ('PARTIDAS', 'ACTIVIDADES')",
      }),
      this.addUnique({
        schema: 'public',
        table: 'obra_paquete_actividad',
        constraint: 'obra_paquete_actividad_id_paquete_id_actividad_key',
        columns: ['id_paquete', 'id_actividad'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'actividad_equivalencia',
        index: 'actividad_equivalencia_id_actividad_idx_e1ffad2c',
        columns: ['id_actividad'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'actividad_paquete_general',
        index: 'actividad_paquete_general_id_actividad_idx_e1ffad2c',
        columns: ['id_actividad'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'actividad_paquete_general',
        index: 'actividad_paquete_general_id_categoria_idx_dc879264',
        columns: ['id_categoria'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'obra_actividad',
        index: 'obra_actividad_id_actividad_idx_e1ffad2c',
        columns: ['id_actividad'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'obra_actividad',
        index: 'obra_actividad_id_centro_costo_idx_8c84570b',
        columns: ['id_centro_costo'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'obra_actividad_semana',
        index: 'obra_actividad_semana_id_obra_actividad_idx_18651671',
        columns: ['id_obra_actividad'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'obra_paquete_actividad',
        index: 'obra_paquete_actividad_id_actividad_idx_e1ffad2c',
        columns: ['id_actividad'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'obra_paquete_actividad',
        index: 'obra_paquete_actividad_id_centro_costo_idx_8c84570b',
        columns: ['id_centro_costo'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'obra_paquete_actividad',
        index: 'obra_paquete_actividad_id_paquete_idx_8ad43c5c',
        columns: ['id_paquete'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'actividad_equivalencia',
        foreignKey: {
          name: 'actividad_equivalencia_id_categoria_fkey',
          columns: ['id_categoria'],
          references: { schema: 'public', table: 'categoria', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'actividad_equivalencia',
        foreignKey: {
          name: 'actividad_equivalencia_id_actividad_fkey',
          columns: ['id_actividad'],
          references: { schema: 'public', table: 'actividad_operacion', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'actividad_paquete_general',
        foreignKey: {
          name: 'actividad_paquete_general_id_actividad_fkey',
          columns: ['id_actividad'],
          references: { schema: 'public', table: 'actividad_operacion', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'actividad_paquete_general',
        foreignKey: {
          name: 'actividad_paquete_general_id_categoria_fkey',
          columns: ['id_categoria'],
          references: { schema: 'public', table: 'categoria', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'obra_actividad',
        foreignKey: {
          name: 'obra_actividad_id_centro_costo_fkey',
          columns: ['id_centro_costo'],
          references: { schema: 'public', table: 'CentroCostos', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'obra_actividad',
        foreignKey: {
          name: 'obra_actividad_id_actividad_fkey',
          columns: ['id_actividad'],
          references: { schema: 'public', table: 'actividad_operacion', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'obra_actividad_semana',
        foreignKey: {
          name: 'obra_actividad_semana_id_obra_actividad_fkey',
          columns: ['id_obra_actividad'],
          references: { schema: 'public', table: 'obra_actividad', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'obra_paquete_actividad',
        foreignKey: {
          name: 'obra_paquete_actividad_id_centro_costo_fkey',
          columns: ['id_centro_costo'],
          references: { schema: 'public', table: 'CentroCostos', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'obra_paquete_actividad',
        foreignKey: {
          name: 'obra_paquete_actividad_id_paquete_fkey',
          columns: ['id_paquete'],
          references: { schema: 'public', table: 'ppto_paquete', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'obra_paquete_actividad',
        foreignKey: {
          name: 'obra_paquete_actividad_id_actividad_fkey',
          columns: ['id_actividad'],
          references: { schema: 'public', table: 'actividad_operacion', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      sembrarActividades,
      sembrarEquivalencias,
      sembrarAsociaciones,
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
