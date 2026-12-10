import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import 'dotenv/config';
import pg from 'pg';
import { App } from 'supertest/types';
import { hoyLima, mesDe } from './../src/features/gerencia/shared/fechas.js';
import { apiConSesion, borrarUsuarioE2E, crearUsuarioE2E } from './helpers/sesion.js';
import { AppModule } from './../src/app.module.js';

/**
 * Gerencia · Liquidar (plan 18, F4, RN-15): el requisito `COSTOS` (meses de la obra cerrados), la foto económica que se guarda al liquidar
 * y que ya no cambia, lo posterior a la liquidación y la sección «Resultado económico» del dosier.
 * Escribe en la BD de `DATABASE_URL` y limpia sus datos (CC `E2E-GER-L-*`, el periodo del mes de la prueba).
 */
describe('Gerencia: liquidar con costos y foto económica (e2e)', () => {
  let app: INestApplication<App>;
  let db: pg.Client;
  const api = () => apiConSesion(app);

  // La obra empezó y terminó en el mes anterior al actual: se puede cerrar.
  const [anio, mesNum] = mesDe(hoyLima()).split('-').map(Number);
  const mes = mesNum === 1 ? `${anio - 1}-12` : `${anio}-${String(mesNum - 1).padStart(2, '0')}`;

  let mesInicioOriginal: string | null = null;
  let idConComercial = 0;
  let idSinComercial = 0;

  const limpiar = async () => {
    const ccs = `(select id from "CentroCostos" where centro_costo like 'E2E-GER-L-%')`;
    await db.query(`delete from gerencia_foto_obra where id_centro_costo in ${ccs}`);
    await db.query(`delete from gerencia_comercial where id_centro_costo in ${ccs}`);
    await db.query(`delete from "documentosOrigen" where id_centro_costo in ${ccs}`);
    await db.query(`delete from obra_evento where id_centro_costo in ${ccs}`);
    await db.query(`delete from gerencia_reapertura where id_periodo in (select id from gerencia_periodo where desde = $1::date)`, [`${mes}-01`]);
    await db.query(`delete from gerencia_asignacion where id_periodo in (select id from gerencia_periodo where desde = $1::date)`, [`${mes}-01`]);
    await db.query(`delete from gerencia_periodo where desde = $1::date`, [`${mes}-01`]);
    await db.query(`delete from "ppto_Principal" where id_centro_costo in ${ccs}`);
    await db.query(`delete from "CentroCostos" where centro_costo like 'E2E-GER-L-%'`);
  };

  const obra = async (nombre: string): Promise<number> => {
    const id = (
      await db.query(
        `insert into "CentroCostos" (centro_costo, estado, presupuesto_monto, fecha_inicio, fecha_fin_real) values ($1, 'POR LIQUIDAR', 5000, $2::date, $3::date) returning id`,
        [nombre, `${mes}-01`, `${mes}-20`],
      )
    ).rows[0].id;
    await db.query(`insert into "ppto_Principal" (id_centro_costo, estado_ppto) values ($1, 'APROBADO')`, [id]);
    return id;
  };

  const gasto = async (idCc: number, monto: number) =>
    db.query(`insert into "documentosOrigen" (id_centro_costo, clase_documento, estado, monto, moneda_simbolo, fecha_emision) values ($1, 'OTRO', 'REGISTRADO', $2, 'S/', now())`, [idCc, monto]);

  const requisitos = async (idCc: number) => (await api().get(`/operaciones/obra/${idCc}/liquidacion`).expect(200)).body;

  beforeAll(async () => {
    db = new pg.Client({ connectionString: process.env['DATABASE_URL'] });
    await db.connect();
    await crearUsuarioE2E(db);
    await limpiar();
    mesInicioOriginal = (await db.query(`select valor from gerencia_parametro where clave = 'reparto.mes_inicio'`)).rows[0]?.valor ?? null;
    await db.query(`insert into gerencia_parametro (clave, valor) values ('reparto.mes_inicio', $1) on conflict (clave) do update set valor = excluded.valor`, [mes]);

    idConComercial = await obra('E2E-GER-L-CON-COMERCIAL');
    idSinComercial = await obra('E2E-GER-L-SIN-COMERCIAL');
    await gasto(idConComercial, 200);
    await gasto(idSinComercial, 80);

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
  });

  afterAll(async () => {
    if (db) {
      await limpiar();
      if (mesInicioOriginal === null) await db.query(`delete from gerencia_parametro where clave = 'reparto.mes_inicio'`);
      else await db.query(`update gerencia_parametro set valor = $1 where clave = 'reparto.mes_inicio'`, [mesInicioOriginal]);
      await borrarUsuarioE2E(db);
      await db.end();
    }
    await app?.close();
  });

  it('con el mes de la obra sin cerrar, «Liquidar» no avanza y dice qué mes falta (409)', async () => {
    const l = await requisitos(idConComercial);
    const costos = l.requisitos.find((r: { codigo: string }) => r.codigo === 'COSTOS');
    expect(costos).toMatchObject({ cumplido: false });
    expect(costos.mensaje).toContain(mes);
    expect(l.puede_liquidar).toBe(false);

    const r = await api().post(`/operaciones/obra/${idConComercial}/liquidacion`).expect(409);
    expect(r.body.message).toContain(mes);
    expect((await db.query(`select estado from "CentroCostos" where id = $1`, [idConComercial])).rows[0].estado).toBe('POR LIQUIDAR');
    expect((await db.query(`select count(*)::int as n from gerencia_foto_obra where id_centro_costo = $1`, [idConComercial])).rows[0].n).toBe(0);
  });

  it('cerrado el mes, el requisito se cumple y se puede liquidar', async () => {
    await api().put(`/gerencia/obras/${idConComercial}/comercial`).send({ monto: 1000 }).expect(200);
    await api().post(`/gerencia/periodos/${mes}/cerrar`).expect(201);
    const l = await requisitos(idConComercial);
    expect(l.requisitos.find((r: { codigo: string }) => r.codigo === 'COSTOS')).toMatchObject({ cumplido: true });
    expect(l.puede_liquidar).toBe(true);
  });

  it('al liquidar guarda la foto económica: Comercial, costo y utilidad de ese día', async () => {
    const r = await api().post(`/operaciones/obra/${idConComercial}/liquidacion`).expect(200);
    expect(r.body).toMatchObject({ liquidada: true, estado_cc: 'CERRADO' });

    const { body } = await api().get(`/gerencia/obras/${idConComercial}/foto`).expect(200);
    expect(body.foto).toMatchObject({ id_centro_costo: idConComercial, comercial: 1000, costo_total: 200, utilidad: 800, comercial_pendiente: false, por: 'e2e-admin' });
    expect(body.foto.datos).toBeUndefined(); // el detalle viaja por el cockpit, no por esta ruta
    expect(body.posterior).toEqual({ costo_total: 0, utilidad: 0 });
  });

  it('lo que llega después no cambia la foto: se ve aparte como posterior a la liquidación', async () => {
    await gasto(idConComercial, 50);
    const { body } = await api().get(`/gerencia/obras/${idConComercial}/foto`).expect(200);
    expect(body.foto).toMatchObject({ costo_total: 200, utilidad: 800 });
    expect(body.posterior).toEqual({ costo_total: 50, utilidad: -50 });
  });

  it('el cockpit de una obra liquidada muestra la foto congelada y no admite comentarios', async () => {
    const { body } = await api().get(`/gerencia/cockpit/${idConComercial}`).expect(200);
    expect(body.nivel).toBe('COMPLETO');
    expect(body.puede_comentar).toBe(false);
    expect(body.foto).toMatchObject({ por: 'e2e-admin', comercial_pendiente: false, posterior: { costo_total: 50, utilidad: -50 } });
    expect(body.resultado.resultado.utilidad.monto).toBe(800); // la foto, no la vista viva (750)
    expect(body.resultado.resultado.costo_directo.monto).toBe(200);
    await api().put(`/gerencia/cockpit/${idConComercial}/paquetes/1/comentario`).send({ comentario: 'tarde' }).expect(409);
  });

  it('el dosier suma la sección «Resultado económico» y dice que es la foto', async () => {
    const d = (await api().get(`/operaciones/obra/${idConComercial}/dosier`).expect(200)).body;
    const seccion = d.secciones.find((s: { codigo: string }) => s.codigo === 'LIQUIDACION_ECONOMICA');
    expect(seccion).toMatchObject({ titulo: 'Resultado económico', disponible: true });
    expect(seccion.referencias).toContain('Foto al liquidar');
  });

  it('una obra sin Comercial se liquida igual y la foto avisa «Comercial pendiente»', async () => {
    const r = await api().post(`/operaciones/obra/${idSinComercial}/liquidacion`).expect(200);
    expect(r.body.liquidada).toBe(true);
    const { body } = await api().get(`/gerencia/obras/${idSinComercial}/foto`).expect(200);
    expect(body.foto).toMatchObject({ comercial: null, utilidad: null, costo_total: 80, comercial_pendiente: true });
  });

  it('una obra sin liquidar no tiene foto', async () => {
    const libre = await obra('E2E-GER-L-LIBRE');
    const { body } = await api().get(`/gerencia/obras/${libre}/foto`).expect(200);
    expect(body).toEqual({ foto: null, posterior: null });
    const dosier = (await api().get(`/operaciones/obra/${libre}/dosier`).expect(200)).body;
    expect(dosier.secciones.find((s: { codigo: string }) => s.codigo === 'LIQUIDACION_ECONOMICA').referencias).toContain('Vista actual');
  });
});
