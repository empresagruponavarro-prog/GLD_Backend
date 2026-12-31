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
 * Caja chica del MODELO NUEVO de punta a punta: al entregar el dinero nace el documento de apertura (con la fecha de la entrega); se
 * puede gastar más de lo entregado; la rendición no genera documentos por lo gastado, solo uno por el exceso; el sobrante lo deposita el
 * trabajador; y la caja cierra cuando todo cuadra. Crea y borra sus propios datos (rol E2E-CAJA-N, usuario E2E-AUXN).
 */
describe('Caja chica, modelo nuevo (e2e)', () => {
  let app: INestApplication<App>;
  let db: pg.Client;
  let jwt: JwtService;
  const modoAnterior = process.env['PERMISOS_MODO'];
  let rolId = 0;
  let idTrabajador = 0;
  let idJefe = 0;
  let idObra = 0;

  const admin = () => apiConSesion(app);
  const auxiliar = () => {
    const auth = `Bearer ${jwt.sign({ sub: 'E2E-AUXN', usuario: 'e2e-auxn', rol: 'E2E-CAJA-N' })}`;
    const server = app.getHttpServer();
    return { get: (u: string) => request(server).get(u).set('Authorization', auth), post: (u: string) => request(server).post(u).set('Authorization', auth) };
  };
  const gasto = (idFondo: number, monto: number, extra: Record<string, unknown> = {}) => ({
    id_fondo: idFondo, fecha: '2026-12-20', monto, descripcion: 'GASTO E2E NUEVO', id_centro_costo: idObra,
    tipo_comprobante: 'SIN_COMPROBANTE', medio_pago: 'EFECTIVO', ...extra,
  });
  const pagar = (numero: string, idDoc: number, monto: string | number) =>
    db.query(
      `insert into pago (numero, id_documento_origen, concepto, fecha_pago, monto, moneda_cuenta, monto_cuenta, medio_pago, id_cuenta, estado)
       values ($1, $2, 'PROVEEDOR', current_date, $3, 'PEN', $3, 'EFECTIVO', (select id from cuenta_tesoreria order by id limit 1), 'REGISTRADO')`,
      [numero, idDoc, monto],
    );
  const leerFondo = async (id: number) => ((await admin().get('/caja-chica/fondos').expect(200)).body as { id: number }[]).find((f) => f.id === id) ?? {};
  const idDocApertura = async (idFondo: number): Promise<number> => (await db.query('select id_documento_apertura as id from caja_fondo where id = $1', [idFondo])).rows[0].id;

  /** Constituye la caja, registra los gastos y deja la rendición enviada y revisada, lista para aprobar. */
  async function rendirHasta(monto: number, gastos: number[]) {
    const f = await admin().post('/caja-chica/fondos').send({ id_trabajador: idTrabajador, monto, fecha: '2026-12-14', empresa: 'RAD 415' }).expect(201);
    const idFondo: number = f.body.id;
    const ids: number[] = [];
    for (const m of gastos) ids.push((await auxiliar().post('/caja-chica/gastos').send(gasto(idFondo, m)).expect(201)).body.id);
    const r = await auxiliar().post('/caja-chica/rendiciones').send({ id_fondo: idFondo, desde: '2026-12-01', hasta: '2026-12-31', motivo: 'prueba modelo nuevo', id_solicitado_por: idJefe }).expect(201);
    for (const g of ids) await admin().post(`/caja-chica/gastos/${g}/sin-evidencia`).send({ nota: 'SIN EVIDENCIA E2E' }).expect(200);
    await auxiliar().post(`/caja-chica/rendiciones/${r.body.id}/enviar`).expect(200);
    await admin().post(`/caja-chica/rendiciones/${r.body.id}/revisar`).expect(200);
    return { idFondo, idRend: r.body.id as number, fondo: f.body };
  }

  async function limpiar() {
    const docs = (await db.query('select id from "documentosOrigen" where id_anexo = $1', [idTrabajador])).rows.map((d) => d.id);
    if (docs.length) await db.query('delete from pago where id_documento_origen = any($1::int[])', [docs]);
    const fondos = '(select id from caja_fondo where id_trabajador = $1)';
    await db.query(`delete from caja_gasto where id_fondo in ${fondos}`, [idTrabajador]);
    await db.query(`delete from caja_rendicion where id_fondo in ${fondos}`, [idTrabajador]);
    await db.query('delete from caja_fondo where id_trabajador = $1', [idTrabajador]);
    await db.query('delete from "documentosOrigen" where id_anexo = $1', [idTrabajador]);
  }

  beforeAll(async () => {
    process.env['PERMISOS_MODO'] = 'estricto';
    db = new pg.Client({ connectionString: process.env['DATABASE_URL'] });
    await db.connect();
    await crearUsuarioE2E(db);
    await db.query(`delete from trabajador where id_anexo in (select id from anexos where "Anexo" in ('TRABAJADOR E2E CAJA N', 'JEFE E2E CAJA N'))`);
    await db.query(`delete from anexos where "Anexo" in ('TRABAJADOR E2E CAJA N', 'JEFE E2E CAJA N')`);
    idTrabajador = (await db.query(`insert into anexos ("tipoAnexo", "Anexo", estado) values ('Trabajador', 'TRABAJADOR E2E CAJA N', true) returning id`)).rows[0].id;
    await db.query('insert into trabajador (id_anexo) values ($1)', [idTrabajador]);
    idJefe = (await db.query(`insert into anexos ("tipoAnexo", "Anexo", estado) values ('Trabajador', 'JEFE E2E CAJA N', true) returning id`)).rows[0].id;
    idObra = (await db.query('select id from "CentroCostos" where id_empresa is not null order by id limit 1')).rows[0].id;
    rolId = (await db.query(`insert into rol (nombre, descripcion, es_sistema) values ('E2E-CAJA-N', 'rol de prueba e2e caja chica modelo nuevo', false) returning id`)).rows[0].id;
    await db.query(
      `insert into rol_permiso (rol_id, modulo_id, ver, crear, editar, eliminar, aprobar, anular)
       select $1, m.id, true, true, false, false, false, false from modulo m where m.clave = 'caja-chica'`,
      [rolId],
    );
    await db.query(`insert into usuarios ("IdUsuario", "Nombres", "Usuario", "Clave", "Rol", activo) values ('E2E-AUXN', 'Auxiliar e2e nuevo', 'e2e-auxn', null, 'E2E-CAJA-N', true)`);
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    jwt = moduleRef.get(JwtService);
  });

  afterAll(async () => {
    await limpiar();
    await db.query(`delete from usuarios where "IdUsuario" = 'E2E-AUXN'`);
    await db.query('delete from trabajador where id_anexo = $1', [idTrabajador]);
    await db.query('delete from anexos where id in ($1, $2)', [idTrabajador, idJefe]);
    if (rolId) await db.query('delete from rol where id = $1', [rolId]);
    await borrarUsuarioE2E(db);
    await db.end();
    await app.close();
    if (modoAnterior === undefined) delete process.env['PERMISOS_MODO'];
    else process.env['PERMISOS_MODO'] = modoAnterior;
  });

  it('se pasa de lo entregado: apertura con la fecha de la entrega, exceso como documento aparte y cierre cuando Tesorería lo devuelve', async () => {
    const { idFondo, idRend, fondo } = await rendirHasta(2000, [1500, 1200]);
    // La apertura nace al constituir, por el monto y con la fecha de la entrega.
    expect(fondo).toMatchObject({ modelo: 'NUEVO', apertura: { pagada: false } });
    expect(fondo.apertura.numero).toMatch(/^CCH-/);
    const apertura = (await db.query(`select clase_documento, total, fecha_emision::date::text as fecha, id_anexo from "documentosOrigen" where id = $1`, [await idDocApertura(idFondo)])).rows[0];
    expect(apertura).toMatchObject({ clase_documento: 'CAJA_CHICA', fecha: '2026-12-14', id_anexo: idTrabajador });
    expect(Number(apertura.total)).toBe(2000);
    // El monto no se ajusta a mano: el exceso se rinde.
    await admin().post(`/caja-chica/fondos/${idFondo}/ajustar`).send({ monto: 2500, motivo: 'PRUEBA' }).expect(409);

    // Pasarse del saldo no pide nota: el exceso queda a favor del trabajador.
    const f = await leerFondo(idFondo);
    expect(f).toMatchObject({ gastado_sin_reponer: '2700.00', saldo: '-700.00', exceso: '700.00', sobrante: '0.00' });

    // No se aprueba mientras Tesorería no pague la apertura.
    const sin = await admin().post(`/caja-chica/rendiciones/${idRend}/aprobar`).expect(409);
    expect(sin.body.message).toMatch(/apertura/);
    await pagar('CP-E2E-N1', await idDocApertura(idFondo), 2000);

    const ok = await admin().post(`/caja-chica/rendiciones/${idRend}/aprobar`).expect(200);
    expect(ok.body.estado).toBe('APROBADA');
    expect(ok.body.documentos).toHaveLength(1);
    expect(ok.body.documentos[0]).toMatchObject({ numero_documento: `${fondo.apertura.numero}-A`, monto: '700.00' });
    // No se cierra con el exceso sin devolver.
    expect((await admin().post(`/caja-chica/fondos/${idFondo}/cerrar`).expect(409)).body.message).toMatch(/sin terminar|exceso/);

    await pagar('CP-E2E-N2', ok.body.documentos[0].id_documento, 700);
    await leerFondo(idFondo); // al leer, se sincronizan los pagos de Tesorería
    expect((await admin().get(`/caja-chica/rendiciones/${idRend}`).expect(200)).body.estado).toBe('PAGADA');
    // Los gastos NO quedan «repuestos»: la caja no se repone, se cierra.
    expect(Number((await db.query('select count(*)::int as n from caja_gasto where id_fondo = $1 and repuesto', [idFondo])).rows[0].n)).toBe(0);
    await admin().post(`/caja-chica/fondos/${idFondo}/cerrar`).expect(200);
    expect((await leerFondo(idFondo)).estado).toBe('CERRADO');
  });

  it('sobra dinero: la rendición queda sin pago pendiente y el trabajador deposita el sobrante para poder cerrar', async () => {
    const { idFondo, idRend } = await rendirHasta(1000, [800]);
    await pagar('CP-E2E-N3', await idDocApertura(idFondo), 1000);
    const ok = await admin().post(`/caja-chica/rendiciones/${idRend}/aprobar`).expect(200);
    // Sin exceso no nace ningún documento: la apertura ya cubrió el dinero entregado.
    expect(ok.body).toMatchObject({ estado: 'PAGADA', documentos: [] });
    expect((await leerFondo(idFondo))).toMatchObject({ sobrante: '200.00', exceso: '0.00', saldo: '200.00' });

    expect((await admin().post(`/caja-chica/fondos/${idFondo}/cerrar`).expect(409)).body.message).toMatch(/depósito/);
    // El depósito lo registra el trabajador, por el monto exacto, con su número de operación.
    expect((await auxiliar().post(`/caja-chica/fondos/${idFondo}/deposito`).send({ monto: 150, fecha: '2026-12-28', nro_operacion: '00458211' }).expect(409)).body.message).toMatch(/igual al sobrante/);
    await auxiliar().post(`/caja-chica/fondos/${idFondo}/deposito`).send({ monto: 200, fecha: '2099-01-01', nro_operacion: '00458211' }).expect(409);
    const dep = await auxiliar().post(`/caja-chica/fondos/${idFondo}/deposito`).send({ monto: 200, fecha: '2026-12-28', nro_operacion: '00458211' }).expect(200);
    expect(dep.body).toMatchObject({ sobrante: '0.00', devolucion: { monto: '200.00', nro_operacion: '00458211' } });
    await auxiliar().post(`/caja-chica/fondos/${idFondo}/deposito`).send({ monto: 200, fecha: '2026-12-28', nro_operacion: '1' }).expect(409);
    // Con el sobrante depositado ya no se agregan gastos.
    await auxiliar().post('/caja-chica/gastos').send(gasto(idFondo, 10)).expect(409);
    await admin().post(`/caja-chica/fondos/${idFondo}/cerrar`).expect(200);
  });

  it('caja justa: nada que devolver ni que depositar, y el depósito se rechaza', async () => {
    const { idFondo, idRend } = await rendirHasta(500, [500]);
    await pagar('CP-E2E-N4', await idDocApertura(idFondo), 500);
    expect((await admin().post(`/caja-chica/rendiciones/${idRend}/aprobar`).expect(200)).body).toMatchObject({ estado: 'PAGADA', documentos: [] });
    expect((await auxiliar().post(`/caja-chica/fondos/${idFondo}/deposito`).send({ monto: 10, fecha: '2026-12-28', nro_operacion: '9' }).expect(409)).body.message).toMatch(/no tiene sobrante/);
    await admin().post(`/caja-chica/fondos/${idFondo}/cerrar`).expect(200);
  });
});
