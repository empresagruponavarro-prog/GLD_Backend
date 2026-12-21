import 'dotenv/config';
import pg from 'pg';
import { Test } from '@nestjs/testing';
import { AlmacenSql } from '../src/features/almacen/shared/almacen-sql.js';
import { cargarGastosObras } from '../src/features/gerencia/fuentes/gastos.js';
import { AppModule } from './../src/app.module.js';

/**
 * Plan 18, F7: Gerencia lee la caja chica por gasto (`caja_gasto.id_centro_costo`), solo de rendiciones aprobadas o pagadas, y no cuenta el
 * documento CCH de la rendición (sería doble). Escribe en la BD de `DATABASE_URL` y limpia sus datos (CC `E2E-GER-CC-*`, anexo `E2E-GER-CC Trabajador`).
 */
describe('Gerencia: caja chica por obra (e2e)', () => {
  let db: pg.Client;
  let sql: AlmacenSql;
  let obraA = 0;
  let obraB = 0;
  let fondo = 0;
  let rendAprobada = 0;
  let rendBorrador = 0;
  let docCch = 0;

  const limpiar = async () => {
    const ccs = `(select id from "CentroCostos" where centro_costo like 'E2E-GER-CC-%')`;
    await db.query(`delete from caja_gasto where id_fondo in (select id from caja_fondo where empresa = 'E2E-GER-CC')`);
    await db.query(`delete from caja_rendicion where numero like 'E2E-GCC-%'`);
    await db.query(`delete from caja_fondo where empresa = 'E2E-GER-CC'`);
    await db.query(`delete from "documentosOrigen" where id_centro_costo in ${ccs}`);
    await db.query(`delete from "CentroCostos" where centro_costo like 'E2E-GER-CC-%'`);
    await db.query(`delete from anexos where "Anexo" = 'E2E-GER-CC Trabajador'`);
  };
  const gasto = (idRend: number | null, idCc: number | null, monto: number) =>
    db.query(
      `insert into caja_gasto (id_fondo, id_rendicion, fecha, monto, descripcion, id_centro_costo, destino) values ($1, $2, '2026-11-10', $3, 'E2E CAJA', $4, 'OBRA')`,
      [fondo, idRend, monto, idCc],
    );
  const costoCaja = async (...ids: number[]) => {
    const g = await cargarGastosObras(sql, ids);
    return Object.fromEntries(ids.map((id) => [id, (g.porObra.get(id) ?? []).filter((x) => x.claseDocumento === 'CAJA_CHICA').reduce((a, x) => a + x.monto, 0)]));
  };

  beforeAll(async () => {
    db = new pg.Client({ connectionString: process.env['DATABASE_URL'] });
    await db.connect();
    await limpiar();
    obraA = (await db.query(`insert into "CentroCostos" (centro_costo, estado) values ('E2E-GER-CC-A', 'ABIERTO') returning id`)).rows[0].id;
    obraB = (await db.query(`insert into "CentroCostos" (centro_costo, estado) values ('E2E-GER-CC-B', 'ABIERTO') returning id`)).rows[0].id;
    const trabajador = (await db.query(`insert into anexos ("tipoAnexo", "Anexo", estado) values ('Trabajador', 'E2E-GER-CC Trabajador', true) returning id`)).rows[0].id;
    fondo = (await db.query(`insert into caja_fondo (id_trabajador, empresa, monto_entregado, fecha) values ($1, 'E2E-GER-CC', 1000, '2026-11-01') returning id`, [trabajador])).rows[0].id;
    // El documento CCH de la rendición aprobada queda en la obra A (cabecera): no debe sumarse además de los gastos.
    docCch = (
      await db.query(`insert into "documentosOrigen" (id_centro_costo, clase_documento, estado, monto, moneda_simbolo, fecha_emision) values ($1, 'CAJA_CHICA', 'REGISTRADO', 180, 'S/', now()) returning id`, [obraA])
    ).rows[0].id;
    rendAprobada = (
      await db.query(`insert into caja_rendicion (numero, id_fondo, desde, hasta, estado, total) values ('E2E-GCC-1', $1, '2026-11-01', '2026-11-30', 'APROBADA', 180) returning id`, [fondo])
    ).rows[0].id;
    await db.query(`insert into caja_rendicion_documento (id_rendicion, id_documento_origen, numero_documento, monto) values ($1, $2, 'E2E-CCH', 180)`, [rendAprobada, docCch]);
    rendBorrador = (await db.query(`insert into caja_rendicion (numero, id_fondo, desde, hasta, estado, total) values ('E2E-GCC-2', $1, '2026-11-01', '2026-11-30', 'BORRADOR', 70) returning id`, [fondo])).rows[0].id;
    await gasto(rendAprobada, obraA, 100);
    await gasto(rendAprobada, obraB, 80);
    await gasto(rendAprobada, null, 25); // sin obra: no carga a ninguna
    await gasto(rendBorrador, obraA, 70); // rendición sin aprobar
    await gasto(null, obraA, 15); // gasto suelto, sin rendición
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    sql = moduleRef.get(AlmacenSql, { strict: false });
  });

  afterAll(async () => {
    if (db) {
      await limpiar();
      await db.end();
    }
  });

  it('cada gasto de una rendición aprobada va a la obra de su centro de costos', async () => {
    expect(await costoCaja(obraA, obraB)).toEqual({ [obraA]: 100, [obraB]: 80 });
  });

  it('una rendición pagada también cuenta; anulada o en borrador no', async () => {
    await db.query(`update caja_rendicion set estado = 'PAGADA' where id = $1`, [rendAprobada]);
    expect((await costoCaja(obraA))[obraA]).toBe(100);
    await db.query(`update caja_rendicion set estado = 'ANULADA' where id = $1`, [rendAprobada]);
    expect((await costoCaja(obraA))[obraA]).toBe(0);
    await db.query(`update caja_rendicion set estado = 'APROBADA' where id = $1`, [rendAprobada]);
  });

  it('el documento CCH de la rendición no se cuenta otra vez', async () => {
    const g = await cargarGastosObras(sql, [obraA]);
    const delDoc = (g.porObra.get(obraA) ?? []).filter((x) => x.idDocumento === docCch);
    expect(delDoc.reduce((a, x) => a + x.monto, 0)).toBe(100); // solo el gasto de la obra A, no los 180 de la cabecera
  });
});
