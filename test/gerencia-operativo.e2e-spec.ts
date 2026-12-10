import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import 'dotenv/config';
import pg from 'pg';
import { App } from 'supertest/types';
import { apiConSesion, borrarUsuarioE2E, crearUsuarioE2E } from './helpers/sesion.js';
import { AppModule } from './../src/app.module.js';

/**
 * Gerencia · «Resultado operativo» (plan 18, F2): Meta frente a adjudicado por paquete, adicionales, adicional del cliente, semáforo,
 * descuentos y comentarios. Escribe en la BD de `DATABASE_URL` y limpia sus datos (CC `E2E-GER-O-*`).
 */
describe('Gerencia: resultado operativo (e2e)', () => {
  let app: INestApplication<App>;
  let db: pg.Client;
  const api = () => apiConSesion(app);
  let idObra = 0;
  let pqElectricas = 0;
  let pqSanitarias = 0;
  let pqAdicional = 0;

  const limpiar = async () => {
    const ccs = `(select id from "CentroCostos" where centro_costo like 'E2E-GER-O-%')`;
    const pptos = `(select id from "ppto_Principal" where id_centro_costo in ${ccs})`;
    await db.query(`delete from gerencia_paquete_nota where id_centro_costo in ${ccs}`);
    await db.query(`delete from deductivo_proveedor where id_documento_origen in (select id from "documentosOrigen" where id_centro_costo in ${ccs})`);
    await db.query(`delete from "documentosOrigen" where id_centro_costo in ${ccs}`);
    await db.query(`delete from requerimiento where id_centro_costo in ${ccs}`);
    await db.query(`delete from "ppto_DetalleItems" where id_paquete in (select id from ppto_paquete where id_presupuesto in ${pptos})`);
    await db.query(`delete from ppto_paquete where id_presupuesto in ${pptos}`);
    await db.query(`delete from "ppto_Principal" where id_centro_costo in ${ccs}`);
    await db.query(`delete from "CentroCostos" where centro_costo like 'E2E-GER-O-%'`);
  };

  const presupuesto = async (tipo: string, codigo: string): Promise<number> =>
    (await db.query(`insert into "ppto_Principal" (id_centro_costo, estado_ppto, "TipoPpto", "IdPresupuesto") values ($1, 'APROBADO', $2, $3) returning id`, [idObra, tipo, codigo])).rows[0].id;
  const paquete = async (idPpto: number, codigo: string, nombre: string, categoria: number): Promise<number> =>
    (await db.query(`insert into ppto_paquete (id_presupuesto, codigo, nombre, id_categoria) values ($1, $2, $3, $4) returning id`, [idPpto, codigo, nombre, categoria])).rows[0].id;
  const item = async (idPaquete: number, meta: number, codigoPpto: string) => {
    const sub = (await db.query(`select id from "ppto_DetalleFasesCate" order by id limit 1`)).rows[0].id;
    const prod = (await db.query(`select id from producto order by id limit 1`)).rows[0].id;
    const um = (await db.query(`select id from unidad_medida order by id limit 1`)).rows[0].id;
    await db.query(
      `insert into "ppto_DetalleItems" (id_detalle_categoria, "IdPresupuesto", id_producto, id_unidad_medida, id_paquete, "Cantidad", "CostoUnitario", "CostoTotal", "CostoTotalMeta", "Orden")
       values ($1, $2, $3, $4, $5, 1, $6, $6, $6, 1)`,
      [sub, codigoPpto, prod, um, idPaquete, meta],
    );
  };
  const orden = async (idPaquete: number, monto: number, origen: 'PPTO_ADJUDICACION' | 'MANUAL'): Promise<number> => {
    const fur = (
      await db.query(
        `insert into requerimiento (id_centro_costo, id_solicitante, justificacion, numero, fecha, origen) values ($1, (select id_anexo from trabajador order by id_anexo limit 1), 'E2E', $2, now(), $3) returning id`,
        [idObra, `E2E-GER-O-${Math.random().toString(36).slice(2, 8)}`, origen],
      )
    ).rows[0].id;
    return (
      await db.query(
        `insert into "documentosOrigen" (id_centro_costo, id_ppto_paquete, id_requerimiento, clase_documento, estado, monto, moneda_simbolo, fecha_emision)
         values ($1, $2, $3, 'ORDEN_SERVICIO', 'REGISTRADO', $4, 'S/', now()) returning id`,
        [idObra, idPaquete, fur, monto],
      )
    ).rows[0].id;
  };

  beforeAll(async () => {
    db = new pg.Client({ connectionString: process.env['DATABASE_URL'] });
    await db.connect();
    await crearUsuarioE2E(db);
    await limpiar();
    idObra = (await db.query(`insert into "CentroCostos" (centro_costo, estado, presupuesto_monto) values ('E2E-GER-O-OBRA', 'EN EJECUCION', 30000) returning id`)).rows[0].id;
    const [c1, c2] = (await db.query(`select id from categoria order by id limit 2`)).rows.map((r) => r.id as number);
    const principal = await presupuesto('Principal', 'E2E-GER-O-P1');
    const adicional = await presupuesto('Adicional', 'E2E-GER-O-P2');
    pqElectricas = await paquete(principal, 'E01', 'E2E ELECTRICAS', c1);
    pqSanitarias = await paquete(principal, 'E02', 'E2E SANITARIAS', c2);
    pqAdicional = await paquete(adicional, 'A01', 'E2E ELECTRICAS ADICIONAL', c1);
    await item(pqElectricas, 10000, 'E2E-GER-O-P1');
    await item(pqSanitarias, 5000, 'E2E-GER-O-P1');
    await item(pqAdicional, 2000, 'E2E-GER-O-P2');

    // Eléctricas: adjudicada en 9,500 (nació de Procura) + un adicional de contratista de 700 (FUR manual) + 1,500 del paquete adicional del cliente.
    await orden(pqElectricas, 9500, 'PPTO_ADJUDICACION');
    await orden(pqElectricas, 700, 'MANUAL');
    await orden(pqAdicional, 1500, 'PPTO_ADJUDICACION');
    // Sanitarias: sin orden de adjudicación; solo un descuento a un contratista sobre una orden manual → «descontado».
    const ordenManual = await orden(pqSanitarias, 0, 'MANUAL');
    await db.query(`insert into deductivo_proveedor (id_documento_origen, motivo, fecha, descripcion, monto, estado) values ($1, 'OTRO', now(), 'E2E', 236, 'PENDIENTE')`, [ordenManual]);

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

  it('arma una fila por paquete del principal y suma el adicional del cliente a la fila de su categoría', async () => {
    const { body } = await api().get(`/gerencia/obras/${idObra}/operativo`).expect(200);
    expect(body.umbrales).toEqual({ ahorroPct: 3, enMetaPct: 0 });
    expect(body.filas.map((f: { id_paquete: number }) => f.id_paquete)).toEqual([pqElectricas, pqSanitarias]);
    const e = body.filas[0];
    // Meta 10,000 + adicional del cliente 2,000; base 9,500; adicionales 700 + 1,500.
    expect(e).toMatchObject({ meta: 10000, adicional_cliente: 2000, adjudicado_base: 9500, adicionales: 2200, adjudicado_total: 11700, margen_base: 500, margen_considerado: 300 });
    expect(e.margen_considerado_pct).toBe(3);
    expect(e.semaforo).toBe('AHORRO');
  });

  it('un paquete sin adjudicar con descuentos queda «descontado» y el total no lo cuenta como adjudicado', async () => {
    const { body } = await api().get(`/gerencia/obras/${idObra}/operativo`).expect(200);
    const s = body.filas[1];
    expect(s).toMatchObject({ meta: 5000, adjudicado_total: 0, descontado: 200, semaforo: 'DESCONTADO', margen_considerado: null });
    expect(body.totales).toMatchObject({ meta: 15000, meta_sin_adjudicar: 5000, adjudicado_total: 11700, margen_considerado: 300, descontado: 200 });
  });

  it('escribe, cambia y borra el comentario de un paquete', async () => {
    const url = `/gerencia/obras/${idObra}/paquetes/${pqElectricas}/comentario`;
    let { body } = await api().put(url).send({ comentario: 'se renegoció' }).expect(200);
    expect(body.filas[0]).toMatchObject({ comentario: 'se renegoció', comentario_por: expect.any(String) });
    ({ body } = await api().put(url).send({ comentario: 'segundo texto' }).expect(200));
    expect(body.filas[0].comentario).toBe('segundo texto');
    ({ body } = await api().put(url).send({ comentario: '   ' }).expect(200));
    expect(body.filas[0].comentario).toBeNull();
  });

  it('rechaza el comentario de un paquete ajeno y la obra inexistente', async () => {
    await api().put(`/gerencia/obras/${idObra}/paquetes/999999999/comentario`).send({ comentario: 'x' }).expect(400);
    await api().get(`/gerencia/obras/999999999/operativo`).expect(404);
  });

  it('los umbrales del semáforo vienen de los parámetros', async () => {
    const original = (await api().get('/gerencia/configuracion').expect(200)).body.parametros;
    try {
      await api().put('/gerencia/configuracion/parametros').send({ semaforo_ahorro_pct: 5 }).expect(200);
      const { body } = await api().get(`/gerencia/obras/${idObra}/operativo`).expect(200);
      expect(body.filas[0].semaforo).toBe('EN_META'); // 3 % ya no llega al 5 % de ahorro
    } finally {
      await api().put('/gerencia/configuracion/parametros').send(original);
    }
  });
});
