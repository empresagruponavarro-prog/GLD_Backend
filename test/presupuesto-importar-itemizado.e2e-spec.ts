import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import 'dotenv/config';
import ExcelJS from 'exceljs';
import pg from 'pg';
import request from 'supertest';
import { App } from 'supertest/types';
import { apiConSesion, borrarUsuarioE2E, crearUsuarioE2E } from './helpers/sesion.js';
import { AppModule } from './../src/app.module.js';

/**
 * Plan 22 · F3 (importar un itemizado), contra la BD de DATABASE_URL: vista previa sin escribir, relación recordada con el catálogo, carga del Base
 * y lo que impide reemplazar. Crea sus datos (`E2E-IT-*`) y los elimina al final.
 */
describe('Importar un itemizado (e2e)', () => {
  let app: INestApplication<App>;
  let db: pg.Client;
  let archivo: Buffer;
  let unidad = 0;
  let categoria = 0;
  let muro = 0;
  let cable = 0;
  let idPpto = 0;
  let tokenEditor = '';
  const P = 'E2E-IT-P1';
  const HOJA = 'E2E IT Implementación';
  const modoAnterior = process.env['PERMISOS_MODO'];

  const api = () => apiConSesion(app);
  const importar = (opciones?: object, confirmar = false) => {
    const r = api().post(`/presupuestos/${P}/importar-itemizado?confirmar=${confirmar}`).attach('archivo', archivo, 'itemizado.xlsx');
    return opciones ? r.field('opciones', JSON.stringify(opciones)) : r;
  };
  const cuantos = async () =>
    (
      await db.query(
        `select (select count(*)::int from "ppto_DetalleItems" where "IdPresupuesto" = $1) as items,
                (select count(*)::int from "ppto_DetalleFasesCate" where "IdPresupuesto" = $1) as capitulos,
                (select count(*)::int from "ppto_DetalleFases" where "IdPresupuesto" = $1) as fases`,
        [P],
      )
    ).rows[0];
  /** La fila 5 del Excel es el capítulo que no existe en el catálogo. */
  const COMPLETAS = {
    hojas: [{ nombre: HOJA, incluir: true, id_fase: 'E2E-IT-F1' }],
    capitulos: [{ hoja: HOJA, fila: 5, nombre_nuevo: 'E2E IT red de datos' }],
    omitir_vacias: true,
  };

  const limpiar = async () => {
    const ccs = `(select id from "CentroCostos" where centro_costo like 'E2E-IT-%')`;
    await db.query(`delete from ppto_cotizacion where id_presupuesto in (select id from "ppto_Principal" where id_centro_costo in ${ccs})`);
    await db.query(`delete from "ppto_Principal_Historial" where "IdPresupuesto" like 'E2E-IT-%'`);
    await db.query(`delete from "ppto_Principal" where id_centro_costo in ${ccs}`);
    await db.query(`delete from "ppto_FasesCategorias" where "IdpptoFase" like 'E2E-IT-%'`);
    await db.query(`delete from "ppto_Fases" where "IdpptoFase" like 'E2E-IT-%'`);
    await db.query(`delete from "CentroCostos" where centro_costo like 'E2E-IT-%'`);
    await db.query(`delete from anexos where "Anexo" like 'E2E-IT %'`);
    await db.query(`delete from itemizado_equivalencia where descripcion like '%E2E IT%'`);
    await db.query(`delete from producto where codigo like 'ZZ-IT-%'`);
    await db.query(`delete from usuarios where "IdUsuario" = 'E2E-IT'`);
    await db.query(`delete from rol where nombre = 'E2E-IT-ROL'`);
    await borrarUsuarioE2E(db);
  };

  beforeAll(async () => {
    process.env['PERMISOS_MODO'] = 'estricto';
    db = new pg.Client({ connectionString: process.env['DATABASE_URL'] });
    await db.connect();
    await limpiar();
    await crearUsuarioE2E(db);
    const rol = (await db.query(`insert into rol (nombre, descripcion, es_sistema) values ('E2E-IT-ROL', 'rol de prueba e2e', false) returning id`)).rows[0].id;
    await db.query(
      `insert into rol_permiso (rol_id, modulo_id, ver, crear, editar, eliminar, aprobar, anular)
       select $1, id, true, false, true, false, false, false from modulo where clave = 'presupuestos'`,
      [rol],
    );
    await db.query(`insert into usuarios ("IdUsuario", "Nombres", "Usuario", "Clave", "Rol", activo) values ('E2E-IT', 'Usuario e2e itemizado', 'e2e-it', null, 'E2E-IT-ROL', true)`);
    unidad = (await db.query(`select id from unidad_medida where estado order by id limit 1`)).rows[0].id;
    categoria = (await db.query(`select id from categoria order by id limit 1`)).rows[0].id;
    const producto = async (codigo: string, descripcion: string) =>
      (
        await db.query(`insert into producto (codigo, descripcion, id_categoria, id_unidad_medida, tipo_producto) values ($1, $2, $3, $4, 'SERVICIO') returning id`, [
          codigo,
          descripcion,
          categoria,
          unidad,
        ])
      ).rows[0].id as number;
    muro = await producto('ZZ-IT-1', 'E2E IT DEMOLICION DE MURO');
    cable = await producto('ZZ-IT-2', 'E2E IT CABLEADO UTP CATEGORIA 6A');
    const cliente = (await db.query(`insert into anexos ("tipoAnexo", "Anexo", estado) values ('Cliente', 'E2E-IT Cliente', true) returning id`)).rows[0].id;
    const cc = (
      await db.query(
        `insert into "CentroCostos" (centro_costo, estado, fecha_inicio, fecha_fin_prog, periodo, id_anexo) values ('E2E-IT-OBRA', 'ABIERTO', '2026-06-01', '2026-08-01', 2026, $1) returning id`,
        [cliente],
      )
    ).rows[0].id;
    await db.query(`insert into "ppto_Fases" ("IdpptoFase", "FaseProyecto") values ('E2E-IT-F1', 'E2E IT FASE')`);
    await db.query(`insert into "ppto_FasesCategorias" ("IdpptoFaseCategoria", "IdpptoFase", "Descripcion") values ('E2E-IT-C1', 'E2E-IT-F1', 'E2E IT DEMOLICIONES')`);

    const libro = new ExcelJS.Workbook();
    const hoja = libro.addWorksheet(HOJA);
    hoja.addRows([
      ['ITEM', 'DESCRIPCIÓN', 'UM', 'CANTIDAD', 'PRECIO. UNIT', 'TOTAL', 'ACOTACIONES'],
      [1, 'E2E IT Demoliciones'],
      [1.01, 'E2E IT Demolición de muro', 'zz', 10.625, 18, 191.25, 'Solo retiro'],
      [1.02, 'E2E IT Tarrajeo que nadie pidió', 'zz', null, 30, 0],
      [14, 'E2E IT Red de datos'],
      [14.01, 'E2E IT Cableado UTP cat 6A', 'zz', 1, 1425, 1425],
      [14.02, 'E2E IT Demolición de muro', 'zz', 1],
      [null, null, 'COSTO DIRECTO', null, null, { formula: 'SUM(F2:F7)', result: 1616.25 }],
    ]);
    hoja.mergeCells('E6:E7');
    hoja.mergeCells('F6:F7');
    archivo = Buffer.from(await libro.xlsx.writeBuffer());

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    tokenEditor = app.get(JwtService).sign({ sub: 'E2E-IT', usuario: 'e2e-it', rol: 'E2E-IT-ROL' });

    await api().post('/presupuestos').send({ IdPresupuesto: P, id_centro_costo: cc, TipoPpto: 'Principal', Proyecto: 'E2E IT', Estado: 'PENDIENTE' }).expect(201);
    idPpto = (await db.query(`select id from "ppto_Principal" where "IdPresupuesto" = $1`, [P])).rows[0].id;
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

  it('la vista previa no escribe nada, relaciona lo igual y solo propone lo parecido', async () => {
    const { body } = await importar({ hojas: COMPLETAS.hojas }).expect(200);
    expect(body).toMatchObject({ importado: false, bloqueos: [], existente: { partidas: 0, capitulos: 0, items: 0 } });
    const [h] = body.hojas;
    expect(h).toMatchObject({ nombre: HOJA, incluir: true, total_excel: 1616.25, total_filas: 1616.25, fuera_del_total: [], errores: [] });
    expect(h.capitulos.map((c: any) => [c.fila, c.id_capitulo, c.con_cantidad])).toEqual([
      [2, 'E2E-IT-C1', 1],
      [5, null, 1],
    ]);
    const de = (t: string) => body.descripciones.find((d: any) => d.descripcion.includes(t));
    expect(de('Demolición')).toMatchObject({ origen: 'IGUAL', veces: 2, con_cantidad: true, unidad_reconocida: false, producto: { id: muro } });
    expect(de('Cableado')).toMatchObject({ origen: null, producto: null });
    expect(de('Cableado').sugerencias.map((s: any) => s.id)).toContain(cable);
    expect(body.pendientes).toHaveLength(3); // el capítulo nuevo, el cableado y la partida en cero
    expect(await cuantos()).toEqual({ items: 0, capitulos: 0, fases: 0 });
  });

  it('no carga mientras falte relacionar algo', async () => {
    const { body } = await importar(COMPLETAS, true).expect(409);
    expect(body).toMatchObject({ codigo: 'IMPORTACION_INCOMPLETA', pendientes: ['Relacione con el catálogo 1 descripción con cantidad'] });
    expect(await cuantos()).toEqual({ items: 0, capitulos: 0, fases: 0 });
  });

  it('recuerda la relación para este archivo y los siguientes', async () => {
    const enviar = (id_producto: number) =>
      api()
        .put(`/presupuestos/${P}/itemizado-equivalencias`)
        .send({ equivalencias: [{ descripcion: 'E2E IT Cableado UTP cat 6A', unidad: 'zz', id_producto }] });
    await enviar(muro).expect(200, { guardadas: 1 });
    await enviar(cable).expect(200, { guardadas: 1 });
    await enviar(2_000_000_000).expect(400);
    const { body } = await importar(COMPLETAS).expect(200);
    expect(body.pendientes).toEqual([]);
    expect(body.descripciones.find((d: any) => d.descripcion.includes('Cableado'))).toMatchObject({ origen: 'RECORDADA', producto: { id: cable } });
    // 10.625 × 18 = 191.25 en el Excel; en el sistema la cantidad queda en 10.63 y da 191.34.
    expect(body).toMatchObject({ partidas: 3, omitidas: 1, total: 1616.34 });
  });

  it('crear un capítulo en el catálogo pide el permiso «crear»', async () => {
    const { body } = await request(app.getHttpServer())
      .post(`/presupuestos/${P}/importar-itemizado?confirmar=true`)
      .set('Authorization', `Bearer ${tokenEditor}`)
      .attach('archivo', archivo, 'itemizado.xlsx')
      .field('opciones', JSON.stringify(COMPLETAS))
      .expect(403);
    expect(body).toMatchObject({ codigo: 'SIN_PERMISO', accion: 'crear' });
    expect(await cuantos()).toEqual({ items: 0, capitulos: 0, fases: 0 });
  });

  it('carga el Base completo, con el importe combinado una sola vez, y el Meta queda igual', async () => {
    const { body } = await importar(COMPLETAS, true).expect(200);
    expect(body).toMatchObject({ importado: true, total: 1616.34 });
    const arbol = (await api().get(`/presupuestos/${P}/meta`).expect(200)).body;
    expect(arbol.totales).toMatchObject({ base: '1616.34', meta: '1616.34' });
    expect(arbol.fases.map((f: any) => [f.nombre, f.base, f.subfases.map((s: any) => [s.nombre, s.base])])).toEqual([
      ['E2E IT FASE', '1616.34', [['E2E IT DEMOLICIONES', '191.34'], ['E2E IT RED DE DATOS', '1425.00']]],
    ]);
    const [demoliciones, red] = arbol.fases[0].subfases;
    expect(demoliciones.items).toHaveLength(1);
    expect(demoliciones.items[0]).toMatchObject({ numero: '1.01', cantidad: '10.63', pu_base: '18.00', total_base: '191.34', acotacion: 'SOLO RETIRO' });
    expect(red.items.map((i: any) => [i.numero, i.cantidad, i.total_base, i.acotacion])).toEqual([
      ['2.01', '1.00', '1425.00', 'INCLUYE: E2E IT DEMOLICIÓN DE MURO'],
      ['2.02', '0.00', '0.00', 'INCLUIDO EN 2.01'],
    ]);
  });

  it('reemplaza solo si se confirma, y no repite el capítulo creado', async () => {
    const sinConfirmar = await importar(COMPLETAS, true).expect(409);
    expect(sinConfirmar.body).toMatchObject({ codigo: 'PRESUPUESTO_CON_PARTIDAS', existente: { partidas: 1, capitulos: 2, items: 3 } });
    await importar({ ...COMPLETAS, reemplazar: true }, true).expect(200);
    expect(await cuantos()).toEqual({ items: 3, capitulos: 2, fases: 1 });
    const caps = await db.query(`select count(*)::int as n from "ppto_FasesCategorias" where "IdpptoFase" = 'E2E-IT-F1'`);
    expect(caps.rows[0].n).toBe(2);
  });

  it('no reemplaza si se perdería trabajo, ni carga en un presupuesto aprobado', async () => {
    const item = (await db.query(`select id from "ppto_DetalleItems" where "IdPresupuesto" = $1 order by id limit 1`, [P])).rows[0].id;
    await db.query(`update "ppto_DetalleItems" set "CostoUnitarioMeta" = 15 where id = $1`, [item]);
    const meta = await importar({ ...COMPLETAS, reemplazar: true }, true).expect(409);
    expect(meta.body).toMatchObject({ codigo: 'IMPORTACION_BLOQUEADA', bloqueos: ['Hay partidas con precio Meta propio (1)'] });
    await db.query(`update "ppto_DetalleItems" set "CostoUnitarioMeta" = null where id = $1`, [item]);
    await db.query(`insert into ppto_item_metrado (id_item, tipo_calculo, usuario) values ($1, 'AREA', 'E2E')`, [item]);
    const metrado = await importar({ ...COMPLETAS, reemplazar: true }, true).expect(409);
    expect(metrado.body.bloqueos).toEqual(['Hay partidas con metrado (1)']);
    await db.query(`delete from ppto_item_metrado where id_item = $1`, [item]);

    await db.query(`update "ppto_Principal" set estado_ppto = 'APROBADO' where id = $1`, [idPpto]);
    const aprobado = await importar().expect(409);
    expect(aprobado.body.codigo).toBe('PRESUPUESTO_NO_EDITABLE');
    await db.query(`update "ppto_Principal" set estado_ppto = 'EN_DESARROLLO' where id = $1`, [idPpto]);
    expect(await cuantos()).toEqual({ items: 3, capitulos: 2, fases: 1 });
  });

  it('rechaza lo que no es un itemizado', async () => {
    const url = `/presupuestos/${P}/importar-itemizado`;
    await api().post(url).expect(400);
    await api().post(url).attach('archivo', Buffer.from('hola'), 'itemizado.xlsx').expect(400);
    await api().post(url).attach('archivo', archivo, 'itemizado.csv').expect(400);
    await importar({ hojas: 'todas' }).expect(400);
    await api().post(url).attach('archivo', archivo, 'itemizado.xlsx').field('opciones', '{').expect(400);
    await api().post('/presupuestos/E2E-IT-NADA/importar-itemizado').attach('archivo', archivo, 'itemizado.xlsx').expect(404);
  });
});
