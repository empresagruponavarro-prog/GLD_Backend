#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/7f79188b95868d68db460ce57d17d2c368b24513800768e449ae53ba8b0641c7/contract';
import startContract from '../../snapshots/7f79188b95868d68db460ce57d17d2c368b24513800768e449ae53ba8b0641c7/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/ab2540dac8b22e11317882ef75725bd697a6667ead415bf499b4d5ea72a5a933/contract';
import endContract from '../../snapshots/ab2540dac8b22e11317882ef75725bd697a6667ead415bf499b4d5ea72a5a933/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'ppto_DetalleItems',
        column: col('CostoUnitarioBaseMod', 'numeric', { codecRef: { codecId: 'pg/numeric@1' } }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
