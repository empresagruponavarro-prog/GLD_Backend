import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import 'dotenv/config';
import pg from 'pg';
import { App } from 'supertest/types';
import { apiConSesion, borrarUsuarioE2E, crearUsuarioE2E } from './helpers/sesion.js';
import { AppModule } from './../src/app.module.js';
import { borrarCarpeta } from './../src/platform/archivos/archivos.js';
import { carpetaCotizacion } from './../src/features/requerimientos/cotizaciones/archivos-cotizacion.js';
import { guiaUnica } from './helpers/comprobantes.js';

/**
 * Flujo de compras contra la BD de DATABASE_URL:
 * FUR -> aprobacion -> documento origen (OC) -> recepcion en almacen -> kardex.
 * Crea sus propios productos (ZZ-FUR-*), requerimientos y OC, y los elimina al final.
 */
describe('Compras: FUR, OC y recepción (e2e)', () => {
  let app: INestApplication<App>;
  let db: pg.Client;
  let trabajadorId = 0;
  let proveedorId = 0;
  let centroCostoId = 0;
  let productoId = 0;
  let servicioId = 0;
  const requerimientoIds: number[] = [];
  const ocIds: number[] = [];
  const carpetas: string[] = [];

  const api = () => apiConSesion(app);
  const num = (v: string | number) => Number(v);

  async function crearItem(tipo: 'PRODUCTO' | 'SERVICIO'): Promise<number> {
    const r = await db.query(
      `insert into producto (codigo, descripcion, id_categoria, id_unidad_medida, tipo_producto)
       values ($1, $2, (select id from categoria order by id limit 1), 1, $3) returning id`,
      [`ZZ-FUR-${Math.random().toString(36).slice(2, 8)}`, `${tipo} DE PRUEBA FUR`, tipo],
    );
    return r.rows[0].id;
  }

  async function crearFur(lineas: Array<{ id_producto: number; cantidad: string }>, extra: Record<string, unknown> = {}) {
    const res = await api()
      .post('/requerimientos')
      .send({
        fecha: '2026-10-10',
        id_centro_costo: centroCostoId,
        id_solicitante: trabajadorId,
        justificacion: 'Prueba e2e del flujo de compras',
        lineas,
        ...extra,
      })
      .expect(201);
    requerimientoIds.push(res.body.id);
    return res.body;
  }

  /** Registra la cotizacion de un proveedor para todas las lineas del FUR y cierra el cuadro comparativo. */
  async function cotizarYCerrar(id: number): Promise<number> {
    const fur = (await api().get(`/requerimientos/${id}`).expect(200)).body;
    const cot = await api()
      .post(`/requerimientos/${id}/cotizaciones`)
      .send({
        id_proveedor: proveedorId,
        fecha: '2026-10-10',
        moneda_id: 'PEN',
        moneda_simbolo: 'S/',
        forma_pago: 'Contado',
        lineas: fur.lineas.map((l: { id: number; cantidad: string }) => ({
          id_requerimiento_detalle: l.id,
          cantidad: l.cantidad,
          precio_unitario: '20',
        })),
      })
      .expect(201);
    await api().post(`/requerimientos/${id}/cerrar-cotizacion`).send({}).expect(200);
    return cot.body.id;
  }

  /**
   * Envia, cotiza y aprueba. La aprobacion genera OC/OS; como estos tests prueban la OC creada a mano desde el FUR,
   * se anulan los documentos generados (el saldo del FUR se libera) salvo que `conservar` sea true.
   */
  async function aprobarFur(id: number, lineas?: Array<{ id_detalle: number; cantidad_aprobada: string }>, conservar = false) {
    await api().post(`/requerimientos/${id}/enviar`).send({}).expect(200);
    const idCot = await cotizarYCerrar(id);
    const res = await api()
      .post(`/requerimientos/${id}/aprobar`)
      .send({ id_aprobador: trabajadorId, comentario: 'OK', id_cotizacion_ganadora: idCot, ...(lineas ? { lineas } : {}) });
    if (res.status === 200 && !conservar) await anularGenerados(id);
    return res;
  }

  async function anularGenerados(idFur: number) {
    const docs = await db.query(`select id from "documentosOrigen" where id_requerimiento = $1 and estado <> 'ANULADO'`, [idFur]);
    for (const d of docs.rows) await api().post(`/administracion/documentos-origen/${d.id}/anular`).send({}).expect(200);
  }

  const detalleOc = (idProducto: number, cantidad: number, precio: number, idDetalleFur?: number) => ({
    id_producto: idProducto,
    cantidad,
    precio,
    ...(idDetalleFur ? { id_requerimiento_detalle: idDetalleFur } : {}),
  });

  async function crearOc(body: Record<string, unknown>) {
    const res = await api()
      .post('/documentos/origen')
      .send({ id_anexo: proveedorId, moneda_simbolo: 'S/', moneda_id: 'PEN', ...body });
    if (res.status === 201) ocIds.push(res.body.id);
    return res;
  }

  async function stockProducto(id: number) {
    const p = (await db.query('select stock::numeric as stock from producto where id = $1', [id])).rows[0];
    return num(p.stock);
  }

  beforeAll(async () => {
    db = new pg.Client({ connectionString: process.env['DATABASE_URL'] });
    await db.connect();
    await crearUsuarioE2E(db);
    trabajadorId = (await db.query(`select id from anexos where "tipoAnexo" = 'Trabajador' limit 1`)).rows[0].id;
    proveedorId = (await db.query(`select id from anexos where "tipoAnexo" = 'Proveedor' limit 1`)).rows[0].id;
    centroCostoId = (await db.query(`select id from "CentroCostos" limit 1`)).rows[0].id;
    productoId = await crearItem('PRODUCTO');
    servicioId = await crearItem('SERVICIO');

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
  });

  afterAll(async () => {
    const productos = [productoId, servicioId].filter(Boolean);
    if (productos.length > 0) {
      const docs = (
        await db.query('select distinct id_documento from almacen_documento_detalle where id_producto = any($1)', [productos])
      ).rows.map((x) => x.id_documento);
      await db.query('delete from almacen_kardex where id_producto = any($1)', [productos]);
      await db.query('delete from almacen_documento_detalle where id_producto = any($1)', [productos]);
      await db.query('update almacen_documento set id_documento_anula = null where id_documento_anula = any($1)', [docs]);
      await db.query('delete from almacen_documento where id = any($1)', [docs]);
      await db.query('delete from stock_almacen where id_producto = any($1)', [productos]);
    }
    if (requerimientoIds.length > 0) {
      const generados = (await db.query('select id from "documentosOrigen" where id_requerimiento = any($1)', [requerimientoIds])).rows.map((r) => r.id);
      ocIds.push(...generados);
    }
    if (ocIds.length > 0) {
      await db.query('delete from "ordenCompraDetalle" where id_orden_compra = any($1)', [ocIds]);
      await db.query('delete from "documentosOrigen" where id = any($1)', [ocIds]);
    }
    if (requerimientoIds.length > 0) {
      await db.query('update requerimiento set id_cotizacion_ganadora = null where id = any($1)', [requerimientoIds]);
      await db.query('delete from cotizacion where id_requerimiento = any($1)', [requerimientoIds]);
      await db.query('delete from requerimiento where id = any($1)', [requerimientoIds]);
    }
    if (productos.length > 0) await db.query('delete from producto where id = any($1)', [productos]);
    await borrarUsuarioE2E(db);
    for (const c of carpetas) await borrarCarpeta(c);
    await db.end();
    await app?.close();
  });

  it('valida el requerimiento al crearlo', async () => {
    const base = {
      fecha: '2026-10-10',
      id_centro_costo: centroCostoId,
      id_solicitante: trabajadorId,
      justificacion: 'x',
    };
    await api()
      .post('/requerimientos')
      .send({ ...base, lineas: [{ id_producto: productoId, cantidad: '1' }, { id_producto: productoId, cantidad: '2' }] })
      .expect(400);
    await api().post('/requerimientos').send({ ...base, lineas: [{ id_producto: productoId, cantidad: '0' }] }).expect(400);
    await api().post('/requerimientos').send({ ...base, id_solicitante: proveedorId, lineas: [{ id_producto: productoId, cantidad: '1' }] }).expect(400);
    await api().post('/requerimientos').send({ ...base, lineas: [{ id_producto: 999999999, cantidad: '1' }] }).expect(400);
  });

  it('recorre FUR -> aprobación -> OC -> recepciones parciales -> anulación', async () => {
    // --- FUR con un producto y un servicio
    const fur = await crearFur([
      { id_producto: productoId, cantidad: '10' },
      { id_producto: servicioId, cantidad: '1' },
    ]);
    expect(fur.estado).toBe('BORRADOR');
    expect(fur.numero).toMatch(/^FUR-\d{6}$/);
    expect(fur.eventos.map((e: { accion: string }) => e.accion)).toEqual(['CREAR']);

    // Un FUR que no está aprobado no genera OC.
    const lineaP0 = fur.lineas.find((l: { id_producto: number }) => l.id_producto === productoId);
    const sinAprobar = await crearOc({ id_requerimiento: fur.id, detalles: [detalleOc(productoId, 1, 10, lineaP0.id)] });
    expect(sinAprobar.status).toBe(409);

    // --- Flujo de aprobación: enviar, observar, corregir y reenviar
    await api().post(`/requerimientos/${fur.id}/enviar`).send({}).expect(200);
    await api().patch(`/requerimientos/${fur.id}`).send({ justificacion: 'cambio' }).expect(409);
    await api().post(`/requerimientos/${fur.id}/observar`).send({ id_aprobador: trabajadorId }).expect(400);
    await api().post(`/requerimientos/${fur.id}/observar`).send({ id_aprobador: trabajadorId, comentario: 'Detallar cantidades' }).expect(200);
    const editado = await api().patch(`/requerimientos/${fur.id}`).send({ justificacion: 'Detallado' }).expect(200);
    expect(editado.body.justificacion).toBe('Detallado');
    expect(editado.body.estado).toBe('OBSERVADO');
    await api().post(`/requerimientos/${fur.id}/enviar`).send({}).expect(200);

    // Una compra no se aprueba hasta cerrar el cuadro comparativo.
    await api().post(`/requerimientos/${fur.id}/aprobar`).send({ id_aprobador: trabajadorId, id_cotizacion_ganadora: 1 }).expect(409);
    const idCot = await cotizarYCerrar(fur.id);

    // El aprobador no puede aprobar más de lo pedido, una línea ajena ni con un aprobador que no es Trabajador.
    const lineaP = fur.lineas.find((l: { id_producto: number }) => l.id_producto === productoId);
    const lineaS = fur.lineas.find((l: { id_producto: number }) => l.id_producto === servicioId);
    const base = { id_aprobador: trabajadorId, id_cotizacion_ganadora: idCot };
    await api().post(`/requerimientos/${fur.id}/aprobar`).send({ ...base, lineas: [{ id_detalle: lineaP.id, cantidad_aprobada: '11' }] }).expect(400);
    await api().post(`/requerimientos/${fur.id}/aprobar`).send({ ...base, lineas: [{ id_detalle: 999999999, cantidad_aprobada: '1' }] }).expect(400);
    await api().post(`/requerimientos/${fur.id}/aprobar`).send({ ...base, id_aprobador: proveedorId }).expect(400);
    await api().post(`/requerimientos/${fur.id}/aprobar`).send({ id_aprobador: trabajadorId }).expect(400); // falta el ganador
    expect((await api().get(`/requerimientos/${fur.id}`).expect(200)).body.estado).toBe('COTIZADO');

    const aprobado = await api()
      .post(`/requerimientos/${fur.id}/aprobar`)
      .send({ ...base, comentario: 'Aprobado con recorte', lineas: [{ id_detalle: lineaP.id, cantidad_aprobada: '8' }] })
      .expect(200);
    expect(aprobado.body.estado).toBe('APROBADO');
    expect(aprobado.body.id_cotizacion_ganadora).toBe(idCot);
    expect(num(aprobado.body.lineas.find((l: { id: number }) => l.id === lineaP.id).cantidad_aprobada)).toBe(8);
    expect(num(aprobado.body.lineas.find((l: { id: number }) => l.id === lineaS.id).cantidad_aprobada)).toBe(1);
    expect(aprobado.body.eventos.map((e: { accion: string }) => e.accion)).toEqual([
      'CREAR', 'ENVIAR', 'OBSERVAR', 'ENVIAR', 'CERRAR_COTIZACION', 'APROBAR',
    ]);
    // La aprobacion genero una OC (producto) y una OS (servicio) del proveedor ganador.
    expect(aprobado.body.ordenes_compra.map((o: { clase_documento: string }) => o.clase_documento).sort()).toEqual(['ORDEN_COMPRA', 'ORDEN_SERVICIO']);
    expect(aprobado.body.avance).toBe('ATENDIDO');
    await api().post(`/requerimientos/${fur.id}/aprobar`).send({ ...base }).expect(409);

    // Con los documentos generados vigentes ya no hay saldo por ordenar ni se puede anular el FUR.
    await api().post(`/requerimientos/${fur.id}/anular`).send({}).expect(409);
    const manual = await crearOc({ id_requerimiento: fur.id, detalles: [detalleOc(productoId, 1, 20, lineaP.id)] });
    expect(manual.status).toBe(400);

    // Anular lo generado libera el saldo: la OC "a mano" desde el FUR sigue disponible.
    await anularGenerados(fur.id);
    expect((await api().get(`/requerimientos/${fur.id}`).expect(200)).body.avance).toBe('SIN_ATENDER');

    const pendientes = await api().get('/requerimientos/pendientes-oc').expect(200);
    expect(pendientes.body.some((r: { id: number }) => r.id === fur.id)).toBe(true);

    // --- OC 1: 5 del producto (de 8 aprobados) y el servicio
    const oc1 = await crearOc({
      id_oc: 'ZZ-FUR-OC1',
      // El número no se digita: el servidor lo asigna (plan 17) e ignora este.
      numero_oc: 'ZZ-0001',
      id_requerimiento: fur.id,
      igv: 0,
      detalles: [detalleOc(productoId, 5, 20, lineaP.id), detalleOc(servicioId, 1, 100, lineaS.id)],
    });
    expect(oc1.status).toBe(201);
    expect(oc1.body.numero_oc).toMatch(/^OC-\d{6}$/);
    expect(oc1.body.id_requerimiento).toBe(fur.id);
    expect(oc1.body.numero_requerimiento).toBe(fur.numero);
    expect(oc1.body.id_centro_costo).toBe(centroCostoId);
    expect(oc1.body.estado_recepcion).toBe('PENDIENTE');
    expect(oc1.body.detalles).toHaveLength(2);
    const ocLineaP = oc1.body.detalles.find((d: { id_producto: number }) => d.id_producto === productoId);
    const ocLineaS = oc1.body.detalles.find((d: { id_producto: number }) => d.id_producto === servicioId);
    expect(num(ocLineaP.saldo_por_recibir)).toBe(5);
    expect(ocLineaS.saldo_por_recibir).toBeNull();

    let estadoFur = (await api().get(`/requerimientos/${fur.id}`).expect(200)).body;
    expect(estadoFur.avance).toBe('PARCIAL');
    expect(num(estadoFur.lineas.find((l: { id: number }) => l.id === lineaP.id).saldo_por_ordenar)).toBe(3);
    // El FUR lista tambien los documentos generados y anulados; solo uno vigente.
    expect(estadoFur.ordenes_compra.filter((o: { estado: string }) => o.estado !== 'ANULADO')).toHaveLength(1);

    // Reglas del saldo aprobado
    const exceso = await crearOc({ id_requerimiento: fur.id, detalles: [detalleOc(productoId, 4, 20, lineaP.id)] });
    expect(exceso.status).toBe(400);
    expect(String(exceso.body.message)).toContain('saldo aprobado');
    expect((await crearOc({ id_requerimiento: fur.id, detalles: [detalleOc(productoId, 1, 20)] })).status).toBe(400);
    expect((await crearOc({ id_requerimiento: fur.id, detalles: [detalleOc(servicioId, 1, 20, lineaP.id)] })).status).toBe(400);
    expect((await crearOc({ detalles: [detalleOc(productoId, 1, 20, lineaP.id)] })).status).toBe(400);
    await api().post(`/requerimientos/${fur.id}/anular`).send({}).expect(409);

    // --- OC 2 completa el saldo del FUR
    const oc2 = await crearOc({ id_requerimiento: fur.id, detalles: [detalleOc(productoId, 3, 21, lineaP.id)] });
    expect(oc2.status).toBe(201);
    estadoFur = (await api().get(`/requerimientos/${fur.id}`).expect(200)).body;
    expect(estadoFur.avance).toBe('ATENDIDO');
    expect((await api().get('/requerimientos/pendientes-oc').expect(200)).body.some((r: { id: number }) => r.id === fur.id)).toBe(false);

    // Reducir la OC 2 libera saldo; ampliarla de nuevo respeta el tope.
    await api().patch(`/documentos/origen/${oc2.body.id}`).send({ detalles: [detalleOc(productoId, 2, 21, lineaP.id)] }).expect(200);
    expect(num((await api().get(`/requerimientos/${fur.id}`).expect(200)).body.lineas.find((l: { id: number }) => l.id === lineaP.id).saldo_por_ordenar)).toBe(1);
    await api().patch(`/documentos/origen/${oc2.body.id}`).send({ detalles: [detalleOc(productoId, 4, 21, lineaP.id)] }).expect(400);
    await api().patch(`/documentos/origen/${oc2.body.id}`).send({ detalles: [detalleOc(productoId, 3, 21, lineaP.id)] }).expect(200);
    await api().patch(`/documentos/origen/${oc2.body.id}`).send({ id_requerimiento: 123456 }).expect(400);

    // --- Recepción de la OC 1
    const lista = await api().get('/almacen/recepciones/pendientes').expect(200);
    expect(lista.body.some((o: { id: number }) => o.id === oc1.body.id)).toBe(true);
    expect(lista.body.find((o: { id: number }) => o.id === oc1.body.id).numero_oc).toBe(oc1.body.numero_oc);

    const info = await api().get(`/almacen/recepciones/orden-compra/${oc1.body.id}`).expect(200);
    expect(info.body.numero_oc).toBe(oc1.body.numero_oc);
    expect(info.body.numero_requerimiento).toBe(fur.numero);
    expect(info.body.es_soles).toBe(true);
    expect(info.body.lineas).toHaveLength(1);
    expect(info.body.lineas[0].id_producto).toBe(productoId);
    expect(info.body.no_recibibles).toHaveLength(1);
    expect(info.body.no_recibibles[0].motivo).toContain('Servicio');

    const recibir = (cantidad: string, idLinea = ocLineaP.id, extra: Record<string, unknown> = {}, idOc = oc1.body.id) =>
      api()
        .post('/almacen/recepciones')
        .send({ id_orden_compra: idOc, id_almacen: 1, fecha: '2026-10-11', guia_remision: guiaUnica(), lineas: [{ id_orden_compra_detalle: idLinea, cantidad }], ...extra });

    expect((await recibir('1', ocLineaS.id)).status).toBe(400); // servicio
    expect((await recibir('6')).status).toBe(400); // supera el saldo
    expect((await recibir('0')).status).toBe(400);
    expect((await recibir('1', 999999999)).status).toBe(400); // línea ajena
    expect(await stockProducto(productoId)).toBe(0);

    const r1 = await recibir('3').expect(201);
    expect(r1.body.naturaleza).toBe('INGRESO');
    expect(r1.body.motivo).toBe('COMPRA');
    expect(r1.body.id_orden_compra).toBe(oc1.body.id);
    expect(r1.body.numero_oc).toBe(oc1.body.numero_oc);
    expect(r1.body.id_proveedor).toBe(proveedorId);
    expect(r1.body.id_centro_costo).toBe(centroCostoId);
    expect(num(r1.body.lineas[0].costo_unitario)).toBe(20);
    expect(r1.body.lineas[0].id_orden_compra_detalle).toBe(ocLineaP.id);
    expect(await stockProducto(productoId)).toBe(3);

    let oc = (await api().get(`/documentos/origen/${oc1.body.id}`).expect(200)).body;
    expect(oc.estado_recepcion).toBe('PARCIAL');
    expect(num(oc.detalles.find((d: { id: number }) => d.id === ocLineaP.id).saldo_por_recibir)).toBe(2);

    // Mientras la OC tenga ingresos, su detalle no cambia ni se elimina.
    await api().patch(`/documentos/origen/${oc1.body.id}`).send({ detalles: [detalleOc(productoId, 5, 20, lineaP.id)] }).expect(409);
    await api().delete(`/documentos/origen/${oc1.body.id}`).expect(409);
    await api().patch(`/documentos/origen/${oc1.body.id}`).send({ comentarios: 'solo cabecera' }).expect(200);

    const r2 = await recibir('2').expect(201);
    oc = (await api().get(`/documentos/origen/${oc1.body.id}`).expect(200)).body;
    expect(oc.estado_recepcion).toBe('RECIBIDA');
    expect(await stockProducto(productoId)).toBe(5);
    expect((await recibir('1')).status).toBe(400);
    expect((await api().get('/almacen/recepciones/pendientes').expect(200)).body.some((o: { id: number }) => o.id === oc1.body.id)).toBe(false);

    // Anular un ingreso libera el saldo de la OC.
    await api().post(`/almacen/ingresos/${r2.body.id}/anular`).expect(200);
    oc = (await api().get(`/documentos/origen/${oc1.body.id}`).expect(200)).body;
    expect(oc.estado_recepcion).toBe('PARCIAL');
    expect(num(oc.detalles.find((d: { id: number }) => d.id === ocLineaP.id).saldo_por_recibir)).toBe(2);
    expect(await stockProducto(productoId)).toBe(3);
    await recibir('2').expect(201);
    expect(await stockProducto(productoId)).toBe(5);

    // Una OC con ingresos (aunque estén anulados) no se puede eliminar.
    await api().delete(`/documentos/origen/${oc1.body.id}`).expect(409);

    // El ingreso aparece ligado a la OC en el listado de ingresos.
    const ingresos = await api().get('/almacen/ingresos').query({ motivo: 'COMPRA', pageSize: 5 }).expect(200);
    expect(ingresos.body.data.some((i: { numero_oc: string | null }) => i.numero_oc === oc1.body.numero_oc)).toBe(true);
  });

  it('una OC sin requerimiento en dólares exige tipo de cambio y valoriza en soles', async () => {
    const oc = await crearOc({
      moneda_simbolo: '$',
      moneda_id: 'USD',
      detalles: [detalleOc(productoId, 2, 10)],
    });
    expect(oc.status).toBe(201);
    expect(oc.body.id_requerimiento).toBeNull();
    expect(oc.body.numero_requerimiento).toBeNull();
    const linea = oc.body.detalles[0];
    const base = { id_orden_compra: oc.body.id, id_almacen: 1, fecha: '2026-10-12', guia_remision: guiaUnica(), lineas: [{ id_orden_compra_detalle: linea.id, cantidad: '2' }] };

    const info = await api().get(`/almacen/recepciones/orden-compra/${oc.body.id}`).expect(200);
    expect(info.body.es_soles).toBe(false);
    await api().post('/almacen/recepciones').send(base).expect(400);
    await api().post('/almacen/recepciones').send({ ...base, tipo_cambio: '0' }).expect(400);

    const stockAntes = await stockProducto(productoId);
    const r = await api().post('/almacen/recepciones').send({ ...base, tipo_cambio: '3.75' }).expect(201);
    expect(num(r.body.lineas[0].costo_unitario)).toBeCloseTo(37.5, 4);
    expect(await stockProducto(productoId)).toBe(stockAntes + 2);

    // Una OC solo con servicios no tiene nada que recibir.
    const ocServicio = await crearOc({ detalles: [detalleOc(servicioId, 1, 50)] });
    expect(ocServicio.status).toBe(201);
    expect(ocServicio.body.estado_recepcion).toBe('SIN_BIENES');
    await api()
      .post('/almacen/recepciones')
      .send({ id_orden_compra: ocServicio.body.id, id_almacen: 1, fecha: '2026-10-12', guia_remision: guiaUnica(), lineas: [{ id_orden_compra_detalle: ocServicio.body.detalles[0].id, cantidad: '1' }] })
      .expect(400);
  });

  it('las OC/OS registradas a mano reciben su número del servidor (OC- / OS-), con o sin FUR', async () => {
    const serie = (n: string) => Number(n.slice(3));
    const oc = await crearOc({ numero_oc: 'ZZ-IGNORADO', detalles: [detalleOc(productoId, 1, 10)] });
    expect(oc.status).toBe(201);
    expect(oc.body.numero_oc).toMatch(/^OC-\d{6}$/);
    expect(oc.body.numero_oc).not.toBe('ZZ-IGNORADO');

    const os = await crearOc({ tipo_oc: 'SERVICIO', detalles: [detalleOc(servicioId, 1, 50)] });
    expect(os.status).toBe(201);
    expect(os.body.numero_oc).toMatch(/^OS-\d{6}$/);

    // Correlativo: la siguiente OC recibe un número mayor y nunca repite.
    const oc2 = await crearOc({ detalles: [detalleOc(productoId, 1, 10)] });
    expect(serie(oc2.body.numero_oc)).toBeGreaterThan(serie(oc.body.numero_oc));

    // El número no se edita: el PATCH lo ignora.
    await api().patch(`/documentos/origen/${oc.body.id}`).send({ numero_oc: 'ZZ-CAMBIADO', comentarios: 'X' }).expect(200);
    expect((await api().get(`/documentos/origen/${oc.body.id}`).expect(200)).body.numero_oc).toBe(oc.body.numero_oc);

    // Se ve numerada en Recepción y el ingreso la conserva como referencia.
    const pendientes = await api().get('/almacen/recepciones/pendientes').expect(200);
    expect(pendientes.body.find((o: { id: number }) => o.id === oc.body.id).numero_oc).toBe(oc.body.numero_oc);
    const linea = oc.body.detalles[0];
    const r = await api()
      .post('/almacen/recepciones')
      .send({ id_orden_compra: oc.body.id, id_almacen: 1, fecha: '2026-10-12', guia_remision: guiaUnica(), lineas: [{ id_orden_compra_detalle: linea.id, cantidad: '1' }] })
      .expect(201);
    expect(r.body.numero_oc).toBe(oc.body.numero_oc);
    expect(r.body.documento_referencia).toBe(oc.body.numero_oc);
  });

  it('la recepción pide la guía de remisión; la factura es opcional y se anota después en el ingreso (plan 17)', async () => {
    const oc = await crearOc({ detalles: [detalleOc(productoId, 3, 10)] });
    expect(oc.status).toBe(201);
    const linea = oc.body.detalles[0];
    const base = { id_orden_compra: oc.body.id, id_almacen: 1, fecha: '2026-10-12', lineas: [{ id_orden_compra_detalle: linea.id, cantidad: '1' }] };
    const stockAntes = await stockProducto(productoId);

    // Sin guía (o en blanco o demasiado larga) no se recibe y no se mueve el stock.
    expect((await api().post('/almacen/recepciones').send(base).expect(409)).body.codigo).toBe('GUIA_REQUERIDA');
    await api().post('/almacen/recepciones').send({ ...base, guia_remision: '   ' }).expect(409);
    await api().post('/almacen/recepciones').send({ ...base, guia_remision: 'T'.repeat(31) }).expect(400);
    await api().post('/almacen/recepciones').send({ ...base, guia_remision: 'T001-1', factura_fecha: '12/10/2026' }).expect(400);
    expect(await stockProducto(productoId)).toBe(stockAntes);

    // Con guía y sin factura: se recibe y la factura queda pendiente.
    const r = await api().post('/almacen/recepciones').send({ ...base, guia_remision: 't001-00001234' }).expect(201);
    expect(r.body.guia_remision).toBe('T001-00001234');
    expect(r.body.factura_numero).toBeNull();
    expect(r.body.factura_fecha).toBeNull();
    expect(await stockProducto(productoId)).toBe(stockAntes + 1);

    // La factura llega después: se anota (y se puede corregir) sin tocar stock ni costos.
    const anotada = await api().patch(`/almacen/ingresos/${r.body.id}/factura`).send({ factura_numero: 'f001-00004567', factura_fecha: '2026-10-14' }).expect(200);
    expect([anotada.body.factura_numero, anotada.body.factura_fecha, anotada.body.guia_remision]).toEqual(['F001-00004567', '2026-10-14', 'T001-00001234']);
    expect(num(anotada.body.lineas[0].costo_unitario)).toBe(num(r.body.lineas[0].costo_unitario));
    expect(await stockProducto(productoId)).toBe(stockAntes + 1);
    await api().patch(`/almacen/ingresos/${r.body.id}/factura`).send({ factura_numero: 'F001-00004568' }).expect(200);
    await api().patch(`/almacen/ingresos/${r.body.id}/factura`).send({ factura_numero: '  ' }).expect(400);
    await api().patch(`/almacen/ingresos/${r.body.id}/factura`).send({}).expect(400);
    await api().patch('/almacen/ingresos/999999999/factura').send({ factura_numero: 'F001-1' }).expect(404);

    // Las dos se ven en el detalle, en el listado de ingresos y en el Kardex.
    const detalle = (await api().get(`/almacen/ingresos/${r.body.id}`).expect(200)).body;
    expect([detalle.guia_remision, detalle.factura_numero]).toEqual(['T001-00001234', 'F001-00004568']);
    const listado = await api().get('/almacen/ingresos').query({ motivo: 'COMPRA', pageSize: 5 }).expect(200);
    expect(listado.body.data.find((i: { id: number }) => i.id === r.body.id).guia_remision).toBe('T001-00001234');
    const kardex = await api().get('/almacen/kardex').query({ id_producto: productoId, pageSize: 5 }).expect(200);
    const mov = kardex.body.data.find((k: { documento: string }) => k.documento === r.body.numero);
    expect([mov.guia_remision, mov.factura_numero]).toEqual(['T001-00001234', 'F001-00004568']);

    // Un ingreso anulado ya no admite factura; uno que no es de compra tampoco.
    await api().post(`/almacen/ingresos/${r.body.id}/anular`).expect(200);
    await api().patch(`/almacen/ingresos/${r.body.id}/factura`).send({ factura_numero: 'F001-9' }).expect(409);
    const manual = await api().post('/almacen/ingresos').send({ fecha: '2026-10-12', motivo: 'AJUSTE_POSITIVO', id_almacen: 1, lineas: [{ id_producto: productoId, cantidad: '1', costo_unitario: '5' }] }).expect(201);
    await api().patch(`/almacen/ingresos/${manual.body.id}/factura`).send({ factura_numero: 'F001-9' }).expect(409);
  });

  it('dos peticiones simultáneas no pueden superar el saldo (OC y recepción)', async () => {
    const fur = await crearFur([{ id_producto: productoId, cantidad: '4' }]);
    const aprobado = await aprobarFur(fur.id);
    expect(aprobado.status).toBe(200);
    const linea = fur.lineas[0];

    // Dos OC de 3 sobre un saldo de 4: solo una puede crearse.
    const ocs = await Promise.all([
      crearOc({ id_requerimiento: fur.id, detalles: [detalleOc(productoId, 3, 10, linea.id)] }),
      crearOc({ id_requerimiento: fur.id, detalles: [detalleOc(productoId, 3, 10, linea.id)] }),
    ]);
    expect(ocs.map((r) => r.status).sort()).toEqual([201, 400]);
    const oc = ocs.find((r) => r.status === 201)!;
    const ocLinea = oc.body.detalles[0];
    const estado = (await api().get(`/requerimientos/${fur.id}`).expect(200)).body;
    expect(num(estado.lineas[0].cantidad_ordenada)).toBe(3);

    // Dos recepciones de 2 sobre un saldo de 3: solo una puede registrarse.
    const antes = await stockProducto(productoId);
    const recepcion = () =>
      api()
        .post('/almacen/recepciones')
        .send({ id_orden_compra: oc.body.id, id_almacen: 1, fecha: '2026-10-13', guia_remision: guiaUnica(), lineas: [{ id_orden_compra_detalle: ocLinea.id, cantidad: '2' }] });
    const recepciones = await Promise.all([recepcion(), recepcion()]);
    expect(recepciones.map((r) => r.status).sort()).toEqual([201, 400]);
    expect(await stockProducto(productoId)).toBe(antes + 2);
    const final = (await api().get(`/documentos/origen/${oc.body.id}`).expect(200)).body;
    expect(num(final.detalles[0].saldo_por_recibir)).toBe(1);
  });

  it('el requerimiento se imputa a un paquete del presupuesto aprobado de su obra y la orden lo hereda (plan 15)', async () => {
    const crearCc = async (nombre: string) =>
      (await db.query(`insert into "CentroCostos" (centro_costo, estado, periodo) values ($1, 'ABIERTO', 2026) returning id`, [nombre])).rows[0].id as number;
    /** Presupuesto con un paquete, directo en la BD: aquí solo importan su centro de costo y su estado. */
    const crearPaquete = async (codigo: string, idCc: number, estado: string) => {
      const ppto = (
        await db.query(`insert into "ppto_Principal" ("IdPresupuesto", id_centro_costo, "TipoPpto", estado_ppto) values ($1, $2, 'Principal', $3) returning id`, [codigo, idCc, estado])
      ).rows[0].id as number;
      return (await db.query(`insert into ppto_paquete (id_presupuesto, codigo, nombre) values ($1, 'PQ-01', $2) returning id`, [ppto, `${codigo} PAQUETE`])).rows[0].id as number;
    };
    const obra = await crearCc('E2E-FUR-PQ-1');
    const otra = await crearCc('E2E-FUR-PQ-2');
    try {
      const bueno = await crearPaquete('E2E-FUR-PQ-A', obra, 'APROBADO');
      const ajeno = await crearPaquete('E2E-FUR-PQ-B', otra, 'APROBADO');
      const borrador = await crearPaquete('E2E-FUR-PQ-C', obra, 'EN_DESARROLLO');

      const lista = (await api().get('/paquetes').query({ id_centro_costo: obra }).expect(200)).body;
      expect(lista).toEqual([{ id_categoria: null, contratistas: [], id: bueno, codigo: 'PQ-01', nombre: 'E2E-FUR-PQ-A PAQUETE', presupuesto: 'E2E-FUR-PQ-A' }]);
      await api().get('/paquetes').expect(400);

      const base = { fecha: '2026-10-10', id_centro_costo: obra, id_solicitante: trabajadorId, justificacion: 'x', lineas: [{ id_producto: productoId, cantidad: '2' }] };
      for (const id_ppto_paquete of [ajeno, borrador, 999999999]) {
        expect((await api().post('/requerimientos').send({ ...base, id_ppto_paquete }).expect(400)).body.codigo).toBe('PAQUETE_INVALIDO');
      }

      // La fase se acepta e ignora.
      const fur = await crearFur([{ id_producto: productoId, cantidad: '2' }], { id_centro_costo: obra, id_ppto_paquete: bueno, id_fase: 999999999 });
      expect(fur).toMatchObject({ origen: 'MANUAL', id_ppto_paquete: bueno, paquete_codigo: 'PQ-01', paquete: 'E2E-FUR-PQ-A PAQUETE', id_fase: null, id_ppto_principal: null });
      expect((await api().get('/requerimientos').query({ id_ppto_paquete: bueno }).expect(200)).body.data.map((r: { id: number }) => r.id)).toEqual([fur.id]);

      // Editar: se quita con null, no se pone uno ajeno, y al cambiar de obra el que tenía deja de valer.
      await api().patch(`/requerimientos/${fur.id}`).send({ id_ppto_paquete: ajeno }).expect(400);
      expect((await api().patch(`/requerimientos/${fur.id}`).send({ id_centro_costo: otra }).expect(400)).body.codigo).toBe('PAQUETE_INVALIDO');
      expect((await api().patch(`/requerimientos/${fur.id}`).send({ justificacion: 'otra' }).expect(200)).body.id_ppto_paquete).toBe(bueno);
      expect((await api().patch(`/requerimientos/${fur.id}`).send({ id_ppto_paquete: null }).expect(200)).body.id_ppto_paquete).toBeNull();
      await api().patch(`/requerimientos/${fur.id}`).send({ id_ppto_paquete: bueno }).expect(200);

      // La orden que genera la aprobación y la creada a mano desde el FUR toman su paquete.
      const paquetesDe = async () => (await db.query(`select id_ppto_paquete as p, estado::text as estado from "documentosOrigen" where id_requerimiento = $1 order by id`, [fur.id])).rows;
      expect((await aprobarFur(fur.id)).status).toBe(200);
      const linea = (await api().get(`/requerimientos/${fur.id}`).expect(200)).body.lineas[0];
      expect((await crearOc({ id_requerimiento: fur.id, detalles: [detalleOc(productoId, 1, 10, linea.id)] })).status).toBe(201);
      expect(await paquetesDe()).toEqual([
        { p: bueno, estado: 'ANULADO' },
        { p: bueno, estado: 'REGISTRADO' },
      ]);
    } finally {
      // Primero lo que cuelga de las obras de la prueba (el resto lo limpia el `afterAll`).
      const ccs = [obra, otra];
      await db.query(`delete from "ordenCompraDetalle" where id_orden_compra in (select id from "documentosOrigen" where id_centro_costo = any($1))`, [ccs]);
      await db.query(`delete from "documentosOrigen" where id_centro_costo = any($1)`, [ccs]);
      await db.query(`update requerimiento set id_cotizacion_ganadora = null where id_centro_costo = any($1)`, [ccs]);
      await db.query(`delete from cotizacion where id_requerimiento in (select id from requerimiento where id_centro_costo = any($1))`, [ccs]);
      await db.query(`delete from requerimiento where id_centro_costo = any($1)`, [ccs]);
      await db.query(`delete from "ppto_Principal" where id_centro_costo = any($1)`, [ccs]);
      await db.query(`delete from "CentroCostos" where id = any($1)`, [ccs]);
    }
  });

  it('la cotización guarda fotos, ficha y especificaciones por ítem; la OC trae las especificaciones (plan 19)', async () => {
    const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    const fur = await crearFur([
      { id_producto: productoId, cantidad: '2' },
      { id_producto: servicioId, cantidad: '1' },
    ]);
    await api().post(`/requerimientos/${fur.id}/enviar`).send({}).expect(200);
    const [bien, servicio] = fur.lineas as Array<{ id: number }>;
    const base = { id_proveedor: proveedorId, fecha: '2026-10-10', moneda_id: 'PEN', moneda_simbolo: 'S/', forma_pago: 'Contado' };
    const lineaBien = { id_requerimiento_detalle: bien.id, cantidad: '2', precio_unitario: '20', especificaciones: 'i7, 16 GB, SSD 512 GB' };
    const lineaServicio = { id_requerimiento_detalle: servicio.id, cantidad: '1', precio_unitario: '50', especificaciones: '3 visitas' };

    const descartada = await api().post(`/requerimientos/${fur.id}/cotizaciones`).send({ ...base, lineas: [lineaBien] }).expect(201);
    const subir = (idCot: number, idDet: number, nombre: string) =>
      api().post(`/requerimientos/${fur.id}/cotizaciones/${idCot}/detalle/${idDet}/archivos`).attach('archivo', PNG, nombre);
    const perdida = await subir(descartada.body.id, descartada.body.lineas[0].id, 'vieja.png').expect(201);
    await api().delete(`/requerimientos/${fur.id}/cotizaciones/${descartada.body.id}`).expect(200);
    await api().get(`/requerimientos/cotizaciones/archivos/${perdida.body.id}`).expect(404);

    const cot = await api().post(`/requerimientos/${fur.id}/cotizaciones`).send({ ...base, lineas: [lineaBien, lineaServicio] }).expect(201);
    const idCot: number = cot.body.id;
    carpetas.push(carpetaCotizacion(descartada.body.id), carpetaCotizacion(idCot));
    const linea = (body: { lineas: Array<{ id: number; id_requerimiento_detalle: number }> }, idDet: number) =>
      body.lineas.find((l) => l.id_requerimiento_detalle === idDet)!;
    const det = linea(cot.body, bien.id).id;
    expect(linea(cot.body, bien.id)).toMatchObject({ especificaciones: 'I7, 16 GB, SSD 512 GB', tipo_producto: 'PRODUCTO', fotos: [], ficha: null });

    const fotos: number[] = [];
    for (const n of [1, 2, 3]) fotos.push((await subir(idCot, det, `pc-${n}.png`).expect(201)).body.id);
    await subir(idCot, det, 'pc-4.png').expect(409);
    const ficha = await subir(idCot, det, 'ficha.pdf').expect(201);
    expect(ficha.body.tipo).toBe('FICHA');
    await subir(idCot, det, 'otra.pdf').expect(409);
    await subir(idCot, det, 'notas.txt').expect(400);
    await subir(idCot, linea(cot.body, servicio.id).id, 'servicio.png').expect(409);

    const vista = await api().get(`/requerimientos/cotizaciones/archivos/${fotos[0]}`).expect(200);
    expect(vista.headers['content-type']).toContain('image/png');

    // Editar la cotización no pierde los archivos de las líneas que siguen.
    const editada = await api()
      .patch(`/requerimientos/${fur.id}/cotizaciones/${idCot}`)
      .send({ lineas: [{ ...lineaBien, precio_unitario: '21' }, lineaServicio] })
      .expect(200);
    expect(linea(editada.body, bien.id)).toMatchObject({ id: det, ficha: { nombre: 'ficha.pdf' } });
    expect((linea(editada.body, bien.id) as unknown as { fotos: unknown[] }).fotos).toHaveLength(3);

    await api().delete(`/requerimientos/${fur.id}/cotizaciones/${idCot}/detalle/${det}/archivos/${fotos[2]}`).expect(200);
    await api().get(`/requerimientos/cotizaciones/archivos/${fotos[2]}`).expect(404);

    const cuadro = await api().get(`/requerimientos/${fur.id}/cuadro-comparativo`).expect(200);
    const fila = (idDet: number) => cuadro.body.lineas.find((l: { id_detalle: number }) => l.id_detalle === idDet);
    expect(fila(bien.id).ofertas[0]).toMatchObject({ especificaciones: 'I7, 16 GB, SSD 512 GB', sin_foto: false });
    expect(fila(bien.id).ofertas[0].fotos).toHaveLength(2);
    expect(fila(servicio.id)).toMatchObject({ tipo_producto: 'SERVICIO' });
    expect(fila(servicio.id).ofertas[0]).toMatchObject({ especificaciones: '3 VISITAS', sin_foto: false, fotos: [] });

    // Cerrado el cuadro, lo que ve el aprobador ya no cambia.
    await api().post(`/requerimientos/${fur.id}/cerrar-cotizacion`).send({}).expect(200);
    await subir(idCot, det, 'tarde.png').expect(409);
    await api().delete(`/requerimientos/${fur.id}/cotizaciones/${idCot}/detalle/${det}/archivos/${fotos[0]}`).expect(409);

    await api().post(`/requerimientos/${fur.id}/aprobar`).send({ id_aprobador: trabajadorId, comentario: 'OK', id_cotizacion_ganadora: idCot }).expect(200);
    const docs = await db.query(`select id from "documentosOrigen" where id_requerimiento = $1 and estado <> 'ANULADO'`, [fur.id]);
    const especificaciones: string[] = [];
    for (const d of docs.rows) {
      const detalle = await api().get(`/administracion/documentos-origen/${d.id}`).expect(200);
      especificaciones.push(...detalle.body.lineas.map((l: { especificaciones: string }) => l.especificaciones));
    }
    expect(especificaciones.sort()).toEqual(['3 VISITAS', 'I7, 16 GB, SSD 512 GB']);
    await anularGenerados(fur.id);
  });

  it('rechazar, anular y eliminar requerimientos', async () => {
    const fur = await crearFur([{ id_producto: productoId, cantidad: '2' }]);
    await api().post(`/requerimientos/${fur.id}/aprobar`).send({ id_aprobador: trabajadorId }).expect(409); // aún en BORRADOR
    await api().post(`/requerimientos/${fur.id}/enviar`).send({}).expect(200);
    await api().post(`/requerimientos/${fur.id}/rechazar`).send({ id_aprobador: trabajadorId }).expect(400);
    const rechazado = await api().post(`/requerimientos/${fur.id}/rechazar`).send({ id_aprobador: trabajadorId, comentario: 'Sin presupuesto' }).expect(200);
    expect(rechazado.body.estado).toBe('RECHAZADO');
    expect(rechazado.body.comentario_aprobacion).toBe('Sin presupuesto');
    await api().post(`/requerimientos/${fur.id}/enviar`).send({}).expect(409);
    await api().post(`/requerimientos/${fur.id}/anular`).send({}).expect(409);
    await api().delete(`/requerimientos/${fur.id}`).expect(409);

    const aprobable = await crearFur([{ id_producto: productoId, cantidad: '2' }]);
    expect((await aprobarFur(aprobable.id, [{ id_detalle: aprobable.lineas[0].id, cantidad_aprobada: '0' }])).status).toBe(400);
    const anulado = await api().post(`/requerimientos/${aprobable.id}/anular`).send({ comentario: 'Ya no se necesita' }).expect(200);
    expect(anulado.body.estado).toBe('ANULADO');

    const borrador = await crearFur([{ id_producto: productoId, cantidad: '1' }]);
    await api().delete(`/requerimientos/${borrador.id}`).expect(200);
    await api().get(`/requerimientos/${borrador.id}`).expect(404);

    const lista = await api().get('/requerimientos').query({ estado: 'RECHAZADO', search: fur.numero }).expect(200);
    expect(lista.body.data.map((r: { id: number }) => r.id)).toContain(fur.id);
  });
});
