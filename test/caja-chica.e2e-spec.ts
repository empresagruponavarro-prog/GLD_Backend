import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import 'dotenv/config';
import pg from 'pg';
import request from 'supertest';
import { App } from 'supertest/types';
import { apiConSesion, borrarUsuarioE2E, crearUsuarioE2E } from './helpers/sesion.js';
import { AppModule } from './../src/app.module.js';

/**
 * Caja chica de punta a punta contra la BD de DATABASE_URL y con la API en modo ESTRICTO: constituir el fondo a cargo de un
 * trabajador, registrar gastos (con las reglas de comprobante repetido y saldo), armar la rendición, observarla, aprobarla (nace el
 * documento CCH), simular el pago de Tesorería, ajustar el monto y cerrar. Crea su propio rol (E2E-CAJA), usuario auxiliar
 * (E2E-AUX), trabajador y datos, y los elimina al final.
 */
describe('Caja chica (e2e)', () => {
  let app: INestApplication<App>;
  let db: pg.Client;
  let jwt: JwtService;
  const modoAnterior = process.env['PERMISOS_MODO'];
  let rolId = 0;
  let idTrabajador = 0;
  let idObra = 0;
  let idFondo = 0;
  let idRend = 0;
  let idDocumento = 0;

  const admin = () => apiConSesion(app);
  const auxiliar = () => {
    const auth = `Bearer ${jwt.sign({ sub: 'E2E-AUX', usuario: 'e2e-aux', rol: 'E2E-CAJA' })}`;
    const server = app.getHttpServer();
    return {
      get: (url: string) => request(server).get(url).set('Authorization', auth),
      post: (url: string) => request(server).post(url).set('Authorization', auth),
    };
  };

  const gasto = (extra: Record<string, unknown> = {}) => ({
    id_fondo: idFondo, fecha: '2026-11-24', monto: 100, descripcion: 'MOVILIDAD E2E', destino: 'TALLER', ...extra,
  });
  const gastoCajaChicaDeLaObra = async () =>
    Number((await admin().get(`/centros-costos/${idObra}/resumen-financiero`).expect(200)).body.gastosCajaChica);

  /** Borra todo lo que esta prueba pueda haber dejado. */
  async function limpiar() {
    const docs = await db.query(`select id_documento_origen as id from caja_rendicion where id_documento_origen is not null and id_fondo in (select id from caja_fondo where id_trabajador = $1)`, [idTrabajador]);
    for (const d of docs.rows) {
      await db.query('delete from pago where id_documento_origen = $1', [d.id]);
      await db.query('delete from "documentosOrigen" where id = $1', [d.id]);
    }
    const fondos = `(select id from caja_fondo where id_trabajador = $1)`;
    await db.query(`delete from caja_gasto where id_fondo in ${fondos}`, [idTrabajador]);
    await db.query(`delete from caja_rendicion where id_fondo in ${fondos}`, [idTrabajador]);
    await db.query(`delete from caja_fondo_ajuste where id_fondo in ${fondos}`, [idTrabajador]);
    await db.query('delete from caja_fondo where id_trabajador = $1', [idTrabajador]);
  }

  beforeAll(async () => {
    process.env['PERMISOS_MODO'] = 'estricto';
    db = new pg.Client({ connectionString: process.env['DATABASE_URL'] });
    await db.connect();
    await crearUsuarioE2E(db);
    await db.query(`delete from trabajador where id_anexo in (select id from anexos where "Anexo" = 'TRABAJADOR E2E CAJA')`);
    await db.query(`delete from anexos where "Anexo" = 'TRABAJADOR E2E CAJA'`);
    idTrabajador = (await db.query(`insert into anexos ("tipoAnexo", "Anexo", estado) values ('Trabajador', 'TRABAJADOR E2E CAJA', true) returning id`)).rows[0].id;
    await db.query('insert into trabajador (id_anexo) values ($1)', [idTrabajador]);
    idObra = (await db.query('select id from "CentroCostos" order by id limit 1')).rows[0].id;
    rolId = (await db.query(`insert into rol (nombre, descripcion, es_sistema) values ('E2E-CAJA', 'rol de prueba e2e caja chica', false) returning id`)).rows[0].id;
    await db.query(
      `insert into rol_permiso (rol_id, modulo_id, ver, crear, editar, eliminar, aprobar, anular)
       select $1, m.id, true, true, false, false, false, false from modulo m where m.clave = 'caja-chica'`,
      [rolId],
    );
    await db.query(`insert into usuarios ("IdUsuario", "Nombres", "Usuario", "Clave", "Rol", activo) values ('E2E-AUX', 'Auxiliar e2e', 'e2e-aux', null, 'E2E-CAJA', true)`);

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    jwt = moduleRef.get(JwtService);
  });

  afterAll(async () => {
    await limpiar();
    await db.query(`delete from usuarios where "IdUsuario" = 'E2E-AUX'`);
    await db.query('delete from trabajador where id_anexo = $1', [idTrabajador]);
    await db.query('delete from anexos where id = $1', [idTrabajador]);
    if (rolId) await db.query('delete from rol where id = $1', [rolId]);
    await borrarUsuarioE2E(db);
    await db.end();
    await app.close();
    if (modoAnterior === undefined) delete process.env['PERMISOS_MODO'];
    else process.env['PERMISOS_MODO'] = modoAnterior;
  });

  it('el responsable se elige entre los trabajadores y las empresas salen para el fondo', async () => {
    const r = await auxiliar().get('/caja-chica/fondos/responsables').expect(200);
    expect(r.body.some((x: { id: number; nombre: string }) => x.id === idTrabajador && x.nombre === 'TRABAJADOR E2E CAJA')).toBe(true);
    await auxiliar().get('/caja-chica/fondos/empresas').expect(200);
  });

  it('el auxiliar no puede constituir un fondo (no tiene «aprobar»)', async () => {
    await auxiliar().post('/caja-chica/fondos').send({ id_trabajador: idTrabajador, monto: 1000, fecha: '2026-11-10' }).expect(403);
  });

  it('Administración constituye el fondo y no se admite un segundo abierto para el mismo trabajador', async () => {
    const r = await admin().post('/caja-chica/fondos').send({ id_trabajador: idTrabajador, monto: 1000, fecha: '2026-11-10', empresa: 'RAD 415' }).expect(201);
    idFondo = r.body.id;
    expect(r.body).toMatchObject({ monto_entregado: '1000.00', saldo: '1000.00', estado: 'ABIERTO', responsable: 'TRABAJADOR E2E CAJA' });
    await admin().post('/caja-chica/fondos').send({ id_trabajador: idTrabajador, monto: 500, fecha: '2026-11-11' }).expect(409);
    await admin().post('/caja-chica/fondos').send({ id_trabajador: 99999999, monto: 500, fecha: '2026-11-11' }).expect(400);
  });

  it('el auxiliar registra gastos: con y sin comprobante, con adjunto, y el saldo baja', async () => {
    const a = await auxiliar()
      .post('/caja-chica/gastos')
      .send(gasto({ monto: 120, comprobante: 'f001-123', id_centro_costo: idObra, destino: undefined, adjunto_nombre: 'boleta.pdf' }))
      .expect(201);
    expect(a.body).toMatchObject({ monto: '120.00', comprobante: 'F001-123', sin_comprobante: false, situacion: 'SIN_RENDIR', adjunto_nombre: 'boleta.pdf', id_centro_costo: idObra });
    const b = await auxiliar().post('/caja-chica/gastos').send(gasto({ monto: 30, fecha: '2026-11-25', descripcion: 'PEAJES' })).expect(201);
    expect(b.body).toMatchObject({ sin_comprobante: true });
    const f = (await admin().get('/caja-chica/fondos').expect(200)).body.find((x: { id: number }) => x.id === idFondo);
    expect(f).toMatchObject({ gastado_sin_reponer: '150.00', saldo: '850.00' });
  });

  it('rechaza un comprobante repetido y un gasto mayor al saldo sin nota', async () => {
    await auxiliar().post('/caja-chica/gastos').send(gasto({ comprobante: 'F001-123' })).expect(409);
    const m = await auxiliar().post('/caja-chica/gastos').send(gasto({ monto: 5000 })).expect(409);
    expect(m.body.message).toMatch(/supera el saldo/);
    await auxiliar().post('/caja-chica/gastos').send(gasto({ monto: 5000, nota: 'AUTORIZADO POR GERENCIA' })).expect(201);
  });

  it('un gasto sin rendir se puede borrar', async () => {
    const lista = (await auxiliar().get(`/caja-chica/gastos?id_fondo=${idFondo}`).expect(200)).body;
    const grande = lista.find((g: { monto: string }) => g.monto === '5000.00');
    await admin().delete(`/caja-chica/gastos/${grande.id}`).expect(200);
  });

  it('arma la rendición y los gastos quedan dentro de ella', async () => {
    await auxiliar().post('/caja-chica/rendiciones').send({ id_fondo: idFondo, desde: '2026-12-01', hasta: '2026-12-02' }).expect(409);
    const r = await auxiliar().post('/caja-chica/rendiciones').send({ id_fondo: idFondo, desde: '2026-11-24', hasta: '2026-11-27' }).expect(201);
    idRend = r.body.id;
    expect(r.body).toMatchObject({ estado: 'BORRADOR', total: '150.00', cantidad_gastos: 2, numero_documento: null, estado_pago: null });
    const det = (await auxiliar().get(`/caja-chica/rendiciones/${idRend}`).expect(200)).body;
    expect(det.gastos).toHaveLength(2);
    expect(det.gastos[0].situacion).toBe('EN_RENDICION');
  });

  it('no se puede ajustar el monto con una rendición sin aprobar', async () => {
    const r = await admin().post(`/caja-chica/fondos/${idFondo}/ajustar`).send({ monto: 1500, motivo: 'PRUEBA' }).expect(409);
    expect(r.body.message).toMatch(/sin aprobar/);
  });

  it('el auxiliar la envía; no puede aprobarla', async () => {
    await auxiliar().post(`/caja-chica/rendiciones/${idRend}/enviar`).expect(200);
    await auxiliar().post(`/caja-chica/rendiciones/${idRend}/aprobar`).expect(403);
  });

  it('Administración la observa, el auxiliar la reenvía y Administración la aprueba: nace el documento CCH', async () => {
    await admin().post(`/caja-chica/rendiciones/${idRend}/observar`).send({ comentario: 'Falta la boleta de peajes' }).expect(200);
    const o = (await auxiliar().get(`/caja-chica/rendiciones/${idRend}`).expect(200)).body;
    expect(o).toMatchObject({ estado: 'OBSERVADA', comentario: 'Falta la boleta de peajes' });
    await auxiliar().post(`/caja-chica/rendiciones/${idRend}/enviar`).expect(200);

    // Mientras no se aprueba, la obra no suma ese gasto de caja chica.
    const antes = await gastoCajaChicaDeLaObra();
    const ok = await admin().post(`/caja-chica/rendiciones/${idRend}/aprobar`).expect(200);
    expect(ok.body).toMatchObject({ estado: 'APROBADA', aprobado_por: 'e2e-admin', estado_pago: 'SIN_PROGRAMAR' });
    expect(ok.body.numero_documento).toMatch(/^CCH-/);

    const doc = (await db.query(`select id, clase_documento, total, id_anexo, estado from "documentosOrigen" where numero_documento = $1`, [ok.body.numero_documento])).rows[0];
    idDocumento = doc.id;
    expect(doc).toMatchObject({ clase_documento: 'CAJA_CHICA', id_anexo: idTrabajador, estado: 'REGISTRADO' });
    expect(Number(doc.total)).toBe(150);

    // Ya aprobado, el gasto de la obra (S/ 120) entra al panel del centro de costos.
    expect((await gastoCajaChicaDeLaObra()) - antes).toBe(120);
  });

  it('no existe pagar desde caja chica: el pago es de Tesorería', async () => {
    await admin().post(`/caja-chica/rendiciones/${idRend}/pagar`).expect(404);
    await admin().post(`/caja-chica/rendiciones/${idRend}/enviar`).expect(409);
  });

  it('cuando Tesorería paga el documento CCH, la rendición queda pagada y el fondo recupera su saldo', async () => {
    const antes = (await admin().get('/caja-chica/fondos').expect(200)).body.find((x: { id: number }) => x.id === idFondo);
    expect(antes).toMatchObject({ gastado_sin_reponer: '150.00', saldo: '850.00' });

    await db.query(
      `insert into pago (numero, id_documento_origen, concepto, fecha_pago, monto, moneda_cuenta, monto_cuenta, medio_pago, id_cuenta, estado)
       values ('PG-E2E-CAJA', $1, 'PROVEEDOR', current_date, 150, 'PEN', 150, 'EFECTIVO', (select id from cuenta_tesoreria order by id limit 1), 'REGISTRADO')`,
      [idDocumento],
    );

    const r = (await admin().get(`/caja-chica/rendiciones?id_fondo=${idFondo}`).expect(200)).body.find((x: { id: number }) => x.id === idRend);
    expect(r).toMatchObject({ estado: 'PAGADA', pagado_por: 'Tesorería', estado_pago: 'PAGADO' });
    const f = (await admin().get('/caja-chica/fondos').expect(200)).body.find((x: { id: number }) => x.id === idFondo);
    expect(f).toMatchObject({ gastado_sin_reponer: '0.00', saldo: '1000.00' });
    await admin().post(`/caja-chica/rendiciones/${idRend}/anular`).send({ comentario: 'NO DEBERIA' }).expect(409);
  });

  it('ajusta el monto del fondo con su motivo y queda en el historial', async () => {
    await admin().post(`/caja-chica/fondos/${idFondo}/ajustar`).send({ monto: 1000, motivo: 'IGUAL' }).expect(409);
    const r = await admin().post(`/caja-chica/fondos/${idFondo}/ajustar`).send({ monto: 1500, motivo: 'LOS GASTOS DEL MES SUPERAN EL FONDO' }).expect(200);
    expect(r.body).toMatchObject({ monto_entregado: '1500.00', saldo: '1500.00' });
    expect(r.body.ajustes[0]).toMatchObject({ monto_anterior: '1000.00', monto_nuevo: '1500.00', motivo: 'LOS GASTOS DEL MES SUPERAN EL FONDO' });
  });

  it('anular una rendición aprobada anula su documento CCH si Tesorería aún no lo programó', async () => {
    await auxiliar().post('/caja-chica/gastos').send(gasto({ monto: 40, fecha: '2026-11-26', descripcion: 'OTRO GASTO' })).expect(201);
    const r2 = (await auxiliar().post('/caja-chica/rendiciones').send({ id_fondo: idFondo, desde: '2026-11-26', hasta: '2026-11-26' }).expect(201)).body;
    await auxiliar().post(`/caja-chica/rendiciones/${r2.id}/enviar`).expect(200);
    const aprobada = (await admin().post(`/caja-chica/rendiciones/${r2.id}/aprobar`).expect(200)).body;
    await admin().post(`/caja-chica/rendiciones/${r2.id}/anular`).send({ comentario: 'SE EQUIVOCARON' }).expect(200);
    const doc = (await db.query('select estado from "documentosOrigen" where numero_documento = $1', [aprobada.numero_documento])).rows[0];
    expect(doc.estado).toBe('ANULADO');
    const gastos = (await auxiliar().get(`/caja-chica/gastos?id_fondo=${idFondo}`).expect(200)).body;
    expect(gastos.find((g: { monto: string }) => g.monto === '40.00').situacion).toBe('SIN_RENDIR');
  });

  it('cierra el fondo cuando no queda nada por reponer y ya no admite gastos', async () => {
    const lista = (await auxiliar().get(`/caja-chica/gastos?id_fondo=${idFondo}`).expect(200)).body;
    const suelto = lista.find((g: { monto: string }) => g.monto === '40.00');
    await admin().delete(`/caja-chica/gastos/${suelto.id}`).expect(200);
    await admin().post(`/caja-chica/fondos/${idFondo}/cerrar`).expect(200);
    const r = await auxiliar().post('/caja-chica/gastos').send(gasto({ monto: 10, fecha: '2026-11-26', descripcion: 'OTRO' })).expect(409);
    expect(r.body.message).toMatch(/cerrado/);
  });
});
