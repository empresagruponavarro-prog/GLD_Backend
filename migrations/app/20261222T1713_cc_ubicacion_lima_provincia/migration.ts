#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/763b7dc28d425a33b842564e65297e94ff1929b33615b66978793850c9f3fab5/contract';
import endContract from '../../snapshots/763b7dc28d425a33b842564e65297e94ff1929b33615b66978793850c9f3fab5/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/ab2540dac8b22e11317882ef75725bd697a6667ead415bf499b4d5ea72a5a933/contract';
import startContract from '../../snapshots/ab2540dac8b22e11317882ef75725bd697a6667ead415bf499b4d5ea72a5a933/contract.json' with { type: 'json' };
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
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
