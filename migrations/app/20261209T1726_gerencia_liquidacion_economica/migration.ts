#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/d3cc1c5888dc8618b9fc0e710e5a7b621b938b45a446aae2b2a3a0c3643b6a28/contract';
import startContract from '../../snapshots/d3cc1c5888dc8618b9fc0e710e5a7b621b938b45a446aae2b2a3a0c3643b6a28/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/d8a80003857468ada3ade6a02040f81353fae0226d6978828283073e4247c65f/contract';
import endContract from '../../snapshots/d8a80003857468ada3ade6a02040f81353fae0226d6978828283073e4247c65f/contract.json' with { type: 'json' };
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

/**
 * Plan 18 · Módulo Gerencial — esquema y datos en el mismo paquete (las migraciones de datos `from = to` no corren con `db migrate --to <hash>`).
 *  - Tablas `gerencia_*` (rubros, reglas, centros de costos comunes, Comercial, parámetros, ajustes, periodos, asignaciones, notas y foto de la obra).
 *  - `documentosOrigen.interna` (orden interna) y `documento_reparto_cc` (reparto de una orden entre centros de costos).
 *  - Datos: módulo de permisos `gerencia` (46.º; sin permisos por defecto: solo el Administrador), catálogo de rubros (§7.3 del plan),
 *    reglas por tipo de documento y parámetros (umbrales del semáforo y mes de inicio del reparto).
 */

/** [código, nombre, bloque, forma]. El orden de la lista es el orden de la pantalla. */
const RUBROS: ReadonlyArray<readonly [string, string, string, string]> = [
  ['SALARIO_ADMINISTRATIVO', 'SALARIO PERSONAL ADMINISTRATIVO', 'INDIRECTO', 'COMUN'],
  ['ALQUILER_OFICINA', 'ALQUILER DE OFICINA', 'INDIRECTO', 'COMUN'],
  ['MATERIALES_OFICINA', 'MATERIALES DE OFICINA', 'INDIRECTO', 'COMUN'],
  ['ALQUILER_EQUIPOS', 'ALQUILER DE EQUIPOS (LAPTOPS Y CELULARES)', 'INDIRECTO', 'COMUN'],
  ['GASTOS_COMERCIALES', 'GASTOS COMERCIALES', 'GG_FIJO', 'COMUN'],
  ['TRAMITES_MUNICIPALES', 'TRÁMITES MUNICIPALES', 'GG_FIJO', 'OBRA'],
  ['SINDICATO', 'SINDICATO', 'GG_FIJO', 'OBRA'],
  ['AUMENTO_CARGA', 'AUMENTO DE CARGA', 'GG_FIJO', 'OBRA'],
  ['EPP', 'EPP', 'GG_FIJO', 'OBRA'],
  ['COMPUTRABAJO', 'COMPUTRABAJO (CONVOCATORIAS)', 'GG_FIJO', 'COMUN'],
  ['MERCHANDISING', 'MERCHANDISING', 'GG_FIJO', 'COMUN'],
  ['SCTR', 'SCTR', 'GG_FIJO', 'OBRA'],
  ['CAPACITACIONES', 'CAPACITACIONES', 'GG_FIJO', 'COMUN'],
  ['JEFE_PROYECTOS', 'JEFE DE PROYECTOS', 'GG_VARIABLE', 'PERSONA'],
  ['COORDINADOR', 'COORDINADOR', 'GG_VARIABLE', 'PERSONA'],
  ['RESIDENTE', 'RESIDENTE', 'GG_VARIABLE', 'PERSONA'],
  ['PDR', 'PDR (POR CONFIRMAR)', 'GG_VARIABLE', 'PERSONA'],
  ['MOVILIDAD', 'MOVILIDAD', 'GG_VARIABLE', 'OBRA'],
  ['VIATICOS', 'VIÁTICOS', 'GG_VARIABLE', 'OBRA'],
  ['CAJA_CHICA', 'CAJA CHICA', 'GG_VARIABLE', 'OBRA'],
  ['SERVICIOS_GENERALES', 'SERVICIOS GENERALES (LUZ, AGUA, INTERNET)', 'GG_VARIABLE', 'COMUN'],
  ['GASTOS_ADMINISTRATIVOS', 'GASTOS ADMINISTRATIVOS', 'GG_VARIABLE', 'COMUN'],
  ['GASTOS_FINANCIEROS', 'GASTOS FINANCIEROS', 'GG_VARIABLE', 'COMUN'],
  ['COSTO_DIRECTO', 'COSTO DIRECTO DE LA OBRA (PAQUETES Y ÓRDENES)', 'DIRECTO', 'OBRA'],
  ['CARPINTERIA_METALICA', 'CARPINTERÍA METÁLICA (TALLER)', 'DIRECTO', 'OBRA'],
  ['COMPRA_ACTIVOS', 'COMPRA DE ACTIVOS', 'DIRECTO', 'OBRA'],
  ['ORDEN_LIMPIEZA', 'ORDEN Y LIMPIEZA', 'DIRECTO', 'OBRA'],
  ['GUARDIANIA', 'GUARDIANÍA', 'DIRECTO', 'OBRA'],
  ['PREVENCIONISTA', 'SOMMA (PREVENCIONISTA)', 'DIRECTO', 'OBRA'],
  ['DOSIER', 'DOCUMENTACIÓN / DOSIER', 'DIRECTO', 'OBRA'],
  ['TRANSPORTE_LIMA', 'TRANSPORTE LIMA', 'DIRECTO', 'OBRA'],
  ['CABLES', 'COMPRA DE CABLES', 'DIRECTO', 'OBRA'],
];

