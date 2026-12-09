#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/9e312d3f0411b584305272eeee6a3aef3d55a4283c968e7008f63758613e939b/contract';
import endContract from '../../snapshots/9e312d3f0411b584305272eeee6a3aef3d55a4283c968e7008f63758613e939b/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/d8a80003857468ada3ade6a02040f81353fae0226d6978828283073e4247c65f/contract';
import startContract from '../../snapshots/d8a80003857468ada3ade6a02040f81353fae0226d6978828283073e4247c65f/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'ppto_paquete',
        column: col('orden_interna_en', 'timestamptz', {
          codecRef: { codecId: 'pg/timestamptz-temporal@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'ppto_paquete',
        column: col('orden_interna_monto', 'numeric', { codecRef: { codecId: 'pg/numeric@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'ppto_paquete',
        column: col('orden_interna_por', 'character varying(255)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 255 } },
        }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
