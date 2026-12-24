#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/096f05e9a8e71c780cf0bfc7f810866ff9fb41ed88b5a0013c83e900ccf2ecdb/contract';
import endContract from '../../snapshots/096f05e9a8e71c780cf0bfc7f810866ff9fb41ed88b5a0013c83e900ccf2ecdb/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/ee5d1c2bb076fa5b9db1b06bed11fc930b0cbc20af40c08d86c9446dc0f99d0a/contract';
import startContract from '../../snapshots/ee5d1c2bb076fa5b9db1b06bed11fc930b0cbc20af40c08d86c9446dc0f99d0a/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'CentroCostos',
        column: col('ubicacion', 'character varying(20)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 20 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'ppto_DetalleItems',
        column: col('CostoUnitarioBaseMod', 'numeric', { codecRef: { codecId: 'pg/numeric@1' } }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