/** [clase de documento, código del rubro]: el rubro por defecto de los documentos que no son órdenes de un paquete. */
const REGLAS_POR_CLASE: ReadonlyArray<readonly [string, string]> = [
  ['PLANILLA_PERSONAL', 'SALARIO_ADMINISTRATIVO'],
  ['PLANILLA_OBRA', 'COSTO_DIRECTO'],
  ['GASTO_FINANCIERO', 'GASTOS_FINANCIEROS'],
  ['PAGO_SERVICIO', 'SERVICIOS_GENERALES'],
  ['CAJA_CHICA', 'CAJA_CHICA'],
];

/** [clave, valor]: umbrales del semáforo (% del Meta del paquete) y primer mes con reparto (RN-13, RN-20). */
const PARAMETROS: ReadonlyArray<readonly [string, string]> = [
  ['semaforo.ahorro_pct', '3'],
  ['semaforo.en_meta_pct', '0'],
  ['reparto.mes_inicio', '2026-10'],
];

const q = (v: string) => `'${v.replace(/'/g, "''")}'`;

const dato = (id: string, label: string, tabla: string, sql: string[], postcheck: string) =>
  rawSql({
    id,
    label,
    summary: label,
    operationClass: 'data',
    target: { id: 'postgres', details: { schema: 'public', objectType: 'table', name: tabla } },
    precheck: [],
    execute: sql.map((s) => ({ description: label, sql: s, params: [] })),
    postcheck: [{ description: `verify ${label}`, sql: postcheck, params: [] }],
  });

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'documento_reparto_cc',
        columns: [
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_centro_costo', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_documento_origen', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('monto', 'numeric', { notNull: true, codecRef: { codecId: 'pg/numeric@1' } }),
          col('registrado_en', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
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
        table: 'gerencia_ajuste',
        columns: [
          col('en', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('estado', 'text', {
            notNull: true,
            default: lit('VIGENTE'),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_centro_costo', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('id_documento_origen', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('id_linea_documento', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('id_pago', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('id_ppto_paquete', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('id_rubro', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('mes', 'date', { notNull: true, codecRef: { codecId: 'pg/date-string@1' } }),
          col('monto', 'numeric', { codecRef: { codecId: 'pg/numeric@1' } }),
          col('motivo', 'character varying(300)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 300 } },
          }),
          col('motivo_anulacion', 'character varying(300)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 300 } },
          }),
          col('numero', 'character varying(20)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 20 } },
          }),
          col('por', 'character varying(255)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 255 } },
          }),
          col('tipo', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'gerencia_ajuste_estado_check_7c7f68a9',
            "\"estado\" IN ('VIGENTE', 'ANULADO')",
          ),
          checkExpression(
            'gerencia_ajuste_tipo_check_1ae737d1',
            "\"tipo\" IN ('CARGO', 'RECLASIFICACION')",
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'gerencia_asignacion',
        columns: [
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_anexo', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('id_centro_costo', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_periodo', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_rubro', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('monto', 'numeric', { notNull: true, codecRef: { codecId: 'pg/numeric@1' } }),
          col('peso', 'numeric', { notNull: true, codecRef: { codecId: 'pg/numeric@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'gerencia_cc_comun',
        columns: [
          col('id_centro_costo', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('marcado_en', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('marcado_por', 'character varying(255)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 255 } },
          }),
        ],
        constraints: [primaryKey(['id_centro_costo'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'gerencia_comercial',
        columns: [
          col('en', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_centro_costo', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('monto', 'numeric', { notNull: true, codecRef: { codecId: 'pg/numeric@1' } }),
          col('motivo', 'character varying(300)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 300 } },
          }),
          col('por', 'character varying(255)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 255 } },
          }),
          col('referencia', 'character varying(120)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 120 } },
          }),
          col('vigente', 'bool', { codecRef: { codecId: 'pg/bool@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'gerencia_foto_obra',
        columns: [
          col('comercial', 'numeric', { codecRef: { codecId: 'pg/numeric@1' } }),
          col('costo_total', 'numeric', { notNull: true, codecRef: { codecId: 'pg/numeric@1' } }),
          col('datos', 'json', { notNull: true, codecRef: { codecId: 'pg/json@1' } }),
          col('en', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('id_centro_costo', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('por', 'character varying(255)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 255 } },
          }),
          col('utilidad', 'numeric', { codecRef: { codecId: 'pg/numeric@1' } }),
        ],
        constraints: [primaryKey(['id_centro_costo'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'gerencia_paquete_nota',
        columns: [
          col('comentario', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('en', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('id_centro_costo', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_ppto_paquete', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('por', 'character varying(255)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 255 } },
          }),
        ],
        constraints: [primaryKey(['id_centro_costo', 'id_ppto_paquete'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'gerencia_parametro',
        columns: [
          col('actualizado_en', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('actualizado_por', 'character varying(255)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 255 } },
          }),
          col('clave', 'character varying(60)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 60 } },
          }),
          col('valor', 'character varying(200)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 200 } },
          }),
        ],
        constraints: [primaryKey(['clave'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'gerencia_periodo',
        columns: [
          col('bolsa_total', 'numeric', { codecRef: { codecId: 'pg/numeric@1' } }),
          col('cerrado_en', 'timestamptz', { codecRef: { codecId: 'pg/timestamptz-temporal@1' } }),
          col('cerrado_por', 'character varying(255)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 255 } },
          }),
          col('desde', 'date', { notNull: true, codecRef: { codecId: 'pg/date-string@1' } }),
          col('estado', 'text', {
            notNull: true,
            default: lit('ABIERTO'),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('hasta', 'date', { notNull: true, codecRef: { codecId: 'pg/date-string@1' } }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'gerencia_periodo_estado_check_f65d2af0',
            "\"estado\" IN ('ABIERTO', 'CERRADO')",
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'gerencia_reapertura',
        columns: [
          col('en', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_periodo', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('motivo', 'character varying(300)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 300 } },
          }),
          col('por', 'character varying(255)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 255 } },
          }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'gerencia_regla',
        columns: [
          col('activo', 'bool', {
            notNull: true,
            default: lit(true),
            codecRef: { codecId: 'pg/bool@1' },
          }),
          col('creado_en', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('creado_por', 'character varying(255)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 255 } },
          }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_rubro', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('tipo', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('valor', 'character varying(60)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 60 } },
          }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'gerencia_regla_tipo_check_2a40cf96',
            "\"tipo\" IN ('PRODUCTO', 'CATEGORIA', 'PROVEEDOR', 'CENTRO_COSTO', 'CLASE_DOCUMENTO')",
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'gerencia_rubro',
        columns: [
          col('activo', 'bool', {
            notNull: true,
            default: lit(true),
            codecRef: { codecId: 'pg/bool@1' },
          }),
          col('bloque', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('codigo', 'character varying(30)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 30 } },
          }),
          col('forma', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('nombre', 'character varying(120)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 120 } },
          }),
          col('orden', 'int4', {
            notNull: true,
            default: lit(0),
            codecRef: { codecId: 'pg/int4@1' },
          }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'gerencia_rubro_bloque_check_76c5540c',
            "\"bloque\" IN ('DIRECTO', 'INDIRECTO', 'GG_FIJO', 'GG_VARIABLE')",
          ),
          checkExpression(
            'gerencia_rubro_forma_check_804cb4f4',
            "\"forma\" IN ('OBRA', 'COMUN', 'PERSONA')",
          ),
        ],
      }),
      this.addColumn({
        schema: 'public',
        table: 'documentosOrigen',
        column: col('interna', 'bool', {
          notNull: true,
          default: lit(false),
          codecRef: { codecId: 'pg/bool@1' },
        }),
      }),
      this.addUnique({
        schema: 'public',
        table: 'documento_reparto_cc',
        constraint: 'documento_reparto_cc_id_documento_origen_id_centro_costo_key',
        columns: ['id_documento_origen', 'id_centro_costo'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'gerencia_ajuste',
        constraint: 'gerencia_ajuste_numero_key',
        columns: ['numero'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'gerencia_comercial',
        constraint: 'gerencia_comercial_id_centro_costo_vigente_key',
        columns: ['id_centro_costo', 'vigente'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'gerencia_periodo',
        constraint: 'gerencia_periodo_desde_key',
        columns: ['desde'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'gerencia_regla',
        constraint: 'gerencia_regla_tipo_valor_key',
        columns: ['tipo', 'valor'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'gerencia_rubro',
        constraint: 'gerencia_rubro_codigo_key',
        columns: ['codigo'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'documento_reparto_cc',
        index: 'documento_reparto_cc_id_centro_costo_idx_8c84570b',
        columns: ['id_centro_costo'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'documento_reparto_cc',
        index: 'documento_reparto_cc_id_documento_origen_idx_90e8b67c',
        columns: ['id_documento_origen'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'gerencia_ajuste',
        index: 'gerencia_ajuste_id_centro_costo_idx_8c84570b',
        columns: ['id_centro_costo'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'gerencia_ajuste',
        index: 'gerencia_ajuste_id_rubro_idx_47c41aa1',
        columns: ['id_rubro'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'gerencia_ajuste',
        index: 'gerencia_ajuste_mes_idx_cd7d71fa',
        columns: ['mes'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'gerencia_asignacion',
        index: 'gerencia_asignacion_id_centro_costo_idx_8c84570b',
        columns: ['id_centro_costo'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'gerencia_asignacion',
        index: 'gerencia_asignacion_id_periodo_idx_d2345895',
        columns: ['id_periodo'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'gerencia_asignacion',
        index: 'gerencia_asignacion_id_rubro_idx_47c41aa1',
        columns: ['id_rubro'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'gerencia_comercial',
        index: 'gerencia_comercial_id_centro_costo_idx_8c84570b',
        columns: ['id_centro_costo'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'gerencia_reapertura',
        index: 'gerencia_reapertura_id_periodo_idx_d2345895',
        columns: ['id_periodo'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'gerencia_regla',
        index: 'gerencia_regla_id_rubro_idx_47c41aa1',
        columns: ['id_rubro'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'documento_reparto_cc',
        foreignKey: {
          name: 'documento_reparto_cc_id_documento_origen_fkey',
          columns: ['id_documento_origen'],
          references: { schema: 'public', table: 'documentosOrigen', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'gerencia_ajuste',
        foreignKey: {
          name: 'gerencia_ajuste_id_rubro_fkey',
          columns: ['id_rubro'],
          references: { schema: 'public', table: 'gerencia_rubro', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'gerencia_asignacion',
        foreignKey: {
          name: 'gerencia_asignacion_id_periodo_fkey',
          columns: ['id_periodo'],
          references: { schema: 'public', table: 'gerencia_periodo', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'gerencia_asignacion',
        foreignKey: {
          name: 'gerencia_asignacion_id_rubro_fkey',
          columns: ['id_rubro'],
          references: { schema: 'public', table: 'gerencia_rubro', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'gerencia_reapertura',
        foreignKey: {
          name: 'gerencia_reapertura_id_periodo_fkey',
          columns: ['id_periodo'],
          references: { schema: 'public', table: 'gerencia_periodo', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'gerencia_regla',
        foreignKey: {
          name: 'gerencia_regla_id_rubro_fkey',
          columns: ['id_rubro'],
          references: { schema: 'public', table: 'gerencia_rubro', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      dato(
        'data.modulo.gerencia',
        'Módulo «Gerencia» (46.º): sin permisos por defecto, solo el Administrador',
        'modulo',
        [
          `INSERT INTO "public"."modulo" ("clave", "nombre", "grupo", "ruta", "orden", "admite_aprobar", "admite_anular")
         VALUES ('gerencia', 'Gerencia', 'Gerencia', '/gerencia', 45, true, false)
         ON CONFLICT ("clave") DO NOTHING`,
        ],
        `SELECT EXISTS (SELECT 1 FROM "public"."modulo" WHERE "clave" = 'gerencia') AS "result"`,
      ),
      dato(
        'data.gerencia.rubros',
        'Catálogo inicial de rubros de costo',
        'gerencia_rubro',
        [
          `INSERT INTO "public"."gerencia_rubro" ("codigo", "nombre", "bloque", "forma", "activo", "orden")
         VALUES ${RUBROS.map((r, i) => `(${q(r[0])}, ${q(r[1])}, ${q(r[2])}, ${q(r[3])}, true, ${i + 1})`).join(',\n                ')}
         ON CONFLICT ("codigo") DO NOTHING`,
        ],
        `SELECT (SELECT count(*) FROM "public"."gerencia_rubro") >= ${RUBROS.length} AS "result"`,
      ),
      dato(
        'data.gerencia.reglas_por_clase',
        'Reglas por tipo de documento (planillas, gastos financieros, servicios y caja chica)',
        'gerencia_regla',
        [
          `INSERT INTO "public"."gerencia_regla" ("tipo", "valor", "id_rubro", "activo", "creado_por")
         SELECT 'CLASE_DOCUMENTO', v.clase, r."id", true, 'MIGRACION'
           FROM (VALUES ${REGLAS_POR_CLASE.map((x) => `(${q(x[0])}, ${q(x[1])})`).join(', ')}) AS v(clase, rubro)
           JOIN "public"."gerencia_rubro" r ON r."codigo" = v.rubro
         ON CONFLICT ("tipo", "valor") DO NOTHING`,
        ],
        `SELECT (SELECT count(*) FROM "public"."gerencia_regla" WHERE "tipo" = 'CLASE_DOCUMENTO') >= ${REGLAS_POR_CLASE.length} AS "result"`,
      ),
      dato(
        'data.gerencia.parametros',
        'Parámetros del módulo: umbrales del semáforo y mes de inicio del reparto',
        'gerencia_parametro',
        [
          `INSERT INTO "public"."gerencia_parametro" ("clave", "valor", "actualizado_por")
         VALUES ${PARAMETROS.map((x) => `(${q(x[0])}, ${q(x[1])}, 'MIGRACION')`).join(', ')}
         ON CONFLICT ("clave") DO NOTHING`,
        ],
        `SELECT (SELECT count(*) FROM "public"."gerencia_parametro") >= ${PARAMETROS.length} AS "result"`,
      ),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
