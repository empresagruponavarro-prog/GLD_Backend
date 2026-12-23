import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import 'dotenv/config';
import pg from 'pg';
import { App } from 'supertest/types';
import { apiConSesion, borrarUsuarioE2E, crearUsuarioE2E } from './helpers/sesion.js';
import { AppModule } from './../src/app.module.js';

/**
 * Fechas y tipo de obra del centro de costos (plan 19, AJ-1). Crea datos `E2E-CFT-*` y los elimina al final.
 */
describe('Fechas y tipo de obra del centro de costos (e2e)', () => {
  let app: INestApplication<App>;
  let db: pg.Client;
  const api = () => apiConSesion(app);
  const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Lima' });
  let idTipoObra = 0;
  let idCc = 0;

  const limpiar = async () => {
    const ids = `(select id from "CentroCostos" where centro_costo like 'E2E-CFT-%')`;
    await db.query(`delete from obra_evento where id_centro_costo in ${ids}`);
    await db.query(`delete from obra_datos_generales where id_centro_costo in ${ids}`);
    await db.query(`delete from "CentroCostos" where centro_costo like 'E2E-CFT-%'`);
    await db.query(`delete from tipo_obra where nombre like 'E2E-CFT-%'`);
  };

  beforeAll(async () => {
    db = new pg.Client({ connectionString: process.env['DATABASE_URL'] });
    await db.connect();
    await limpiar();
    await crearUsuarioE2E(db);
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    idTipoObra = (await db.query(`select id from tipo_obra where nombre = 'OBRA'`)).rows[0].id;
  });

  afterAll(async () => {
    if (db) {
      await limpiar();
      await borrarUsuarioE2E(db);
      await db.end();
    }
    await app?.close();
  });

  const nuevoCc = (extra: Record<string, unknown> = {}) =>
    api().post('/centros-costos').send({ CentroCosto: 'E2E-CFT-A', CodCliente: 'E2E-CFT', periodo: Number(hoy.slice(0, 4)), id_tipo_obra: idTipoObra, ...extra });

  it('se crea sin inicio de obra, con la fecha de creación de hoy', async () => {
    const res = await nuevoCc().expect(201);
    idCc = res.body.id;
    expect(res.body.FechaCreacion).toBe(hoy);
    expect(res.body.FechaIncio ?? null).toBeNull();
    const detalle = await api().get(`/centros-costos/${idCc}`).expect(200);
    expect(detalle.body).toMatchObject({ TipoObra: 'OBRA', id_tipo_obra: idTipoObra, FechaCreacion: hoy });
  });

  it('la ubicación (Lima o provincia) es opcional, se guarda, se corrige y solo admite esos dos valores', async () => {
    expect((await api().get(`/centros-costos/${idCc}`).expect(200)).body.ubicacion ?? null).toBeNull();
    await api().patch(`/centros-costos/${idCc}`).send({ ubicacion: 'PROVINCIA' }).expect(200);
    expect((await api().get(`/centros-costos/${idCc}`).expect(200)).body.ubicacion).toBe('PROVINCIA');
    await api().patch(`/centros-costos/${idCc}`).send({ ubicacion: 'EXTRANJERO' }).expect(400);
    await api().patch(`/centros-costos/${idCc}`).send({ ubicacion: null }).expect(200);
    expect((await api().get(`/centros-costos/${idCc}`).expect(200)).body.ubicacion ?? null).toBeNull();
  });

  it('el tipo de obra es obligatorio y debe estar activo', async () => {
    await nuevoCc({ CentroCosto: 'E2E-CFT-B', id_tipo_obra: undefined }).expect(400);
    const inactivo = await api().post('/proyectos/catalogos/tipos-obra').send({ nombre: 'E2E-CFT-INACTIVO' }).expect(201);
    await api().patch(`/proyectos/catalogos/tipos-obra/${inactivo.body.id}`).send({ activo: false }).expect(200);
    await nuevoCc({ CentroCosto: 'E2E-CFT-B', id_tipo_obra: inactivo.body.id }).expect(400);
    await api().delete(`/proyectos/catalogos/tipos-obra/${inactivo.body.id}`).expect(200);
  });

  it('un tipo de obra en uso no se elimina y la lista filtra por él', async () => {
    await api().delete(`/proyectos/catalogos/tipos-obra/${idTipoObra}`).expect(409);
    const lista = await api().get(`/centros-costos?id_tipo_obra=${idTipoObra}&centroCosto=E2E-CFT`).expect(200);
    expect(lista.body.data.map((c: { id: number }) => c.id)).toEqual([idCc]);
  });

  it('no pasa a «En ejecución» sin fecha de inicio de obra, y el cambio de fecha queda en el historial', async () => {
    await db.query(`insert into obra_datos_generales (id_centro_costo, estado_obra) values ($1, 'PROXIMO')`, [idCc]);
    const rechazo = await api().post(`/operaciones/obra/${idCc}/estado`).send({ estado: 'EN_EJECUCION' }).expect(409);
    expect(rechazo.body.codigo).toBe('SIN_INICIO_OBRA');

    await api().patch(`/centros-costos/${idCc}`).send({ FechaIncio: hoy }).expect(200);
    const eventos = await db.query(`select tipo, valor_antes, valor_despues from obra_evento where id_centro_costo = $1 and tipo = 'PLAZO'`, [idCc]);
    expect(eventos.rows).toHaveLength(1);
    expect(eventos.rows[0].valor_despues).toContain(hoy);

    await api().post(`/operaciones/obra/${idCc}/estado`).send({ estado: 'EN_EJECUCION' }).expect((r) => expect([200, 201]).toContain(r.status));
  });
});
