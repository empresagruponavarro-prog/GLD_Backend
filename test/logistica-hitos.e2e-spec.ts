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
 * Plan 20 (F4) contra la BD de DATABASE_URL: cuadro «Logística y proveedores» (hitos, colores, entrega y envíos automáticos).
 * Crea sus datos (`E2E-LG-*`) y los elimina al final. Debe correr en serie con los demás e2e.
 */
describe('Logística y proveedores (e2e)', () => {
  let app: INestApplication<App>;
  let db: pg.Client;
  let jwt: JwtService;
  const modoAnterior = process.env['PERMISOS_MODO'];

  let cc = 0;
  let cliente = 0;
  let porcelanato = 0;
  let entrega = 0;
  let envio1 = 0;
  let envio2 = 0;

  const admin = () => apiConSesion(app);
  /** Alguien con solo `obra`: no ve Logística. */
  const sinLogistica = () => {
    const auth = `Bearer ${jwt.sign({ sub: 'E2E-LG-SIN', usuario: 'e2e-lg-sin', rol: 'E2E-LG-ROL' })}`;
    return { get: (url: string) => request(app.getHttpServer()).get(url).set('Authorization', auth) };
  };
  const hoy = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(new Date());
  const desplazar = (dias: number) => {
    const d = new Date(`${hoy()}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + dias);
    return d.toISOString().slice(0, 10);
  };

  type Celda = { fecha_programada: string | null; cerrado_en: string | null; color: string; automatico: boolean; por_definir_precios: boolean };
  type Cuadro = { hitos: Array<{ id: number; codigo: string }>; obras: Array<{ id_centro_costo: number; cliente: string | null; celdas: Record<string, Celda> }> };
  const miFila = (c: Cuadro) => c.obras.find((o) => o.id_centro_costo === cc)!;

  beforeAll(async () => {
    process.env['PERMISOS_MODO'] = 'estricto';
    db = new pg.Client({ connectionString: process.env['DATABASE_URL'] });
    await db.connect();
    await crearUsuarioE2E(db);

    cliente = (await db.query(`insert into anexos ("tipoAnexo", "Anexo", estado) values ('Cliente', 'E2E-LG Cliente', true) returning id`)).rows[0].id;
    const rol = (await db.query(`insert into rol (nombre, descripcion, es_sistema) values ('E2E-LG-ROL', 'rol de prueba e2e', false) returning id`)).rows[0].id as number;
    await db.query(`insert into rol_permiso (rol_id, modulo_id, ver, crear, editar, eliminar, aprobar, anular) select $1, id, true, true, true, false, false, false from modulo where clave = 'obra'`, [rol]);
    await db.query(`insert into usuarios ("IdUsuario", "Nombres", "Usuario", "Clave", "Rol", activo, id_area) values ('E2E-LG-SIN', 'Sin logística e2e', 'e2e-lg-sin', null, 'E2E-LG-ROL', true, null)`);

    cc = (
      await db.query(
        `insert into "CentroCostos" (centro_costo, estado, periodo, id_anexo, fecha_inicio, fecha_fin_prog) values ('E2E-LG-OBRA', 'ABIERTO', 2026, $1, $2, $3) returning id`,
        [cliente, desplazar(-10), desplazar(20)],
      )
    ).rows[0].id;
    await db.query(`insert into obra_datos_generales (id_centro_costo, estado_obra) values ($1, 'EN_EJECUCION') on conflict (id_centro_costo) do update set estado_obra = 'EN_EJECUCION'`, [cc]);
    // Dos envíos de la obra: el 1 vencido y sin despachar, el 2 para mañana.
    await db.query(`insert into obra_envio (id_centro_costo, numero, nombre, fecha_programada) values ($1, 1, 'E2E-LG ENVIO 1', $2), ($1, 2, 'E2E-LG ENVIO 2', $3)`, [cc, desplazar(-2), desplazar(1)]);

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    jwt = app.get(JwtService, { strict: false });

    const hitos = (await admin().get('/operaciones/logistica/hitos').expect(200)).body as Array<{ id: number; codigo: string }>;
    porcelanato = hitos.find((h) => h.codigo === 'PORCELANATO')!.id;
    entrega = hitos.find((h) => h.codigo === 'ENTREGA')!.id;
    envio1 = hitos.find((h) => h.codigo === 'ENVIO_1')!.id;
    envio2 = hitos.find((h) => h.codigo === 'ENVIO_2')!.id;
  });

  afterAll(async () => {
    if (db) {
      await db.query(`delete from hito_logistica where codigo like 'E2E_LG%'`);
      await db.query(`delete from obra_hito_logistica where id_centro_costo in (select id from "CentroCostos" where centro_costo like 'E2E-LG-%')`);
      await db.query(`delete from obra_envio where id_centro_costo in (select id from "CentroCostos" where centro_costo like 'E2E-LG-%')`);
      await db.query(`delete from obra_evento where id_centro_costo in (select id from "CentroCostos" where centro_costo like 'E2E-LG-%')`);
      await db.query(`delete from obra_datos_generales where id_centro_costo in (select id from "CentroCostos" where centro_costo like 'E2E-LG-%')`);
      await db.query(`delete from "CentroCostos" where centro_costo like 'E2E-LG-%'`);
      await db.query(`delete from usuarios where "IdUsuario" = 'E2E-LG-SIN'`);
      await db.query(`delete from rol where nombre = 'E2E-LG-ROL'`);
      await borrarUsuarioE2E(db);
      await db.query(`delete from anexos where "Anexo" like 'E2E-LG %'`);
      await db.end();
    }
    await app?.close();
    if (modoAnterior === undefined) delete process.env['PERMISOS_MODO'];
    else process.env['PERMISOS_MODO'] = modoAnterior;
  });

  it('el catálogo trae las 14 columnas del cuadro, en orden', async () => {
    const r = await admin().get('/operaciones/logistica/hitos').expect(200);
    const base = (r.body as Array<{ codigo: string; orden: number; activo: boolean }>).filter((h) => !h.codigo.startsWith('E2E_LG'));
    expect(base.length).toBeGreaterThanOrEqual(14);
    expect(base.slice(0, 4).map((h) => h.codigo)).toEqual(['ENTREGA', 'ENVIO_1', 'ENVIO_2', 'ENVIO_3']);
  });

  it('sin el módulo de Logística no se ve el cuadro (403)', async () => {
    await sinLogistica().get('/operaciones/logistica').expect(403);
  });

  it('la fecha de entrega y los envíos se llenan solos, con su color', async () => {
    const c = (await admin().get('/operaciones/logistica').expect(200)).body as Cuadro;
    const fila = miFila(c);
    expect(fila.cliente).toBe('E2E-LG Cliente');
    // Entrega = fin vigente (el programado de la obra): faltan 20 días → verde.
    expect(fila.celdas[String(entrega)]).toMatchObject({ fecha_programada: desplazar(20), color: 'VERDE', automatico: true });
    // Envío 1: programado hace 2 días y sin despachar → vencido. Envío 2: mañana → en fecha.
    expect(fila.celdas[String(envio1)]).toMatchObject({ fecha_programada: desplazar(-2), color: 'ROJO', automatico: true });
    expect(fila.celdas[String(envio2)]).toMatchObject({ fecha_programada: desplazar(1), color: 'VERDE' });
    // Un hito manual sin anotar es blanco.
    expect(fila.celdas[String(porcelanato)]).toMatchObject({ color: 'BLANCO', automatico: false });
  });

  it('un envío cerrado se ve gris y con su fecha de cierre', async () => {
    await db.query(`update obra_envio set cerrado_en = now(), cerrado_por = 'e2e', motivo_cierre = 'prueba' where id_centro_costo = $1 and numero = 1`, [cc]);
    const fila = miFila((await admin().get('/operaciones/logistica').expect(200)).body as Cuadro);
    expect(fila.celdas[String(envio1)]).toMatchObject({ color: 'GRIS', cerrado_en: hoy() });
  });

  it('Logística anota un hito manual y el color sigue a la fecha', async () => {
    const vencido = (await admin().put(`/operaciones/obra/${cc}/hitos/${porcelanato}`).send({ fecha_programada: desplazar(-1) }).expect(200)).body as Cuadro;
    expect(miFila(vencido).celdas[String(porcelanato)]).toMatchObject({ fecha_programada: desplazar(-1), color: 'ROJO' });

    const enFecha = (await admin().put(`/operaciones/obra/${cc}/hitos/${porcelanato}`).send({ fecha_programada: desplazar(5), observaciones: 'llega en camión' }).expect(200)).body as Cuadro;
    expect(miFila(enFecha).celdas[String(porcelanato)]).toMatchObject({ color: 'VERDE', observaciones: 'llega en camión' });

    const cerrado = (await admin().put(`/operaciones/obra/${cc}/hitos/${porcelanato}`).send({ cerrado_en: hoy() }).expect(200)).body as Cuadro;
    // Anotar el cierre conserva la fecha programada anterior.
    expect(miFila(cerrado).celdas[String(porcelanato)]).toMatchObject({ color: 'GRIS', cerrado_en: hoy(), fecha_programada: desplazar(5) });

    const reabierto = (await admin().put(`/operaciones/obra/${cc}/hitos/${porcelanato}`).send({ cerrado_en: null }).expect(200)).body as Cuadro;
    expect(miFila(reabierto).celdas[String(porcelanato)].color).toBe('VERDE');
  });

  it('quitar todo lo anotado deja la celda en blanco', async () => {
    const r = (await admin().put(`/operaciones/obra/${cc}/hitos/${porcelanato}`).send({ fecha_programada: null, observaciones: null }).expect(200)).body as Cuadro;
    expect(miFila(r).celdas[String(porcelanato)]).toMatchObject({ color: 'BLANCO', fecha_programada: null });
    const { rows } = await db.query(`select count(*)::int as n from obra_hito_logistica where id_centro_costo = $1`, [cc]);
    expect(rows[0].n).toBe(0);
  });

  it('la entrega y los envíos no se anotan a mano (409 HITO_AUTOMATICO)', async () => {
    for (const id of [entrega, envio1]) {
      const r = await admin().put(`/operaciones/obra/${cc}/hitos/${id}`).send({ fecha_programada: desplazar(3) }).expect(409);
      expect(r.body.codigo ?? r.body.message?.codigo).toBe('HITO_AUTOMATICO');
    }
  });

  it('valida las fechas: no se cierra con fecha futura ni con una fecha imposible', async () => {
    await admin().put(`/operaciones/obra/${cc}/hitos/${porcelanato}`).send({ cerrado_en: desplazar(3) }).expect(400);
    await admin().put(`/operaciones/obra/${cc}/hitos/${porcelanato}`).send({ fecha_programada: '2026-02-30' }).expect(400);
    await admin().put(`/operaciones/obra/${cc}/hitos/999999`).send({ fecha_programada: desplazar(3) }).expect(404);
  });

  it('el catálogo es editable: se agrega, se renombra, no admite repetidos y se desactiva', async () => {
    const creado = (await admin().post('/operaciones/logistica/hitos').send({ nombre: 'E2E-LG Cámara de frío' }).expect(201)).body as Array<{ id: number; codigo: string; nombre: string; tipo: string }>;
    const nuevo = creado.find((h) => h.codigo === 'E2E_LG_CAMARA_DE_FRIO')!;
    expect(nuevo).toMatchObject({ tipo: 'MANUAL' });
    await admin().post('/operaciones/logistica/hitos').send({ nombre: 'E2E-LG Cámara de frío' }).expect(409);

    // La columna nueva aparece en el cuadro y se puede anotar.
    const c = (await admin().get('/operaciones/logistica').expect(200)).body as Cuadro;
    expect(c.hitos.some((h) => h.id === nuevo.id)).toBe(true);
    await admin().put(`/operaciones/obra/${cc}/hitos/${nuevo.id}`).send({ fecha_programada: desplazar(2) }).expect(200);

    await admin().put(`/operaciones/logistica/hitos/${nuevo.id}`).send({ nombre: 'E2E-LG Cámara fría' }).expect(200);
    await admin().put(`/operaciones/logistica/hitos/${nuevo.id}`).send({ activo: false }).expect(200);
    const sin = (await admin().get('/operaciones/logistica').expect(200)).body as Cuadro;
    expect(sin.hitos.some((h) => h.id === nuevo.id)).toBe(false);
    await admin().put(`/operaciones/obra/${cc}/hitos/${nuevo.id}`).send({ fecha_programada: desplazar(2) }).expect(409);
  });
});
