import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import 'dotenv/config';
import pg from 'pg';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module.js';
import { apiConSesion, borrarUsuarioE2E, crearUsuarioE2E } from './helpers/sesion.js';

/**
 * Resumen por categorías (carga rápida de Presupuestos Base y Meta): crea un CC y un presupuesto de prueba,
 * guarda filas por categoría (incluidas dos filas de la misma categoría con etiquetas distintas), edita montos,
 * aprueba el presupuesto y comprueba que Procura genere los paquetes correspondientes. Limpia todo al final.
 */
describe('Resumen por categorías (e2e)', () => {
  let app: INestApplication<App>;
  let db: pg.Client;
  let idCc = 0;
  let idPpto = 0;
  let catA = 0;
  let catB = 0;
  let catC = 0;
  let habiaFaseResumen = false;
  let codigosProductoPrevios = new Set<string>();
  const CODIGO = 'E2E-RCAT-P1';
  const PLANTILLA_E2E = 'E2E-TPL-RCAT';
  const modoAnterior = process.env['PERMISOS_MODO'];

  const api = () => apiConSesion(app);

  const limpiar = async () => {
    const ccs = `(select id from "CentroCostos" where centro_costo = 'E2E-RCAT-CC')`;
    const pptos = `(select id from "ppto_Principal" where id_centro_costo in ${ccs})`;
    await db.query(`delete from ppto_paquete where id_presupuesto in ${pptos}`);
    await db.query(`delete from gerencia_comercial where id_centro_costo in ${ccs}`);
    await db.query(`delete from "ppto_Principal_Historial" where "IdPresupuesto" = $1`, [CODIGO]);
    await db.query(`delete from "ppto_DetalleItems" where "IdPresupuesto" = $1`, [CODIGO]);
    await db.query(`delete from "ppto_DetalleFasesCate" where "IdPresupuesto" = $1`, [CODIGO]);
    await db.query(`delete from "ppto_DetalleFases" where "IdPresupuesto" = $1`, [CODIGO]);
    await db.query(`delete from "ppto_Plantillas" where "IdPlantilla" = $1`, [PLANTILLA_E2E]);
    await db.query(`delete from "ppto_FasesCategorias" where "IdpptoFase" = 'RESUMEN-CAT' and "IdpptoFaseCategoria" like 'TPLC-RC-%' and not exists (select 1 from "ppto_Plantillas_Categorias" pc where pc."IdpptoFaseCategoria" = "ppto_FasesCategorias"."IdpptoFaseCategoria") and not exists (select 1 from "ppto_DetalleFasesCate" dfc where dfc."IdpptoFaseCategoria" = "ppto_FasesCategorias"."IdpptoFaseCategoria")`);
    await db.query(`delete from "ppto_Principal" where id_centro_costo in ${ccs}`);
    await db.query(`delete from "CentroCostos" where centro_costo = 'E2E-RCAT-CC'`);
    await db.query(`delete from "ppto_FasesCategorias" where "IdpptoFase" = 'RESUMEN-CAT' and "IdpptoFaseCategoria" like 'CAT-R-%' and not exists (select 1 from "ppto_DetalleFasesCate" dfc where dfc."IdpptoFaseCategoria" = "ppto_FasesCategorias"."IdpptoFaseCategoria")`);
    if (!habiaFaseResumen) {
      await db.query(`delete from "ppto_Fases" where "IdpptoFase" = 'RESUMEN-CAT' and not exists (select 1 from "ppto_DetalleFases" df where df."IdpptoFase" = 'RESUMEN-CAT')`);
    }
    for (const idCat of [catA, catB, catC]) {
      if (!idCat) continue;
      const code = `PPTO-CAT-${idCat}`;
      if (!codigosProductoPrevios.has(code)) {
        await db.query(`delete from producto where codigo = $1 and not exists (select 1 from "ppto_DetalleItems" i where i.id_producto = producto.id)`, [code]);
      }
    }
  };

  beforeAll(async () => {
    process.env['PERMISOS_MODO'] = 'estricto';
    db = new pg.Client({ connectionString: process.env['DATABASE_URL'] });
    await db.connect();
    await crearUsuarioE2E(db);

    const fRes = await db.query(`select 1 from "ppto_Fases" where "IdpptoFase" = 'RESUMEN-CAT'`);
    habiaFaseResumen = (fRes.rowCount ?? 0) > 0;

    const cats = await db.query(`select id from categoria order by id limit 3`);
    catA = cats.rows[0].id;
    catB = cats.rows[1].id;
    catC = cats.rows[2].id;

    const prodsPrev = await db.query(`select codigo from producto where codigo = any($1::text[])`, [[`PPTO-CAT-${catA}`, `PPTO-CAT-${catB}`, `PPTO-CAT-${catC}`]]);
    codigosProductoPrevios = new Set(prodsPrev.rows.map((r: { codigo: string }) => r.codigo));

    await limpiar();

    const emp = (await db.query(`select id_empresa from empresas order by id_empresa limit 1`)).rows[0].id_empresa;
    idCc = (
      await db.query(
        `insert into "CentroCostos" (centro_costo, id_empresa, estado) values ('E2E-RCAT-CC', $1, 'Abierto') returning id`,
        [emp],
      )
    ).rows[0].id;
    idPpto = (
      await db.query(
        `insert into "ppto_Principal" ("IdPresupuesto", id_empresa, id_centro_costo, "Proyecto", estado_ppto, "CostoDirecto", "GGPorcentaje", "UtiliPorcentaje", "IncluyeIgv")
         values ($1, $2, $3, 'PROYECTO E2E RESUMEN', 'EN_DESARROLLO', 0, 0, 0, true) returning id`,
        [CODIGO, emp, idCc],
      )
    ).rows[0].id;

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
  });

  afterAll(async () => {
    await limpiar();
    await borrarUsuarioE2E(db);
    await db.end();
    await app?.close();
    if (modoAnterior === undefined) delete process.env['PERMISOS_MODO'];
    else process.env['PERMISOS_MODO'] = modoAnterior;
  });

  it('guarda resumen por categorías (incluidas dos filas de la misma categoría), actualiza montos y permite aprobar generando paquetes de Procura', async () => {
    const ini = await api().get(`/presupuestos/${CODIGO}/resumen-categorias`).expect(200);
    expect(ini.body.editable).toBe(true);
    expect(ini.body.tiene_detalle_avanzado).toBe(false);
    expect(ini.body.filas).toEqual([]);

    const g1 = await api()
      .put(`/presupuestos/${CODIGO}/resumen-categorias`)
      .send({
        monto_contractual: 5500,
        filas: [
          { id_categoria: catA, etiqueta: 'CARPINTERIA METALICA 1', monto_sin_igv: 1000 },
          { id_categoria: catA, etiqueta: 'CARPINTERIA METALICA 2', monto_sin_igv: 500 },
          { id_categoria: catB, etiqueta: 'CIVIL', monto_sin_igv: 2000 },
        ],
      })
      .expect(200);

    expect(g1.body.filas).toHaveLength(3);
    expect(g1.body.total_sin_igv).toBe('3500.00');
    expect(g1.body.total_con_igv).toBe('4130.00');
    expect(g1.body.monto_contractual).toBe('5500.00');
    expect(g1.body.tiene_detalle_avanzado).toBe(false);
    expect(g1.body.filas[0].etiqueta).toBe('CARPINTERIA METALICA 1');
    expect(g1.body.filas[1].etiqueta).toBe('CARPINTERIA METALICA 2');

    const gc1 = await db.query(`select monto::text as monto, vigente from gerencia_comercial where id_centro_costo = $1 order by id`, [idCc]);
    expect(gc1.rows).toEqual([{ monto: '5500.00', vigente: true }]);

    const cab1 = (await db.query(`select "CostoDirecto"::text as base, "CostoDirectoMeta"::text as meta from "ppto_Principal" where id = $1`, [idPpto])).rows[0];
    expect(Number(cab1.base)).toBe(3500);
    expect(Number(cab1.meta)).toBe(3500);

    // Editar un monto, el contractual y agregar una categoría más.
    const g2 = await api()
      .put(`/presupuestos/${CODIGO}/resumen-categorias`)
      .send({
        monto_contractual: 6000,
        filas: [
          { id_item: g1.body.filas[0].id_item, id_categoria: catA, etiqueta: 'CARPINTERIA METALICA 1', monto_sin_igv: 1200 },
          { id_item: g1.body.filas[1].id_item, id_categoria: catA, etiqueta: 'CARPINTERIA METALICA 2', monto_sin_igv: 500 },
          { id_item: g1.body.filas[2].id_item, id_categoria: catB, etiqueta: 'CIVIL', monto_sin_igv: 2000 },
          { id_categoria: catC, etiqueta: 'PINTURA', monto_sin_igv: 300 },
        ],
      })
      .expect(200);

    expect(g2.body.filas).toHaveLength(4);
    expect(g2.body.total_sin_igv).toBe('4000.00');
    expect(g2.body.total_con_igv).toBe('4720.00');
    expect(g2.body.monto_contractual).toBe('6000.00');

    const gc2 = await db.query(`select monto::text as monto, vigente from gerencia_comercial where id_centro_costo = $1 order by id`, [idCc]);
    expect(gc2.rows).toEqual([
      { monto: '5500.00', vigente: null },
      { monto: '6000.00', vigente: true },
    ]);

    // Aprobar debe pasar sin errores y Procura debe generar los paquetes automáticamente.
    await api().post(`/presupuestos/${CODIGO}/aprobar`).expect(200);
    const pq = await db.query(`select codigo, nombre, id_categoria from ppto_paquete where id_presupuesto = $1 order by id`, [idPpto]);
    expect(pq.rows.length).toBeGreaterThanOrEqual(3);
  });

  it('crea y edita una plantilla de Resumen por categorías y la aplica a un presupuesto sin mutar la plantilla al editar el presupuesto', async () => {
    const creada = await api()
      .post('/presupuestos/plantillas')
      .send({
        IdPlantilla: PLANTILLA_E2E,
        Nombre: 'E2E PLANTILLA RESUMEN',
        Descripcion: 'Prueba e2e',
        tipo: 'resumen_categorias',
        cargarCategoriasBase: true,
      })
      .expect(201);
    expect(creada.body.esResumenCategorias).toBe(true);

    const activas = await api().get('/presupuestos/plantillas/activas').expect(200);
    const enLista = activas.body.find((p: { IdPlantilla: string }) => p.IdPlantilla === PLANTILLA_E2E);
    expect(enLista?.esResumenCategorias).toBe(true);
    expect(enLista?.totalCategorias).toBe(20);

    const completaBase = await api().get(`/presupuestos/plantillas/${PLANTILLA_E2E}/completa`).expect(200);
    expect(completaBase.body.esResumenCategorias).toBe(true);
    expect(completaBase.body.fases).toHaveLength(1);
    expect(completaBase.body.fases[0].IdpptoFase).toBe('RESUMEN-CAT');
    expect(completaBase.body.fases[0].categorias).toHaveLength(20);

    // Actualizar filas incluyendo dos de la misma categoría con etiquetas distintas.
    const actualizada = await api()
      .put(`/presupuestos/plantillas/${PLANTILLA_E2E}/resumen-categorias`)
      .send({
        filas: [
          { id_categoria: catA, etiqueta: 'METALICA UNO', monto_sin_igv: 100 },
          { id_categoria: catA, etiqueta: 'METALICA DOS', monto_sin_igv: 200 },
        ],
      })
      .expect(200);
    expect(actualizada.body.fases[0].categorias).toHaveLength(2);
    expect(actualizada.body.fases[0].categorias[0].NombreCategoria).toBe('METALICA UNO');
    expect(actualizada.body.fases[0].categorias[1].NombreCategoria).toBe('METALICA DOS');

    // Crear un segundo presupuesto borrador, aplicar la plantilla y editar una etiqueta.
    const codigo2 = 'E2E-RCAT-P2';
    const emp = (await db.query(`select id_empresa from empresas order by id_empresa limit 1`)).rows[0].id_empresa;
    await db.query(
      `insert into "ppto_Principal" ("IdPresupuesto", id_empresa, id_centro_costo, "Proyecto", estado_ppto, "CostoDirecto", "GGPorcentaje", "UtiliPorcentaje", "IncluyeIgv")
       values ($1, $2, $3, 'PROYECTO E2E PLANTILLA', 'EN_DESARROLLO', 0, 0, 0, true)`,
      [codigo2, emp, idCc],
    );
    try {
      await api()
        .post(`/presupuestos/${codigo2}/aplicar-plantilla`)
        .send({ IdPlantilla: PLANTILLA_E2E, Modo: 'reemplazar' })
        .expect(201);

      const resAntes = await api().get(`/presupuestos/${codigo2}/resumen-categorias`).expect(200);
      expect(resAntes.body.tiene_detalle_avanzado).toBe(false);
      expect(resAntes.body.filas).toHaveLength(2);
      expect(resAntes.body.filas[0].etiqueta).toBe('METALICA UNO');

      await api()
        .put(`/presupuestos/${codigo2}/resumen-categorias`)
        .send({
          filas: [
            { id_item: resAntes.body.filas[0].id_item, id_categoria: catA, etiqueta: 'ETIQUETA CAMBIADA', monto_sin_igv: 150 },
            { id_item: resAntes.body.filas[1].id_item, id_categoria: catA, etiqueta: 'METALICA DOS', monto_sin_igv: 250 },
          ],
        })
        .expect(200);

      // La plantilla original debe conservar intacta su etiqueta.
      const plantillaDespues = await api().get(`/presupuestos/plantillas/${PLANTILLA_E2E}/completa`).expect(200);
      expect(plantillaDespues.body.fases[0].categorias[0].NombreCategoria).toBe('METALICA UNO');
    } finally {
      await db.query(`delete from "ppto_DetalleItems" where "IdPresupuesto" = $1`, [codigo2]);
      await db.query(`delete from "ppto_DetalleFasesCate" where "IdPresupuesto" = $1`, [codigo2]);
      await db.query(`delete from "ppto_DetalleFases" where "IdPresupuesto" = $1`, [codigo2]);
      await db.query(`delete from "ppto_Principal" where "IdPresupuesto" = $1`, [codigo2]);
    }
  });
});
