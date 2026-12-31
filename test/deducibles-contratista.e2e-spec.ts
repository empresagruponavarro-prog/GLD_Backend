import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import 'dotenv/config';
import pg from 'pg';
import { App } from 'supertest/types';
import { apiConSesion, borrarUsuarioE2E, crearUsuarioE2E } from './helpers/sesion.js';
import { AppModule } from './../src/app.module.js';

/**
 * Plan 23, F2: descuento al contratista de lo que se pagó por él con caja chica. Escribe en la BD de `DATABASE_URL` y limpia
 * sus datos (centros de costos y anexos `E2E-DC-*`).
 */
describe('Caja chica: descuento al contratista (e2e)', () => {
  let app: INestApplication<App>;
  let db: pg.Client;
  const api = () => apiConSesion(app);
  let obraA = 0;
  let obraB = 0;
  let ppto = 0;
  let pqVidrios = 0;
  let pqPintura = 0;
  let pqDeB = 0;
  let fondo = 0;
  let fondoFijo = 0;
  let contratista = 0;
  let contratistaB = 0;
  let contratoA = 0;
  let contratoB = 0;
  let ordenA = 0;
  let solicitante = 0;
  let fondoNuevo = 0;

  const ccs = `(select id from "CentroCostos" where centro_costo like 'E2E-DC-%')`;
  const personas = `(select id from anexos where "Anexo" like 'E2E-DC-%')`;
  const limpiar = async () => {
    const pptos = `(select id from "ppto_Principal" where id_centro_costo in ${ccs})`;
    const fondos = `(select id from caja_fondo where id_trabajador in ${personas})`;
    const ordenes = `(select id from "documentosOrigen" where id_centro_costo in ${ccs})`;
    await db.query(`delete from valorizacion where id_contrato in (select id from contrato_valorizacion where id_documento_origen in ${ordenes})`);
    await db.query(`delete from deductivo_proveedor where id_documento_origen in ${ordenes}`);
    await db.query(`delete from tipo_cambio_diario where moneda_id = 'E2X'`);
    const docs = await db.query(`select id_documento_origen as id from caja_rendicion_documento where id_rendicion in (select id from caja_rendicion where id_fondo in ${fondos})`);
    await db.query(`delete from caja_gasto where id_fondo in ${fondos}`);
    await db.query(`delete from caja_rendicion where id_fondo in ${fondos}`);
    await db.query(`delete from caja_fondo where id in ${fondos}`);
    for (const d of docs.rows) await db.query('delete from "documentosOrigen" where id = $1', [d.id]);
    await db.query(`delete from contrato_valorizacion where id_documento_origen in (select id from "documentosOrigen" where id_centro_costo in ${ccs})`);
    await db.query(`delete from "documentosOrigen" where id_centro_costo in ${ccs}`);
    await db.query(`delete from requerimiento where id_centro_costo in ${ccs}`);
    await db.query(`delete from obra_incidencias_rfi where id_centro_costo in ${ccs}`);
    await db.query(`delete from ppto_paquete where id_presupuesto in ${pptos}`);
    await db.query(`delete from "ppto_Principal" where id_centro_costo in ${ccs}`);
    await db.query(`delete from "CentroCostos" where centro_costo like 'E2E-DC-%'`);
    await db.query(`delete from trabajador where id_anexo in ${personas}`);
    await db.query(`delete from anexos where "Anexo" like 'E2E-DC-%'`);
  };
  const uno = async (sql: string, valores: unknown[] = []): Promise<number> => (await db.query(sql, valores)).rows[0].id;
  const cuerpo = (extra: Record<string, unknown> = {}) => ({
    id_fondo: fondo, fecha: '2026-11-10', monto: 300, descripcion: 'VIDRIO ROTO', id_centro_costo: obraA, tipo_comprobante: 'SIN_COMPROBANTE', medio_pago: 'EFECTIVO', ...extra,
  });
  const crear = (reparto: unknown[], extra: Record<string, unknown> = {}) => api().post('/caja-chica/gastos').send(cuerpo({ reparto, ...extra }));

  const bien = (r: { status: number; body: unknown }) => expect(r.status, JSON.stringify(r.body)).toBeLessThan(300);
  /** Registra el gasto (con la evidencia autorizada) y arma con él una rendición lista para aprobar. */
  const rendir = async (reparto: unknown[], extra: Record<string, unknown> = {}) => {
    const g = await crear(reparto, extra).expect(bien);
    await api().post(`/caja-chica/gastos/${g.body.id}/sin-evidencia`).send({ nota: 'PRUEBA E2E' }).expect(bien);
    const cabecera = { id_fondo: extra['id_fondo'] ?? fondo, desde: '2026-11-01', hasta: '2026-11-30', motivo: 'PRUEBA', id_solicitado_por: solicitante };
    const r = await api().post('/caja-chica/rendiciones').send(cabecera).expect(bien);
    await api().post(`/caja-chica/rendiciones/${r.body.id}/enviar`).expect(bien);
    await api().post(`/caja-chica/rendiciones/${r.body.id}/revisar`).expect(bien);
    return { gasto: g.body.id as number, id: r.body.id as number, numero: r.body.numero as string };
  };
  const aprobar = (id: number) => api().post(`/caja-chica/rendiciones/${id}/aprobar`);
  const anular = (id: number) => api().post(`/caja-chica/rendiciones/${id}/anular`).send({ comentario: 'SE CARGO MAL' });
  const borrarGasto = (id: number) => api().delete(`/caja-chica/gastos/${id}`).expect(bien);
  const detalle = async (id: number) => (await api().get(`/caja-chica/rendiciones/${id}`).expect(200)).body;
  const constancia = async (contrato: number, id: number) => (await api().get(`/valorizaciones/contratos/${contrato}/constancia-descuento?rendicion=${id}`).expect(200)).body;
  const descuentos = async (id: number) => (await db.query('select * from deductivo_proveedor where id_caja_rendicion = $1 order by monto desc', [id])).rows;
  const operativo = async (cc: number, pq: number) =>
    (await api().get(`/gerencia/obras/${cc}/operativo`).expect(200)).body.filas.find((f: { id_paquete: number }) => f.id_paquete === pq);

  beforeAll(async () => {
    db = new pg.Client({ connectionString: process.env['DATABASE_URL'] });
    await db.connect();
    await crearUsuarioE2E(db);
    await limpiar();
    const empresas = (await db.query('select id_empresa from empresas order by id_empresa limit 2')).rows.map((r) => r.id_empresa as number);
    const obra = (nombre: string, empresa: number) => uno(`insert into "CentroCostos" (centro_costo, estado, id_empresa) values ($1, 'EN EJECUCION', $2) returning id`, [nombre, empresa]);
    obraA = await obra('E2E-DC-A', empresas[0]);
    obraB = await obra('E2E-DC-B', empresas[1] ?? empresas[0]);
    const presupuesto = (cc: number, codigo: string) =>
      uno(`insert into "ppto_Principal" (id_centro_costo, estado_ppto, "TipoPpto", "IdPresupuesto") values ($1, 'APROBADO', 'Principal', $2) returning id`, [cc, codigo]);
    const paquete = (p: number, codigo: string, nombre: string) => uno(`insert into ppto_paquete (id_presupuesto, codigo, nombre) values ($1, $2, $3) returning id`, [p, codigo, nombre]);
    ppto = await presupuesto(obraA, 'E2E-DC-P1');
    pqVidrios = await paquete(ppto, 'E01', 'E2E VIDRIOS');
    pqPintura = await paquete(ppto, 'E02', 'E2E PINTURA');
    pqDeB = await paquete(await presupuesto(obraB, 'E2E-DC-P2'), 'E01', 'E2E DE B');

    const trabajador = await uno(`insert into anexos ("tipoAnexo", "Anexo", estado) values ('Trabajador', 'E2E-DC-TRABAJADOR', true) returning id`);
    await db.query('insert into trabajador (id_anexo) values ($1)', [trabajador]);
    contratista = await uno(`insert into anexos ("tipoAnexo", "Anexo", estado) values ('Proveedor', 'E2E-DC-CONTRATISTA', true) returning id`);
    contratistaB = await uno(`insert into anexos ("tipoAnexo", "Anexo", estado) values ('Proveedor', 'E2E-DC-CIVIL', true) returning id`);
    /** Orden nacida de la adjudicación, con su contrato. */
    const adjudicar = async (cc: number, pq: number, prov: number, numero: string, monto: number) => {
      const fur = await uno(
        `insert into requerimiento (id_centro_costo, id_solicitante, justificacion, numero, fecha, origen) values ($1, $2, 'E2E', $3, now(), 'PPTO_ADJUDICACION') returning id`,
        [cc, trabajador, `F-${numero}`],
      );
      const os = await uno(
        `insert into "documentosOrigen" (id_centro_costo, id_ppto_paquete, id_requerimiento, id_anexo, clase_documento, estado, monto, total, afecto_igv, moneda_simbolo, fecha_emision, numero_documento)
         values ($1, $2, $3, $4, 'ORDEN_SERVICIO', 'REGISTRADO', $5, $5, true, 'S/', now(), $6) returning id`,
        [cc, pq, fur, prov, monto, numero],
      );
      const c = await uno(
        `insert into contrato_valorizacion (id_documento_origen, estado, adelanto_porcentaje, garantia_porcentaje, numero_valorizaciones) values ($1, 'VIGENTE', 0, 10, 1) returning id`,
        [os],
      );
      return { os, c };
    };
    ({ os: ordenA, c: contratoA } = await adjudicar(obraA, pqVidrios, contratista, 'E2E-DC-OS1', 5000));
    ({ c: contratoB } = await adjudicar(obraB, pqDeB, contratistaB, 'E2E-DC-OS2', 20));
    solicitante = await uno(`insert into anexos ("tipoAnexo", "Anexo", estado) values ('Trabajador', 'E2E-DC-JEFE', true) returning id`);
    fondo = await uno(`insert into caja_fondo (id_trabajador, empresa, monto_entregado, fecha) values ($1, 'E2E-DC', 5000, '2026-11-01') returning id`, [trabajador]);
    fondoFijo = await uno(
      `insert into caja_fondo (id_trabajador, empresa, monto_entregado, fecha, tipo, id_centro_costo, tope_gasto) values ($1, 'E2E-DC', 1000, '2026-11-01', 'FONDO_FIJO', $2, 100) returning id`,
      [trabajador, obraA],
    );
    fondoNuevo = await uno(
      `insert into caja_fondo (id_trabajador, empresa, monto_entregado, fecha, modelo) values ($1, 'E2E-DC', 300, '2026-11-01', 'NUEVO') returning id`,
      [trabajador],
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

  it('CU-01: al aprobar nacen los descuentos de cada contratista; al anular la rendición se anulan', async () => {
    const r = await rendir([
      { id_centro_costo: obraA, id_ppto_paquete: pqVidrios, monto: 200, porcentaje_deducible: 100 },
      { id_centro_costo: obraB, id_ppto_paquete: pqDeB, monto: 100, porcentaje_deducible: 50 },
    ]);
    expect((await detalle(r.id)).descuentos_por_contratista).toMatchObject([
      { id_contrato: contratoB, proveedor: 'E2E-DC-CIVIL', monto: '50.00', aviso: expect.stringContaining('se cobra aparte') },
      { id_contrato: contratoA, proveedor: 'E2E-DC-CONTRATISTA', numero_orden: 'E2E-DC-OS1', gastos: 1, monto: '200.00', aviso: null },
    ]);
    expect(await descuentos(r.id)).toHaveLength(0);
    const enLista = async () => (await api().get(`/caja-chica/rendiciones?id_fondo=${fondo}`).expect(200)).body.find((x: { id: number }) => x.id === r.id).a_descontar;
    expect(await enLista()).toBe('250.00');

    // Dos aprobaciones a la vez: un solo juego de descuentos.
    const [una, otra] = (await Promise.all([aprobar(r.id), aprobar(r.id)])).map((x) => x.status).sort((x, y) => x - y);
    expect(una).toBeLessThan(300);
    expect(otra).toBe(409);
    expect((await descuentos(r.id)).map((d) => [Number(d.monto), d.estado, d.motivo])).toEqual([
      [200, 'PENDIENTE', 'CAJA_CHICA'],
      [50, 'PENDIENTE', 'CAJA_CHICA'],
    ]);

    const contrato = (await api().get(`/valorizaciones/contratos/${contratoA}`).expect(200)).body;
    expect(contrato.deductivos).toMatchObject([
      { monto: '200.00', id_caja_rendicion: r.id, descripcion: expect.stringContaining(r.numero), origen: { rendicion: r.numero, porcentaje: 100, obra: 'E2E-DC-A', paquete: 'E2E VIDRIOS' } },
    ]);
    expect(await constancia(contratoB, r.id)).toMatchObject({
      contratista: { nombre: 'E2E-DC-CIVIL' }, rendiciones: [r.numero], anulado: false, total: '50.00', filas: [{ importe: '100.00', porcentaje: 50, monto: '50.00' }],
    });

    // RN-24: la orden del contratista no se anula con descuentos vigentes.
    const noAnula = await api().post(`/administracion/documentos-origen/${ordenA}/anular`).send({ motivo: 'E2E' }).expect(409);
    expect(noAnula.body).toMatchObject({ codigo: 'CONTRATO_CON_DESCUENTOS', message: expect.stringContaining(r.numero) });

    await anular(r.id).expect(bien);
    expect((await descuentos(r.id)).map((d) => d.estado)).toEqual(['ANULADO', 'ANULADO']);
    expect(await enLista()).toBe('0.00');
    expect(await constancia(contratoB, r.id)).toMatchObject({ anulado: true, total: '0.00' });
    // El gasto vuelve a poder corregirse y borrarse.
    await api().patch(`/caja-chica/gastos/${r.gasto}`).send(cuerpo({ reparto: [{ id_centro_costo: obraA, id_ppto_paquete: null, monto: 300 }] })).expect(bien);
    await borrarGasto(r.gasto);
  });

  it('un descuento que ya está en una valorización, aunque sea un borrador, impide anular la rendición', async () => {
    const r = await rendir([{ id_centro_costo: obraA, id_ppto_paquete: pqVidrios, monto: 300, porcentaje_deducible: 100 }]);
    await aprobar(r.id).expect(bien);
    const [d] = await descuentos(r.id);
    const v = await uno(
      `insert into valorizacion (id_contrato, tipo, numero, estado, vigente, fecha_corte, origen_monto) values ($1, 'VALORIZACION', 1, 'BORRADOR', true, now(), 'PLAN') returning id`,
      [contratoA],
    );
    await db.query('insert into valorizacion_deductivo (id_valorizacion, id_deductivo, monto) values ($1, $2, 300)', [v, d.id]);
    expect((await anular(r.id).expect(409)).body).toMatchObject({ codigo: 'DEDUCTIVO_APLICADO', message: expect.stringContaining('en borrador') });
    expect((await detalle(r.id)).estado).toBe('APROBADA');
    await db.query('delete from valorizacion where id = $1', [v]);
    await anular(r.id).expect(bien);
    await borrarGasto(r.gasto);
  });

  it.each([
    ['sin exceso', 236, 200, 'PAGADA'],
    ['con exceso', 354, 300, 'APROBADA'],
  ])('caja del modelo nuevo %s: nace el descuento y en Gerencia el gasto queda en cero', async (_n, monto, base, estado) => {
    const costo = async () => {
      const f = await operativo(obraA, pqVidrios);
      return Number(f.adicionales) - Number(f.descontado);
    };
    const antes = await costo();
    const r = await rendir([{ id_centro_costo: obraA, id_ppto_paquete: pqVidrios, monto, porcentaje_deducible: 100 }], {
      id_fondo: fondoNuevo, monto, base, igv: monto - base, tipo_comprobante: 'FACTURA', comprobante: `F001-E2EDC${monto}`, proveedor_ruc: '20123456789', proveedor_nombre: 'PROVEEDOR E2E',
    });
    await aprobar(r.id).expect(bien);
    expect((await detalle(r.id)).estado).toBe(estado);
    const [d] = await descuentos(r.id);
    expect([Number(d.monto), Number(d.monto_base)]).toEqual([monto, base]);
    expect(await costo()).toBeCloseTo(antes, 2);

    // Con la rendición pagada, un descuento equivocado se anula desde Valorizaciones y el gasto lo muestra.
    await api().post(`/valorizaciones/deductivos/${d.id}/anular`).send({ motivo: 'NO CORRESPONDE' }).expect(bien);
    expect((await detalle(r.id)).gastos[0].reparto[0]).toMatchObject({ id_deductivo: d.id, estado_descuento: 'ANULADO', descuento: monto.toFixed(2) });
    expect(await costo()).toBeCloseTo(antes + base, 2);
  });

  it('solo se marca deducible un paquete con contratista, y si hay varios se elige', async () => {
    const pide = (extra: Record<string, unknown>) => crear([{ id_centro_costo: obraA, id_ppto_paquete: pqPintura, monto: 300, porcentaje_deducible: 100, ...extra }]);
    expect((await pide({}).expect(409)).body.codigo).toBe('PAQUETE_SIN_CONTRATISTA');
    expect((await pide({ id_ppto_paquete: null }).expect(409)).body.codigo).toBe('PAQUETE_SIN_CONTRATISTA');
    await pide({ porcentaje_deducible: 101 }).expect(400);

    await db.query('update "documentosOrigen" set id_ppto_paquete = $1 where id = $2', [pqDeB, ordenA]);
    const dos = (extra: Record<string, unknown>) => crear([{ id_centro_costo: obraB, id_ppto_paquete: pqDeB, monto: 300, porcentaje_deducible: 100, ...extra }]);
    const falta = await dos({});
    const elegido = await dos({ id_contrato: contratoB });
    await db.query('update "documentosOrigen" set id_ppto_paquete = $1 where id = $2', [pqVidrios, ordenA]);
    expect(falta.body.codigo).toBe('CONTRATISTA_REQUERIDO');
    expect(elegido.body.reparto).toMatchObject([{ id_contrato: contratoB, descuento: '300.00', estado_descuento: null }]);

    // Corregir otro dato conserva la marca.
    const { body } = await api().patch(`/caja-chica/gastos/${elegido.body.id}`).send(cuerpo({ id_centro_costo: obraB, descripcion: 'OTRO TEXTO' })).expect(bien);
    expect(body.reparto).toMatchObject([{ porcentaje_deducible: 100, id_contrato: contratoB }]);
    await borrarGasto(body.id);
  });

  it('si el contratista dejó de ser válido no se aprueba nada, y en otra moneda hace falta tipo de cambio', async () => {
    const r = await rendir([{ id_centro_costo: obraA, id_ppto_paquete: pqVidrios, monto: 300, porcentaje_deducible: 100 }]);
    await db.query(`update "documentosOrigen" set estado = 'ANULADO' where id = $1`, [ordenA]);
    const no = await aprobar(r.id);
    await db.query(`update "documentosOrigen" set estado = 'REGISTRADO', moneda_id = 'E2X', moneda_simbolo = 'X' where id = $1`, [ordenA]);
    expect(no.status).toBe(409);
    expect(no.body).toMatchObject({ codigo: 'PAQUETE_SIN_CONTRATISTA', message: expect.stringContaining('VIDRIO ROTO') });
    const sinTc = await aprobar(r.id);
    expect((await detalle(r.id)).estado).toBe('EN_REVISION');
    await db.query(`insert into tipo_cambio_diario (fecha, moneda_id, compra, venta) values ('2026-01-01', 'E2X', 3.9, 4)`);
    const si = await aprobar(r.id);
    await db.query(`update "documentosOrigen" set moneda_id = null, moneda_simbolo = 'S/' where id = $1`, [ordenA]);
    expect(sinTc.body.codigo).toBe('SIN_TIPO_CAMBIO');
    bien(si);
    expect((await descuentos(r.id)).map((d) => [Number(d.monto), Number(d.monto_base)])).toEqual([[75, 300]]);
  });

  it('RN-23: lo que ya se descuenta con el gasto no se propone otra vez al descontar su incidencia', async () => {
    const inc = await uno(`insert into obra_incidencias_rfi (id_centro_costo, codigo_incidencia, titulo, descripcion, fecha_reporte) values ($1, 'E2E-DC-I', 'E2E', 'E2E', now()) returning id`, [obraA]);
    await crear(
      [{ id_centro_costo: obraA, id_ppto_paquete: pqVidrios, monto: 60, porcentaje_deducible: 50 }, { id_centro_costo: obraA, id_ppto_paquete: null, monto: 30 }],
      { id_fondo: fondoFijo, monto: 90, id_obra_incidencia: inc },
    ).expect(bien);
    const { body } = await api().get(`/operaciones/obra/${obraA}/fondo-fijo`).expect(200);
    expect(body.incidencias.find((i: { id: number }) => i.id === inc)).toMatchObject({ gastado: '90.00', por_descontar: '30.00' });
  });
});
