import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import 'dotenv/config';
import pg from 'pg';
import request from 'supertest';
import { App } from 'supertest/types';
import { borrarUsuarioE2E, crearUsuarioE2E } from './helpers/sesion.js';
import { AppModule } from './../src/app.module.js';

/**
 * Gerencia · sección del cockpit (plan 18, F2, RN-21): quién ve la utilidad y quién solo el resultado operativo.
 * Escribe en la BD de `DATABASE_URL` y limpia sus datos (CC `E2E-GER-C-*`, roles y usuarios `E2E-GC-*`).
 */
describe('Gerencia: resultado económico en el cockpit (e2e)', () => {
  let app: INestApplication<App>;
  let db: pg.Client;
  let idObra = 0;
  let idPaquete = 0;
  let trabajador = 0;

  const como = (usuario: string, rol: string) => {
    const auth = `Bearer ${app.get(JwtService, { strict: false }).sign({ sub: usuario, usuario: usuario.toLowerCase(), rol })}`;
    const server = app.getHttpServer();
    return { get: (u: string) => request(server).get(u).set('Authorization', auth), put: (u: string) => request(server).put(u).set('Authorization', auth) };
  };

  const limpiar = async () => {
    await db.query(`delete from usuarios where "IdUsuario" like 'E2E-GC-%'`);
    await db.query(`delete from rol_permiso where rol_id in (select id from rol where nombre like 'E2E-GC-%')`);
    await db.query(`delete from rol where nombre like 'E2E-GC-%'`);
    const ccs = `(select id from "CentroCostos" where centro_costo like 'E2E-GER-C-%')`;
    await db.query(`delete from gerencia_paquete_nota where id_centro_costo in ${ccs}`);
    await db.query(`delete from gerencia_comercial where id_centro_costo in ${ccs}`);
    await db.query(`delete from obra_datos_generales where id_centro_costo in ${ccs}`);
    await db.query(`delete from ppto_paquete where id_presupuesto in (select id from "ppto_Principal" where id_centro_costo in ${ccs})`);
    await db.query(`delete from "ppto_Principal" where id_centro_costo in ${ccs}`);
    await db.query(`delete from "CentroCostos" where centro_costo like 'E2E-GER-C-%'`);
    await db.query(`delete from trabajador where id_anexo in (select id from anexos where "Anexo" like 'E2E-GC-%')`);
    await db.query(`delete from anexos where "Anexo" like 'E2E-GC-%'`);
  };

  const rol = async (nombre: string, modulo: string, acciones: string) => {
    const id = (await db.query(`insert into rol (nombre, descripcion, es_sistema) values ($1, 'rol e2e', false) returning id`, [nombre])).rows[0].id;
    await db.query(
      `insert into rol_permiso (rol_id, modulo_id, ver, crear, editar, eliminar, aprobar, anular)
       select $1, id, true, false, $3, false, false, false from modulo where clave = $2`,
      [id, modulo, acciones === 'editar'],
    );
  };
  const usuario = (id: string, nombre: string, idTrabajador: number | null = null) =>
    db.query(`insert into usuarios ("IdUsuario", "Nombres", "Usuario", "Clave", "Rol", activo, id_trabajador) values ($1, 'e2e', $2, null, $3, true, $4)`, [
      id,
      id.toLowerCase(),
      nombre,
      idTrabajador,
    ]);

  beforeAll(async () => {
    db = new pg.Client({ connectionString: process.env['DATABASE_URL'] });
    await db.connect();
    await crearUsuarioE2E(db);
    await limpiar();

    trabajador = (await db.query(`insert into anexos ("tipoAnexo", "Anexo", estado) values ('Trabajador', 'E2E-GC-JEFE', true) returning id`)).rows[0].id;
    await db.query(`insert into trabajador (id_anexo) values ($1)`, [trabajador]);

    idObra = (await db.query(`insert into "CentroCostos" (centro_costo, estado, presupuesto_monto) values ('E2E-GER-C-OBRA', 'EN EJECUCION', 1000) returning id`)).rows[0].id;
    const ppto = (await db.query(`insert into "ppto_Principal" (id_centro_costo, estado_ppto, "TipoPpto", "IdPresupuesto") values ($1, 'APROBADO', 'Principal', 'E2E-GER-C-P1') returning id`, [idObra])).rows[0].id;
    idPaquete = (await db.query(`insert into ppto_paquete (id_presupuesto, codigo, nombre) values ($1, 'C01', 'E2E PAQUETE') returning id`, [ppto])).rows[0].id;
    await db.query(`insert into obra_datos_generales (id_centro_costo, id_jefe_proyecto) values ($1, $2)`, [idObra, trabajador]);
    await db.query(`insert into gerencia_comercial (id_centro_costo, monto, vigente) values ($1, 5000, true)`, [idObra]);

    await rol('E2E-GC-OPERACIONES', 'obra', 'ver');
    await rol('E2E-GC-GERENCIA', 'gerencia', 'ver');
    await rol('E2E-GC-GERENCIA-EDITA', 'gerencia', 'editar');
    await usuario('E2E-GC-OP', 'E2E-GC-OPERACIONES');
    await usuario('E2E-GC-JEFE', 'E2E-GC-OPERACIONES', trabajador);
    await usuario('E2E-GC-GER', 'E2E-GC-GERENCIA');
    await usuario('E2E-GC-EDITA', 'E2E-GC-GERENCIA-EDITA');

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

  it('el Administrador ve el nivel completo, con el Comercial y la utilidad', async () => {
    const { body } = await como('E2E-ADMIN', 'Administrador').get(`/gerencia/cockpit/${idObra}`).expect(200);
    expect(body).toMatchObject({ nivel: 'COMPLETO', puede_comentar: true });
    expect(body.resultado.resultado.comercial).toBe(5000);
  });

  it('Operaciones (solo obra · ver) ve el resultado operativo, sin Comercial ni utilidad', async () => {
    const { body } = await como('E2E-GC-OP', 'E2E-GC-OPERACIONES').get(`/gerencia/cockpit/${idObra}`).expect(200);
    expect(body).toMatchObject({ nivel: 'OPERATIVO', puede_comentar: false, resultado: null });
    expect(body.operativo.obra.comercial).toBeNull();
    expect(body.operativo.filas).toHaveLength(1);
    expect(JSON.stringify(body)).not.toContain('5000');
  });

  it('el jefe de proyectos de la obra ve la utilidad aunque no tenga gerencia · ver, y puede comentar', async () => {
    const jefe = como('E2E-GC-JEFE', 'E2E-GC-OPERACIONES');
    const { body } = await jefe.get(`/gerencia/cockpit/${idObra}`).expect(200);
    expect(body).toMatchObject({ nivel: 'COMPLETO', puede_comentar: true });
    expect(body.resultado.resultado.utilidad).not.toBeNull();
    const r = await jefe.put(`/gerencia/cockpit/${idObra}/paquetes/${idPaquete}/comentario`).send({ comentario: 'avance bueno' }).expect(200);
    expect(r.body.operativo.filas[0].comentario).toBe('avance bueno');
  });

  it('Operaciones no puede comentar (403)', async () => {
    await como('E2E-GC-OP', 'E2E-GC-OPERACIONES').put(`/gerencia/cockpit/${idObra}/paquetes/${idPaquete}/comentario`).send({ comentario: 'x' }).expect(403);
  });

  it('quien solo tiene gerencia · ver entra y ve todo, pero no comenta; con «editar» sí', async () => {
    const { body } = await como('E2E-GC-GER', 'E2E-GC-GERENCIA').get(`/gerencia/cockpit/${idObra}`).expect(200);
    expect(body).toMatchObject({ nivel: 'COMPLETO', puede_comentar: false });
    await como('E2E-GC-GER', 'E2E-GC-GERENCIA').put(`/gerencia/cockpit/${idObra}/paquetes/${idPaquete}/comentario`).send({ comentario: 'x' }).expect(403);
    await como('E2E-GC-EDITA', 'E2E-GC-GERENCIA-EDITA').put(`/gerencia/cockpit/${idObra}/paquetes/${idPaquete}/comentario`).send({ comentario: 'ok' }).expect(200);
  });

  it('una obra inexistente responde 404', async () => {
    await como('E2E-ADMIN', 'Administrador').get('/gerencia/cockpit/999999999').expect(404);
  });
});
