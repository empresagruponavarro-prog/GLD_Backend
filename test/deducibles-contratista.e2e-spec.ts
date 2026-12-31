import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import 'dotenv/config';
import pg from 'pg';
import { App } from 'supertest/types';
import { apiConSesion, borrarUsuarioE2E, crearUsuarioE2E } from './helpers/sesion.js';
import { AppModule } from './../src/app.module.js';

/**
 * Plan 23, F2 y F3: descuento al contratista de lo que se pagó por él con caja chica o con una orden. Escribe en la BD de `DATABASE_URL` y limpia
 * sus datos (centros de costos y anexos `E2E-DC-*`).
 */
describe('Descuento al contratista (e2e)', () => {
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
  let proveedor = 0;
  let producto = 0;
  let categoria = 0;

  const ccs = `(select id from "CentroCostos" where centro_costo like 'E2E-DC-%')`;
  const personas = `(select id from anexos where "Anexo" like 'E2E-DC-%')`;
  const limpiar = async () => {
    const pptos = `(select id from "ppto_Principal" where id_centro_costo in ${ccs})`;
    const fondos = `(select id from caja_fondo where id_trabajador in ${personas})`;
    const ordenes = `(select id from "documentosOrigen" where id_centro_costo in ${ccs})`;
    await db.query(`delete from valorizacion where id_contrato in (select id from contrato_valorizacion where id_documento_origen in ${ordenes})`);
    await db.query(`delete from deductivo_proveedor where id_documento_origen in ${ordenes}`);
    await db.query(`delete from almacen_documento_detalle where id_documento in (select id from almacen_documento where id_centro_costo in ${ccs})`);
    await db.query(`delete from almacen_documento where id_centro_costo in ${ccs}`);
    await db.query(`delete from "ordenCompraDetalle" where id_orden_compra in ${ordenes}`);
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
    ({ id: producto, id_categoria: categoria } = (await db.query(`select id, id_categoria from producto where tipo_producto = 'PRODUCTO' and estado and id_categoria is not null order by id limit 1`)).rows[0]);
    await db.query('update ppto_paquete set id_categoria = $1 where id = $2', [categoria, pqVidrios]);
    proveedor = await uno(`insert into anexos ("tipoAnexo", "Anexo", estado) values ('Proveedor', 'E2E-DC-FERRETERIA', true) returning id`);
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
    // RN-25: la valorización dice de qué rendición y paquete viene, en borrador y ya aprobada.
    for (const estado of ['BORRADOR', 'APROBADA']) {
      await db.query('update valorizacion set estado = $2 where id = $1', [v, estado]);
      const cuota = (await api().get(`/valorizaciones/cuotas/${v}`).expect(200)).body;
      expect(cuota.deductivos).toMatchObject([{ id: d.id, motivo: 'CAJA_CHICA', origen: { rendicion: r.numero, paquete: 'E2E VIDRIOS', porcentaje: 100 } }]);
    }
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

  // ─────────────────────────────────────────────────────── órdenes (F3)

  const pedido = (extra: Record<string, unknown> = {}) => ({
    tipo_oc: 'PRODUCTO', id_centro_costo: obraA, id_ppto_paquete: pqVidrios, id_anexo: proveedor, moneda_id: 'PEN', moneda_simbolo: 'S/', fecha_emision: '2026-11-10',
    igv: 18, porcentaje_deducible: 100, detalles: [{ id_producto: producto, cantidad: 2, precio: 50 }], ...extra,
  });
  const ordenar = (extra: Record<string, unknown> = {}) => api().post('/documentos/origen').send(pedido(extra));
  const editar = (id: number, extra: Record<string, unknown>) => api().patch(`/documentos/origen/${id}`).send(extra);
  const deLaOrden = async (id: number) => (await db.query('select * from deductivo_proveedor where id_orden_gasto = $1 order by id', [id])).rows;
  const anularOrden = (id: number) => api().post(`/administracion/documentos-origen/${id}/anular`).send({ motivo: 'E2E' });

  it('el descuento nace con la orden, se rehace al cambiarla y se anula con ella', async () => {
    const costo = async () => {
      const f = await operativo(obraA, pqVidrios);
      return Number(f.adicionales) - Number(f.descontado);
    };
    const antes = await costo();
    const { body: o } = await ordenar().expect(bien);
    expect(o).toMatchObject({
      id_ppto_paquete: pqVidrios, nombre_paquete: 'E2E VIDRIOS', id_categoria: categoria, porcentaje_deducible: '100.00', id_contrato_deducible: contratoA,
      descuento: { id_contrato: contratoA, proveedor: 'E2E-DC-CONTRATISTA', numero_orden: 'E2E-DC-OS1', monto: '118.00', estado: 'PENDIENTE', aplicado: false, aviso: null },
    });
    const [d] = await deLaOrden(o.id);
    expect([Number(d.monto), Number(d.monto_base), d.motivo, d.id_documento_origen]).toEqual([118, 100, 'COMPRA', ordenA]);
    // Lo descontado al 100 % no le cuesta nada a la obra.
    expect(await costo()).toBeCloseTo(antes, 2);

    // Lo ven el contratista en su contrato y en la constancia, y su orden no se puede anular.
    const suyos = (await api().get(`/valorizaciones/contratos/${contratoA}/deductivos`).expect(200)).body;
    expect(suyos.find((x: { id: number }) => x.id === d.id)).toMatchObject({ id_orden_gasto: o.id, origen: { orden: o.numero_oc, rendicion: null, importe: '118.00', porcentaje: 100 } });
    const hoja = (await api().get(`/valorizaciones/contratos/${contratoA}/constancia-descuento?orden=${o.id}`).expect(200)).body;
    expect(hoja).toMatchObject({ rendiciones: [], ordenes: [o.numero_oc], anulado: false, total: '118.00' });
    expect(hoja.filas).toHaveLength(1);
    expect((await anularOrden(ordenA).expect(409)).body).toMatchObject({ codigo: 'CONTRATO_CON_DESCUENTOS', message: expect.stringContaining(o.numero_oc) });

    // Cambiar el % o el importe rehace el mismo descuento; un cambio ajeno no lo toca.
    await editar(o.id, { porcentaje_deducible: 50 }).expect(bien);
    await editar(o.id, { comentarios: 'SOLO EL TEXTO' }).expect(bien);
    expect((await deLaOrden(o.id)).map((x) => [x.id, Number(x.monto), Number(x.monto_base)])).toEqual([[d.id, 59, 50]]);
    await editar(o.id, { igv: 36, detalles: [{ id_producto: producto, cantidad: 4, precio: 50 }] }).expect(bien);
    expect((await deLaOrden(o.id)).map((x) => [x.id, Number(x.monto), Number(x.monto_base)])).toEqual([[d.id, 118, 100]]);
    await api().patch(`/administracion/documentos-origen/${o.id}/deducciones`).send({ afecto_igv: false }).expect(bien);
    expect((await deLaOrden(o.id)).map((x) => Number(x.monto))).toEqual([100]);

    // Quitar la casilla lo anula; uno anulado desde Valorizaciones no vuelve por editar otra cosa.
    await editar(o.id, { porcentaje_deducible: null }).expect(bien);
    expect((await deLaOrden(o.id)).map((x) => x.estado)).toEqual(['ANULADO']);
    const otra = (await editar(o.id, { porcentaje_deducible: 25 }).expect(bien)).body;
    await api().post(`/valorizaciones/deductivos/${otra.descuento.id_deductivo}/anular`).send({ motivo: 'NO CORRESPONDE' }).expect(bien);
    const quieta = (await editar(o.id, { detalles: [{ id_producto: producto, cantidad: 1, precio: 50 }] }).expect(bien)).body;
    expect(quieta.descuento).toMatchObject({ estado: 'ANULADO', motivo_anulacion: 'NO CORRESPONDE' });
    await editar(o.id, { porcentaje_deducible: 30 }).expect(bien);

    await anularOrden(o.id).expect(bien);
    expect((await deLaOrden(o.id)).map((x) => x.estado)).toEqual(['ANULADO', 'ANULADO', 'ANULADO']);
    expect(await costo()).toBeCloseTo(antes, 2);
  });

  it('con el descuento en una valorización la orden no se rehace, no se anula ni se elimina', async () => {
    const { body: o } = await ordenar().expect(bien);
    const [d] = await deLaOrden(o.id);
    const v = await uno(
      `insert into valorizacion (id_contrato, tipo, numero, estado, vigente, fecha_corte, origen_monto) values ($1, 'VALORIZACION', 1, 'BORRADOR', true, now(), 'PLAN') returning id`,
      [contratoA],
    );
    await db.query('insert into valorizacion_deductivo (id_valorizacion, id_deductivo, monto) values ($1, $2, 118)', [v, d.id]);
    const intentos = [await editar(o.id, { porcentaje_deducible: 50 }), await anularOrden(o.id), await api().delete(`/documentos/origen/${o.id}`)];
    expect(intentos.map((x) => [x.status, x.body.codigo])).toEqual(Array(3).fill([409, 'DEDUCTIVO_APLICADO']));
    await editar(o.id, { comentarios: 'EL TEXTO SI' }).expect(bien);
    expect((await api().get(`/documentos/origen/${o.id}`).expect(200)).body.descuento).toMatchObject({ aplicado: true, monto: '118.00' });
    await db.query('delete from valorizacion where id = $1', [v]);
    await api().delete(`/documentos/origen/${o.id}`).expect(200);
    expect((await db.query('select estado, id_orden_gasto from deductivo_proveedor where id = $1', [d.id])).rows).toEqual([{ estado: 'ANULADO', id_orden_gasto: null }]);
  });

  it('qué órdenes no se pueden descontar, y el paquete del requerimiento no se cambia', async () => {
    expect((await ordenar({ id_anexo: contratista }).expect(409)).body.codigo).toBe('CONTRATISTA_ES_PROVEEDOR');
    expect((await ordenar({ id_ppto_paquete: pqPintura }).expect(409)).body.codigo).toBe('PAQUETE_SIN_CONTRATISTA');
    expect((await ordenar({ id_ppto_paquete: null }).expect(409)).body.codigo).toBe('PAQUETE_SIN_CONTRATISTA');
    expect((await ordenar({ id_ppto_paquete: pqDeB }).expect(400)).body.codigo).toBe('PAQUETE_INVALIDO');
    await ordenar({ porcentaje_deducible: 101 }).expect(400);

    // Sin paquete, la categoría es la elegida; y a una orden ya hecha tampoco se le pone al contratista de proveedor.
    const libre = (await ordenar({ id_ppto_paquete: null, porcentaje_deducible: null, id_categoria: categoria }).expect(bien)).body;
    expect(libre).toMatchObject({ id_ppto_paquete: null, id_categoria: categoria, descuento: null });
    await editar(libre.id, { id_ppto_paquete: pqVidrios, porcentaje_deducible: 10 }).expect(bien);
    expect((await editar(libre.id, { id_anexo: contratista }).expect(409)).body.codigo).toBe('CONTRATISTA_ES_PROVEEDOR');
    await anularOrden(libre.id).expect(bien);

    const fur = await uno(`insert into requerimiento (id_centro_costo, id_solicitante, justificacion, numero, fecha, estado, id_ppto_paquete) values ($1, $2, 'E2E', 'F-E2E-DC', now(), 'APROBADO', $3) returning id`, [
      obraA, solicitante, pqVidrios,
    ]);
    const linea = await uno('insert into requerimiento_detalle (id_requerimiento, id_producto, cantidad, cantidad_aprobada) values ($1, $2, 5, 5) returning id', [fur, producto]);
    const desdeFur = (extra: Record<string, unknown>) =>
      ordenar({ id_requerimiento: fur, id_ppto_paquete: undefined, detalles: [{ id_producto: producto, cantidad: 1, precio: 50, id_requerimiento_detalle: linea }], ...extra });
    expect((await desdeFur({ id_ppto_paquete: pqPintura }).expect(400)).body.codigo).toBe('PAQUETE_INVALIDO');
    const suya = (await desdeFur({}).expect(bien)).body;
    expect(suya).toMatchObject({ id_ppto_paquete: pqVidrios, descuento: { monto: '68.00' } });
    expect((await editar(suya.id, { id_ppto_paquete: null }).expect(400)).body.codigo).toBe('PAQUETE_INVALIDO');
    await anularOrden(suya.id).expect(bien);
    await db.query('delete from "ordenCompraDetalle" where id_orden_compra = $1', [suya.id]);
    await db.query('delete from requerimiento_detalle where id = $1', [linea]);
  });

  it('RN-16: avisa que el material de una PECOSA ya se le descuenta con la orden', async () => {
    const almacen = await uno('select id from almacen order by id limit 1');
    const salida = await uno(
      `insert into almacen_documento (numero, fecha, id_almacen, naturaleza, motivo, id_centro_costo, id_entregado_a) values ('SAL-E2E-DC', '2026-11-12', $1, 'SALIDA', 'CONSUMO', $2, $3) returning id`,
      [almacen, obraA, contratista],
    );
    await db.query('insert into almacen_documento_detalle (id_documento, id_producto, cantidad, costo_unitario) values ($1, $2, 1, 50)', [salida, producto]);
    const aviso = async () => (await api().get(`/valorizaciones/contratos/${contratoA}/materiales`).expect(200)).body[0].ya_descontado_en;
    expect(await aviso()).toBeNull();
    const { body: o } = await ordenar().expect(bien);
    expect(await aviso()).toBe(o.numero_oc);
    expect((await api().get(`/valorizaciones/contratos/${contratoA}/resumen`).expect(200)).body.pecosas_pendientes).toMatchObject([{ ya_descontado_en: o.numero_oc }]);
    await anularOrden(o.id).expect(bien);
    expect(await aviso()).toBeNull();
  });

  it('una orden a mano de un paquete de pago simple sigue la regla del viernes; la adjudicada no', async () => {
    const { body: o } = await ordenar({ porcentaje_deducible: null }).expect(bien);
    await db.query('update ppto_paquete set pago_simple = true where id = $1', [pqVidrios]);
    const simple = async (id: number) => (await api().get(`/administracion/documentos-origen/${id}`).expect(200)).body.pago_simple;
    expect([await simple(o.id), await simple(ordenA)]).toEqual([false, true]);
    await db.query('update ppto_paquete set pago_simple = false where id = $1', [pqVidrios]);
    await anularOrden(o.id).expect(bien);
  });

  it('una orden en dólares se descuenta en soles al cambio del día', async () => {
    await db.query(`insert into tipo_cambio_diario (fecha, moneda_id, compra, venta) values ('2026-01-01', 'E2X', 3.9, 4) on conflict do nothing`);
    const { body: o } = await ordenar({ moneda_id: 'E2X', moneda_simbolo: 'X', porcentaje_deducible: 50 }).expect(bien);
    const [d] = await deLaOrden(o.id);
    expect([Number(d.monto), Number(d.monto_base)]).toEqual([236, 200]);
    await anularOrden(o.id).expect(bien);
  });
});
