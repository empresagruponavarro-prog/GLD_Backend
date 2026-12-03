#!/usr/bin/env -S node
import type {
  Contract as End,
  Contract as Start,
} from '../../snapshots/5a2b7d05672ece5cbf8c545127fbd911d2b07adb111b1932f75050465abdc638/contract';
import endContract from '../../snapshots/5a2b7d05672ece5cbf8c545127fbd911d2b07adb111b1932f75050465abdc638/contract.json' with { type: 'json' };
import startContract from '../../snapshots/5a2b7d05672ece5cbf8c545127fbd911d2b07adb111b1932f75050465abdc638/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, rawSql } from '@prisma/orm-postgres/migration';

/**
 * Módulo «Caja chica» (Documentos): fondos, gastos, rendiciones y reposición. Solo datos e idempotente; sin permisos por
 * defecto: solo el Administrador (otros roles lo reciben desde Roles y permisos). Acciones: ver, crear (registrar gasto y
 * armar rendición), editar (pagar y reponer), aprobar (fondos y rendiciones), anular.
 */
export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      rawSql({
        id: 'data.modulo.caja_chica',
        label: 'Módulo «Caja chica»',
        summary: 'Inserta el módulo caja-chica en la tabla modulo',
        operationClass: 'data',
        // El contrato no cambia (from = to): el invariante hace que la ruta de migración incluya esta migración.
        invariantId: 'modulo-caja-chica',
        target: { id: 'postgres', details: { schema: 'public', objectType: 'table', name: 'modulo' } },
        precheck: [],
        execute: [
          {
            description: 'Módulo caja-chica',
            sql: `INSERT INTO "public"."modulo" ("clave", "nombre", "grupo", "ruta", "orden", "admite_aprobar", "admite_anular")
                  VALUES ('caja-chica', 'Caja chica', 'Documentos', '/caja-chica', 45, true, true)
                  ON CONFLICT ("clave") DO NOTHING`,
            params: [],
          },
        ],
        postcheck: [
          {
            description: 'el módulo existe',
            sql: `SELECT EXISTS (SELECT 1 FROM "public"."modulo" WHERE "clave" = 'caja-chica') AS "result"`,
            params: [],
          },
        ],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
