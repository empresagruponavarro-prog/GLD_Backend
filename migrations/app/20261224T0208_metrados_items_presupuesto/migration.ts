#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/7f79188b95868d68db460ce57d17d2c368b24513800768e449ae53ba8b0641c7/contract';
import startContract from '../../snapshots/7f79188b95868d68db460ce57d17d2c368b24513800768e449ae53ba8b0641c7/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/ee5d1c2bb076fa5b9db1b06bed11fc930b0cbc20af40c08d86c9446dc0f99d0a/contract';
import endContract from '../../snapshots/ee5d1c2bb076fa5b9db1b06bed11fc930b0cbc20af40c08d86c9446dc0f99d0a/contract.json' with { type: 'json' };
import {
  Migration,
  MigrationCLI,
  checkExpression,
  col,
  fn,
  lit,
  primaryKey,
} from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'ppto_item_metrado',
        columns: [
          col('factor_nombre', 'character varying(80)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 80 } },
          }),
          col('factor_porcentaje', 'numeric', {
            notNull: true,
            default: lit('100'),
            codecRef: { codecId: 'pg/numeric@1' },
          }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_item', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('tipo_calculo', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('updated_at', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('usuario', 'character varying(255)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 255 } },
          }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'ppto_item_metrado_tipo_calculo_check_4dd88b8d',
            "\"tipo_calculo\" IN ('LONGITUD', 'AREA', 'VOLUMEN', 'CONTEO')",
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'ppto_item_metrado_linea',
        columns: [
          col('alto', 'numeric', { codecRef: { codecId: 'pg/numeric@1' } }),
          col('ancho', 'numeric', { codecRef: { codecId: 'pg/numeric@1' } }),
          col('clase', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('descripcion', 'character varying(255)', {
            notNull: true,
            default: lit(''),
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 255 } },
          }),
          col('es_descuento', 'bool', {
            notNull: true,
            default: lit(false),
            codecRef: { codecId: 'pg/bool@1' },
          }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_metrado', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('largo', 'numeric', { codecRef: { codecId: 'pg/numeric@1' } }),
          col('orden', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('parcial_directo', 'numeric', { codecRef: { codecId: 'pg/numeric@1' } }),
          col('veces', 'numeric', { codecRef: { codecId: 'pg/numeric@1' } }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'ppto_item_metrado_linea_clase_check_395a831d',
            "\"clase\" IN ('GRUPO', 'MEDIDA', 'DIRECTO')",
          ),
        ],
      }),
      this.addUnique({
        schema: 'public',
        table: 'ppto_item_metrado',
        constraint: 'ppto_item_metrado_id_item_key',
        columns: ['id_item'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'ppto_item_metrado_linea',
        index: 'ppto_item_metrado_linea_id_metrado_idx_872697f9',
        columns: ['id_metrado'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'ppto_item_metrado',
        foreignKey: {
          name: 'ppto_item_metrado_id_item_fkey',
          columns: ['id_item'],
          references: { schema: 'public', table: 'ppto_DetalleItems', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'ppto_item_metrado_linea',
        foreignKey: {
          name: 'ppto_item_metrado_linea_id_metrado_fkey',
          columns: ['id_metrado'],
          references: { schema: 'public', table: 'ppto_item_metrado', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
