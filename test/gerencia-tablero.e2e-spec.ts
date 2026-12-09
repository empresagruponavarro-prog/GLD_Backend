import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import 'dotenv/config';
import pg from 'pg';
import { App } from 'supertest/types';
import { apiConSesion, borrarUsuarioE2E, crearUsuarioE2E } from './helpers/sesion.js';
import { AppModule } from './../src/app.module.js';

/**
 * Gerencia · tablero de resultados e informe de gastos por tienda (plan 18, F6). Escribe en la BD de `DATABASE_URL` y limpia sus datos
 * (CC `E2E-GER-T-*`, anexo `E2E-GER-T Cliente`).
 */
describe('Gerencia: tablero y gastos por tienda (e2e)', () => {
  let app: INestApplication<App>;
  let db: pg.Client;
  const api = () => apiConSesion(app);

  let moche = 0;
  let chimbote = 0;
  let pacasmayo = 0;
  let pendiente = 0;
  let ordenCompartida = 0;

  const limpiar = async () => {
    const ccs = `(select id from "CentroCostos" where centro_costo like 'E2E-GER-T-%')`;
    const docs = `(select id from "documentosOrigen" where id_centro_costo in ${ccs})`;
    await db.query(`delete from documento_reparto_cc where id_documento_origen in ${docs} or id_centro_costo in ${ccs}`);
    await db.query(`delete from "documentosOrigen" where id_centro_costo in ${ccs}`);
    await db.query(`delete from gerencia_comercial where id_centro_costo in ${ccs}`);
    await db.query(`delete from "ppto_Principal" where id_centro_costo in ${ccs}`);
    await db.query(`delete from "CentroCostos" where centro_costo like 'E2E-GER-T-%'`);
    await db.query(`delete from centro_costos_principal where centro_costo_principal like 'E2E-GER-T %'`);
  };

  const obra = async (nombre: string, principal: number, meta: number, inicio = '2026-01-01') => {
    const id = (
      await db.query(
        `insert into "CentroCostos" (centro_costo, estado, presupuesto_monto, fecha_inicio, id_centro_costos_principal) values ($1, 'EN EJECUCION', $2, $3, $4) returning id`,
        [nombre, meta, inicio, principal],
      )
    ).rows[0].id as number;
    await db.query(`insert into "ppto_Principal" (id_centro_costo, estado_ppto) values ($1, 'APROBADO')`, [id]);
    return id;
  };
  const orden = async (idCc: number, monto: number, fecha: string) =>
    (
      await db.query(
        `insert into "documentosOrigen" (id_centro_costo, clase_documento, estado, monto, moneda_simbolo, fecha_emision, numero_documento)
         values ($1, 'OTRO', 'REGISTRADO', $2, 'S/', $3, $4) returning id`,
        [idCc, monto, fecha, `E2E-T-${Math.random().toString(36).slice(2, 8)}`],
      )
    ).rows[0].id as number;
  const comercial = (idCc: number, monto: number) => db.query(`insert into gerencia_comercial (id_centro_costo, monto, vigente, por) values ($1, $2, true, 'e2e')`, [idCc, monto]);

  beforeAll(async () => {
    db = new pg.Client({ connectionString: process.env['DATABASE_URL'] });
    await db.connect();
    await crearUsuarioE2E(db);
    await limpiar();
    const clienteA = (await db.query(`insert into centro_costos_principal (centro_costo_principal, descripcion) values ('E2E-GER-T CLIENTE A', 'E2E') returning id`)).rows[0].id as number;
    const clienteB = (await db.query(`insert into centro_costos_principal (centro_costo_principal, descripcion) values ('E2E-GER-T CLIENTE B', 'E2E') returning id`)).rows[0].id as number;
    moche = await obra('E2E-GER-T-MOCHE', clienteA, 800);
    chimbote = await obra('E2E-GER-T-CHIMBOTE', clienteA, 800);
    pacasmayo = await obra('E2E-GER-T-PACASMAYO', clienteB, 800, '2026-06-01');
    pendiente = await obra('E2E-GER-T-PENDIENTE', clienteB, 500);

    // Moche gana 200, Chimbote pierde 150 y Pacasmayo no tiene Comercial.
    await comercial(moche, 1000);
    await orden(moche, 800, '2026-03-10');
    await comercial(chimbote, 1000);
    await orden(chimbote, 1150, '2026-03-12');
    await orden(pacasmayo, 300, '2026-07-01');
    // Una compra compartida de 300 entre las tres tiendas, otra solo entre Moche y una obra que no se pide.
    ordenCompartida = await orden(moche, 300, '2026-03-15');
    await db.query(`insert into documento_reparto_cc (id_documento_origen, id_centro_costo, monto, registrado_por) values ($1,$2,100,'e2e'),($1,$3,120,'e2e'),($1,$4,80,'e2e')`, [ordenCompartida, moche, chimbote, pacasmayo]);
    const otra = await orden(moche, 50, '2026-04-01');
    await db.query(`insert into documento_reparto_cc (id_documento_origen, id_centro_costo, monto, registrado_por) values ($1,$2,20,'e2e'),($1,$3,30,'e2e')`, [otra, moche, pendiente]);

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

  describe('tablero', () => {
    const tablero = async (query = '') => (await api().get(`/gerencia/tablero?cliente=${encodeURIComponent('E2E-GER-T CLIENTE A')}${query}`).expect(200)).body;
    const propias = (body: { obras: Array<{ centro_costo: string }> }) => body.obras.filter((o) => o.centro_costo.startsWith('E2E-GER-T-'));

    it('compara las obras: primero las pérdidas y los totales solo cuentan las obras con Comercial', async () => {
      const t = await tablero();
      expect(t.obras.map((o: { centro_costo: string }) => o.centro_costo)).toEqual(['E2E-GER-T-CHIMBOTE', 'E2E-GER-T-MOCHE']);
      expect(t.obras[0]).toMatchObject({ cliente: 'E2E-GER-T CLIENTE A', situacion: 'PERDIDA', comercial: 1000 });
      expect(t.obras[1]).toMatchObject({ situacion: 'GANANCIA', comercial: 1000 });
      expect(t.totales).toMatchObject({ obras: 2, con_comercial: 2, comercial_pendiente: 0, en_perdida: 1, comercial: 2000 });
      expect(t.totales.utilidad).toBe(t.obras[0].utilidad + t.obras[1].utilidad);
      expect(t.por_cliente).toHaveLength(1);
    });

    it('una obra sin Comercial aparece como «Comercial pendiente» y no entra en el margen', async () => {
      const b = (await api().get(`/gerencia/tablero?cliente=${encodeURIComponent('E2E-GER-T CLIENTE B')}`).expect(200)).body;
      expect(propias(b).map((o: { situacion: string }) => o.situacion)).toEqual(['COMERCIAL_PENDIENTE', 'COMERCIAL_PENDIENTE']);
      expect(b.totales).toMatchObject({ con_comercial: 0, comercial: 0, margen_pct: null });
      expect(b.totales.comercial_pendiente).toBe(2);
    });

    it('el filtro por fechas deja las obras que estaban en ejecución; la lista de clientes no se achica', async () => {
      const t = await tablero('&hasta=2026-05-31');
      expect(t.obras).toHaveLength(2);
      const b = (await api().get(`/gerencia/tablero?cliente=${encodeURIComponent('E2E-GER-T CLIENTE B')}&hasta=2026-05-31`).expect(200)).body;
      expect(propias(b).map((o: { centro_costo: string }) => o.centro_costo)).toEqual(['E2E-GER-T-PENDIENTE']); // Pacasmayo empieza en junio
      expect(t.clientes).toEqual(expect.arrayContaining(['E2E-GER-T CLIENTE A', 'E2E-GER-T CLIENTE B']));
    });

    it('valida las fechas', async () => {
      await api().get('/gerencia/tablero?desde=10-03-2026').expect(400);
    });
  });

  describe('gastos por tienda', () => {
    const informe = async (query: string) => (await api().get(`/gerencia/gastos-tienda?${query}`).expect(200)).body;

    it('muestra la compra compartida con la parte de cada tienda y el gasto propio', async () => {
      const r = await informe(`cc=${moche},${chimbote},${pacasmayo}`);
      expect(r.tiendas.map((t: { nombre: string }) => t.nombre)).toEqual(['E2E-GER-T-MOCHE', 'E2E-GER-T-CHIMBOTE', 'E2E-GER-T-PACASMAYO']);
      const compartida = r.compartidas.find((f: { id_documento: number }) => f.id_documento === ordenCompartida);
      expect(compartida).toMatchObject({ monto: 300, partes: [100, 120, 80], otras: 0 });
      // La orden de 50 reparte 20 a Moche y 30 a una obra que no se pidió.
      const otra = r.compartidas.find((f: { monto: number }) => f.monto === 50);
      expect(otra).toMatchObject({ partes: [20, 0, 0], otras: 30 });
      expect(r.totales.map((t: { compartido: number }) => t.compartido)).toEqual([120, 120, 80]);
    });

    it('lo propio no incluye las órdenes repartidas', async () => {
      const r = await informe(`cc=${moche},${chimbote},${pacasmayo}`);
      // Moche: 800 propios (las órdenes de 300 y 50 están repartidas).
      expect(r.totales[0]).toMatchObject({ propio: 800, compartido: 120, total: 920 });
      expect(r.totales[1]).toMatchObject({ propio: 1150, total: 1270 });
      expect(r.totales[2]).toMatchObject({ propio: 300, total: 380 });
      expect(r.total_general).toBe(920 + 1270 + 380);
    });

    it('el rango de fechas acota las órdenes', async () => {
      const r = await informe(`cc=${moche},${chimbote}&desde=2026-03-14&hasta=2026-03-31`);
      expect(r.compartidas).toHaveLength(1);
      expect(r.totales[0]).toMatchObject({ propio: 0, compartido: 100 });
      expect(r).toMatchObject({ desde: '2026-03-14', hasta: '2026-03-31' });
    });

    it('descarta las tiendas que no existen y valida la lista', async () => {
      const r = await informe(`cc=${moche},99999999`);
      expect(r.tiendas).toHaveLength(1);
      await api().get('/gerencia/gastos-tienda').expect(400);
      await api().get('/gerencia/gastos-tienda?cc=abc').expect(400);
      await api().get('/gerencia/gastos-tienda?cc=1,2,3,4,5,6,7,8,9,10,11').expect(400);
    });
  });
});
