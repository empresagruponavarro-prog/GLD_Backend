import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import 'dotenv/config';
import pg from 'pg';
import request from 'supertest';
import { App } from 'supertest/types';
import { cotizarPaquete } from './helpers/procura.js';
import { apiConSesion, borrarUsuarioE2E, crearUsuarioE2E } from './helpers/sesion.js';
import { AppModule } from './../src/app.module.js';
import { ampliarCuerpoDeHoja } from './../src/platform/http/cuerpo-hoja.js';

/**
 * Plan 22 · F1 (hoja del presupuesto), contra la BD de DATABASE_URL: guarda de una vez celdas de varias subfases, sin pisar lo que cambió otra
 * persona, y las acotaciones y subtítulos viajan a la versión nueva y desde la plantilla. Crea sus datos (`E2E-HJ-*`) y los elimina al final.
 */
describe('Hoja del presupuesto (e2e)', () => {
  let app: INestApplication<App>;
  let db: pg.Client;
  let producto = 0;
  let unidad = 0;
  let proveedor = 0;
  let idPpto = 0;
  let subs: number[] = [];
  /** a y b en la subfase 1; c en la subfase 2. */
  let a = 0;
  let b = 0;
  let c = 0;
  const P1 = 'E2E-HJ-P1';
  const modoAnterior = process.env['PERMISOS_MODO'];

  const api = () => apiConSesion(app);
  const guardar = (cambios: unknown[], codigo: string | number = P1) => api().put(`/presupuestos/${codigo}/hoja`).send({ cambios });
  const leer = async (codigo: string | number = P1) => (await api().get(`/presupuestos/${codigo}/meta`).expect(200)).body;
  const itemsDe = (arbol: any): any[] => arbol.fases.flatMap((f: any) => f.subfases.flatMap((s: any) => s.items));
  const verItem = async (id: number) => itemsDe(await leer()).find((i) => i.id === id);
  const estado = (valor: string) => db.query(`update "ppto_Principal" set estado_ppto = $2 where id = $1`, [idPpto, valor]);
  const base = async () => ({
    subs: (await db.query(`select "CostoDirecto"::float as v from "ppto_DetalleFasesCate" where "IdPresupuesto" = $1 order by id`, [P1])).rows.map((r) => r.v),
    fases: (await db.query(`select "CostoDirecto"::float as v from "ppto_DetalleFases" where "IdPresupuesto" = $1 order by id`, [P1])).rows.map((r) => r.v),
  });
  const linea = (extra: Record<string, unknown> = {}) => ({ id_producto: producto, id_unidad_medida: unidad, Cantidad: 10, CostoUnitario: 20, PrecioVenta: 30, ...extra });
  const guardarLista = (sub: number, items: unknown[]) => api().put(`/presupuestos/categorias-asignadas/${sub}/items`).send({ items });

  const limpiar = async () => {
    const ccs = `(select id from "CentroCostos" where centro_costo like 'E2E-HJ-%')`;
    const pptos = `(select id from "ppto_Principal" where id_centro_costo in ${ccs})`;
    await db.query(`update "ppto_DetalleItems" set id_ppto_cot_detalle_ganadora = null where "IdPresupuesto" in (select "IdPresupuesto" from "ppto_Principal" where id_centro_costo in ${ccs})`);
    await db.query(`delete from ppto_cotizacion where id_paquete in (select id from ppto_paquete where id_presupuesto in ${pptos})`);
    await db.query(`delete from "ppto_Principal_Historial" where "IdPresupuesto" in (select "IdPresupuesto" from "ppto_Principal" where id_centro_costo in ${ccs})`);
    await db.query(`update "ppto_Principal" set id_version_de = null where id_centro_costo in ${ccs}`);
    await db.query(`delete from "ppto_Principal" where id_centro_costo in ${ccs}`);
    await db.query(`delete from "ppto_Plantillas_Categorias" where "IdPlantillaFase" like 'E2E-HJ-%'`);
    await db.query(`delete from "ppto_Plantillas_Fases" where "IdPlantilla" like 'E2E-HJ-%'`);
    await db.query(`delete from "ppto_Plantillas" where "IdPlantilla" like 'E2E-HJ-%'`);
    await db.query(`delete from "ppto_Fases" where "IdpptoFase" like 'E2E-HJ-%'`);
    await db.query(`delete from "ppto_FasesCategorias" where "IdpptoFaseCategoria" like 'E2E-HJ-%'`);
    await db.query(`delete from "CentroCostos" where centro_costo like 'E2E-HJ-%'`);
    await borrarUsuarioE2E(db);
    await db.query(`delete from anexos where "Anexo" like 'E2E-HJ %'`);
    await db.query(`delete from producto where codigo like 'ZZ-HJ-%'`);
    await db.query(`delete from usuarios where "IdUsuario" = 'E2E-HJ'`);
    await db.query(`delete from rol where nombre = 'E2E-HJ-ROL'`);
  };

  beforeAll(async () => {
    process.env['PERMISOS_MODO'] = 'estricto';
    db = new pg.Client({ connectionString: process.env['DATABASE_URL'] });
    await db.connect();
    await limpiar();
    await crearUsuarioE2E(db);
    const rol = (await db.query(`insert into rol (nombre, descripcion, es_sistema) values ('E2E-HJ-ROL', 'rol de prueba e2e', false) returning id`)).rows[0].id;
    await db.query(
      `insert into rol_permiso (rol_id, modulo_id, ver, crear, editar, eliminar, aprobar, anular)
       select $1, id, true, false, false, false, false, false from modulo where clave = 'presupuestos'`,
      [rol],
    );
    await db.query(`insert into usuarios ("IdUsuario", "Nombres", "Usuario", "Clave", "Rol", activo) values ('E2E-HJ', 'Usuario e2e hoja', 'e2e-hj', null, 'E2E-HJ-ROL', true)`);
    unidad = (await db.query(`select id from unidad_medida order by id limit 1`)).rows[0].id;
    const categoria = (await db.query(`select id from categoria order by id limit 1`)).rows[0].id;
    producto = (
      await db.query(
        `insert into producto (codigo, descripcion, id_categoria, id_unidad_medida, tipo_producto) values ('ZZ-HJ-1', 'PARTIDA DE PRUEBA HOJA', $1, $2, 'PRODUCTO') returning id`,
        [categoria, unidad],
      )
    ).rows[0].id;
    const anexo = async (tipo: string, nombre: string) =>
      (await db.query(`insert into anexos ("tipoAnexo", "Anexo", estado) values ($1, $2, true) returning id`, [tipo, nombre])).rows[0].id as number;
    const cliente = await anexo('Cliente', 'E2E-HJ Cliente');
    proveedor = await anexo('Proveedor', 'E2E-HJ Proveedor');
    const cc = (
      await db.query(
        `insert into "CentroCostos" (centro_costo, estado, fecha_inicio, fecha_fin_prog, periodo, id_anexo) values ('E2E-HJ-OBRA', 'ABIERTO', '2026-06-01', '2026-08-01', 2026, $1) returning id`,
        [cliente],
      )
    ).rows[0].id;
    await db.query(`insert into "ppto_Fases" ("IdpptoFase", "FaseProyecto") values ('E2E-HJ-F1', 'E2E HJ FASE 1'), ('E2E-HJ-F2', 'E2E HJ FASE 2')`);
    await db.query(
      `insert into "ppto_FasesCategorias" ("IdpptoFaseCategoria", "IdpptoFase", "Descripcion")
       values ('E2E-HJ-C1', 'E2E-HJ-F1', 'E2E HJ CAPITULO 1'), ('E2E-HJ-C2', 'E2E-HJ-F1', 'E2E HJ CAPITULO 2'), ('E2E-HJ-C3', 'E2E-HJ-F2', 'E2E HJ CAPITULO 3')`,
    );

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    ampliarCuerpoDeHoja(app);
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();

    await api().post('/presupuestos').send({ IdPresupuesto: P1, id_centro_costo: cc, TipoPpto: 'Principal', Proyecto: 'E2E HJ', Estado: 'PENDIENTE' }).expect(201);
    await api().post('/presupuestos/fases-asignadas').send({ IdPresupuestoDetalle: 'E2E-HJ-DF', IdPresupuesto: P1, IdpptoFase: 'E2E-HJ-F1', id_centro_costo: cc }).expect(201);
    for (const n of [1, 2]) {
      const { body } = await api()
        .post('/presupuestos/categorias-asignadas')
        .send({
          IdPresupuestoDetalleCategoria: `E2E-HJ-DC${n}`,
          IdPresupuesto: P1,
          IdPresupuestoDetalle: 'E2E-HJ-DF',
          IdpptoFaseCategoria: `E2E-HJ-C${n}`,
          IdpptoFase: 'E2E-HJ-F1',
          id_centro_costo: cc,
        })
        .expect(201);
      subs.push(body.id);
    }
    idPpto = (await db.query(`select id from "ppto_Principal" where "IdPresupuesto" = $1`, [P1])).rows[0].id;
    [a, b] = (await guardarLista(subs[0], [linea(), linea({ Cantidad: 5, CostoUnitario: 40 })]).expect(200)).body.items.map((i: any) => i.id);
    [c] = (await guardarLista(subs[1], [linea({ Cantidad: 2, CostoUnitario: 100 })]).expect(200)).body.items.map((i: any) => i.id);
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

  it('guarda de una vez celdas de dos subfases y deja al día el Base, el Meta y la respuesta', async () => {
    const { body } = await guardar([
      { id: a, antes: { Cantidad: 10, CostoUnitario: 20, Acotacion: null }, Cantidad: 10.62, CostoUnitario: 18, Acotacion: 'Solo retiro' },
      { id: c, antes: { CostoUnitarioMeta: null, Subtitulo: null }, CostoUnitarioMeta: 90, Subtitulo: 'Zapata' },
    ]).expect(200);
    expect(body.guardados).toBe(2);
    // Base: 10.62 × 18 = 191.16, 5 × 40 = 200 y 2 × 100 = 200. Meta: c pasa a 2 × 90 = 180.
    expect(body.totales).toMatchObject({ base: '591.16', meta: '571.16', diferencia: '-20.00' });
    const porId = new Map(itemsDe(body).map((i) => [i.id, i]));
    expect(porId.get(a)).toMatchObject({ cantidad: '10.62', pu_base: '18.00', total_base: '191.16', acotacion: 'SOLO RETIRO', subtitulo: null, tiene_metrado: false });
    expect(porId.get(c)).toMatchObject({ pu_base: '100.00', pu_meta: '90.00', pu_meta_propio: true, total_meta: '180.00', subtitulo: 'ZAPATA' });
    expect(porId.get(b)).toMatchObject({ cantidad: '5.00', pu_base: '40.00' });
    expect(await base()).toEqual({ subs: [391.16, 200], fases: [591.16] });
    const { guardados: _g, reprorrateo: _r, ...arbol } = body;
    expect(await leer()).toEqual(arbol);
    // La lista ve lo mismo que la hoja.
    const lista = (await api().get(`/presupuestos/categorias-asignadas/${subs[0]}/items`).expect(200)).body;
    expect(lista).toMatchObject({ costoTotal: 391.16, items: [{ Cantidad: 10.62, VentaTotal: 318.6, Acotacion: 'SOLO RETIRO' }, { Cantidad: 5 }] });
  });

  it('repetir el mismo guardado no cambia nada, y también se puede por el id numérico', async () => {
    const { body } = await guardar([{ id: a, antes: { Cantidad: 10 }, Cantidad: 10.62 }], idPpto).expect(200);
    expect(body.guardados).toBe(0);
  });

  it('si otra persona cambió la celda, no guarda nada y devuelve los tres valores (D-7)', async () => {
    const { body } = await guardar([
      { id: b, antes: { Cantidad: 5 }, Cantidad: 6 },
      { id: a, antes: { Cantidad: 10 }, Cantidad: 12 },
      { id: 999999999, antes: { Cantidad: 1 }, Cantidad: 2 },
    ]).expect(409);
    expect(body.codigo).toBe('HOJA_DESACTUALIZADA');
    expect(body.conflictos).toEqual([
      { id: a, descripcion: 'PARTIDA DE PRUEBA HOJA', eliminado: false, campos: [{ campo: 'Cantidad', antes: 10, actual: 10.62, nuevo: 12 }] },
      { id: 999999999, descripcion: null, eliminado: true, campos: [] },
    ]);
    expect((await verItem(b)).cantidad).toBe('5.00');
  });

  it('dos guardados a la vez sobre la misma celda: entra uno y el otro recibe el aviso', async () => {
    const r = await Promise.all([7, 8].map((n) => guardar([{ id: b, antes: { Cantidad: 5 }, Cantidad: n }])));
    expect(r.map((x) => x.status).sort()).toEqual([200, 409]);
    const quedo = r[0].status === 200 ? 7 : 8;
    expect(Number((await verItem(b)).cantidad)).toBe(quedo);
    await guardar([{ id: b, antes: { Cantidad: quedo }, Cantidad: 5 }]).expect(200);
  });

  it('rechaza datos inválidos', async () => {
    const antes = { Cantidad: 5 };
    expect((await guardar([{ id: b, antes, Cantidad: 6 }, { id: b, antes, Cantidad: 7 }]).expect(400)).body.codigo).toBe('ITEMS_REPETIDOS');
    expect((await guardar([{ id: b, antes: {}, Cantidad: 6 }]).expect(400)).body.codigo).toBe('FALTA_VALOR_ANTERIOR');
    await guardar([]).expect(400);
    await guardar([{ id: b, Cantidad: 6 }]).expect(400);
    await guardar([{ id: b, antes, Cantidad: -1 }]).expect(400);
    await guardar([{ id: b, antes, Cantidad: 1.234 }]).expect(400);
    await guardar([{ id: b, antes, Cantidad: null }]).expect(400);
    await guardar([{ id: b, antes, Cantidad: '6' }]).expect(400);
    await guardar([{ id: b, antes: { CostoUnitarioMeta: null }, CostoUnitarioMeta: 0 }]).expect(400);
    await guardar([{ id: b, antes: { Acotacion: null }, Acotacion: 'X'.repeat(501) }]).expect(400);
    await guardar([{ id: b, antes, Cantidad: 6 }], 'E2E-HJ-NO-EXISTE').expect(404);
    expect((await verItem(b)).cantidad).toBe('5.00');
  });

  it('la cantidad de un ítem con metrado no se escribe, pero sí su precio', async () => {
    const metrado = { tipo_calculo: 'LONGITUD', lineas: [{ clase: 'MEDIDA', largo: 4 }] };
    await guardarLista(subs[1], [linea({ id: c, CostoUnitario: 100, metrado })]).expect(200);
    const { body } = await guardar([
      { id: b, antes: { Cantidad: 5 }, Cantidad: 6 },
      { id: c, antes: { Cantidad: 4 }, Cantidad: 9 },
    ]).expect(409);
    expect(body).toMatchObject({ codigo: 'CANTIDAD_CON_METRADO', items: [{ id: c }] });
    expect((await verItem(b)).cantidad).toBe('5.00');
    await guardar([{ id: c, antes: { CostoUnitario: 100 }, CostoUnitario: 110 }]).expect(200);
    expect(await verItem(c)).toMatchObject({ tiene_metrado: true, cantidad: '4.00', total_base: '440.00', total_meta: '360.00' });
    await guardarLista(subs[1], [linea({ id: c, Cantidad: 2, CostoUnitario: 100, metrado: null })]).expect(200);
  });

  it('la lista, que no manda los textos, no los borra; mandarlos vacíos sí', async () => {
    const textos = async () => (await db.query(`select "Acotacion" as a, "Subtitulo" as s from "ppto_DetalleItems" where id = $1`, [c])).rows[0];
    expect(await textos()).toEqual({ a: null, s: 'ZAPATA' });
    await guardarLista(subs[1], [linea({ id: c, Cantidad: 2, CostoUnitario: 100, Subtitulo: '', Acotacion: 'incluye flete' })]).expect(200);
    expect(await textos()).toEqual({ a: 'INCLUYE FLETE', s: null });
    await guardar([{ id: c, antes: { Subtitulo: null }, Subtitulo: 'Zapata' }]).expect(200);
  });

  it('un cuerpo de más de 100 KB entra en la hoja, y solo en ella', async () => {
    const relleno = 'x'.repeat(150_000);
    const r = await guardar([{ id: b, antes: { Cantidad: 5, relleno }, Cantidad: 5 }]);
    expect([r.status, r.body.guardados]).toEqual([200, 0]);
    expect((await api().put(`/presupuestos/categorias-asignadas/${subs[0]}/items`).send({ items: [], relleno })).status).toBe(413);
    expect((await guardar([{ id: b, antes: { Cantidad: 5, relleno: 'x'.repeat(2_200_000) }, Cantidad: 5 }])).status).toBe(413);
  });

  it('un precio Meta reparte de nuevo la cotización de un paquete que cruza dos subfases', async () => {
    await estado('APROBADO');
    expect((await api().post(`/presupuestos/${idPpto}/paquetes/generar`)).status).toBeLessThan(300);
    const paquetes = (await db.query(`select distinct id_paquete as id from "ppto_DetalleItems" where "IdPresupuesto" = $1`, [P1])).rows;
    expect(paquetes).toHaveLength(1);
    const { id: idCot } = await cotizarPaquete(api(), idPpto, paquetes[0].id, proveedor, '1000');
    await estado('EN_DESARROLLO');
    const montos = async () =>
      Object.fromEntries(
        (await db.query(`select id_ppto_item as id, round(cantidad * precio_unitario, 2)::float as m from ppto_cotizacion_detalle where id_cotizacion = $1`, [idCot])).rows.map((r) => [r.id, r.m]),
      );
    const actual = itemsDe(await leer());
    const meta = (id: number) => (actual.find((i) => i.id === id).pu_meta_propio ? Number(actual.find((i) => i.id === id).pu_meta) : null);
    // Metas nuevos: a 10.62 × 100 = 1 062, b 5 × 100 = 500 y c 2 × 219 = 438 → 2 000 en total: a cada uno la mitad de su Meta.
    const { body } = await guardar([
      { id: a, antes: { CostoUnitarioMeta: meta(a) }, CostoUnitarioMeta: 100 },
      { id: b, antes: { CostoUnitarioMeta: meta(b) }, CostoUnitarioMeta: 100 },
      { id: c, antes: { CostoUnitarioMeta: meta(c) }, CostoUnitarioMeta: 219 },
    ]).expect(200);
    expect(body.reprorrateo).toEqual({ actualizadas: 1, omitidas: [] });
    expect(await montos()).toEqual({ [a]: 531, [b]: 250, [c]: 219 });

    // Una acotación no toca el reparto; una cantidad tampoco (Procura escribirá el total nuevo).
    const nota = await guardar([{ id: a, antes: { Acotacion: 'SOLO RETIRO' }, Acotacion: 'RETIRO Y ELIMINACION' }]).expect(200);
    expect(nota.body.reprorrateo).toEqual({ actualizadas: 0, omitidas: [] });
  });

  it('aprobado no se puede guardar, y sin permiso de editar tampoco', async () => {
    const cambio = [{ id: b, antes: { Cantidad: 5 }, Cantidad: 6 }];
    const token = app.get(JwtService, { strict: false }).sign({ sub: 'E2E-HJ', usuario: 'e2e-hj', rol: 'E2E-HJ-ROL' });
    const soloVer = request(app.getHttpServer());
    await soloVer.get(`/presupuestos/${P1}/meta`).set('Authorization', `Bearer ${token}`).expect(200);
    await soloVer.put(`/presupuestos/${P1}/hoja`).set('Authorization', `Bearer ${token}`).send({ cambios: cambio }).expect(403);
    await estado('APROBADO');
    expect((await guardar(cambio).expect(409)).body.codigo).toBe('PRESUPUESTO_NO_EDITABLE');
  });

  it('la versión nueva copia acotaciones y subtítulos', async () => {
    const { body } = await api().post(`/presupuestos/${idPpto}/nueva-version`).send({}).expect(201);
    const copia = itemsDe(await leer(body.id_presupuesto));
    expect(copia.map((i) => [i.acotacion, i.subtitulo])).toEqual([
      ['RETIRO Y ELIMINACION', null],
      [null, null],
      ['INCLUYE FLETE', 'ZAPATA'],
    ]);
    await estado('EN_DESARROLLO');
  });

  it('la plantilla guarda los textos, los conserva al fusionarse y los lleva al presupuesto', async () => {
    const crear = async (sufijo: string) => {
      await db.query(`insert into "ppto_Plantillas" ("IdPlantilla", "Nombre") values ($1, $1)`, [`E2E-HJ-${sufijo}`]);
      await db.query(`insert into "ppto_Plantillas_Fases" ("IdPlantillaFase", "IdPlantilla", "IdpptoFase", "Orden") values ($1, $2, 'E2E-HJ-F2', 0)`, [`E2E-HJ-F${sufijo}`, `E2E-HJ-${sufijo}`]);
    };
    await crear('PL');
    await crear('PD');
    const cat = (await db.query(`insert into "ppto_Plantillas_Categorias" ("IdPlantillaFase", "IdpptoFaseCategoria") values ('E2E-HJ-FPL', 'E2E-HJ-C3') returning id`)).rows[0].id;
    const { body } = await api()
      .put(`/presupuestos/plantillas/categorias/${cat}/items`)
      .send({ items: [linea({ Acotacion: 'incluye pintura', Subtitulo: 'Rampa' })] })
      .expect(200);
    expect(body.items[0]).toMatchObject({ Acotacion: 'INCLUYE PINTURA', Subtitulo: 'RAMPA' });
    expect((await api().post('/presupuestos/plantillas/E2E-HJ-PD/fusionar').send({ IdPlantillaOrigen: 'E2E-HJ-PL' })).status).toBeLessThan(300);
    await api().post(`/presupuestos/${P1}/aplicar-plantilla`).send({ IdPlantilla: 'E2E-HJ-PD' }).expect(201);
    const nuevos = (await leer()).fases.at(-1).subfases[0].items;
    expect(nuevos.map((i: any) => [i.acotacion, i.subtitulo])).toEqual([['INCLUYE PINTURA', 'RAMPA']]);
  });
});
