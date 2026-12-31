import { INestApplication, ValidationPipe } from '@nestjs/common';
import { hoyLima } from '../src/features/operaciones-obra/shared/obra-shared.js';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import 'dotenv/config';
import pg from 'pg';
import request from 'supertest';
import { App } from 'supertest/types';
import { apiConSesion, borrarUsuarioE2E, crearUsuarioE2E, USUARIO_E2E } from './helpers/sesion.js';
import { AppModule } from './../src/app.module.js';

/**
 * Plan 20 (F3) contra la BD de DATABASE_URL: plantillas de FUR, envíos a la obra y su aprobación (un FUR y una OC por proveedor).
 * Crea sus datos (`E2E-EN-*`) y los elimina al final. Debe correr en serie con los demás e2e.
 */
describe('Envíos a la obra (e2e)', () => {
  let app: INestApplication<App>;
  let db: pg.Client;
  let jwt: JwtService;
  const modoAnterior = process.env['PERMISOS_MODO'];

  const CODIGO = 'E2E-EN-P1';
  let cc = 0;
  let ccSinPpto = 0;
  let cliente = 0;
  let provX = 0;
  let provY = 0;
  let trabajador = 0;
  let almacen = 0;
  let pA = 0; // 10 × 50
  let pB = 0; // 4 × 25 (hay stock)
  let pC = 0; // no está en el presupuesto
  let pD = 0; // equipo retornable (check list), hay 3 en el almacén
  let pE = 0; // material del cliente
  let idPlantilla = 0;
  let idEnvio = 0;

  const admin = () => apiConSesion(app);
  /** Quien prepara: solo «obra» (ver, crear, editar). */
  const preparador = () => {
    const auth = `Bearer ${jwt.sign({ sub: 'E2E-EN-PREP', usuario: 'e2e-en-prep', rol: 'E2E-EN-ROL' })}`;
    const server = app.getHttpServer();
    return {
      get: (url: string) => request(server).get(url).set('Authorization', auth),
      post: (url: string) => request(server).post(url).set('Authorization', auth),
      put: (url: string) => request(server).put(url).set('Authorization', auth),
    };
  };
  const envios = (resto = '') => `/operaciones/obra/${cc}/envios${resto}`;
  const lineaDe = (envio: { lineas: Array<{ id_producto: number }> }, id: number) => envio.lineas.find((l) => l.id_producto === id) as Record<string, string | number | boolean | null>;

  beforeAll(async () => {
    process.env['PERMISOS_MODO'] = 'estricto';
    db = new pg.Client({ connectionString: process.env['DATABASE_URL'] });
    await db.connect();
    await crearUsuarioE2E(db);

    const unidad = (await db.query(`select id from unidad_medida order by id limit 1`)).rows[0].id as number;
    const impact = (await db.query(`select id from categoria where codigo = 'IMPACT'`)).rows[0].id as number;
    const otra = (await db.query(`select id from categoria where codigo <> 'IMPACT' order by id limit 1`)).rows[0].id as number;
    almacen = (await db.query(`select id from almacen where estado = true order by id limit 1`)).rows[0].id as number;
    const producto = async (desc: string, categoria: number) =>
      (
        await db.query(`insert into producto (codigo, descripcion, id_categoria, id_unidad_medida, tipo_producto) values ($1, $2, $3, $4, 'PRODUCTO') returning id`, [
          `ZZ-EN-${Math.random().toString(36).slice(2, 8)}`,
          desc,
          categoria,
          unidad,
        ])
      ).rows[0].id as number;
    pA = await producto('PRODUCTO A DE PRUEBA ENVIOS', impact);
    pB = await producto('PRODUCTO B DE PRUEBA ENVIOS', impact);
    pC = await producto('PRODUCTO C DE PRUEBA ENVIOS', otra);
    pD = await producto('EQUIPO D DE PRUEBA ENVIOS', impact);
    pE = await producto('MATERIAL E DEL CLIENTE DE PRUEBA', impact);
    await db.query(`update producto set clase_inventario = 'EQUIPO_RETORNABLE' where id = $1`, [pD]);
    await db.query(`insert into stock_almacen (id_producto, id_almacen, cantidad) values ($1, $2, 3)`, [pD, almacen]);
    await db.query(`insert into stock_almacen (id_producto, id_almacen, cantidad) values ($1, $2, 4)`, [pB, almacen]);

    const anexo = async (tipo: string, nombre: string) =>
      (await db.query(`insert into anexos ("tipoAnexo", "Anexo", estado) values ($1, $2, true) returning id`, [tipo, nombre])).rows[0].id as number;
    provX = await anexo('Proveedor', 'E2E-EN Proveedor X');
    provY = await anexo('Proveedor', 'E2E-EN Proveedor Y');
    cliente = await anexo('Cliente', 'E2E-EN Cliente');
    trabajador = await anexo('Trabajador', 'E2E-EN Trabajador');
    await db.query(`insert into trabajador (id_anexo) values ($1)`, [trabajador]);
    await db.query(`update usuarios set id_trabajador = $1 where "IdUsuario" = $2`, [trabajador, USUARIO_E2E]);

    const rol = (await db.query(`insert into rol (nombre, descripcion, es_sistema) values ('E2E-EN-ROL', 'rol de prueba e2e', false) returning id`)).rows[0].id as number;
    await db.query(
      `insert into rol_permiso (rol_id, modulo_id, ver, crear, editar, eliminar, aprobar, anular) select $1, id, true, true, true, false, false, false from modulo where clave = 'obra'`,
      [rol],
    );
    await db.query(`insert into usuarios ("IdUsuario", "Nombres", "Usuario", "Clave", "Rol", activo, id_area) values ('E2E-EN-PREP', 'Preparador e2e envíos', 'e2e-en-prep', null, 'E2E-EN-ROL', true, null)`);

    cc = (await db.query(`insert into "CentroCostos" (centro_costo, estado, periodo, id_anexo) values ('E2E-EN-OBRA', 'ABIERTO', 2026, $1) returning id`, [cliente])).rows[0].id;
    ccSinPpto = (await db.query(`insert into "CentroCostos" (centro_costo, estado, periodo, id_anexo) values ('E2E-EN-SINPPTO', 'ABIERTO', 2026, $1) returning id`, [cliente])).rows[0].id;
    await db.query(`insert into "ppto_Fases" ("IdpptoFase", "FaseProyecto") values ('E2E-EN-F1', 'E2E EN FASE 1')`);
    await db.query(`insert into "ppto_FasesCategorias" ("IdpptoFaseCategoria", "IdpptoFase", "Descripcion") values ('E2E-EN-C1', 'E2E-EN-F1', 'E2E EN SUBFASE 1')`);

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    jwt = app.get(JwtService, { strict: false });

    // Presupuesto con el paquete «Implementación de tienda» (nace de la categoría IMPACT de los productos): A 10 × 50 y B 4 × 50 = 700.
    await admin().post('/presupuestos').send({ IdPresupuesto: CODIGO, id_centro_costo: cc, TipoPpto: 'Principal', Proyecto: 'E2E EN', Estado: 'PENDIENTE' }).expect(201);
    const lineas: Array<[number, number, number]> = [[pA, 10, 50], [pB, 4, 50]];
    const costo = lineas.reduce((a, [, q, p]) => a + q * p, 0);
    await db.query(`insert into "ppto_DetalleFases" ("IdPresupuestoDetalle", "IdPresupuesto", id_centro_costo, "IdpptoFase", "CostoDirecto") values ('E2E-EN-DF', $1, $2, 'E2E-EN-F1', $3)`, [CODIGO, cc, costo]);
    const sub = (
      await db.query(
        `insert into "ppto_DetalleFasesCate" ("IdPresupuestoDetalleCategoria", "IdPresupuesto", "IdPresupuestoDetalle", id_centro_costo, "IdpptoFase", "IdpptoFaseCategoria", "CostoDirecto")
         values ('E2E-EN-DC', $1, 'E2E-EN-DF', $2, 'E2E-EN-F1', 'E2E-EN-C1', $3) returning id`,
        [CODIGO, cc, costo],
      )
    ).rows[0].id as number;
    for (const [orden, [idProd, q, p]] of lineas.entries()) {
      await db.query(
        `insert into "ppto_DetalleItems" (id_detalle_categoria, "IdPresupuesto", id_producto, id_unidad_medida, "Cantidad", "CostoUnitario", "CostoTotal", "CostoTotalMeta", "Orden")
         values ($1, $2, $3, $4, $5, $6, $7, $7, $8)`,
        [sub, CODIGO, idProd, unidad, q, p, q * p, orden],
      );
    }
    await admin().post(`/presupuestos/${CODIGO}/aprobar`).expect(200);
  });

  afterAll(async () => {
    if (db) {
      const ccs = `(select id from "CentroCostos" where centro_costo like 'E2E-EN-%')`;
      const furs = `(select id from requerimiento where id_centro_costo in ${ccs})`;
      const ordenes = `(select id from "documentosOrigen" where id_centro_costo in ${ccs})`;
      await db.query(`delete from "ordenCompraDetalle" where id_orden_compra in ${ordenes}`);
      await db.query(`delete from "documentosOrigen" where id_centro_costo in ${ccs}`);
      await db.query(`update requerimiento set id_cotizacion_ganadora = null where id_centro_costo in ${ccs}`);
      await db.query(`delete from cotizacion where id_requerimiento in ${furs}`);
      await db.query(`delete from requerimiento where id_centro_costo in ${ccs}`);
      const prods = [pA, pB, pC, pD, pE];
      await db.query(`delete from almacen_prestamo_retorno where id_prestamo_detalle in (select id from almacen_prestamo_detalle where id_producto = any($1))`, [prods]);
      await db.query(`delete from almacen_prestamo_detalle where id_producto = any($1)`, [prods]);
      await db.query(`delete from almacen_prestamo where id_centro_costo in ${ccs}`);
      await db.query(`delete from almacen_kardex where id_producto = any($1)`, [prods]);
      await db.query(`delete from almacen_documento_detalle where id_producto = any($1)`, [prods]);
      await db.query(`delete from almacen_documento where id_centro_costo in ${ccs}`);
      await db.query(`delete from obra_envio where id_centro_costo in ${ccs}`);
      await db.query(`delete from plantilla_fur where id_cliente in (select id from anexos where "Anexo" like 'E2E-EN %')`);
      await db.query(`delete from obra_reprogramacion where id_centro_costo in ${ccs}`);
      await db.query(`delete from obra_evento where id_centro_costo in ${ccs}`);
      await db.query(`delete from obra_datos_generales where id_centro_costo in ${ccs}`);
      await db.query(`delete from obra_partida where id_centro_costo in ${ccs}`);
      await db.query(`delete from "ppto_Principal_Historial" where "IdPresupuesto" in (select "IdPresupuesto" from "ppto_Principal" where id_centro_costo in ${ccs})`);
      await db.query(`update "ppto_Principal" set id_version_de = null where id_centro_costo in ${ccs}`);
      await db.query(`delete from "ppto_Principal" where id_centro_costo in ${ccs}`);
      await db.query(`delete from "ppto_Fases" where "IdpptoFase" like 'E2E-EN-%'`);
      await db.query(`delete from "ppto_FasesCategorias" where "IdpptoFaseCategoria" like 'E2E-EN-%'`);
      await db.query(`delete from "CentroCostos" where centro_costo like 'E2E-EN-%'`);
      await db.query(`delete from usuarios where "IdUsuario" = 'E2E-EN-PREP'`);
      await db.query(`delete from rol where nombre = 'E2E-EN-ROL'`);
      await borrarUsuarioE2E(db);
      await db.query(`delete from trabajador where id_anexo in (select id from anexos where "Anexo" like 'E2E-EN %')`);
      await db.query(`delete from anexos where "Anexo" like 'E2E-EN %'`);
      await db.query(`delete from stock_almacen where id_producto = any($1)`, [prods]);
      await db.query(`delete from producto where id = any($1)`, [prods]);
      await db.end();
    }
    await app?.close();
    if (modoAnterior === undefined) delete process.env['PERMISOS_MODO'];
    else process.env['PERMISOS_MODO'] = modoAnterior;
  });

  // ---------------------------------------------------------------- plantillas

  it('una plantilla con una cantidad vacía es «Incompleta» y no se puede programar', async () => {
    const r = await admin()
      .post('/requerimientos/plantillas')
      .send({ id_cliente: cliente, numero_envio: 2, nombre: 'Materiales de la tienda', lineas: [{ id_producto: pA, cantidad: 10 }, { id_producto: pB }] })
      .expect(201);
    idPlantilla = r.body.id;
    // la lista (`GET requerimientos/plantillas`) no debe caer en `GET requerimientos/:id`
    const lista = await admin().get(`/requerimientos/plantillas?id_cliente=${cliente}&incluir_inactivas=true`).expect(200);
    expect(lista.body.some((p: { id: number }) => p.id === idPlantilla)).toBe(true);
    expect(r.body).toMatchObject({ estado: 'INCOMPLETA', total_lineas: 2, lineas_sin_cantidad: 1, nombre: 'MATERIALES DE LA TIENDA' });
    await admin().post('/requerimientos/plantillas').send({ id_cliente: cliente, numero_envio: 2, nombre: 'otra', lineas: [] }).expect(409);
    const e = await admin().post(envios()).send({ id_plantilla: idPlantilla, fecha_programada: '2026-12-30' }).expect(409);
    expect(e.body.codigo).toBe('PLANTILLA_INCOMPLETA');
  });

  it('completar las cantidades la deja «Completa»; el precio y el proveedor solo los cambia Logística', async () => {
    const r = await admin().put(`/requerimientos/plantillas/${idPlantilla}`).send({ lineas: [{ id_producto: pA, cantidad: 10 }, { id_producto: pB, cantidad: 4 }] }).expect(200);
    expect(r.body.estado).toBe('COMPLETA');
    expect(r.body.lineas_sin_precio).toBe(2);
    const precios = { lineas: [{ id_producto: pA, id_proveedor: provX, precio: 50 }, { id_producto: pB, id_proveedor: provY, precio: 25 }] };
    await preparador().put(`/requerimientos/plantillas/${idPlantilla}/precios`).send(precios).expect(403);
    const p = await admin().put(`/requerimientos/plantillas/${idPlantilla}/precios`).send(precios).expect(200);
    expect(p.body.lineas_sin_precio).toBe(0);
    expect(Number(p.body.lineas.find((l: { id_producto: number }) => l.id_producto === pA).precio)).toBe(50);
    // cambiar la lista conserva lo que Logística fijó
    const q = await admin().put(`/requerimientos/plantillas/${idPlantilla}`).send({ lineas: [{ id_producto: pA, cantidad: 12 }, { id_producto: pB, cantidad: 4 }] }).expect(200);
    expect(Number(q.body.lineas.find((l: { id_producto: number }) => l.id_producto === pA).precio)).toBe(50);
    await admin().put(`/requerimientos/plantillas/${idPlantilla}/precios`).send({ lineas: [{ id_producto: pC, precio: 1 }] }).expect(400);
  });

  // -------------------------------------------------------------------- envíos

  it('un envío pide un presupuesto aprobado con «Implementación de tienda» (RN-72)', async () => {
    const r = await admin().post(`/operaciones/obra/${ccSinPpto}/envios`).send({ id_plantilla: idPlantilla, fecha_programada: '2026-12-30' }).expect(409);
    expect(r.body.codigo).toBe('ENVIO_SIN_PAQUETE');
  });

  it('programar copia la lista, propone usar primero el stock y deja el envío «Listo para aprobar» si la plantilla trae precios', async () => {
    const r = await preparador().post(envios()).send({ id_plantilla: idPlantilla, fecha_programada: '2026-12-30' }).expect(201);
    idEnvio = r.body.id;
    expect(r.body).toMatchObject({ numero: 2, estado: 'LISTO_PARA_APROBAR', origen: 'EMPRESA', total_lineas: 2 });
    const d = (await preparador().get(envios(`/${idEnvio}`)).expect(200)).body;
    expect(lineaDe(d, pA)).toMatchObject({ cantidad: '12', cantidad_almacen: '0', a_comprar: '12' });
    // B: pide 4 y hay 4 en el almacén
    expect(lineaDe(d, pB)).toMatchObject({ cantidad: '4', cantidad_almacen: '4', a_comprar: '0', stock_disponible: '4' });
    expect(Number(r.body.monto_a_comprar)).toBe(600);
    await preparador().post(envios()).send({ id_plantilla: idPlantilla, numero: 2, fecha_programada: '2026-12-31' }).expect(409);
  });

  it('Operaciones agrega un producto sin precio y ajusta cantidades; el envío queda «Por definir precios»; los precios son de Logística', async () => {
    const r = await preparador()
      .put(envios(`/${idEnvio}`))
      .send({ lineas: [{ id_producto: pA, cantidad: 10 }, { id_producto: pB, cantidad: 4 }, { id_producto: pC, cantidad: 2 }] })
      .expect(200);
    expect(r.body.estado).toBe('POR_DEFINIR_PRECIOS');
    expect(lineaDe(r.body, pC)).toMatchObject({ agregado: true, precio: null, id_proveedor: null });
    expect(Number(lineaDe(r.body, pA).precio)).toBe(50);
    await preparador().put(envios(`/${idEnvio}/precios`)).send({ lineas: [{ id_producto: pC, id_proveedor: provY, precio: 10 }] }).expect(403);
    const p = await admin().put(envios(`/${idEnvio}/precios`)).send({ lineas: [{ id_producto: pC, id_proveedor: provX, precio: 10 }] }).expect(200);
    expect(p.body.estado).toBe('LISTO_PARA_APROBAR');
    await admin().put(envios(`/${idEnvio}/precios`)).send({ lineas: [{ id_producto: pA, id_proveedor: provY, precio: 50 }] }).expect(200);
  });

  it('aprobar exige el permiso, que no sea quien lo preparó y que a lo que se compra no le falte proveedor ni precio', async () => {
    await preparador().post(envios(`/${idEnvio}/aprobar`)).send({}).expect(403);
    // el administrador prepara y aprueba su propio envío: 409
    const propio = await admin().post(envios()).send({ numero: 7, fecha_programada: '2026-12-31', nombre: 'propio' }).expect(201);
    await admin().put(envios(`/${propio.body.id}`)).send({ lineas: [{ id_producto: pC, cantidad: 1 }] }).expect(200);
    const x = await admin().post(envios(`/${propio.body.id}/aprobar`)).send({}).expect(409);
    expect(x.body.codigo).toBe('APROBADOR_ES_PREPARADOR');
    await admin().post(envios(`/${propio.body.id}/anular`)).send({ motivo: 'prueba de anulación' }).expect(201);
    const a = (await admin().get(envios(`/${propio.body.id}`)).expect(200)).body;
    expect(a.estado).toBe('ANULADO');
    await admin().put(envios(`/${propio.body.id}`)).send({ nombre: 'x' }).expect(409);
  });

  it('al aprobar nacen un FUR aprobado y una OC por proveedor, con lo que sale del stock fuera de la compra', async () => {
    const r = await admin().post(envios(`/${idEnvio}/aprobar`)).send({});
    if (r.status !== 201) throw new Error(JSON.stringify(r.body));
    expect(r.body.estado).toBe('EN_COMPRA');
    expect(r.body.requerimientos).toHaveLength(2); // proveedor X (C) y proveedor Y (A); B sale del stock
    expect(r.body.documentos).toHaveLength(2);
    const furs = (await db.query(`select estado::text, origen::text, id_obra_envio, id_ppto_paquete from requerimiento where id_obra_envio = $1`, [idEnvio])).rows;
    expect(furs.every((f) => f.estado === 'APROBADO' && f.origen === 'ENVIO_OBRA' && f.id_ppto_paquete !== null)).toBe(true);
    const lineas = (
      await db.query(
        `select l."id_producto", l."Cantidad"::text as cantidad from "ordenCompraDetalle" l join "documentosOrigen" o on o.id = l.id_orden_compra
          join requerimiento r on r.id = o.id_requerimiento where r.id_obra_envio = $1 order by l.id_producto`,
        [idEnvio],
      )
    ).rows as Array<{ id_producto: number; cantidad: string }>;
    expect(lineas.map((l) => l.id_producto).sort()).toEqual([pA, pC].sort());
    expect(Number(lineas.find((l) => l.id_producto === pA)?.cantidad)).toBe(10);
    // la línea de B no se compra
    expect(lineas.some((l) => l.id_producto === pB)).toBe(false);
  });

  it('lo que se queda en la obra sale con PECOSA cargada a la subfase del paquete y el envío pasa a «Despacho parcial»', async () => {
    const p = (await admin().get(envios(`/${idEnvio}/pendientes`)).expect(200)).body;
    expect(p.salida.map((l: { id_producto: number }) => l.id_producto)).toEqual([pB]); // A y C esperan la compra
    expect(p.prestamo).toEqual([]);
    expect(p.id_ppto_detalle_categoria).not.toBeNull();
    const s = await admin().post(envios(`/${idEnvio}/salida`)).send({ id_almacen: almacen }).expect(201);
    expect(s.body.salida).toEqual([]);
    const d = (await admin().get(envios(`/${idEnvio}`)).expect(200)).body;
    expect(d.estado).toBe('DESPACHO_PARCIAL');
    expect(lineaDe(d, pB)).toMatchObject({ despachada: '4', pendiente_de_salida: '0' });
    const doc = (await db.query(`select d.motivo::text, d.id_obra_envio, dd.id_ppto_detalle_categoria, dd.id_envio_detalle from almacen_documento d join almacen_documento_detalle dd on dd.id_documento = d.id where d.id_obra_envio = $1`, [idEnvio])).rows;
    expect(doc).toHaveLength(1);
    expect(doc[0]).toMatchObject({ motivo: 'CONSUMO', id_obra_envio: idEnvio });
    expect(doc[0].id_ppto_detalle_categoria).not.toBeNull();
    expect(doc[0].id_envio_detalle).not.toBeNull();
    const nada = await admin().post(envios(`/${idEnvio}/salida`)).send({ id_almacen: almacen }).expect(409);
    expect(nada.body.codigo).toBe('NADA_PENDIENTE');
  });

  it('el check list: lo que retorna sale como préstamo hasta el fin vigente y su destino se registra (volvió, otra obra, no retornó)', async () => {
    // Todo se cuenta desde hoy: el préstamo es un despacho y su semana la mira la prueba del avance automático (RN-32).
    const hoy = hoyLima();
    const enDias = (n: number) => new Date(Date.parse(`${hoy}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
    await db.query(`update "CentroCostos" set fecha_inicio = '2026-01-05', fecha_fin_prog = $2::date where id = $1`, [cc, enDias(101)]);
    const e = await preparador().post(envios()).send({ numero: 1, fecha_programada: '2026-12-31', nombre: 'check list' }).expect(201);
    await preparador().put(envios(`/${e.body.id}`)).send({ lineas: [{ id_producto: pD, cantidad: 3, retorna: true }] }).expect(200);
    const ap = await admin().post(envios(`/${e.body.id}/aprobar`)).send({}).expect(201);
    expect(ap.body.requerimientos).toHaveLength(0); // sale del stock: no se compra
    const p = (await admin().get(envios(`/${e.body.id}/pendientes`)).expect(200)).body;
    expect(p.prestamo).toHaveLength(1);
    expect(p.salida).toHaveLength(0);
    // sin responsable ni residente en la obra: se pide
    await admin().post(envios(`/${e.body.id}/prestamo`)).send({ id_almacen: almacen, fecha_prestamo: hoy }).expect(400);
    await admin().post(envios(`/${e.body.id}/prestamo`)).send({ id_almacen: almacen, fecha_prestamo: hoy, id_responsable: trabajador }).expect(201);
    const pre = (await db.query(`select id, dias_autorizados, fecha_prevista_retorno::text as fin, id_obra_envio from almacen_prestamo where id_obra_envio = $1`, [e.body.id])).rows[0];
    expect(pre.dias_autorizados).toBe(101);
    expect(pre.fin).toBe(enDias(101));
    // Una reprogramación mueve el fin vigente y con él la fecha de retorno de lo prestado (RN-75).
    await admin().post(`/operaciones/obra/${cc}/reprogramaciones`).send({ desde: '2026-06-01', dias: 10, motivo: 'FUERZA_MAYOR', detalle: 'lluvias' }).expect(201);
    const movido = (await db.query(`select dias_autorizados, fecha_prevista_retorno::text as fin from almacen_prestamo where id_obra_envio = $1`, [e.body.id])).rows[0];
    expect(movido).toMatchObject({ dias_autorizados: 111, fin: enDias(111) });
    pre.dias_autorizados = movido.dias_autorizados;
    pre.fin = movido.fin;
    const d = (await admin().get(envios(`/${e.body.id}`)).expect(200)).body;
    expect(d.estado).toBe('DESPACHADO');
    const stock = (await db.query(`select cantidad_prestada::text as p from stock_almacen where id_producto = $1 and id_almacen = $2`, [pD, almacen])).rows[0];
    expect(Number(stock.p)).toBe(3);

    const r = (await admin().get(envios(`/${e.body.id}/retornos`)).expect(200)).body as Array<{ id_prestamo_detalle: number; pendiente: string }>;
    expect(r).toHaveLength(1);
    const linea = r[0].id_prestamo_detalle;
    const destino = (items: unknown[]) => admin().post(envios(`/${e.body.id}/retornos/destino`)).send({ destinos: items });
    // todo o nada: una línea pasada de cantidad no deja registrar la otra
    await destino([{ id_prestamo_detalle: linea, cantidad: 9, destino: 'VOLVIO' }]).expect(400);
    await destino([{ id_prestamo_detalle: linea, cantidad: 1, destino: 'NO_RETORNO' }]).expect(400); // sin motivo
    await destino([{ id_prestamo_detalle: linea, cantidad: 1, destino: 'OTRA_OBRA' }]).expect(400); // sin obra destino
    await destino([{ id_prestamo_detalle: linea, cantidad: 1, destino: 'VOLVIO', fecha: hoy }]).expect(200);
    const noRet = await destino([{ id_prestamo_detalle: linea, cantidad: 1, destino: 'NO_RETORNO', motivo: 'Se perdió en la tienda', fecha: hoy }]);
    if (noRet.status !== 200) throw new Error(JSON.stringify(noRet.body));
    const fin = await destino([{ id_prestamo_detalle: linea, cantidad: 1, destino: 'OTRA_OBRA', id_centro_costo_destino: ccSinPpto, id_responsable_destino: trabajador, fecha: hoy }]);
    if (fin.status !== 200) throw new Error(JSON.stringify(fin.body));
    expect(fin.body[0].destinos.map((x: { condicion: string }) => x.condicion)).toEqual(['OPERATIVO', 'NO_RETORNADO', 'OTRA_OBRA']);
    expect(fin.body[0].pendiente).toBe('0');
    expect(fin.body[0].estado_prestamo).toBe('CERRADO');
    expect(fin.body[0].destinos[2].id_prestamo_destino).not.toBeNull();
    // stock: 3 − 1 de baja = 2 en total; 1 sigue prestado (ahora a la otra obra) y 1 volvió
    const st = (await db.query(`select cantidad::text as c, cantidad_prestada::text as p from stock_almacen where id_producto = $1 and id_almacen = $2`, [pD, almacen])).rows[0];
    expect([Number(st.c), Number(st.p)]).toEqual([2, 1]);
    const otra = (await db.query(`select id_centro_costo, estado::text from almacen_prestamo where id = $1`, [fin.body[0].destinos[2].id_prestamo_destino])).rows[0];
    expect(otra).toMatchObject({ id_centro_costo: ccSinPpto, estado: 'ABIERTO' });
    const baja = (await db.query(`select motivo::text from almacen_documento where id_centro_costo = $1 and motivo = 'BAJA'`, [cc])).rows;
    expect(baja).toHaveLength(1);
  });

  it('el material del cliente se aprueba sin precio, ingresa sin costo y luego sale con PECOSA', async () => {
    const e = await preparador().post(envios()).send({ origen: 'CLIENTE', numero: 6, fecha_programada: '2026-12-31' }).expect(201);
    expect(e.body).toMatchObject({ origen: 'CLIENTE', nombre: 'MATERIAL DEL CLIENTE' });
    await preparador().put(envios(`/${e.body.id}`)).send({ lineas: [{ id_producto: pE, cantidad: 5 }] }).expect(200);
    const ap = await admin().post(envios(`/${e.body.id}/aprobar`)).send({}).expect(201);
    expect(ap.body).toMatchObject({ estado: 'EN_COMPRA', monto_a_comprar: '0' });
    expect(ap.body.requerimientos).toHaveLength(0);
    const p = (await admin().get(envios(`/${e.body.id}/pendientes`)).expect(200)).body;
    expect(p.ingreso).toHaveLength(1);
    expect(p.salida).toHaveLength(0);
    await admin().post(envios(`/${e.body.id}/ingreso-cliente`)).send({ id_almacen: almacen, lineas: [{ id_envio_detalle: p.ingreso[0].id_envio_detalle, cantidad: 9 }] }).expect(400);
    await admin().post(envios(`/${e.body.id}/ingreso-cliente`)).send({ id_almacen: almacen, documento_referencia: 'GR-CLIENTE-1' }).expect(201);
    const costo = (await db.query(`select dd.costo_unitario::text as c from almacen_documento_detalle dd join almacen_documento d on d.id = dd.id_documento where d.id_obra_envio = $1`, [e.body.id])).rows[0];
    expect(Number(costo.c)).toBe(0);
    const d = (await admin().get(envios(`/${e.body.id}`)).expect(200)).body;
    expect(d.estado).toBe('EN_ALMACEN');
    await admin().post(envios(`/${e.body.id}/salida`)).send({ id_almacen: almacen }).expect(201);
    expect((await admin().get(envios(`/${e.body.id}`)).expect(200)).body.estado).toBe('DESPACHADO');
  });

  it('después de aprobar no se cambian cantidades, precios ni proveedores (409 ENVIO_YA_APROBADO)', async () => {
    const a = await preparador().put(envios(`/${idEnvio}`)).send({ lineas: [{ id_producto: pA, cantidad: 1 }] }).expect(409);
    expect(a.body.codigo).toBe('ENVIO_YA_APROBADO');
    const b = await admin().put(envios(`/${idEnvio}/precios`)).send({ lineas: [{ id_producto: pA, precio: 99 }] }).expect(409);
    expect(b.body.codigo).toBe('ENVIO_YA_APROBADO');
    const c = await admin().post(envios(`/${idEnvio}/aprobar`)).send({}).expect(409);
    expect(c.body.codigo).toBe('ENVIO_YA_APROBADO');
    await admin().post(envios(`/${idEnvio}/anular`)).send({ motivo: 'ya aprobado' }).expect(409);
  });

  it('cerrar un envío aprobado con motivo lo deja «Cerrado con faltantes»', async () => {
    await admin().post(envios(`/${idEnvio}/cerrar`)).send({ motivo: 'x' }).expect(400);
    const r = await admin().post(envios(`/${idEnvio}/cerrar`)).send({ motivo: 'El cliente cambió el alcance' }).expect(201);
    expect(r.body.estado).toBe('CERRADO_CON_FALTANTES');
    expect(r.body.motivo_cierre).toContain('CAMBIÓ EL ALCANCE');
    await admin().post(envios(`/${idEnvio}/cerrar`)).send({ motivo: 'otra vez' }).expect(409);
  });

  it('un envío que pasa del Meta del paquete pide motivo (RN-44) y a lo que se compra le falta precio (409 ENVIO_SIN_PRECIO)', async () => {
    const e = await preparador().post(envios()).send({ numero: 3, fecha_programada: '2026-12-31', nombre: 'activos' }).expect(201);
    await preparador().put(envios(`/${e.body.id}`)).send({ lineas: [{ id_producto: pC, cantidad: 5 }] }).expect(200);
    const sinPrecio = await admin().post(envios(`/${e.body.id}/aprobar`)).send({}).expect(409);
    expect(sinPrecio.body.codigo).toBe('ENVIO_SIN_PRECIO');
    await admin().put(envios(`/${e.body.id}/precios`)).send({ lineas: [{ id_producto: pC, id_proveedor: provX, precio: 100 }] }).expect(200);
    const meta = await admin().post(envios(`/${e.body.id}/aprobar`)).send({}).expect(409);
    expect(meta.body.codigo).toBe('ENVIO_SOBRE_META');
    const ok = await admin().post(envios(`/${e.body.id}/aprobar`)).send({ motivo_sobre_meta: 'Cambio de alcance del cliente' }).expect(201);
    expect(ok.body.estado).toBe('EN_COMPRA');
  });

  it('un envío pide stock real: sacar de almacén más de lo que hay es 409 STOCK_INSUFICIENTE', async () => {
    const e = await preparador().post(envios()).send({ numero: 4, fecha_programada: '2026-12-31', nombre: 'stock' }).expect(201);
    await preparador().put(envios(`/${e.body.id}`)).send({ lineas: [{ id_producto: pB, cantidad: 9, cantidad_almacen: 9 }] }).expect(200);
    const r = await admin().post(envios(`/${e.body.id}/aprobar`)).send({}).expect(409);
    expect(r.body.codigo).toBe('STOCK_INSUFICIENTE');
    await preparador().put(envios(`/${e.body.id}`)).send({ lineas: [{ id_producto: pB, cantidad: 4, cantidad_almacen: 5 }] }).expect(400);
  });

  it('el listado trae cada envío con su estado', async () => {
    const l = (await preparador().get(envios()).expect(200)).body as Array<{ numero: number; estado: string }>;
    expect(l.map((x) => x.numero)).toEqual([1, 2, 3, 4, 6, 7]);
    expect(l.find((x) => x.numero === 2)?.estado).toBe('CERRADO_CON_FALTANTES');
    expect(l.find((x) => x.numero === 7)?.estado).toBe('ANULADO');
    // La liquidación de la obra exige envíos atendidos y lo prestado con destino (RN-47, RN-78).
    const liq = (await admin().get(`/operaciones/obra/${cc}/liquidacion`).expect(200)).body;
    const req = (codigo: string) => liq.requisitos.find((r: { codigo: string }) => r.codigo === codigo);
    expect(req('ENVIOS')).toMatchObject({ cumplido: false });
    expect(req('ENVIOS').mensaje).toContain('3 ACTIVOS');
    expect(req('RETORNOS')).toMatchObject({ cumplido: true });
    expect(USUARIO_E2E).toBeTruthy();
    expect(trabajador).toBeGreaterThan(0);
  });

  it('«Implementación de tienda» avanza sola con los envíos atendidos y lo escrito a mano manda (RN-32)', async () => {
    await db.query(`update "CentroCostos" set fecha_inicio = (now() at time zone 'America/Lima')::date - 14 where id = $1`, [cc]);
    await db.query(`insert into obra_datos_generales (id_centro_costo, estado_obra) values ($1, 'EN_EJECUCION') on conflict (id_centro_costo) do update set estado_obra = 'EN_EJECUCION'`, [cc]);
    const grilla = async () => (await admin().get(`/operaciones/obra/${cc}/actividades`).expect(200)).body;
    const fila = (g: { actividades: Array<{ codigo: string }> }) => g.actividades.find((a) => a.codigo === 'IMPLEMENTACION_TIENDA') as unknown as { avance: (number | null)[]; avance_automatico: (number | null)[] | null; real_acumulado: number };

    const conf = (await admin().put(`/operaciones/obra/${cc}/actividades/configuracion`).send({ modoAvance: 'ACTIVIDADES' }).expect(200)).body;
    const impl = fila(conf);
    expect(impl).toBeTruthy();
    const auto = impl.avance_automatico as (number | null)[];
    const semanas = auto.map((v, i) => [i + 1, v] as const).filter(([, v]) => v !== null);
    expect(semanas.length).toBeGreaterThan(0);
    expect(semanas.at(-1)![1]).toBeGreaterThan(0);
    expect(semanas.at(-1)![1]).toBeLessThan(100); // el envío 3 sigue abierto
    expect(impl.avance.every((v) => v === null)).toBe(true); // nada escrito a mano
    expect(impl.real_acumulado).toBe(semanas.at(-1)![1]);

    // Lo escrito a mano en una semana ya cerrada (el envío se despachó en la semana en curso) manda sobre lo automático.
    const semana = semanas[0][0] - 1;
    expect(semana).toBeGreaterThanOrEqual(1);
    await admin().put(`/operaciones/obra/${cc}/actividades/semanas/${semana}`).send({ lineas: [{ idActividad: (await grilla()).actividades.find((a: { codigo: string }) => a.codigo === 'IMPLEMENTACION_TIENDA').id_actividad, avance: 5 }] }).expect(200);
    const despues = fila(await grilla());
    expect(despues.avance[semana - 1]).toBe(5);
    expect(despues.avance_automatico).toEqual(auto);
  });

  it('un paquete «Por envíos» no se cotiza: Procura lo muestra «En envíos» con el avance de los envíos de la obra (RN-43)', async () => {
    const idPpto = (await db.query(`select id from "ppto_Principal" where "IdPresupuesto" = $1`, [CODIGO])).rows[0].id as number;
    const antes = (await admin().get(`/presupuestos/${idPpto}/paquetes`).expect(200)).body;
    const paquete = antes.paquetes.find((p: { modalidad: string; items: number }) => p.items > 0);
    expect(paquete.estado).toBe('SIN_COTIZAR');

    const r = (await admin().patch(`/presupuestos/${idPpto}/paquetes/${paquete.id}`).send({ modalidad: 'ENVIOS' }).expect(200)).body;
    const fila = r.paquetes.find((p: { id: number }) => p.id === paquete.id);
    expect(fila).toMatchObject({ modalidad: 'ENVIOS', estado: 'EN_ENVIOS', etapa: 'NO_COTIZA' });
    expect(fila.envios.total).toBeGreaterThanOrEqual(3);
    expect(fila.envios.atendidos).toBeGreaterThanOrEqual(1); // el envío 2 se cerró con faltantes
    expect(fila.envios.atendidos).toBeLessThan(fila.envios.total);
    expect(r.avance.cotiza.paquetes).toBe(0);

    // Un paquete que no se cotiza ya no se adjudica por cotización (PAQUETE_NO_COTIZA).
    const bandeja = (await admin().get('/procura').expect(200)).body as Array<{ id: number; por_estado: Record<string, number> }>;
    expect(bandeja.find((b) => b.id === idPpto)?.por_estado.EN_ENVIOS).toBe(1);

    await admin().patch(`/presupuestos/${idPpto}/paquetes/${paquete.id}`).send({ modalidad: 'COTIZA' }).expect(200);
  });
});
