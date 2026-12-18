import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import 'dotenv/config';
import pg from 'pg';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module.js';
import { borrarCarpeta } from './../src/platform/archivos/archivos.js';
import { apiConSesion, borrarUsuarioE2E, crearUsuarioE2E } from './helpers/sesion.js';

/**
 * Plan 20 (F6) contra la BD de DATABASE_URL: registro único de comprobantes (duplicado, tope de la orden, anulación, archivos), recepción
 * con guía obligatoria o autorizada por Gerencia, conformidad de las órdenes de servicio y el aviso «sin comprobante» de Tesorería.
 * Crea sus datos (`E2E-CO-*`) y los elimina al final. Debe correr en serie con los demás e2e.
 */
describe('Comprobantes, recepción sin guía y conformidad (e2e)', () => {
  let app: INestApplication<App>;
  let db: pg.Client;
  let jwt: JwtService;
  const modoAnterior = process.env['PERMISOS_MODO'];

  let prov = 0;
  let provOtro = 0;
  let cc = 0;
  let producto = 0;
  let servicio = 0;
  let oc = 0; // total 1180 (10 x 100 + IGV)
  let ocLinea = 0;
  let ocSinGuia = 0;
  let ocSinGuiaLinea = 0;
  let os = 0;
  let osContratoVarias = 0;
  const ocIds: number[] = [];
  const carpetas: string[] = [];

  const api = () => apiConSesion(app);
  const sin = (sub: string, usuario: string) => {
    const auth = `Bearer ${jwt.sign({ sub, usuario, rol: 'E2E-CO-ROL' })}`;
    const server = app.getHttpServer();
    return { get: (u: string) => request(server).get(u).set('Authorization', auth), post: (u: string) => request(server).post(u).set('Authorization', auth) };
  };
  const hoy = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(new Date());
  const num = (v: unknown) => Number(v);

  async function crearOrden(clase: 'PRODUCTO' | 'SERVICIO', idAnexo: number, idProducto: number) {
    const r = await api()
      .post('/documentos/origen')
      .send({ id_anexo: idAnexo, id_centro_costo: cc, tipo_oc: clase, moneda_simbolo: 'S/', moneda_id: 'PEN', detalles: [{ id_producto: idProducto, cantidad: 10, precio: 100 }] })
      .expect(201);
    ocIds.push(r.body.id);
    return r.body as { id: number; total: string; detalles: Array<{ id: number }> };
  }

  beforeAll(async () => {
    process.env['PERMISOS_MODO'] = 'estricto';
    db = new pg.Client({ connectionString: process.env['DATABASE_URL'] });
    await db.connect();
    await crearUsuarioE2E(db);
    const anexo = async (tipo: string, nombre: string) =>
      (await db.query(`insert into anexos ("tipoAnexo", "Anexo", estado) values ($1, $2, true) returning id`, [tipo, nombre])).rows[0].id as number;
    prov = await anexo('Proveedor', 'E2E-CO Proveedor');
    provOtro = await anexo('Proveedor', 'E2E-CO Otro proveedor');
    const cliente = await anexo('Cliente', 'E2E-CO Cliente');
    cc = (await db.query(`insert into "CentroCostos" (centro_costo, estado, periodo, id_anexo) values ('E2E-CO-OBRA', 'ABIERTO', 2026, $1) returning id`, [cliente])).rows[0].id;
    const item = async (tipo: string) =>
      (
        await db.query(
          `insert into producto (codigo, descripcion, id_categoria, id_unidad_medida, tipo_producto)
           values ($1, $2, (select id from categoria order by id limit 1), 1, $3) returning id`,
          [`ZZ-CO-${Math.random().toString(36).slice(2, 8)}`, `${tipo} E2E-CO`, tipo],
        )
      ).rows[0].id as number;
    producto = await item('PRODUCTO');
    servicio = await item('SERVICIO');

    // Un usuario que solo puede registrar comprobantes desde Recepciones (no tiene el módulo de comprobantes).
    const rol = (await db.query(`insert into rol (nombre, descripcion, es_sistema) values ('E2E-CO-ROL', 'rol de prueba e2e', false) returning id`)).rows[0].id as number;
    await db.query(
      `insert into rol_permiso (rol_id, modulo_id, ver, crear, editar, eliminar, aprobar, anular)
       select $1, id, true, true, true, false, false, false from modulo where clave = 'almacen.recepciones'`,
      [rol],
    );
    await db.query(
      `insert into usuarios ("IdUsuario", "Nombres", "Usuario", "Clave", "Rol", activo, id_area) values ('E2E-CO-ALM', 'Almacenero e2e', 'e2e-co-alm', null, 'E2E-CO-ROL', true, null)`,
    );

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    jwt = app.get(JwtService, { strict: false });

    const a = await crearOrden('PRODUCTO', prov, producto);
    oc = a.id;
    ocLinea = a.detalles[0].id;
    const b = await crearOrden('PRODUCTO', prov, producto);
    ocSinGuia = b.id;
    ocSinGuiaLinea = b.detalles[0].id;
    os = (await crearOrden('SERVICIO', prov, servicio)).id;
    osContratoVarias = (await crearOrden('SERVICIO', prov, servicio)).id;
  });

  afterAll(async () => {
    process.env['PERMISOS_MODO'] = modoAnterior;
    if (!modoAnterior) delete process.env['PERMISOS_MODO'];
    if (ocIds.length > 0) {
      const docs = (await db.query('select id from almacen_documento where id_orden_compra = any($1)', [ocIds])).rows.map((x) => x.id);
      if (docs.length > 0) {
        await db.query('delete from almacen_kardex where id_documento = any($1)', [docs]).catch(() => undefined);
        await db.query('delete from almacen_documento_detalle where id_documento = any($1)', [docs]);
        await db.query('update almacen_documento set id_documento_anula = null where id_documento_anula = any($1)', [docs]);
        await db.query('delete from almacen_documento where id = any($1)', [docs]);
      }
      const cids = (await db.query('select id from comprobante where id_documento_origen = any($1)', [ocIds])).rows.map((x) => x.id);
      for (const c of cids) carpetas.push(`comprobantes/${c}`);
      await db.query('delete from conformidad_servicio where id_documento_origen = any($1)', [ocIds]);
      const cuotas = `(select v.id from valorizacion v join contrato_valorizacion c on c.id = v.id_contrato where c.id_documento_origen = any($1))`;
      await db.query(`delete from valorizacion_linea where id_valorizacion in ${cuotas}`, [ocIds]);
      await db.query(`delete from valorizacion_deductivo where id_valorizacion in ${cuotas}`, [ocIds]);
      await db.query(`delete from valorizacion where id in ${cuotas}`, [ocIds]);
      await db.query('delete from contrato_valorizacion where id_documento_origen = any($1)', [ocIds]);
      await db.query('delete from "ordenCompraDetalle" where id_orden_compra = any($1)', [ocIds]);
      await db.query('delete from "documentosOrigen" where id = any($1)', [ocIds]);
    }
    await db.query(`delete from stock_almacen where id_producto = any($1)`, [[producto, servicio]]);
    await db.query(`delete from producto where id = any($1)`, [[producto, servicio]]);
    await db.query(`delete from usuarios where "IdUsuario" = 'E2E-CO-ALM'`);
    await db.query(`delete from rol_permiso where rol_id in (select id from rol where nombre = 'E2E-CO-ROL')`);
    await db.query(`delete from rol where nombre = 'E2E-CO-ROL'`);
    await db.query(`delete from "CentroCostos" where id = $1`, [cc]);
    await db.query(`delete from anexos where id = any($1)`, [[prov, provOtro]]);
    await borrarUsuarioE2E(db);
    for (const c of carpetas) await borrarCarpeta(c);
    await db.end();
    await app?.close();
  });

  const comp = (extra: Record<string, unknown> = {}) => ({
    id_documento_origen: oc,
    tipo: 'FACTURA',
    serie: 'F001',
    numero: '100',
    fecha_emision: hoy(),
    importe: 500,
    ...extra,
  });

  it('registra un comprobante: serie y número, año de la fecha, importe y archivos opcionales (RN-13, RN-15)', async () => {
    const r = await api().post('/comprobantes').send(comp({ fecha_emision: '2026-03-15', observaciones: 'Primera entrega' })).expect(201);
    expect([r.body.tipo, r.body.serie, r.body.numero, r.body.numero_completo]).toEqual(['FACTURA', 'F001', '100', 'F001-100']);
    expect([r.body.anio, num(r.body.importe), r.body.estado, r.body.sin_archivo]).toEqual([2026, 500, 'VIGENTE', true]);
    expect(r.body.numero_orden).toBeTruthy();
    expect(r.body.proveedor).toBe('E2E-CO Proveedor');
    const lista = await api().get('/comprobantes').query({ id_documento_origen: oc }).expect(200);
    expect(lista.body.data.map((c: { id: number }) => c.id)).toContain(r.body.id);
    const sinArchivo = await api().get('/comprobantes').query({ id_documento_origen: oc, sin_archivo: 'true' }).expect(200);
    expect(sinArchivo.body.data.length).toBeGreaterThan(0);
  });

  it('valida el importe, la fecha y el tipo', async () => {
    await api().post('/comprobantes').send(comp({ numero: '101', importe: undefined })).expect(409); // factura sin importe
    await api().post('/comprobantes').send(comp({ numero: '102', importe: 0 })).expect(409);
    await api().post('/comprobantes').send(comp({ numero: '103', fecha_emision: '2999-01-01' })).expect(400);
    await api().post('/comprobantes').send(comp({ numero: '104', fecha_emision: '2026-02-30' })).expect(400);
    await api().post('/comprobantes').send(comp({ numero: '105', tipo: 'TICKET' })).expect(400);
    // Las guías no llevan importe.
    await api().post('/comprobantes').send(comp({ tipo: 'GUIA_REMISION', serie: 'T001', numero: '900', importe: 10 })).expect(409);
    const g = await api().post('/comprobantes').send(comp({ tipo: 'GUIA_REMISION', serie: 'T001', numero: '900', importe: undefined })).expect(201);
    expect(g.body.importe).toBeNull();
    await api().post('/comprobantes').send(comp({ id_documento_origen: 999999999 })).expect(404);
  });

  it('no repite un comprobante vigente del mismo proveedor, aunque sea de otra orden (RN-17)', async () => {
    const dup = await api().post('/comprobantes').send(comp()).expect(409);
    expect(dup.body.codigo).toBe('COMPROBANTE_DUPLICADO');
    const otraOrden = await api().post('/comprobantes').send(comp({ id_documento_origen: ocSinGuia, importe: 100 })).expect(409);
    expect(otraOrden.body.codigo).toBe('COMPROBANTE_DUPLICADO');
    // Mayúsculas y minúsculas son lo mismo.
    await api().post('/comprobantes').send(comp({ serie: 'f001' })).expect(409);
  });

  it('la suma de los comprobantes con importe no pasa del total de la orden; la nota de crédito resta (RN-14, RN-16)', async () => {
    const orden = (await api().get(`/documentos/origen/${oc}`).expect(200)).body;
    const total = num(orden.total);
    // Ya hay 500: lo que queda es total - 500.
    const exceso = await api().post('/comprobantes').send(comp({ numero: '200', importe: total - 500 + 1 })).expect(409);
    expect(exceso.body.codigo).toBe('COMPROBANTE_SUPERA_ORDEN');
    const resto = await api().post('/comprobantes').send(comp({ numero: '201', importe: total - 500 })).expect(201);
    // Está al tope: una nota de crédito deja lugar para otra factura.
    const nc = await api().post('/comprobantes').send(comp({ tipo: 'NOTA_CREDITO', serie: 'FC01', numero: '1', importe: 100 })).expect(201);
    expect(num(nc.body.importe)).toBe(-100);
    await api().post('/comprobantes').send(comp({ numero: '202', importe: 100.01 })).expect(409);
    await api().post('/comprobantes').send(comp({ numero: '202', importe: 100 })).expect(201);
    await api().post(`/comprobantes/${resto.body.id}/anular`).send({ motivo: 'Prueba de tope' }).expect(200);
  });

  it('corrige un comprobante y lo anula con motivo; el número anulado queda libre (RN-17)', async () => {
    const c = await api().post('/comprobantes').send(comp({ id_documento_origen: ocSinGuia, serie: 'B001', numero: '7', importe: 50 })).expect(201);
    const ed = await api().patch(`/comprobantes/${c.body.id}`).send({ tipo: 'BOLETA', serie: 'B001', numero: '8', fecha_emision: hoy(), importe: 60 }).expect(200);
    expect([ed.body.tipo, ed.body.numero, num(ed.body.importe)]).toEqual(['BOLETA', '8', 60]);
    await api().post(`/comprobantes/${c.body.id}/anular`).send({}).expect(400); // el motivo es obligatorio
    const an = await api().post(`/comprobantes/${c.body.id}/anular`).send({ motivo: 'Emitida por error' }).expect(200);
    expect([an.body.estado, an.body.motivo_anulacion]).toEqual(['ANULADO', 'EMITIDA POR ERROR']);
    await api().patch(`/comprobantes/${c.body.id}`).send({ tipo: 'BOLETA', serie: 'B001', numero: '9', fecha_emision: hoy(), importe: 60 }).expect(409);
    await api().post(`/comprobantes/${c.body.id}/anular`).send({ motivo: 'otra vez' }).expect(409);
    // Libre de nuevo: se puede registrar con el mismo número.
    await api().post('/comprobantes').send(comp({ id_documento_origen: ocSinGuia, tipo: 'BOLETA', serie: 'B001', numero: '8', importe: 60 })).expect(201);
    // Una orden con comprobantes (aunque estén anulados) no se elimina.
    const bloqueada = await api().delete(`/documentos/origen/${ocSinGuia}`).expect(409);
    expect(bloqueada.body.codigo).toBe('ORDEN_CON_COMPROBANTES');
  });

  it('sube hasta 5 archivos (JPG, PNG o PDF), los ve y los quita; no admite otros formatos (RN-13)', async () => {
    const c = await api().post('/comprobantes').send(comp({ id_documento_origen: ocSinGuia, serie: 'F002', numero: '1', importe: 10 })).expect(201);
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
    for (let i = 0; i < 5; i++) {
      await api().post(`/comprobantes/${c.body.id}/archivos`).attach('archivo', png, { filename: `foto${i}.png`, contentType: 'image/png' }).expect(201);
    }
    carpetas.push(`comprobantes/${c.body.id}`);
    const sexto = await api().post(`/comprobantes/${c.body.id}/archivos`).attach('archivo', png, { filename: 'sexta.png', contentType: 'image/png' }).expect(409);
    expect(sexto.body.codigo).toBe('ARCHIVOS_MAXIMOS');
    await api().post(`/comprobantes/${c.body.id}/archivos`).attach('archivo', Buffer.from('MZ'), { filename: 'virus.exe', contentType: 'application/octet-stream' }).expect(400);
    const det = (await api().get(`/comprobantes/${c.body.id}`).expect(200)).body;
    expect([det.archivos.length, det.sin_archivo]).toEqual([5, false]);
    await api().get(`/comprobantes/${c.body.id}/archivos/${det.archivos[0].id}`).expect(200);
    const q = await api().delete(`/comprobantes/${c.body.id}/archivos/${det.archivos[0].id}`).expect(200);
    expect(q.body.archivos).toHaveLength(4);
  });

  it('recibir sin guía: 409 GUIA_REQUERIDA; Gerencia lo autoriza con motivo y el ingreso queda «por regularizar» (RN-20, RN-69)', async () => {
    const base = { id_orden_compra: ocSinGuia, id_almacen: 1, fecha: hoy(), lineas: [{ id_orden_compra_detalle: ocSinGuiaLinea, cantidad: '2' }] };
    expect((await api().post('/almacen/recepciones').send(base).expect(409)).body.codigo).toBe('GUIA_REQUERIDA');

    // Quien solo recibe (sin «aprobar» en Recepciones) no autoriza; el Administrador sí.
    await sin('E2E-CO-ALM', 'e2e-co-alm').post(`/documentos/origen/${ocSinGuia}/autorizar-sin-guia`).send({ motivo: 'La entrega por guía llega luego' }).expect(403);
    await api().post(`/documentos/origen/${ocSinGuia}/autorizar-sin-guia`).send({}).expect(400);
    const aut = await api().post(`/documentos/origen/${ocSinGuia}/autorizar-sin-guia`).send({ motivo: 'La guía llega al cierre del mes' }).expect(200);
    expect(aut.body.por).toBe('e2e-admin');
    expect((await api().post(`/documentos/origen/${ocSinGuia}/autorizar-sin-guia`).send({ motivo: 'otra vez' }).expect(409)).body.codigo).toBe('YA_AUTORIZADA');
    await api().post(`/documentos/origen/${oc}/autorizar-sin-guia`).send({ motivo: 'x'.repeat(3) }).expect(200); // otra OC: independiente
    const sinOs = await api().post(`/documentos/origen/${os}/autorizar-sin-guia`).send({ motivo: 'no corresponde' }).expect(409);
    expect(sinOs.body.codigo).toBe('SOLO_ORDEN_DE_COMPRA');

    const r = await api().post('/almacen/recepciones').send(base).expect(201);
    expect([r.body.guia_remision, r.body.por_regularizar]).toEqual([null, true]);
    const pend = await api().get('/almacen/ingresos').query({ por_regularizar: 'true', pageSize: 50 }).expect(200);
    expect(pend.body.data.map((i: { id: number }) => i.id)).toContain(r.body.id);

    // Regularizar: se registra la guía sobre el ingreso y deja de estar pendiente.
    const g = await api().post('/comprobantes').send({ id_documento_origen: ocSinGuia, id_almacen_documento: r.body.id, tipo: 'GUIA_REMISION', serie: 'T777', numero: '55', fecha_emision: hoy() }).expect(201);
    expect(g.body.numero_ingreso).toBe(r.body.numero);
    const det = (await api().get(`/almacen/ingresos/${r.body.id}`).expect(200)).body;
    expect([det.guia_remision, det.por_regularizar]).toEqual(['T777-55', false]);
    const pend2 = await api().get('/almacen/ingresos').query({ por_regularizar: 'true', pageSize: 50 }).expect(200);
    expect(pend2.body.data.map((i: { id: number }) => i.id)).not.toContain(r.body.id);
  });

  it('la recepción con guía y factura registra los comprobantes; la misma factura en otra entrega de la misma orden se reutiliza (RN-18)', async () => {
    const guia1 = `T${Math.floor(Math.random() * 800) + 100}-${Date.now().toString().slice(-7)}`;
    const f1 = `F${Math.floor(Math.random() * 800) + 100}-${Date.now().toString().slice(-7)}`;
    const base = { id_orden_compra: oc, id_almacen: 1, fecha: hoy(), factura_numero: f1, factura_fecha: hoy() };
    const r1 = await api().post('/almacen/recepciones').send({ ...base, guia_remision: guia1, lineas: [{ id_orden_compra_detalle: ocLinea, cantidad: '2' }] }).expect(201);
    const r2 = await api().post('/almacen/recepciones').send({ ...base, guia_remision: guia1.replace('T', 'U'), lineas: [{ id_orden_compra_detalle: ocLinea, cantidad: '3' }] }).expect(201);
    const lista = (await api().get('/comprobantes').query({ id_documento_origen: oc, pageSize: 100 }).expect(200)).body.data as Array<{ tipo: string; numero_completo: string; id_almacen_documento: number | null }>;
    expect(lista.filter((c) => c.tipo === 'GUIA_REMISION' && c.numero_completo === guia1)).toHaveLength(1);
    expect(lista.filter((c) => c.tipo === 'FACTURA' && c.numero_completo === f1)).toHaveLength(1);
    expect(lista.find((c) => c.numero_completo === f1)?.id_almacen_documento).toBe(r1.body.id);
    expect(r2.body.factura_numero).toBe(f1);
    // Una guía repetida en OTRA orden del mismo proveedor es duplicado.
    const dup = await api()
      .post('/almacen/recepciones')
      .send({ id_orden_compra: ocSinGuia, id_almacen: 1, fecha: hoy(), guia_remision: guia1, lineas: [{ id_orden_compra_detalle: ocSinGuiaLinea, cantidad: '1' }] })
      .expect(409);
    expect(dup.body.codigo).toBe('COMPROBANTE_DUPLICADO');
    // PATCH de la factura del ingreso escribe en el registro único.
    const corregida = await api().patch(`/almacen/ingresos/${r1.body.id}/factura`).send({ factura_numero: `${f1}-B`, factura_fecha: hoy() }).expect(200);
    expect(corregida.body.factura_numero).toBe(`${f1}-B`);
    const despues = (await api().get('/comprobantes').query({ id_almacen_documento: r1.body.id, tipo: 'FACTURA' }).expect(200)).body.data as Array<{ numero_completo: string }>;
    expect(despues.map((c) => c.numero_completo)).toEqual([`${f1}-B`]);
  });

  it('el tablero suma por mes, obra y tipo, y lista las órdenes pagadas sin comprobante (RN-21, RN-22)', async () => {
    const r = await api().get('/comprobantes/resumen').query({ id_centro_costo: cc }).expect(200);
    expect(r.body.total_comprobantes).toBeGreaterThan(0);
    expect(r.body.por_obra.map((g: { etiqueta: string }) => g.etiqueta)).toContain('E2E-CO-OBRA');
    expect(r.body.por_tipo.some((g: { clave: string }) => g.clave === 'FACTURA')).toBe(true);
    expect(Array.isArray(r.body.pagadas_sin_comprobante)).toBe(true);
    const cajas = await api().get('/comprobantes/caja-chica').query({ id_centro_costo: cc }).expect(200);
    expect(Array.isArray(cajas.body)).toBe(true);
  });

  it('el comprobante se ve en Tesorería como «sin comprobante» solo mientras no hay factura, boleta ni recibo (RN-19)', async () => {
    const lista = async (id: number) => {
      const r = await api().get('/tesoreria/programacion/pendientes').query({ id_centro_costo: cc, pageSize: 100 }).expect(200);
      return (r.body.data as Array<{ id: number; sin_comprobante: boolean }>).find((d) => d.id === id);
    };
    const conFactura = await lista(oc);
    expect(conFactura?.sin_comprobante).toBe(false);
    const sinFactura = await lista(osContratoVarias);
    expect(sinFactura?.sin_comprobante).toBe(true);
  });

  it('conformidad de una OS: una sola por orden, sin mover stock; no aplica a una OC ni a una OS con varias valorizaciones (RN-09 a RN-11)', async () => {
    const pend = await api().get('/almacen/recepciones/pendientes').query({ clase: 'servicios' }).expect(200);
    expect((pend.body as Array<{ id: number }>).map((o) => o.id)).toContain(os);
    const stockAntes = (await db.query('select stock::numeric as s from producto where id = $1', [servicio])).rows[0].s;

    expect((await api().post('/almacen/recepciones/servicios').send({ id_documento_origen: oc }).expect(409)).body.codigo).toBe('SOLO_ORDEN_DE_SERVICIO');
    await api().post('/almacen/recepciones/servicios').send({ id_documento_origen: os, fecha: '2999-01-01' }).expect(400);
    const c = await api().post('/almacen/recepciones/servicios').send({ id_documento_origen: os, observacion: 'Servicio recibido a conformidad' }).expect(201);
    expect(c.body.numero).toMatch(/^CS-\d{6}$/);
    expect([c.body.id_documento_origen, c.body.cerro_contrato, c.body.dada_por]).toEqual([os, false, 'e2e-admin']);
    expect((await api().post('/almacen/recepciones/servicios').send({ id_documento_origen: os }).expect(409)).body.codigo).toBe('YA_CONFORME');
    expect((await db.query('select stock::numeric as s from producto where id = $1', [servicio])).rows[0].s).toBe(stockAntes);
    const pend2 = await api().get('/almacen/recepciones/pendientes').query({ clase: 'servicios' }).expect(200);
    expect((pend2.body as Array<{ id: number }>).map((o) => o.id)).not.toContain(os);
    const dadas = await api().get('/almacen/recepciones/servicios').query({ id_documento_origen: os }).expect(200);
    expect(dadas.body).toHaveLength(1);

    // Con varias valorizaciones la conformidad no aplica (RN-10) y la orden ni siquiera aparece como pendiente.
    await db.query(
      `insert into contrato_valorizacion (id_documento_origen, estado, adelanto_porcentaje, garantia_porcentaje, numero_valorizaciones, meses_garantia)
       values ($1, 'VIGENTE', 20, 10, 3, 3)`,
      [osContratoVarias],
    );
    const pend3 = await api().get('/almacen/recepciones/pendientes').query({ clase: 'servicios' }).expect(200);
    expect((pend3.body as Array<{ id: number }>).map((o) => o.id)).not.toContain(osContratoVarias);
    expect((await api().post('/almacen/recepciones/servicios').send({ id_documento_origen: osContratoVarias }).expect(409)).body.codigo).toBe('CONFORMIDAD_NO_APLICA');

    // Una orden de servicio con conformidad no se elimina.
    expect((await api().delete(`/documentos/origen/${os}`).expect(409)).body.codigo).toBe('ORDEN_CON_CONFORMIDAD');
  });

  it('pago simple al 100 % con los dos vistos: la conformidad cierra el contrato con una cuota final (RN-11)', async () => {
    const ordenPs = (await crearOrden('SERVICIO', prov, servicio)).id;
    await db.query(
      `insert into contrato_valorizacion (id_documento_origen, estado, adelanto_porcentaje, garantia_porcentaje, numero_valorizaciones, meses_garantia)
       values ($1, 'BORRADOR', 100, 0, 1, 0)`,
      [ordenPs],
    );
    // Sin los vistos el contrato no puede cerrarse.
    expect((await api().post('/almacen/recepciones/servicios').send({ id_documento_origen: ordenPs }).expect(409)).body.codigo).toBe('CONTRATO_SIN_VISTOS');
    await db.query(`update contrato_valorizacion set estado = 'VIGENTE' where id_documento_origen = $1`, [ordenPs]);
    const c = await api().post('/almacen/recepciones/servicios').send({ id_documento_origen: ordenPs }).expect(201);
    expect(c.body.cerro_contrato).toBe(true);
    const contrato = (await db.query(`select estado::text as estado, liquidado_en from contrato_valorizacion where id_documento_origen = $1`, [ordenPs])).rows[0];
    expect(contrato.estado).toBe('LIQUIDADO');
    const cuotas = (await db.query(`select tipo::text as tipo, estado::text as estado, avance_pct::numeric as avance from valorizacion where id_contrato = (select id from contrato_valorizacion where id_documento_origen = $1) order by id`, [ordenPs])).rows;
    expect(cuotas.some((q) => q.tipo === 'VALORIZACION' && q.estado === 'APROBADA' && Number(q.avance) === 100)).toBe(true);
  });
});
