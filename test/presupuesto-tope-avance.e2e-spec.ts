import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import 'dotenv/config';
import pg from 'pg';
import { App } from 'supertest/types';
import { aDia, deDia, lunesDe } from '../src/features/operaciones-obra/shared/control-avance/calendario.js';
import { hoyLima } from '../src/features/operaciones-obra/shared/obra-shared.js';
import { adjudicarPaquete, cuerpoCotizacion, quitarPlanDePagos } from './helpers/procura.js';
import { apiConSesion, borrarUsuarioE2E, crearUsuarioE2E, USUARIO_E2E } from './helpers/sesion.js';
import { AppModule } from './../src/app.module.js';

/**
 * Plan 09, F4 y plan 13, contra la BD de DATABASE_URL: el presupuesto Comercial por ítem (con la diferencia respecto del Meta) y el tope de pago de
 * la orden de servicio según el avance de obra (que desde el plan 14 solo rige las órdenes sin plan de pagos). Crea sus centros de costo (`E2E-TP-*`) y los elimina al final.
 */
describe('Presupuesto Meta: Comercial por ítem y tope de pago por avance (e2e)', () => {
  let app: INestApplication<App>;
  let db: pg.Client;

  const hoy = hoyLima();
  const w1 = lunesDe(aDia(hoy)) - 14;
  const inicio = deDia(w1);
  const fin = deDia(w1 + 33);

  let cc = 0;
  let producto = 0;
  let servicio = 0;
  let unidad = 0;
  let provA = 0;
  let trabajadorId = 0;
  let idPpto = 0;
  let idFase = 0;
  let item1 = 0; // servicio 4 × 250 = 1000 (subfase 1)
  let item2 = 0; // servicio 2 × 500 = 1000 (subfase 2)
  let item3 = 0; // producto 1 × 100 (subfase 1)
  /** Paquete con los servicios de las dos subfases (una sola OS) y paquete con el bien (la OC). */
  let pqServicios = 0;
  let pqBien = 0;
  let idOs = 0;
  let idOc = 0;
  let netoOs = 0;
  let cuenta = 0;

  const api = () => apiConSesion(app);
  const num = (v: string | number) => Number(v);
  const redondear2 = (n: number) => Math.round(n * 100) / 100;
  const obra = () => `/operaciones/obra/${cc}`;
  const comercial = async () => (await api().get(`/presupuestos/${idPpto}/comercial`).expect(200)).body;
  const pendiente = async (id: number) => {
    const r = (await api().get('/tesoreria/programacion/pendientes?pageSize=100').expect(200)).body;
    return r.data.find((d: { id: number }) => d.id === id);
  };
  const programar = (id: number, monto: number, extra: Record<string, unknown> = {}) =>
    api()
      .post('/tesoreria/programacion')
      .send({ items: [{ id_documento_origen: id, fecha_programada: '2026-12-04', monto: monto.toFixed(2), medio_pago: 'TRANSFERENCIA', urgente: true, observaciones: 'PRUEBA E2E', ...extra }] });
  const pagarDirecto = (id: number, monto: number, extra: Record<string, unknown> = {}) =>
    api()
      .post('/tesoreria/pagos/directo')
      .send({ id_documento_origen: id, fecha_pago: '2026-12-04', monto: monto.toFixed(2), medio_pago: 'TRANSFERENCIA', id_cuenta: cuenta, numero_operacion: 'E2E-TP', ...extra });
  const avance = async (semana: number, porSubfase: Array<[number, number]>) => {
    const subs = (await db.query(`select id, id_ppto_detalle_categoria as sub from obra_subpartida where id_centro_costo = $1`, [cc])).rows as Array<{ id: number; sub: number }>;
    await api()
      .put(`${obra()}/avance/semanas/${semana}`)
      .send({ lineas: porSubfase.map(([sub, a]) => ({ idSubpartida: subs.find((s) => s.sub === sub)!.id, avance: a })) })
      .expect(200);
  };

  let sub1 = 0;
  let sub2 = 0;

  beforeAll(async () => {
    db = new pg.Client({ connectionString: process.env['DATABASE_URL'] });
    await db.connect();
    await crearUsuarioE2E(db);

    unidad = (await db.query(`select id from unidad_medida order by id limit 1`)).rows[0].id;
    const categoria = (await db.query(`select id from categoria order by id limit 1`)).rows[0].id as number;
    const crearProducto = async (tipo: string) =>
      (
        await db.query(`insert into producto (codigo, descripcion, id_categoria, id_unidad_medida, tipo_producto) values ($1, $2, $3, $4, $5) returning id`, [
          `ZZ-TP-${Math.random().toString(36).slice(2, 8)}`,
          `${tipo} DE PRUEBA TOPE`,
          categoria,
          unidad,
          tipo,
        ])
      ).rows[0].id as number;
    producto = await crearProducto('PRODUCTO');
    servicio = await crearProducto('SERVICIO');
    const anexo = async (tipo: string, nombre: string) =>
      (await db.query(`insert into anexos ("tipoAnexo", "Anexo", estado) values ($1, $2, true) returning id`, [tipo, nombre])).rows[0].id as number;
    provA = await anexo('Proveedor', 'E2E-TP Proveedor A');
    const cliente = await anexo('Cliente', 'E2E-TP Cliente');
    trabajadorId = await anexo('Trabajador', 'E2E-TP Trabajador');
    await db.query(`insert into trabajador (id_anexo) values ($1)`, [trabajadorId]);
    await db.query(`update usuarios set id_trabajador = $1 where "IdUsuario" = $2`, [trabajadorId, USUARIO_E2E]);

    cuenta = (await db.query(`insert into cuenta_tesoreria (codigo, nombre, tipo, moneda_id) values ('E2E-TP-CTA', 'E2E TP CUENTA', 'BANCO', 'PEN') returning id`)).rows[0].id;

    cc = (
      await db.query(
        `insert into "CentroCostos" (centro_costo, estado, fecha_inicio, fecha_fin_prog, periodo, id_anexo) values ('E2E-TP-OBRA', 'ABIERTO', $1, $2, 2026, $3) returning id`,
        [inicio, fin, cliente],
      )
    ).rows[0].id;
    await db.query(`insert into "ppto_Fases" ("IdpptoFase", "FaseProyecto") values ('E2E-TP-F1', 'E2E TP FASE 1')`);
    await db.query(`insert into "ppto_FasesCategorias" ("IdpptoFaseCategoria", "IdpptoFase", "Descripcion") values ('E2E-TP-C1', 'E2E-TP-F1', 'E2E TP SUBFASE 1'), ('E2E-TP-C2', 'E2E-TP-F1', 'E2E TP SUBFASE 2')`);

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();

    idPpto = (await api().post('/presupuestos').send({ IdPresupuesto: 'E2E-TP-P1', id_centro_costo: cc, TipoPpto: 'Principal', Proyecto: 'E2E TP', Estado: 'PENDIENTE' }).expect(201)).body.id;
    const detalle = 'E2E-TP-DF';
    const cats: Array<{ cat: string; items: Array<[number, number, number]> }> = [
      { cat: 'E2E-TP-C1', items: [[servicio, 4, 250], [producto, 1, 100]] },
      { cat: 'E2E-TP-C2', items: [[servicio, 2, 500]] },
    ];
    const costos = cats.map((c) => redondear2(c.items.reduce((a, [, q, p]) => a + redondear2(q * p), 0)));
    idFase = (
      await db.query(`insert into "ppto_DetalleFases" ("IdPresupuestoDetalle", "IdPresupuesto", id_centro_costo, "IdpptoFase", "CostoDirecto") values ($1, 'E2E-TP-P1', $2, 'E2E-TP-F1', $3) returning id`, [
        detalle,
        cc,
        costos.reduce((a, b) => a + b, 0),
      ])
    ).rows[0].id;
    const items: number[] = [];
    for (const [j, c] of cats.entries()) {
      const idCat = (
        await db.query(
          `insert into "ppto_DetalleFasesCate" ("IdPresupuestoDetalleCategoria", "IdPresupuesto", "IdPresupuestoDetalle", id_centro_costo, "IdpptoFase", "IdpptoFaseCategoria", "CostoDirecto")
           values ($1, 'E2E-TP-P1', $2, $3, 'E2E-TP-F1', $4, $5) returning id`,
          [`E2E-TP-DC-${j}`, detalle, cc, c.cat, costos[j]],
        )
      ).rows[0].id as number;
      if (j === 0) sub1 = idCat;
      else sub2 = idCat;
      for (const [k, [idProd, q, p]] of c.items.entries()) {
        items.push(
          (
            await db.query(
              `insert into "ppto_DetalleItems" (id_detalle_categoria, "IdPresupuesto", id_producto, id_unidad_medida, "Cantidad", "CostoUnitario", "CostoTotal", "CostoTotalMeta", "Orden")
               values ($1, 'E2E-TP-P1', $2, $3, $4, $5, $6, $6, $7) returning id`,
              [idCat, idProd, unidad, q, p, redondear2(q * p), k],
            )
          ).rows[0].id as number,
        );
      }
    }
    [item1, item3, item2] = items; // orden de inserción: C1 (servicio, producto), C2 (servicio)
  });

  afterAll(async () => {
    if (db) {
      const ccs = `(select id from "CentroCostos" where centro_costo like 'E2E-TP-%')`;
      await db.query(`delete from pago where id_documento_origen in (select id from "documentosOrigen" where id_centro_costo in ${ccs})`);
      await db.query(`delete from pago_programado where id_documento_origen in (select id from "documentosOrigen" where id_centro_costo in ${ccs})`);
      await db.query(`delete from cuenta_tesoreria where codigo = 'E2E-TP-CTA'`);
      await db.query(`delete from "ordenCompraDetalle" where id_orden_compra in (select id from "documentosOrigen" where id_centro_costo in ${ccs})`);
      await db.query(`delete from "documentosOrigen" where id_centro_costo in ${ccs}`);
      await db.query(`update requerimiento set id_cotizacion_ganadora = null where id_centro_costo in ${ccs}`);
      await db.query(`delete from cotizacion where id_requerimiento in (select id from requerimiento where id_centro_costo in ${ccs})`);
      await db.query(`delete from requerimiento where id_centro_costo in ${ccs}`);
      await db.query(`delete from "ppto_Principal_Historial" where "IdPresupuesto" in (select "IdPresupuesto" from "ppto_Principal" where id_centro_costo in ${ccs})`);
      await db.query(`delete from "ppto_Principal" where id_centro_costo in ${ccs}`);
      await db.query(`delete from "ppto_Fases" where "IdpptoFase" like 'E2E-TP-%'`);
      await db.query(`delete from "ppto_FasesCategorias" where "IdpptoFaseCategoria" like 'E2E-TP-%'`);
      await db.query(`delete from "CentroCostos" where centro_costo like 'E2E-TP-%'`);
      await borrarUsuarioE2E(db);
      await db.query(`delete from trabajador where id_anexo in (select id from anexos where "Anexo" like 'E2E-TP %')`);
      await db.query(`delete from anexos where "Anexo" like 'E2E-TP %'`);
      await db.query(`delete from producto where id = any($1)`, [[producto, servicio].filter(Boolean)]);
      await db.end();
    }
    await app?.close();
  });

  // ─── Comercial por ítem ─────────────────────────────────────────────────────
  describe('el presupuesto Comercial se calcula por ítem y el Meta no cambia', () => {
    it('sin adjudicar nada, el Comercial es el Meta', async () => {
      const c = await comercial();
      expect(c.fases[0]).toMatchObject({ meta: 2100, comercial: 2100, fuente: 'META', items_adjudicados: 0 });
      expect(c.total).toEqual({ meta: 2100, comercial: 2100, diferencia: 0 });
    });

    it('con un paquete confirmado la fase es mixta: sus ítems al precio del proveedor y el resto al Meta', async () => {
      await api().post('/presupuestos/E2E-TP-P1/aprobar').expect(200);
      pqServicios = (await api().post(`/presupuestos/${idPpto}/paquetes`).send({ nombre: 'E2E TP SERVICIOS', ids_item: [item1, item2] }).expect(201)).body.id_paquete;
      pqBien = (await db.query(`select id_paquete from "ppto_DetalleItems" where id = $1`, [item3])).rows[0].id_paquete;
      await adjudicarPaquete(api(), idPpto, pqBien, provA, '80'); // el bien: 100 en el Meta

      const c = await comercial();
      expect(c.fases[0]).toMatchObject({ meta: 2100, comercial: 2080, fuente: 'MIXTA', items_adjudicados: 1, sin_tipo_cambio: false });
      expect(c.fases[0].items.find((i: { id_item: number }) => i.id_item === item3)).toMatchObject({ meta: 100, comercial: 80, adjudicado: true });
      expect(c.fases[0].items.find((i: { id_item: number }) => i.id_item === item1)).toMatchObject({ comercial: 1000, diferencia: 0, adjudicado: false });
      expect(c.total).toEqual({ meta: 2100, comercial: 2080, diferencia: -20 });
    });

    it('con todo adjudicado la fase vale la suma de sus ítems; los FUR generados no se suman otra vez', async () => {
      // Los dos servicios (1 000 cada uno en el Meta) en un solo paquete de dos subfases, por 1 600: 800 a cada uno.
      await adjudicarPaquete(api(), idPpto, pqServicios, provA, '1600', { adelanto_porcentaje: '30', plazo_entrega_dias: 20, garantia: '6 MESES' });
      const c = await comercial();
      expect(c.fases[0]).toMatchObject({ meta: 2100, comercial: 1680, fuente: 'ADJUDICACION', items_adjudicados: 3, requerimientos: [] });
      expect(c.fases[0].items.find((i: { id_item: number }) => i.id_item === item1)).toMatchObject({
        meta: 1000,
        comercial: 800,
        diferencia: -200,
        diferencia_pct: -20,
        adjudicado: true,
        proveedor: 'E2E-TP Proveedor A',
      });
      expect(c.total).toEqual({ meta: 2100, comercial: 1680, diferencia: -420 });
      // El Meta sigue siendo el de la plantilla: no se tocó el costo de ningún ítem.
      expect((await db.query(`select sum("CostoTotal")::float as s from "ppto_DetalleItems" where "IdPresupuesto" = 'E2E-TP-P1'`)).rows[0].s).toBe(2100);
    });
  });

  // ─── Aprobar y programar ────────────────────────────────────────────────────
  describe('la orden de servicio libera el adelanto y después el avance de obra', () => {
    it('al confirmar nacieron la OC (bienes) y la OS (servicios) registradas, con las condiciones de la cotización', async () => {
      const docs = (await db.query(`select id, clase_documento, estado from "documentosOrigen" where id_centro_costo = $1 order by id`, [cc])).rows;
      expect(docs.map((d) => [d.clase_documento, d.estado]).sort()).toEqual([['ORDEN_COMPRA', 'REGISTRADO'], ['ORDEN_SERVICIO', 'REGISTRADO']]);
      idOs = docs.find((d) => d.clase_documento === 'ORDEN_SERVICIO').id;
      idOc = docs.find((d) => d.clase_documento === 'ORDEN_COMPRA').id;

      // Plan 14: la orden de servicio nace con su plan de pagos y no se programa hasta que el contrato tenga sus dos vistos.
      const bloqueada = await programar(idOs, 10).expect(409);
      expect(bloqueada.body.codigo).toBe('CONTRATO_SIN_VISTOS');
      // Lo que sigue prueba el tope por avance, que rige las órdenes sin plan de pagos (las anteriores).
      expect(await quitarPlanDePagos(db, cc)).toBe(1);

      // El detalle del documento trae lo que hace falta para imprimir la orden.
      const det = (await api().get(`/administracion/documentos-origen/${idOs}`).expect(200)).body;
      expect(det.cotizacion).toMatchObject({ plazo_entrega_dias: 20, garantia: '6 MESES' });
      expect(num(det.cotizacion.adelanto_porcentaje)).toBe(30);
      netoOs = num(det.neto_proveedor);
      expect(netoOs).toBeGreaterThan(0);
      expect(det.tope_avance).toMatchObject({ adelanto_porcentaje: 30, avance_pct: 0 });
      // La OC (bienes) no lleva tope.
      expect((await api().get(`/administracion/documentos-origen/${idOc}`).expect(200)).body.tope_avance).toBeNull();
    });

    it('sin avance, la programación solo libera el adelanto y propone ese monto', async () => {
      const p = await pendiente(idOs);
      expect(p.tope_avance).toMatchObject({ adelanto_porcentaje: 30, avance_pct: 0, pct_aplicado: 30 });
      expect(p.tope_avance.tope).toBeCloseTo(netoOs * 0.3, 2);
      expect(p.tope_avance.disponible).toBeCloseTo(netoOs * 0.3, 2);
      expect(p.tope_avance.sugerido).toBeCloseTo(netoOs * 0.3, 2);
      expect((await pendiente(idOc)).tope_avance).toBeNull();
    });

    it('programar el adelanto se puede; pasar un centavo del tope es 409, y con «exceder_avance» exige el motivo', async () => {
      const adelanto = redondear2(netoOs * 0.3);
      await programar(idOs, adelanto).expect(201);
      const res = await programar(idOs, 10).expect(409);
      expect(res.body.message).toMatch(/supera lo que libera el avance de obra/);
      expect(res.body.message).toMatch(/adelanto 30 %/);
      // Por encima del avance, con permiso pero sin motivo: 400; con motivo: se programa y queda marcado.
      await programar(idOs, 10, { exceder_avance: true, observaciones: '' }).expect(400);
      const ok = (await programar(idOs, 10, { exceder_avance: true, observaciones: 'URGE EL MATERIAL' }).expect(201)).body;
      const fila = (Array.isArray(ok) ? ok : ok.items ?? [ok])[0];
      expect(fila.observaciones).toBe('[POR ENCIMA DEL AVANCE] URGE EL MATERIAL');
      await api().post(`/tesoreria/programacion/${fila.id}/cancelar`).expect(200);
    });

    it('el pago directo tampoco pasa el tope: 409; con «exceder_avance» exige el motivo y queda marcado', async () => {
      // El adelanto ya está programado completo: no queda nada liberado.
      const res = await pagarDirecto(idOs, 10).expect(409);
      expect(res.body.message).toMatch(/supera lo que libera el avance de obra/);
      await pagarDirecto(idOs, 10, { exceder_avance: true }).expect(400);
      const pago = (await pagarDirecto(idOs, 10, { exceder_avance: true, observaciones: 'URGE EL MATERIAL' }).expect(201)).body;
      const prog = (await db.query(`select g.id, g.observaciones from pago p join pago_programado g on g.id = p.id_pago_programado where p.id = $1`, [pago.id])).rows[0];
      expect(prog.observaciones).toBe('[POR ENCIMA DEL AVANCE] URGE EL MATERIAL');
      // Se deshace para que los casos siguientes partan de lo mismo.
      await api().post(`/tesoreria/pagos/${pago.id}/anular`).send({}).expect(200);
      await api().post(`/tesoreria/programacion/${prog.id}/cancelar`).expect(200);
    });

    it('la orden de compra (bienes) y la detracción no llevan tope en el pago directo', async () => {
      const oc = (await pagarDirecto(idOc, 1).expect(201)).body;
      const prog = (await db.query(`select g.observaciones from pago p join pago_programado g on g.id = p.id_pago_programado where p.id = $1`, [oc.id])).rows[0];
      expect(prog.observaciones).toBe('Pago directo');
      const det = (await api().get(`/administracion/documentos-origen/${idOs}`).expect(200)).body;
      expect(num(det.detraccion_monto)).toBeGreaterThan(0);
      await pagarDirecto(idOs, 1, { concepto: 'DETRACCION', medio_pago: 'DEPOSITO' }).expect(201);
    });

    it('al registrar avance de obra se libera más: el tope sigue al avance ponderado por el monto', async () => {
      // La ficha necesita al menos el jefe de proyecto para entrar al control de avance; se pone la obra en ejecución.
      await api().patch(`${obra()}/generales`).send({ id_distrito: '150101', id_jefe_proyecto: trabajadorId }).expect(200);
      await api().post(`${obra()}/estado`).send({ estado: 'EN_EJECUCION' }).expect(201);
      // Subfase 1 al 100 %, subfase 2 al 0 %: las dos líneas de la OS pesan lo mismo (800 y 800).
      await avance(1, [[sub1, 100], [sub2, 0]]);

      const p = await pendiente(idOs);
      expect(p.tope_avance.avance_pct).toBe(50);
      expect(p.tope_avance).toMatchObject({ adelanto_porcentaje: 30, pct_aplicado: 50 });
      expect(p.tope_avance.tope).toBeCloseTo(netoOs * 0.5, 2);
      expect(p.tope_avance.programado).toBeCloseTo(netoOs * 0.3, 2);
      expect(p.tope_avance.disponible).toBeCloseTo(netoOs * 0.2, 2);
      expect(p.tope_avance.sugerido).toBeCloseTo(netoOs * 0.2, 2); // ya hay un pago: se propone lo que el avance liberó
    });

    it('se puede programar lo liberado por el avance y no más', async () => {
      const p = await pendiente(idOs);
      await programar(idOs, redondear2(p.tope_avance.disponible)).expect(201);
      await programar(idOs, 1).expect(409);
      expect((await pendiente(idOs)).tope_avance.disponible).toBeCloseTo(0, 1);
    });

    it('la valorización muestra el avance por línea, lo liberado, lo programado y lo disponible', async () => {
      const v = (await api().get(`/administracion/documentos-origen/${idOs}/valorizacion`).expect(200)).body;
      expect(v).toMatchObject({ adelanto_porcentaje: 30, avance_pct: 50, pct_aplicado: 50 });
      expect(num(v.liberado)).toBeCloseTo(netoOs * 0.5, 2);
      expect(num(v.programado)).toBeCloseTo(netoOs * 0.5, 2);
      expect(num(v.disponible)).toBeCloseTo(0, 1);
      expect(v.lineas).toHaveLength(2);
      const l1 = v.lineas.find((l: { id_subfase: number }) => l.id_subfase === sub1);
      const l2 = v.lineas.find((l: { id_subfase: number }) => l.id_subfase === sub2);
      expect(l1).toMatchObject({ avance_pct: 100, subfase: 'E2E TP SUBFASE 1' });
      expect(num(l1.monto)).toBe(800);
      expect(num(l1.monto_valorizado)).toBe(800);
      expect(l2).toMatchObject({ avance_pct: 0 });
      expect(num(l2.monto_valorizado)).toBe(0);
    });

    it('una orden de compra (bienes) no lleva valorización por avance (400)', async () => {
      await api().get(`/administracion/documentos-origen/${idOc}/valorizacion`).expect(400);
      await api().get('/administracion/documentos-origen/999999999/valorizacion').expect(404);
    });

    it('al completar el avance de la subfase 2 se libera el resto', async () => {
      await avance(2, [[sub2, 100]]);
      const p = await pendiente(idOs);
      expect(p.tope_avance).toMatchObject({ avance_pct: 100, pct_aplicado: 100 });
      expect(p.tope_avance.tope).toBeCloseTo(netoOs, 2);
      expect(p.tope_avance.disponible).toBeCloseTo(netoOs * 0.5, 2);
    });

    it('dentro de lo liberado, el pago directo se registra y consume el tope', async () => {
      await pagarDirecto(idOs, 25).expect(201);
      const p = await pendiente(idOs);
      expect(p.tope_avance.pagado).toBeCloseTo(25, 2);
      expect(p.tope_avance.disponible).toBeCloseTo(netoOs * 0.5 - 25, 2);
    });
  });

  it('el adelanto de una cotización va de 0 a 100 %', async () => {
    const enviar = (adelanto_porcentaje: string) =>
      api()
        .post(`/presupuestos/${idPpto}/cotizaciones`)
        .send(cuerpoCotizacion(pqServicios, provA, '880', { adelanto_porcentaje }));
    for (const malo of ['100.01', '150', '-1']) {
      const res = await enviar(malo).expect(400);
      expect(String(res.body.message)).toMatch(/entre 0 y 100/);
    }
  });
});
