import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import 'dotenv/config';
import pg from 'pg';
import { App } from 'supertest/types';
import { apiConSesion, borrarUsuarioE2E, crearUsuarioE2E } from './helpers/sesion.js';
import { AppModule } from './../src/app.module.js';

const SIN_DESCUENTO = { porcentaje_deducible: 0, id_contrato: null, descuento: '0.00', id_deductivo: null, estado_descuento: null };

/**
 * Plan 23, F1: paquete, contratista y reparto de un gasto de caja chica entre obras y paquetes. Escribe en la BD de `DATABASE_URL` y limpia
 * sus datos (centros de costos y anexos `E2E-CR-*`).
 */
describe('Caja chica: paquete y reparto del gasto (e2e)', () => {
  let app: INestApplication<App>;
  let db: pg.Client;
  const api = () => apiConSesion(app);
  let obraA = 0;
  let obraB = 0;
  let sinPaquetes = 0;
  let ppto = 0;
  let pqVidrios = 0;
  let pqPintura = 0;
  let pqDeB = 0;
  let fondo = 0;
  let fondoFijo = 0;
  let contratista = 0;
  let contrato = 0;

  const ccs = `(select id from "CentroCostos" where centro_costo like 'E2E-CR-%')`;
  const personas = `(select id from anexos where "Anexo" like 'E2E-CR-%')`;
  const limpiar = async () => {
    const pptos = `(select id from "ppto_Principal" where id_centro_costo in ${ccs})`;
    const fondos = `(select id from caja_fondo where id_trabajador in ${personas})`;
    const docs = await db.query(`select id_documento_origen as id from caja_rendicion_documento where id_rendicion in (select id from caja_rendicion where id_fondo in ${fondos})`);
    await db.query(`delete from caja_gasto where id_fondo in ${fondos}`);
    await db.query(`delete from caja_rendicion where id_fondo in ${fondos}`);
    await db.query(`delete from caja_fondo where id in ${fondos}`);
    for (const d of docs.rows) await db.query('delete from "documentosOrigen" where id = $1', [d.id]);
    await db.query(`delete from contrato_valorizacion where id_documento_origen in (select id from "documentosOrigen" where id_centro_costo in ${ccs})`);
    await db.query(`delete from "documentosOrigen" where id_centro_costo in ${ccs}`);
    await db.query(`delete from requerimiento where id_centro_costo in ${ccs}`);
    await db.query(`delete from ppto_paquete where id_presupuesto in ${pptos}`);
    await db.query(`delete from "ppto_Principal" where id_centro_costo in ${ccs}`);
    await db.query(`delete from "CentroCostos" where centro_costo like 'E2E-CR-%'`);
    await db.query(`delete from trabajador where id_anexo in ${personas}`);
    await db.query(`delete from anexos where "Anexo" like 'E2E-CR-%'`);
  };
  const uno = async (sql: string, valores: unknown[] = []): Promise<number> => (await db.query(sql, valores)).rows[0].id;
  const cuerpo = (extra: Record<string, unknown> = {}) => ({
    id_fondo: fondo, fecha: '2026-11-10', monto: 300, descripcion: 'VIDRIO ROTO', id_centro_costo: obraA, tipo_comprobante: 'SIN_COMPROBANTE', medio_pago: 'EFECTIVO', ...extra,
  });
  const crear = (reparto: unknown[], extra: Record<string, unknown> = {}) => api().post('/caja-chica/gastos').send(cuerpo({ reparto, ...extra }));

  beforeAll(async () => {
    db = new pg.Client({ connectionString: process.env['DATABASE_URL'] });
    await db.connect();
    await crearUsuarioE2E(db);
    await limpiar();
    const empresas = (await db.query('select id_empresa from empresas order by id_empresa limit 2')).rows.map((r) => r.id_empresa as number);
    const obra = (nombre: string, empresa: number) => uno(`insert into "CentroCostos" (centro_costo, estado, id_empresa) values ($1, 'EN EJECUCION', $2) returning id`, [nombre, empresa]);
    obraA = await obra('E2E-CR-A', empresas[0]);
    obraB = await obra('E2E-CR-B', empresas[1] ?? empresas[0]);
    sinPaquetes = await obra('E2E-CR-TALLER', empresas[0]);
    const presupuesto = (cc: number, codigo: string) =>
      uno(`insert into "ppto_Principal" (id_centro_costo, estado_ppto, "TipoPpto", "IdPresupuesto") values ($1, 'APROBADO', 'Principal', $2) returning id`, [cc, codigo]);
    const paquete = (p: number, codigo: string, nombre: string) => uno(`insert into ppto_paquete (id_presupuesto, codigo, nombre) values ($1, $2, $3) returning id`, [p, codigo, nombre]);
    ppto = await presupuesto(obraA, 'E2E-CR-P1');
    pqVidrios = await paquete(ppto, 'E01', 'E2E VIDRIOS');
    pqPintura = await paquete(ppto, 'E02', 'E2E PINTURA');
    pqDeB = await paquete(await presupuesto(obraB, 'E2E-CR-P2'), 'E01', 'E2E DE B');

    const trabajador = await uno(`insert into anexos ("tipoAnexo", "Anexo", estado) values ('Trabajador', 'E2E-CR-TRABAJADOR', true) returning id`);
    await db.query('insert into trabajador (id_anexo) values ($1)', [trabajador]);
    contratista = await uno(`insert into anexos ("tipoAnexo", "Anexo", estado) values ('Proveedor', 'E2E-CR-CONTRATISTA', true) returning id`);
    const fur = await uno(
      `insert into requerimiento (id_centro_costo, id_solicitante, justificacion, numero, fecha, origen) values ($1, $2, 'E2E', 'E2E-CR-FUR', now(), 'PPTO_ADJUDICACION') returning id`,
      [obraA, trabajador],
    );
    const os = await uno(
      `insert into "documentosOrigen" (id_centro_costo, id_ppto_paquete, id_requerimiento, id_anexo, clase_documento, estado, monto, moneda_simbolo, fecha_emision, numero_documento)
       values ($1, $2, $3, $4, 'ORDEN_SERVICIO', 'REGISTRADO', 5000, 'S/', now(), 'E2E-CR-OS') returning id`,
      [obraA, pqVidrios, fur, contratista],
    );
    contrato = await uno(
      `insert into contrato_valorizacion (id_documento_origen, estado, adelanto_porcentaje, garantia_porcentaje, numero_valorizaciones) values ($1, 'VIGENTE', 0, 10, 1) returning id`,
      [os],
    );
    fondo = await uno(`insert into caja_fondo (id_trabajador, empresa, monto_entregado, fecha) values ($1, 'E2E-CR', 5000, '2026-11-01') returning id`, [trabajador]);
    fondoFijo = await uno(
      `insert into caja_fondo (id_trabajador, empresa, monto_entregado, fecha, tipo, id_centro_costo, tope_gasto) values ($1, 'E2E-CR', 1000, '2026-11-01', 'FONDO_FIJO', $2, 100) returning id`,
      [trabajador, obraA],
    );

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

  it('la lista de paquetes de la obra dice a quién se adjudicó cada uno y si se le puede descontar', async () => {
    const { body } = await api().get(`/paquetes?id_centro_costo=${obraA}`).expect(200);
    const vidrios = body.find((p: { id: number }) => p.id === pqVidrios);
    expect(vidrios).toMatchObject({ nombre: 'E2E VIDRIOS', id_categoria: null });
    expect(vidrios.contratistas).toEqual([
      { id_proveedor: contratista, nombre: 'E2E-CR-CONTRATISTA', numero_orden: 'E2E-CR-OS', id_contrato: contrato, deducible: true, motivo: null },
    ]);
    expect(body.find((p: { id: number }) => p.id === pqPintura).contratistas).toEqual([]);
  });

  it('una orden anulada deja de dar contratista', async () => {
    await db.query(`update "documentosOrigen" set estado = 'ANULADO' where numero_documento = 'E2E-CR-OS'`);
    const { body } = await api().get(`/paquetes?id_centro_costo=${obraA}`).expect(200);
    await db.query(`update "documentosOrigen" set estado = 'REGISTRADO' where numero_documento = 'E2E-CR-OS'`);
    expect(body.find((p: { id: number }) => p.id === pqVidrios).contratistas).toEqual([]);
  });

  it('reparte una boleta entre dos obras; la primera es la principal y avisa si hay otra empresa', async () => {
    const r = await crear([
      { id_centro_costo: obraB, id_ppto_paquete: pqDeB, monto: 100 },
      { id_centro_costo: obraA, id_ppto_paquete: pqVidrios, monto: 200 },
    ]);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toMatchObject({ id_centro_costo: obraB, destino: 'E2E-CR-B', monto: '300.00' });
    expect(r.body.reparto).toEqual([
      { id_centro_costo: obraB, centro_costo: 'E2E-CR-B', id_ppto_paquete: pqDeB, paquete: 'E2E DE B', contratistas: [], monto: '100.00', ...SIN_DESCUENTO },
      { id_centro_costo: obraA, centro_costo: 'E2E-CR-A', id_ppto_paquete: pqVidrios, paquete: 'E2E VIDRIOS', contratistas: ['E2E-CR-CONTRATISTA'], monto: '200.00', ...SIN_DESCUENTO },
    ]);
    const empresas = (await db.query('select count(*)::int as id from empresas')).rows[0].id;
    if (empresas > 1) expect(r.body.avisos).toContain('El reparto incluye obras de otra empresa.');
  });

  it('rechaza lo que no cuadra, lo repetido, el paquete sin elegir y el paquete de otra obra', async () => {
    const codigo = async (reparto: unknown[]) => (await crear(reparto).expect(400)).body.codigo;
    expect(await codigo([{ id_centro_costo: obraA, id_ppto_paquete: pqVidrios, monto: 299.99 }])).toBe('REPARTO_NO_CUADRA');
    expect(await codigo([{ id_centro_costo: obraA, id_ppto_paquete: null, monto: 100 }, { id_centro_costo: obraA, id_ppto_paquete: null, monto: 200 }])).toBe('REPARTO_REPETIDO');
    expect(await codigo([{ id_centro_costo: obraA, monto: 300 }])).toBe('PAQUETE_REQUERIDO');
    expect(await codigo([{ id_centro_costo: obraA, id_ppto_paquete: pqDeB, monto: 300 }])).toBe('PAQUETE_INVALIDO');
  });

  it('sin reparto todo va a su centro de costos, y un centro sin paquetes no lo pide', async () => {
    const a = await api().post('/caja-chica/gastos').send(cuerpo()).expect(201);
    expect(a.body.reparto).toMatchObject([{ id_centro_costo: obraA, id_ppto_paquete: null, monto: '300.00' }]);
    await crear([{ id_centro_costo: sinPaquetes, monto: 300 }]).expect(201);
  });

  it('corregir otro dato conserva el reparto; enviarlo lo reemplaza', async () => {
    const { body } = await crear([{ id_centro_costo: obraA, id_ppto_paquete: pqVidrios, monto: 200 }, { id_centro_costo: obraB, id_ppto_paquete: null, monto: 100 }]).expect(201);
    const url = `/caja-chica/gastos/${body.id}`;
    const igual = await api().patch(url).send(cuerpo({ descripcion: 'OTRO TEXTO' })).expect(200);
    expect(igual.body.reparto).toEqual(body.reparto);
    // El presupuesto pasa a una versión nueva: el gasto que ya tenía el paquete se puede seguir corrigiendo.
    await db.query(`update "ppto_Principal" set estado_ppto = 'OBSERVADO' where id = $1`, [ppto]);
    const conserva = await api().patch(url).send(cuerpo({ reparto: [{ id_centro_costo: obraA, id_ppto_paquete: pqVidrios, monto: 300 }] }));
    await db.query(`update "ppto_Principal" set estado_ppto = 'APROBADO' where id = $1`, [ppto]);
    expect(conserva.status, JSON.stringify(conserva.body)).toBe(200);
    expect(conserva.body.reparto).toHaveLength(1);
  });

  it('en el fondo fijo el reparto queda en su obra y el tope mira el total del gasto', async () => {
    const fijo = { id_fondo: fondoFijo, monto: 90 };
    expect((await crear([{ id_centro_costo: obraA, id_ppto_paquete: null, monto: 45 }, { id_centro_costo: obraB, id_ppto_paquete: null, monto: 45 }], fijo).expect(400)).body.codigo).toBe('REPARTO_FUERA_DE_OBRA');
    const pasa = await crear([{ id_centro_costo: obraA, id_ppto_paquete: pqVidrios, monto: 60 }, { id_centro_costo: obraA, id_ppto_paquete: pqPintura, monto: 60 }], { ...fijo, monto: 120 });
    expect([400, 409]).toContain(pasa.status);
    await crear([{ id_centro_costo: obraA, id_ppto_paquete: pqVidrios, monto: 45 }, { id_centro_costo: obraA, id_ppto_paquete: pqPintura, monto: 45 }], fijo).expect(201);
  });

  it('el gasto aprobado cuesta a cada obra y paquete lo suyo, y se encuentra desde cualquiera de sus obras', async () => {
    const { body: g } = await crear(
      [{ id_centro_costo: obraA, id_ppto_paquete: pqVidrios, monto: 118 }, { id_centro_costo: obraB, id_ppto_paquete: pqDeB, monto: 118 }],
      { monto: 236, tipo_comprobante: 'FACTURA', comprobante: 'F001-E2ECR', proveedor_ruc: '20123456789', proveedor_nombre: 'PROVEEDOR E2E', base: 200, igv: 36 },
    ).expect(201);
    const rend = await uno(`insert into caja_rendicion (numero, id_fondo, desde, hasta, estado, total) values ('E2E-CR-1', $1, '2026-11-01', '2026-11-30', 'APROBADA', 236) returning id`, [fondo]);
    await db.query('update caja_gasto set id_rendicion = $1 where id = $2', [rend, g.id]);

    for (const [obra, paquete] of [[obraA, pqVidrios], [obraB, pqDeB]]) {
      expect(Number((await api().get(`/centros-costos/${obra}/resumen-financiero`).expect(200)).body.gastosCajaChica)).toBe(118);
      const operativo = (await api().get(`/gerencia/obras/${obra}/operativo`).expect(200)).body;
      expect(operativo.filas.find((f: { id_paquete: number }) => f.id_paquete === paquete).adicionales).toBe(100);
      const lista = (await api().get(`/comprobantes/caja-chica?id_centro_costo=${obra}`).expect(200)).body;
      expect(lista.find((x: { id_gasto: number }) => x.id_gasto === g.id)).toMatchObject({ centro_costo: 'E2E-CR-A · E2E-CR-B' });
    }
  });

  it('un paquete con gastos no se elimina; al unirlo, sus gastos pasan al otro', async () => {
    const base = `/presupuestos/${ppto}/paquetes`;
    const { body: g } = await crear([{ id_centro_costo: obraA, id_ppto_paquete: pqPintura, monto: 300 }]).expect(201);
    expect((await api().delete(`${base}/${pqPintura}`).expect(409)).body.codigo).toBe('PAQUETE_CON_GASTOS');
    const nuevo = await uno(`insert into ppto_paquete (id_presupuesto, codigo, nombre) values ($1, 'E03', 'E2E ACABADOS') returning id`, [ppto]);
    const r = await api().post(`${base}/${pqPintura}/unir`).send({ id_paquete_destino: nuevo });
    expect(r.status, JSON.stringify(r.body)).toBeLessThan(300);
    const despues = (await api().get(`/caja-chica/gastos?id_fondo=${fondo}`).expect(200)).body.find((x: { id: number }) => x.id === g.id);
    expect(despues.reparto[0].id_ppto_paquete).toBe(nuevo);
  });
});
