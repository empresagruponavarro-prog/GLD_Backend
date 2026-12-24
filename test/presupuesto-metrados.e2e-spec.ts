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
 * Plan 21 · F1 y F3 (metrados por ítem, hoja para entregar y consulta desde Procura), contra la BD de DATABASE_URL: la hoja se guarda junto con el ítem, su total es la cantidad del
 * Base y del Meta, y viaja a la versión nueva. Crea sus datos (`E2E-MT-*`) y los elimina al final.
 */
describe('Metrados por ítem del presupuesto (e2e)', () => {
  let app: INestApplication<App>;
  let db: pg.Client;
  let producto = 0;
  let unidad = 0;
  let cc = 0;
  let sub = 0;
  const P1 = 'E2E-MT-P1';
  const modoAnterior = process.env['PERMISOS_MODO'];

  const api = () => apiConSesion(app);
  /** Usuario con solo «ver» en Procura. */
  const deProcura = (url: string) =>
    request(app.getHttpServer())
      .get(url)
      .set('Authorization', `Bearer ${app.get(JwtService, { strict: false }).sign({ sub: 'E2E-MT', usuario: 'e2e-mt', rol: 'E2E-MT-ROL' })}`);
  const ruta = () => `/presupuestos/categorias-asignadas/${sub}/items`;
  const item = (extra: Record<string, unknown> = {}) => ({
    id_producto: producto,
    id_unidad_medida: unidad,
    Cantidad: 1,
    CostoUnitario: 10,
    PrecioVenta: 0,
    ...extra,
  });
  const guardar = (items: Array<Record<string, unknown>>) => api().put(ruta()).send({ items });
  const leerHoja = async (id: number) => (await api().get(`${ruta()}/${id}/metrado`).expect(200)).body;
  const hojas = async () => Number((await db.query(`select count(*) from ppto_item_metrado m join "ppto_DetalleItems" i on i.id = m.id_item where i."IdPresupuesto" = $1`, [P1])).rows[0].count);

  /** Segundo ejemplo de la lámina: 35.45 × 110 % = 38.995 → 39.00. */
  const ZAPATAS = {
    tipo_calculo: 'AREA',
    factor_nombre: 'Factor de esponjamiento',
    factor_porcentaje: 110,
    lineas: [
      { clase: 'GRUPO', descripcion: 'Cimientos corridos' },
      { clase: 'MEDIDA', alto: 0.32 },
      { clase: 'DIRECTO', descripcion: 'Material dentro de vivienda', parcial_directo: 5 },
      { clase: 'GRUPO', descripcion: 'Zapatas' },
      { clase: 'MEDIDA', largo: 24, alto: 0.8 },
      { clase: 'MEDIDA', largo: 25, ancho: 7, alto: 0.45 },
    ],
  };

  const limpiar = async () => {
    const ccs = `(select id from "CentroCostos" where centro_costo like 'E2E-MT-%')`;
    await db.query(`delete from "ppto_Principal_Historial" where "IdPresupuesto" in (select "IdPresupuesto" from "ppto_Principal" where id_centro_costo in ${ccs})`);
    await db.query(`update "ppto_Principal" set id_version_de = null where id_centro_costo in ${ccs}`);
    await db.query(`delete from "ppto_Principal" where id_centro_costo in ${ccs}`);
    await db.query(`delete from "ppto_Fases" where "IdpptoFase" like 'E2E-MT-%'`);
    await db.query(`delete from "ppto_FasesCategorias" where "IdpptoFaseCategoria" like 'E2E-MT-%'`);
    await db.query(`delete from "CentroCostos" where centro_costo like 'E2E-MT-%'`);
    await borrarUsuarioE2E(db);
    await db.query(`delete from anexos where "Anexo" like 'E2E-MT %'`);
    await db.query(`delete from producto where codigo like 'ZZ-MT-%'`);
    await db.query(`delete from usuarios where "IdUsuario" = 'E2E-MT'`);
    await db.query(`delete from rol where nombre = 'E2E-MT-ROL'`);
  };

  beforeAll(async () => {
    process.env['PERMISOS_MODO'] = 'estricto';
    db = new pg.Client({ connectionString: process.env['DATABASE_URL'] });
    await db.connect();
    await limpiar();
    await crearUsuarioE2E(db);
    const rol = (await db.query(`insert into rol (nombre, descripcion, es_sistema) values ('E2E-MT-ROL', 'rol de prueba e2e', false) returning id`)).rows[0].id;
    await db.query(
      `insert into rol_permiso (rol_id, modulo_id, ver, crear, editar, eliminar, aprobar, anular)
       select $1, id, true, false, false, false, false, false from modulo where clave = 'procura'`,
      [rol],
    );
    await db.query(`insert into usuarios ("IdUsuario", "Nombres", "Usuario", "Clave", "Rol", activo) values ('E2E-MT', 'Usuario e2e metrados', 'e2e-mt', null, 'E2E-MT-ROL', true)`);
    unidad = (await db.query(`select id from unidad_medida order by id limit 1`)).rows[0].id;
    const categoria = (await db.query(`select id from categoria order by id limit 1`)).rows[0].id;
    producto = (
      await db.query(
        `insert into producto (codigo, descripcion, id_categoria, id_unidad_medida, tipo_producto) values ('ZZ-MT-1', 'PRODUCTO DE PRUEBA METRADOS', $1, $2, 'PRODUCTO') returning id`,
        [categoria, unidad],
      )
    ).rows[0].id;
    const cliente = (await db.query(`insert into anexos ("tipoAnexo", "Anexo", estado) values ('Cliente', 'E2E-MT Cliente', true) returning id`)).rows[0].id;
    cc = (
      await db.query(
        `insert into "CentroCostos" (centro_costo, estado, fecha_inicio, fecha_fin_prog, periodo, id_anexo) values ('E2E-MT-OBRA', 'ABIERTO', '2026-06-01', '2026-08-01', 2026, $1) returning id`,
        [cliente],
      )
    ).rows[0].id;
    await db.query(`insert into "ppto_Fases" ("IdpptoFase", "FaseProyecto") values ('E2E-MT-F1', 'E2E MT FASE 1')`);
    await db.query(`insert into "ppto_FasesCategorias" ("IdpptoFaseCategoria", "IdpptoFase", "Descripcion") values ('E2E-MT-C1', 'E2E-MT-F1', 'E2E MT SUBFASE 1')`);

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();

    await api().post('/presupuestos').send({ IdPresupuesto: P1, id_centro_costo: cc, TipoPpto: 'Principal', Proyecto: 'E2E MT', Estado: 'PENDIENTE' }).expect(201);
    await api()
      .post('/presupuestos/fases-asignadas')
      .send({ IdPresupuestoDetalle: 'E2E-MT-DF', IdPresupuesto: P1, IdpptoFase: 'E2E-MT-F1', id_centro_costo: cc })
      .expect(201);
    sub = (
      await api()
        .post('/presupuestos/categorias-asignadas')
        .send({
          IdPresupuestoDetalleCategoria: 'E2E-MT-DC',
          IdPresupuesto: P1,
          IdPresupuestoDetalle: 'E2E-MT-DF',
          IdpptoFaseCategoria: 'E2E-MT-C1',
          IdpptoFase: 'E2E-MT-F1',
          id_centro_costo: cc,
        })
        .expect(201)
    ).body.id;
  });

  afterAll(async () => {
    if (db) {
      await limpiar();
      await db.end();
    }
    await app?.close();
    if (modoAnterior === undefined) delete process.env['PERMISOS_MODO'];
    else process.env['PERMISOS_MODO'] = modoAnterior;
  });

  let conHoja = 0;
  let aMano = 0;

  it('un ítem nuevo se guarda con su hoja: la cantidad es el total y se ignora la enviada (RN-01, RN-10)', async () => {
    const { body } = await guardar([item({ Cantidad: 999, metrado: ZAPATAS }), item({ Cantidad: 4 })]).expect(200);
    expect(body.items.map((i: any) => [i.Cantidad, i.CostoTotal, i.CostoTotalMeta, i.tiene_metrado])).toEqual([
      [39, 390, 390, true],
      [4, 40, 40, false],
    ]);
    expect(body).toMatchObject({ costoTotal: 430, costoTotalMeta: 430 });
    [conHoja, aMano] = body.items.map((i: any) => i.id);
  });

  it('la hoja se lee con sus parciales, subtotales y lo que falta', async () => {
    const { metrado, id_item } = await leerHoja(conHoja);
    expect(id_item).toBe(conHoja);
    expect(metrado).toMatchObject({ tipo_calculo: 'AREA', factor_nombre: 'FACTOR DE ESPONJAMIENTO', factor_porcentaje: 110, subtotal: 35.45, total: 39, incompletas: 1 });
    expect(metrado.lineas.map((l: any) => [l.clase, l.parcial, l.incompleta])).toEqual([
      ['GRUPO', 5, false],
      ['MEDIDA', 0, true],
      ['DIRECTO', 5, false],
      ['GRUPO', 30.45, false],
      ['MEDIDA', 19.2, false],
      ['MEDIDA', 11.25, false],
    ]);
    expect(metrado.lineas[5].ancho).toBeNull(); // el área no usa el ancho
    expect(metrado.lineas[0].descripcion).toBe('CIMIENTOS CORRIDOS');
    expect((await leerHoja(aMano)).metrado).toBeNull();
    await api().get(`/presupuestos/categorias-asignadas/${sub + 100000}/items/${conHoja}/metrado`).expect(404);
  });

  it('guardar sin mandar la hoja la conserva, y la cantidad no se puede cambiar a mano', async () => {
    const { body } = await guardar([item({ id: conHoja, Cantidad: 5, CostoUnitario: 20 }), item({ id: aMano, Cantidad: 6 })]).expect(200);
    expect(body.items.map((i: any) => [i.Cantidad, i.CostoTotal, i.tiene_metrado])).toEqual([
      [39, 780, true],
      [6, 60, false],
    ]);
    expect((await leerHoja(conHoja)).metrado.lineas).toHaveLength(6);
  });

  it('una hoja nueva reemplaza a la anterior; un descuento resta y el factor vale 100 por defecto', async () => {
    const hoja = { tipo_calculo: 'AREA', lineas: [{ clase: 'MEDIDA', largo: 10, alto: 3 }, { clase: 'MEDIDA', largo: 0.9, alto: 2.1, es_descuento: true }] };
    const { body } = await guardar([item({ id: conHoja, metrado: hoja }), item({ id: aMano, Cantidad: 6 })]).expect(200);
    expect(body.items[0].Cantidad).toBe(28.11);
    expect((await leerHoja(conHoja)).metrado).toMatchObject({ factor_porcentaje: 100, factor_nombre: null, total: 28.11, lineas: [{}, { parcial: -1.89, es_descuento: true }] });
    expect(await hojas()).toBe(1);
  });

  it('rechaza un total negativo, un grupo sin título y medidas fuera de rango, sin guardar nada', async () => {
    const con = (lineas: unknown[]) => guardar([item({ id: conHoja, metrado: { tipo_calculo: 'AREA', lineas } }), item({ id: aMano, Cantidad: 77 })]);
    expect((await con([{ clase: 'DIRECTO', parcial_directo: 1, es_descuento: true }]).expect(400)).body.codigo).toBe('METRADO_NEGATIVO');
    expect((await con([{ clase: 'GRUPO', descripcion: ' ' }]).expect(400)).body.codigo).toBe('GRUPO_SIN_TITULO');
    expect((await con([{ clase: 'MEDIDA', largo: 1e-7, alto: 1 }]).expect(400)).body.codigo).toBe('MEDIDA_INVALIDA');
    await con([{ clase: 'MEDIDA', largo: -1, alto: 1 }]).expect(400);
    expect((await con([{ clase: 'MEDIDA', largo: 1.23456, alto: 1 }]).expect(400)).body.codigo).toBe('MEDIDA_INVALIDA');
    await con([{ clase: 'OTRA' }]).expect(400);
    const { body } = await api().get(ruta()).expect(200);
    expect(body.items.map((i: any) => i.Cantidad)).toEqual([28.11, 6]);
  });

  it('la hoja para entregar trae las del presupuesto en orden y sin ningún precio (RN-14)', async () => {
    const vacia = await guardar([item({ id: conHoja, metrado: ZAPATAS }), item({ id: aMano, Cantidad: 6 })]).expect(200);
    expect(vacia.body.items).toHaveLength(2);
    const { body } = await api().get(`/presupuestos/${P1}/metrados`).expect(200);
    expect(body).toMatchObject({ id_presupuesto: P1, proyecto: 'E2E MT', centro_costo: 'E2E-MT-OBRA', cliente: 'E2E-MT Cliente', numero_version: 1, items_sin_metrado: 1 });
    expect(body.items).toHaveLength(1);
    expect(body.items[0]).toMatchObject({ id: conHoja, codigo: 'ZZ-MT-1', fase: 'E2E MT FASE 1', subfase: 'E2E MT SUBFASE 1', paquete: null });
    expect(body.items[0].metrado).toEqual((await leerHoja(conHoja)).metrado);
    expect(JSON.stringify(body)).not.toMatch(/costo(?!":"E2E-MT-OBRA)|precio|"pu_|monto/i);
    expect((await api().get(`/presupuestos/${body.id}/metrados`).expect(200)).body).toEqual(body);
    await api().get('/presupuestos/E2E-MT-NO-EXISTE/metrados').expect(404);
  });

  it('Procura consulta la hoja de un ítem, pero no obtiene la que se entrega (RN-15)', async () => {
    expect((await deProcura(`${ruta()}/${conHoja}/metrado`).expect(200)).body.metrado.total).toBe(39);
    await deProcura(`/presupuestos/${P1}/metrados`).expect(403);
    const idPpto = (await db.query(`select id from "ppto_Principal" where "IdPresupuesto" = $1`, [P1])).rows[0].id;
    const { body } = await deProcura(`/presupuestos/${idPpto}/paquetes/items`).expect(200);
    expect(body.map((i: any) => [i.id, i.tiene_metrado])).toEqual([
      [conHoja, true],
      [aMano, false],
    ]);
  });

  it('la versión nueva copia las hojas y cambiarlas no toca la original (RN-13)', async () => {
    await guardar([item({ id: conHoja, metrado: ZAPATAS }), item({ id: aMano, Cantidad: 6 })]).expect(200);
    const idPpto = (await db.query(`select id from "ppto_Principal" where "IdPresupuesto" = $1`, [P1])).rows[0].id;
    // Una versión nueva parte de un presupuesto aprobado; aquí interesa la copia, no la aprobación.
    await db.query(`update "ppto_Principal" set estado_ppto = 'APROBADO' where id = $1`, [idPpto]);
    await guardar([item({ id: conHoja, metrado: null })]).expect(409); // aprobado: solo se consulta (RN-02)
    expect((await leerHoja(conHoja)).metrado.total).toBe(39);

    const { body } = await api().post(`/presupuestos/${idPpto}/nueva-version`).send({});
    expect(body).toMatchObject({ id_version_de: idPpto, items: 2 });
    const copia = (
      await db.query(`select i.id, i.id_detalle_categoria as sub, i."Cantidad"::float as cantidad from "ppto_DetalleItems" i where i."IdPresupuesto" = $1 and i.id_item_origen = $2`, [
        body.id_presupuesto,
        conHoja,
      ])
    ).rows[0];
    expect(copia.cantidad).toBe(39);
    const rutaCopia = `/presupuestos/categorias-asignadas/${copia.sub}/items`;
    const original = (await leerHoja(conHoja)).metrado;
    const hojaCopia = (await api().get(`${rutaCopia}/${copia.id}/metrado`).expect(200)).body.metrado;
    expect(hojaCopia).toEqual(original);

    await api()
      .put(rutaCopia)
      .send({ items: [item({ id: copia.id, metrado: { tipo_calculo: 'LONGITUD', lineas: [{ clase: 'MEDIDA', largo: 7 }] } })] })
      .expect(200);
    expect((await leerHoja(conHoja)).metrado).toEqual(original);
    await db.query(`update "ppto_Principal" set estado_ppto = 'EN_DESARROLLO' where id = $1`, [idPpto]);
  });

  it('quitar la hoja libera la cantidad, y borrar el ítem borra su hoja', async () => {
    const quitada = await guardar([item({ id: conHoja, Cantidad: 39, metrado: null }), item({ id: aMano, Cantidad: 6 })]).expect(200);
    expect(quitada.body.items[0]).toMatchObject({ Cantidad: 39, tiene_metrado: false });
    const libre = await guardar([item({ id: conHoja, Cantidad: 12.5 }), item({ id: aMano, metrado: ZAPATAS })]).expect(200);
    expect(libre.body.items.map((i: any) => i.Cantidad)).toEqual([12.5, 39]);
    expect(await hojas()).toBe(1);
    await guardar([item({ id: conHoja, Cantidad: 12.5 })]).expect(200);
    expect(await hojas()).toBe(0);
  });
});
