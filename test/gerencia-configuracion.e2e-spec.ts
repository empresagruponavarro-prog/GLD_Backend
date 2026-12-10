import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import 'dotenv/config';
import pg from 'pg';
import { App } from 'supertest/types';
import { apiConSesion, borrarUsuarioE2E, crearUsuarioE2E } from './helpers/sesion.js';
import { AppModule } from './../src/app.module.js';

/**
 * Gerencia · «Rubros y reglas» (plan 18, F0): lo que siembra la migración, los rubros, las reglas de clasificación, los centros de costos
 * de gasto común y los parámetros. Escribe en la BD de `DATABASE_URL` y limpia sus datos (rubros `E2E_GER_*`, CC `E2E-GER-*`).
 */
describe('Gerencia: rubros, reglas, CC comunes y parámetros (e2e)', () => {
  let app: INestApplication<App>;
  let db: pg.Client;
  const api = () => apiConSesion(app);
  let idCc = 0;
  let idCategoria = 0;
  let parametrosOriginales: Record<string, unknown> = {};

  const limpiar = async () => {
    await db.query(`delete from gerencia_regla where id_rubro in (select id from gerencia_rubro where codigo like 'E2E_GER_%')`);
    await db.query(`delete from gerencia_rubro where codigo like 'E2E_GER_%'`);
    await db.query(`delete from gerencia_cc_comun where id_centro_costo in (select id from "CentroCostos" where centro_costo like 'E2E-GER-%')`);
    await db.query(`delete from "CentroCostos" where centro_costo like 'E2E-GER-%'`);
  };

  beforeAll(async () => {
    db = new pg.Client({ connectionString: process.env['DATABASE_URL'] });
    await db.connect();
    await crearUsuarioE2E(db);
    await limpiar();
    idCc = (await db.query(`insert into "CentroCostos" (centro_costo, estado) values ('E2E-GER-OFICINA', 'ABIERTO') returning id`)).rows[0].id;
    idCategoria = (await db.query(`select id from categoria order by id limit 1`)).rows[0].id;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    parametrosOriginales = (await api().get('/gerencia/configuracion').expect(200)).body.parametros;
  });

  afterAll(async () => {
    if (db) {
      if (app) await api().put('/gerencia/configuracion/parametros').send(parametrosOriginales);
      await limpiar();
      await borrarUsuarioE2E(db);
      await db.end();
    }
    await app?.close();
  });

  it('la migración deja el catálogo de rubros, las reglas por tipo de documento y los parámetros de fábrica', async () => {
    const { body } = await api().get('/gerencia/configuracion').expect(200);
    const codigos = body.rubros.map((r: { codigo: string }) => r.codigo);
    for (const c of ['COSTO_DIRECTO', 'SALARIO_ADMINISTRATIVO', 'ALQUILER_OFICINA', 'SCTR', 'JEFE_PROYECTOS', 'CAJA_CHICA']) expect(codigos).toContain(c);
    const directo = body.rubros.find((r: { codigo: string }) => r.codigo === 'COSTO_DIRECTO');
    expect(directo).toMatchObject({ bloque: 'DIRECTO', forma: 'OBRA', activo: true });
    expect(body.rubros.filter((r: { bloque: string }) => r.bloque === 'GG_VARIABLE').length).toBeGreaterThan(0);

    const clases = body.reglas.filter((r: { tipo: string }) => r.tipo === 'CLASE_DOCUMENTO').map((r: { valor: string }) => r.valor);
    expect(clases).toEqual(expect.arrayContaining(['PLANILLA_PERSONAL', 'PLANILLA_OBRA', 'GASTO_FINANCIERO', 'PAGO_SERVICIO', 'CAJA_CHICA']));
    expect(body.parametros.reparto_mes_inicio).toMatch(/^\d{4}-\d{2}$/);
  });

  describe('rubros', () => {
    let id = 0;

    it('crea un rubro, lo devuelve con su orden y no admite el mismo código dos veces', async () => {
      const res = await api().post('/gerencia/configuracion/rubros').send({ codigo: 'E2E_GER_UNO', nombre: 'Rubro de prueba', bloque: 'GG_FIJO', forma: 'COMUN' }).expect(201);
      id = res.body.id;
      expect(res.body).toMatchObject({ codigo: 'E2E_GER_UNO', nombre: 'RUBRO DE PRUEBA', bloque: 'GG_FIJO', forma: 'COMUN', activo: true, reglas: 0, en_uso: false });
      expect(res.body.orden).toBeGreaterThan(0);
      await api().post('/gerencia/configuracion/rubros').send({ codigo: 'E2E_GER_UNO', nombre: 'Otro', bloque: 'DIRECTO', forma: 'OBRA' }).expect(409);
    });

    it('rechaza códigos con caracteres inválidos y bloques desconocidos', async () => {
      await api().post('/gerencia/configuracion/rubros').send({ codigo: 'e2e ger!', nombre: 'X', bloque: 'DIRECTO', forma: 'OBRA' }).expect(400);
      await api().post('/gerencia/configuracion/rubros').send({ codigo: 'E2E_GER_DOS', nombre: 'X', bloque: 'OTRO', forma: 'OBRA' }).expect(400);
    });

    it('edita el nombre, el bloque y la forma mientras no esté en uso', async () => {
      const res = await api().patch(`/gerencia/configuracion/rubros/${id}`).send({ nombre: 'Rubro editado', bloque: 'INDIRECTO', forma: 'OBRA' }).expect(200);
      expect(res.body).toMatchObject({ nombre: 'RUBRO EDITADO', bloque: 'INDIRECTO', forma: 'OBRA' });
    });

    it('con un ajuste vigente ya no cambia de bloque ni de forma, pero sí de nombre', async () => {
      await db.query(
        `insert into gerencia_ajuste (numero, tipo, mes, id_rubro, monto, motivo) values ('E2E-GER-AJ1', 'CARGO', '2026-10-01', $1, 100, 'PRUEBA')`,
        [id],
      );
      try {
        const lista = (await api().get('/gerencia/configuracion').expect(200)).body.rubros;
        expect(lista.find((r: { id: number }) => r.id === id).en_uso).toBe(true);
        await api().patch(`/gerencia/configuracion/rubros/${id}`).send({ bloque: 'DIRECTO' }).expect(409);
        await api().patch(`/gerencia/configuracion/rubros/${id}`).send({ nombre: 'Solo el nombre' }).expect(200);
      } finally {
        await db.query(`delete from gerencia_ajuste where numero = 'E2E-GER-AJ1'`);
      }
    });

    it('lo desactiva y COSTO_DIRECTO no se puede desactivar', async () => {
      const res = await api().patch(`/gerencia/configuracion/rubros/${id}`).send({ activo: false }).expect(200);
      expect(res.body.activo).toBe(false);
      const directo = (await api().get('/gerencia/configuracion').expect(200)).body.rubros.find((r: { codigo: string }) => r.codigo === 'COSTO_DIRECTO');
      const bloqueo = await api().patch(`/gerencia/configuracion/rubros/${directo.id}`).send({ activo: false }).expect(409);
      expect(bloqueo.body.message).toMatch(/COSTO_DIRECTO/);
    });

    it('un rubro inexistente responde 404', async () => {
      await api().patch('/gerencia/configuracion/rubros/99999999').send({ nombre: 'Inexistente' }).expect(404);
    });
  });

  describe('reglas', () => {
    let idRubro = 0;
    let idRegla = 0;

    beforeAll(async () => {
      idRubro = (await api().post('/gerencia/configuracion/rubros').send({ codigo: 'E2E_GER_REGLAS', nombre: 'Rubro de reglas', bloque: 'INDIRECTO', forma: 'COMUN' }).expect(201)).body.id;
    });

    it('crea una regla por tipo de documento y la lista con su rubro', async () => {
      const res = await api().post('/gerencia/configuracion/reglas').send({ tipo: 'CLASE_DOCUMENTO', valor: 'OTRO', id_rubro: idRubro }).expect(201);
      idRegla = res.body.id;
      expect(res.body).toMatchObject({ tipo: 'CLASE_DOCUMENTO', valor: 'OTRO', etiqueta: 'OTRO', id_rubro: idRubro, rubro_codigo: 'E2E_GER_REGLAS', activo: true });
      const lista = (await api().get('/gerencia/configuracion').expect(200)).body;
      expect(lista.reglas.some((r: { id: number }) => r.id === idRegla)).toBe(true);
      expect(lista.rubros.find((r: { id: number }) => r.id === idRubro).reglas).toBe(1);
    });

    it('no admite dos reglas para el mismo elemento', async () => {
      await api().post('/gerencia/configuracion/reglas').send({ tipo: 'CLASE_DOCUMENTO', valor: 'OTRO', id_rubro: idRubro }).expect(409);
    });

    it('rechaza una clase de documento desconocida, un elemento que no existe y un valor que no es un id', async () => {
      await api().post('/gerencia/configuracion/reglas').send({ tipo: 'CLASE_DOCUMENTO', valor: 'INVENTADA', id_rubro: idRubro }).expect(400);
      await api().post('/gerencia/configuracion/reglas').send({ tipo: 'CATEGORIA', valor: '99999999', id_rubro: idRubro }).expect(400);
      await api().post('/gerencia/configuracion/reglas').send({ tipo: 'PROVEEDOR', valor: 'abc', id_rubro: idRubro }).expect(400);
      await api().post('/gerencia/configuracion/reglas').send({ tipo: 'CLASE_DOCUMENTO', valor: 'CAJA_CHICA', id_rubro: 99999999 }).expect(400);
    });

    it('una regla por categoría guarda el nombre de la categoría como etiqueta', async () => {
      const res = await api().post('/gerencia/configuracion/reglas').send({ tipo: 'CATEGORIA', valor: String(idCategoria), id_rubro: idRubro }).expect(201);
      expect(res.body.etiqueta).not.toBe(String(idCategoria));
      await api().delete(`/gerencia/configuracion/reglas/${res.body.id}`).expect(200);
    });

    it('no se crea una regla hacia un rubro desactivado', async () => {
      const inactivo = (await api().post('/gerencia/configuracion/rubros').send({ codigo: 'E2E_GER_INACTIVO', nombre: 'Inactivo', bloque: 'DIRECTO', forma: 'OBRA' }).expect(201)).body.id;
      await api().patch(`/gerencia/configuracion/rubros/${inactivo}`).send({ activo: false }).expect(200);
      const res = await api().post('/gerencia/configuracion/reglas').send({ tipo: 'CLASE_DOCUMENTO', valor: 'CAJA_CHICA', id_rubro: inactivo }).expect(400);
      expect(res.body.message).toMatch(/desactivado/);
    });

    it('cambia el rubro de la regla, la desactiva y la elimina', async () => {
      const otro = (await api().post('/gerencia/configuracion/rubros').send({ codigo: 'E2E_GER_OTRO', nombre: 'Otro rubro', bloque: 'GG_VARIABLE', forma: 'OBRA' }).expect(201)).body.id;
      const cambio = await api().patch(`/gerencia/configuracion/reglas/${idRegla}`).send({ id_rubro: otro, activo: false }).expect(200);
      expect(cambio.body).toMatchObject({ id_rubro: otro, rubro_codigo: 'E2E_GER_OTRO', activo: false });
      await api().delete(`/gerencia/configuracion/reglas/${idRegla}`).expect(200);
      await api().delete(`/gerencia/configuracion/reglas/${idRegla}`).expect(404);
    });
  });

  describe('centros de costos comunes', () => {
    it('marca un centro de costos, lo lista con su nombre y lo desmarca', async () => {
      const marcado = await api().post('/gerencia/configuracion/cc-comunes').send({ id_centro_costo: idCc }).expect(201);
      expect(marcado.body).toEqual(expect.arrayContaining([expect.objectContaining({ id_centro_costo: idCc, centro_costo: 'E2E-GER-OFICINA' })]));
      // Marcarlo otra vez no duplica.
      const repetido = await api().post('/gerencia/configuracion/cc-comunes').send({ id_centro_costo: idCc }).expect(201);
      expect(repetido.body.filter((c: { id_centro_costo: number }) => c.id_centro_costo === idCc)).toHaveLength(1);

      const quitado = await api().delete(`/gerencia/configuracion/cc-comunes/${idCc}`).expect(200);
      expect(quitado.body.some((c: { id_centro_costo: number }) => c.id_centro_costo === idCc)).toBe(false);
      await api().delete(`/gerencia/configuracion/cc-comunes/${idCc}`).expect(404);
    });

    it('rechaza un centro de costos que no existe y uno que ya es una obra con Comercial', async () => {
      await api().post('/gerencia/configuracion/cc-comunes').send({ id_centro_costo: 99999999 }).expect(400);
      await db.query(`insert into gerencia_comercial (id_centro_costo, monto, vigente, por) values ($1, 1000, true, 'E2E')`, [idCc]);
      try {
        const res = await api().post('/gerencia/configuracion/cc-comunes').send({ id_centro_costo: idCc }).expect(409);
        expect(res.body.message).toMatch(/Comercial/);
      } finally {
        await db.query(`delete from gerencia_comercial where id_centro_costo = $1`, [idCc]);
      }
    });
  });

  describe('parámetros', () => {
    it('guarda los umbrales del semáforo y el mes de inicio', async () => {
      const res = await api().put('/gerencia/configuracion/parametros').send({ semaforo_ahorro_pct: 5, semaforo_en_meta_pct: 1.5, reparto_mes_inicio: '2026-11' }).expect(200);
      expect(res.body).toEqual({ semaforo_ahorro_pct: 5, semaforo_en_meta_pct: 1.5, reparto_mes_inicio: '2026-11' });
      expect((await api().get('/gerencia/configuracion').expect(200)).body.parametros).toEqual(res.body);
    });

    it('un cambio parcial no toca lo demás', async () => {
      const res = await api().put('/gerencia/configuracion/parametros').send({ semaforo_ahorro_pct: 6 }).expect(200);
      expect(res.body).toEqual({ semaforo_ahorro_pct: 6, semaforo_en_meta_pct: 1.5, reparto_mes_inicio: '2026-11' });
    });

    it('rechaza AHORRO menor que EN META y un mes que no es AAAA-MM', async () => {
      await api().put('/gerencia/configuracion/parametros').send({ semaforo_ahorro_pct: 0, semaforo_en_meta_pct: 2 }).expect(400);
      await api().put('/gerencia/configuracion/parametros').send({ reparto_mes_inicio: '2026-13' }).expect(400);
      await api().put('/gerencia/configuracion/parametros').send({ reparto_mes_inicio: 'octubre' }).expect(400);
    });
  });
});
