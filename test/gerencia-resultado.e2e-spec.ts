import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import 'dotenv/config';
import pg from 'pg';
import { App } from 'supertest/types';
import { apiConSesion, borrarUsuarioE2E, crearUsuarioE2E } from './helpers/sesion.js';
import { AppModule } from './../src/app.module.js';

/**
 * Gerencia · «Resultado por obra» (plan 18, F1): Comercial a mano con historial y utilidad = Comercial − costo directo − indirectos − GG.
 * Escribe en la BD de `DATABASE_URL` y limpia sus datos (CC `E2E-GER-R-*`).
 */
describe('Gerencia: resultado por obra (e2e)', () => {
  let app: INestApplication<App>;
  let db: pg.Client;
  const api = () => apiConSesion(app);
  let idObra = 0;
  let idSinPresupuesto = 0;

  const limpiar = async () => {
    const ccs = `(select id from "CentroCostos" where centro_costo like 'E2E-GER-R-%')`;
    await db.query(`delete from deductivo_proveedor where id_documento_origen in (select id from "documentosOrigen" where id_centro_costo in ${ccs})`);
    await db.query(`delete from "ordenCompraDetalle" where id_orden_compra in (select id from "documentosOrigen" where id_centro_costo in ${ccs})`);
    await db.query(`delete from "documentosOrigen" where id_centro_costo in ${ccs}`);
    await db.query(`delete from gerencia_comercial where id_centro_costo in ${ccs}`);
    await db.query(`delete from "ppto_Principal" where id_centro_costo in ${ccs}`);
    await db.query(`delete from "CentroCostos" where centro_costo like 'E2E-GER-R-%'`);
  };

  const documento = async (clase: string, monto: number, extra = ''): Promise<number> =>
    (
      await db.query(
        `insert into "documentosOrigen" (id_centro_costo, clase_documento, estado, monto, moneda_simbolo, fecha_emision ${extra ? ',' + extra.split('=')[0] : ''})
         values ($1, $2, 'REGISTRADO', $3, 'S/', now() ${extra ? ',' + extra.split('=')[1] : ''}) returning id`,
        [idObra, clase, monto],
      )
    ).rows[0].id;

  beforeAll(async () => {
    db = new pg.Client({ connectionString: process.env['DATABASE_URL'] });
    await db.connect();
    await crearUsuarioE2E(db);
    await limpiar();
    idObra = (
      await db.query(`insert into "CentroCostos" (centro_costo, estado, presupuesto_monto) values ('E2E-GER-R-OBRA', 'EN EJECUCION', 5000) returning id`)
    ).rows[0].id;
    await db.query(`insert into "ppto_Principal" (id_centro_costo, estado_ppto) values ($1, 'APROBADO')`, [idObra]);
    idSinPresupuesto = (await db.query(`insert into "CentroCostos" (centro_costo, estado) values ('E2E-GER-R-SIN-PPTO', 'ABIERTO') returning id`)).rows[0].id;

    // Una OC con un bien (1,000) y un servicio (2,000); caja chica (500, GG variable por regla de fábrica); un documento sin regla (200).
    const oc = await documento('ORDEN_COMPRA', 3000);
    await db.query(`insert into "ordenCompraDetalle" ("TipoProducto", monto, id_orden_compra) values ('PRODUCTO', 1000, $1), ('SERVICIO', 2000, $1)`, [oc]);
    await documento('CAJA_CHICA', 500);
    await documento('OTRO', 200);
    // Un descuento al contratista de 118 con IGV = 100 sin IGV.
    const os = await documento('ORDEN_SERVICIO', 0);
    await db.query(`insert into deductivo_proveedor (id_documento_origen, motivo, fecha, descripcion, monto, estado) values ($1, 'OTRO', now(), 'E2E', 118, 'PENDIENTE')`, [os]);

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
  });

  afterAll(async () => {
    if (db) {
      await limpiar();
      await borrarUsuarioE2E(db);
      await db.end();
    }
    await app?.close();
  });

  it('la obra con presupuesto aprobado aparece en la lista, sin Comercial; la que no lo tiene no', async () => {
    const { body } = await api().get('/gerencia/obras').expect(200);
    const fila = body.obras.find((o: { id_centro_costo: number }) => o.id_centro_costo === idObra);
    expect(fila).toMatchObject({ centro_costo: 'E2E-GER-R-OBRA', meta: 5000, comercial: null, utilidad: null });
    expect(body.obras.some((o: { id_centro_costo: number }) => o.id_centro_costo === idSinPresupuesto)).toBe(false);
  });

  it('sin Comercial calcula los costos pero no la utilidad (RN-02); lo sin regla se cuenta como directo y se avisa', async () => {
    const { body } = await api().get(`/gerencia/obras/${idObra}/resultado`).expect(200);
    const r = body.resultado;
    // 1,000 + 2,000 + 200 (documento sin regla) − 100 (descuento sin IGV)
    expect(r.costo_directo.monto).toBe(3100);
    expect(r.gg_variables.monto).toBe(500);
    expect(r.utilidad).toBeNull();
    expect(r.meta.monto).toBe(5000);
    expect(body.avisos.gastos_sin_rubro).toBe(1);
    expect(body.comercial).toEqual({ vigente: null, historial: [] });
  });

  it('una obra que no existe o no tiene presupuesto aprobado responde 404', async () => {
    await api().get(`/gerencia/obras/${idSinPresupuesto}/resultado`).expect(404);
    await api().put(`/gerencia/obras/${idSinPresupuesto}/comercial`).send({ monto: 100 }).expect(404);
  });

  it('registra el Comercial y calcula margen y utilidad', async () => {
    const { body } = await api().put(`/gerencia/obras/${idObra}/comercial`).send({ monto: 10000, referencia: 'contrato e2e' }).expect(200);
    const r = body.resultado;
    expect(r.comercial).toBe(10000);
    expect(r.marginado_planificado).toEqual({ monto: 5000, pct: 50 });
    expect(r.margen_bruto).toEqual({ monto: 6900, pct: 69 });
    // 10,000 − 3,100 − 500
    expect(r.utilidad).toEqual({ monto: 6400, pct: 64 });
    expect(body.comercial.vigente).toMatchObject({ monto: 10000, referencia: 'CONTRATO E2E', vigente: true });
    const lista = (await api().get('/gerencia/obras').expect(200)).body.obras.find((o: { id_centro_costo: number }) => o.id_centro_costo === idObra);
    expect(lista).toMatchObject({ comercial: 10000, costo_directo: 3100, costo_total: 3600, utilidad: 6400 });
  });

  it('cambiar un Comercial ya registrado exige motivo y deja el anterior en el historial', async () => {
    await api().put(`/gerencia/obras/${idObra}/comercial`).send({ monto: 12000 }).expect(400);
    const { body } = await api().put(`/gerencia/obras/${idObra}/comercial`).send({ monto: 12000, motivo: 'adenda firmada' }).expect(200);
    expect(body.resultado.comercial).toBe(12000);
    expect(body.comercial.historial.map((h: { monto: number; vigente: boolean }) => [h.monto, h.vigente])).toEqual([
      [12000, true],
      [10000, false],
    ]);
  });

  it('valida el monto', async () => {
    await api().put(`/gerencia/obras/${idObra}/comercial`).send({ monto: -5 }).expect(400);
    await api().put(`/gerencia/obras/${idObra}/comercial`).send({ monto: 'mucho' }).expect(400);
  });
});
