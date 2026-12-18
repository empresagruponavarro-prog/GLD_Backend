import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import 'dotenv/config';
import pg from 'pg';
import request from 'supertest';
import { App } from 'supertest/types';
import { cotizarPaquete, confirmarGanador } from './helpers/procura.js';
import { apiConSesion, borrarUsuarioE2E, crearUsuarioE2E, USUARIO_E2E } from './helpers/sesion.js';
import { AppModule } from './../src/app.module.js';

/**
 * Plan 20 (F5) contra la BD de DATABASE_URL: pago simple (adelanto 100 %, pago cualquier día) y horas adicionales (registro, aprobación
 * y OS adicional). Crea sus datos (`E2E-HA-*`) y los elimina al final. Debe correr en serie con los demás e2e.
 */
describe('Pago simple y horas adicionales (e2e)', () => {
  let app: INestApplication<App>;
  let db: pg.Client;
  let jwt: JwtService;
  const modoAnterior = process.env['PERMISOS_MODO'];

  const CODIGO = 'E2E-HA-P1';
  let cc = 0;
  let idPpto = 0;
  let idPaquete = 0;
  let provA = 0;
  let provB = 0;
  let idOs = 0; // la orden original (900)
  let idContratoOs = 0;
  let adicional = 0; // la OS adicional que nace al aprobar

  const admin = () => apiConSesion(app);
  const como = (sub: string, usuario: string) => {
    const auth = `Bearer ${jwt.sign({ sub, usuario, rol: 'E2E-HA-ROL' })}`;
    const server = app.getHttpServer();
    return {
      get: (url: string) => request(server).get(url).set('Authorization', auth),
      post: (url: string) => request(server).post(url).set('Authorization', auth),
    };
  };
  /** El residente: ve y registra en la obra, no aprueba. */
  const residente = () => como('E2E-HA-RES', 'e2e-ha-res');
  const hoy = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(new Date());
  const horas = (resto = '') => `/documentos/origen/${idOs}/horas-adicionales${resto}`;
  const num = (v: unknown) => Number(v);

  beforeAll(async () => {
    process.env['PERMISOS_MODO'] = 'estricto';
    db = new pg.Client({ connectionString: process.env['DATABASE_URL'] });
    await db.connect();
    await crearUsuarioE2E(db);

    const unidad = (await db.query(`select id from unidad_medida order by id limit 1`)).rows[0].id as number;
    const categoria = (await db.query(`select id from categoria where codigo <> 'IMPACT' order by id limit 1`)).rows[0].id as number;
    const servicio = (
      await db.query(`insert into producto (codigo, descripcion, id_categoria, id_unidad_medida, tipo_producto) values ($1, 'GUARDIANIA DE PRUEBA E2E-HA', $2, $3, 'SERVICIO') returning id`, [
        `ZZ-HA-${Math.random().toString(36).slice(2, 8)}`,
        categoria,
        unidad,
      ])
    ).rows[0].id as number;

    const anexo = async (tipo: string, nombre: string) =>
      (await db.query(`insert into anexos ("tipoAnexo", "Anexo", estado) values ($1, $2, true) returning id`, [tipo, nombre])).rows[0].id as number;
    provA = await anexo('Proveedor', 'E2E-HA Proveedor A');
    provB = await anexo('Proveedor', 'E2E-HA Proveedor B');
    const cliente = await anexo('Cliente', 'E2E-HA Cliente');
    const trabajador = await anexo('Trabajador', 'E2E-HA Trabajador');
    await db.query(`insert into trabajador (id_anexo) values ($1)`, [trabajador]);
    await db.query(`update usuarios set id_trabajador = $1 where "IdUsuario" = $2`, [trabajador, USUARIO_E2E]);

    const rol = (await db.query(`insert into rol (nombre, descripcion, es_sistema) values ('E2E-HA-ROL', 'rol de prueba e2e', false) returning id`)).rows[0].id as number;
    await db.query(
      `insert into rol_permiso (rol_id, modulo_id, ver, crear, editar, eliminar, aprobar, anular) select $1, id, true, true, true, false, false, false from modulo where clave = 'obra'`,
      [rol],
    );
    await db.query(`insert into usuarios ("IdUsuario", "Nombres", "Usuario", "Clave", "Rol", activo, id_area) values ('E2E-HA-RES', 'Residente e2e horas', 'e2e-ha-res', null, 'E2E-HA-ROL', true, null)`);

    cc = (await db.query(`insert into "CentroCostos" (centro_costo, estado, periodo, id_anexo) values ('E2E-HA-OBRA', 'ABIERTO', 2026, $1) returning id`, [cliente])).rows[0].id;
    await db.query(`insert into "ppto_Fases" ("IdpptoFase", "FaseProyecto") values ('E2E-HA-F1', 'E2E HA FASE 1')`);
    await db.query(`insert into "ppto_FasesCategorias" ("IdpptoFaseCategoria", "IdpptoFase", "Descripcion") values ('E2E-HA-C1', 'E2E-HA-F1', 'E2E HA SUBFASE 1')`);

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    jwt = app.get(JwtService, { strict: false });

    // Presupuesto con un servicio de guardianía: 1 × 1000 = Meta 1000.
    await admin().post('/presupuestos').send({ IdPresupuesto: CODIGO, id_centro_costo: cc, TipoPpto: 'Principal', Proyecto: 'E2E HA', Estado: 'PENDIENTE' }).expect(201);
    await db.query(
      `insert into "ppto_DetalleFases" ("IdPresupuestoDetalle", "IdPresupuesto", id_centro_costo, "IdpptoFase", "CostoDirecto") values ('E2E-HA-DF', $1, $2, 'E2E-HA-F1', 1000)`,
      [CODIGO, cc],
    );
    const sub = (
      await db.query(
        `insert into "ppto_DetalleFasesCate" ("IdPresupuestoDetalleCategoria", "IdPresupuesto", "IdPresupuestoDetalle", id_centro_costo, "IdpptoFase", "IdpptoFaseCategoria", "CostoDirecto")
         values ('E2E-HA-DC', $1, 'E2E-HA-DF', $2, 'E2E-HA-F1', 'E2E-HA-C1', 1000) returning id`,
        [CODIGO, cc],
      )
    ).rows[0].id as number;
    await db.query(
      `insert into "ppto_DetalleItems" (id_detalle_categoria, "IdPresupuesto", id_producto, id_unidad_medida, "Cantidad", "CostoUnitario", "CostoTotal", "CostoTotalMeta", "Orden")
       values ($1, $2, $3, $4, 1, 1000, 1000, 1000, 0)`,
      [sub, CODIGO, servicio, unidad],
    );
    await admin().post(`/presupuestos/${CODIGO}/aprobar`).expect(200);
    idPpto = (await db.query(`select id from "ppto_Principal" where "IdPresupuesto" = $1`, [CODIGO])).rows[0].id;
    const { body } = await admin().get(`/presupuestos/${idPpto}/paquetes`).expect(200);
    idPaquete = body.paquetes[0].id;
  });

  afterAll(async () => {
    if (db) {
      const ccs = `(select id from "CentroCostos" where centro_costo like 'E2E-HA-%')`;
      const ordenes = `(select id from "documentosOrigen" where id_centro_costo in ${ccs})`;
      const furs = `(select id from requerimiento where id_centro_costo in ${ccs})`;
      await db.query(`delete from orden_hora_adicional where id_documento_origen in ${ordenes}`);
      await db.query(`delete from pago_programado where id_documento_origen in ${ordenes}`);
      await db.query(`delete from valorizacion where id_contrato in (select id from contrato_valorizacion where id_documento_origen in ${ordenes})`);
      await db.query(`delete from contrato_valorizacion where id_documento_origen in ${ordenes}`);
      await db.query(`update "documentosOrigen" set id_orden_base = null where id_centro_costo in ${ccs}`);
      await db.query(`delete from "ordenCompraDetalle" where id_orden_compra in ${ordenes}`);
      await db.query(`delete from "documentosOrigen" where id_centro_costo in ${ccs}`);
      await db.query(`update requerimiento set id_cotizacion_ganadora = null where id_centro_costo in ${ccs}`);
      await db.query(`delete from cotizacion_detalle where id_cotizacion in (select id from cotizacion where id_requerimiento in ${furs})`);
      await db.query(`delete from cotizacion where id_requerimiento in ${furs}`);
      await db.query(`delete from requerimiento where id_centro_costo in ${ccs}`);
      await db.query(`delete from obra_evento where id_centro_costo in ${ccs}`);
      await db.query(`delete from "ppto_Principal_Historial" where "IdPresupuesto" in (select "IdPresupuesto" from "ppto_Principal" where id_centro_costo in ${ccs})`);
      await db.query(`update "ppto_Principal" set id_version_de = null where id_centro_costo in ${ccs}`);
      await db.query(`delete from "ppto_Principal" where id_centro_costo in ${ccs}`);
      await db.query(`delete from "ppto_Fases" where "IdpptoFase" like 'E2E-HA-%'`);
      await db.query(`delete from "ppto_FasesCategorias" where "IdpptoFaseCategoria" like 'E2E-HA-%'`);
      await db.query(`delete from "CentroCostos" where centro_costo like 'E2E-HA-%'`);
      await db.query(`delete from usuarios where "IdUsuario" = 'E2E-HA-RES'`);
      await db.query(`delete from rol where nombre = 'E2E-HA-ROL'`);
      await borrarUsuarioE2E(db);
      await db.query(`delete from trabajador where id_anexo in (select id from anexos where "Anexo" like 'E2E-HA %')`);
      await db.query(`delete from anexos where "Anexo" like 'E2E-HA %'`);
      await db.query(`delete from producto where descripcion like '%E2E-HA'`);
      await db.end();
    }
    await app?.close();
    if (modoAnterior === undefined) delete process.env['PERMISOS_MODO'];
    else process.env['PERMISOS_MODO'] = modoAnterior;
  });

  // ------------------------------------------------------------ pago simple

  it('un paquete de pago simple propone el 100 % de adelanto y lo escrito se respeta', async () => {
    await admin().patch(`/presupuestos/${idPpto}/paquetes/${idPaquete}`).send({ pago_simple: true }).expect(200);
    const sugeridas = (await admin().get(`/presupuestos/${idPpto}/cotizaciones/sugeridas?id_paquete=${idPaquete}`).expect(200)).body;
    expect(num(sugeridas.adelanto_porcentaje)).toBe(100);
    expect(sugeridas).toMatchObject({ numero_valorizaciones: 1, meses_garantia: 0 });

    // Sin adelanto escrito nace en 100 %; con uno escrito (incluso 0) se respeta.
    const cotA = await cotizarPaquete(admin(), idPpto, idPaquete, provA, '900', { tarifa_hora: '15' });
    expect(num(cotA.adelanto_porcentaje)).toBe(100);
    expect(num(cotA.tarifa_hora)).toBe(15);
    const cotB = await cotizarPaquete(admin(), idPpto, idPaquete, provB, '950', { adelanto_porcentaje: '0' });
    expect(num(cotB.adelanto_porcentaje)).toBe(0);
    expect(cotB.tarifa_hora).toBeNull();
    await admin().delete(`/presupuestos/${idPpto}/cotizaciones/${cotB.id}`).expect(200);

    await confirmarGanador(admin(), idPpto, idPaquete, cotA.id);
    const os = (await db.query(`select id from "documentosOrigen" where id_centro_costo = $1 and clase_documento = 'ORDEN_SERVICIO' and estado = 'REGISTRADO'`, [cc])).rows;
    expect(os).toHaveLength(1);
    idOs = os[0].id;
    const c = (await db.query(`select id, adelanto_porcentaje::float as adelanto, numero_valorizaciones as n from contrato_valorizacion where id_documento_origen = $1`, [idOs])).rows[0];
    idContratoOs = c.id;
    expect(c).toMatchObject({ adelanto: 100, n: 1 });
  });

  // ------------------------------------------------------------ registro

  it('la orden muestra su tarifa cotizada y admite horas porque es de pago simple', async () => {
    const r = (await residente().get(horas()).expect(200)).body;
    expect(r).toMatchObject({ pago_simple: true, es_adicional: false, horas: [] });
    expect(num(r.tarifa_cotizada)).toBe(15);
  });

  it('el residente registra 12 horas con la tarifa de la cotización', async () => {
    const r = (await residente().post(horas()).send({ fecha: hoy(), horas: 12, motivo: 'guardianía por inauguración' }).expect(201)).body;
    expect(r.horas).toHaveLength(1);
    expect(r.horas[0]).toMatchObject({ estado: 'REGISTRADA', registrado_por: 'e2e-ha-res', id_orden_adicional: null });
    expect(num(r.horas[0].tarifa)).toBe(15);
    expect(num(r.horas[0].monto)).toBe(180);
  });

  it('valida fecha, horas y tarifa', async () => {
    const mañana = new Date(`${hoy()}T12:00:00Z`);
    mañana.setUTCDate(mañana.getUTCDate() + 1);
    await residente().post(horas()).send({ fecha: mañana.toISOString().slice(0, 10), horas: 2, motivo: 'futuro' }).expect(400);
    await residente().post(horas()).send({ fecha: hoy(), horas: 0, motivo: 'cero' }).expect(400);
    await residente().post(horas()).send({ fecha: hoy(), horas: 2, tarifa: 0, motivo: 'sin tarifa' }).expect(400);
    await residente().post(horas()).send({ fecha: '2026-02-30', horas: 2, motivo: 'imposible' }).expect(400);
  });

  it('una orden que no es de pago simple no admite horas', async () => {
    await db.query(`update ppto_paquete set pago_simple = false where id = $1`, [idPaquete]);
    const r = await residente().post(horas()).send({ fecha: hoy(), horas: 2, motivo: 'prueba' }).expect(409);
    expect(r.body.codigo).toBe('ORDEN_NO_ES_PAGO_SIMPLE');
  });

  // ------------------------------------------------------------ pago cualquier día

  it('sin pago simple se paga los viernes; con pago simple, cualquier día sin marcarlo urgente', async () => {
    const martes = '2026-12-15';
    // paquete sin pago simple (aún): viernes o urgente con motivo.
    const sin = await admin()
      .post('/tesoreria/programacion')
      .send({ items: [{ id_documento_origen: idOs, fecha_programada: martes, monto: '10.00', medio_pago: 'TRANSFERENCIA' }] });
    expect(sin.status).toBe(400);
    expect(JSON.stringify(sin.body)).toMatch(/viernes/);

    await db.query(`update ppto_paquete set pago_simple = true where id = $1`, [idPaquete]);
    // Con pago simple pasa la regla de la fecha; lo que sigue frenando son los vistos del contrato.
    const conSimple = await admin()
      .post('/tesoreria/programacion')
      .send({ items: [{ id_documento_origen: idOs, fecha_programada: martes, monto: '10.00', medio_pago: 'TRANSFERENCIA' }] });
    expect(conSimple.status).toBe(409);
    expect(conSimple.body.codigo).toBe('CONTRATO_SIN_VISTOS');
    // Tesorería le avisa a la pantalla con el mismo dato que usa el servidor (T-D11).
    const pendientes = (await admin().get(`/tesoreria/programacion/pendientes?id_centro_costo=${cc}&pageSize=50`).expect(200)).body;
    const fila = (pendientes.data as Array<{ id: number; pago_simple: boolean }>).find((d) => d.id === idOs);
    expect(fila?.pago_simple).toBe(true);
  });

  // ------------------------------------------------------------ aprobación

  it('quien tiene solo «ver, crear y editar» no aprueba (403)', async () => {
    const [h] = (await residente().get(horas()).expect(200)).body.horas;
    await residente().post(horas(`/${h.id}/aprobar`)).send({}).expect(403);
  });

  it('quien registró no aprueba sus propias horas (409), pero sí las anula si aún no se aprobaron', async () => {
    const propia = (await admin().post(horas()).send({ fecha: hoy(), horas: 1, motivo: 'propia' }).expect(201)).body.horas.find((x: { registrado_por: string }) => x.registrado_por === 'e2e-admin');
    const r = await admin().post(horas(`/${propia.id}/aprobar`)).send({}).expect(409);
    expect(r.body.codigo).toBe('APROBADOR_ES_REGISTRANTE');
    const anulada = (await admin().post(horas(`/${propia.id}/anular`)).send({ motivo: 'registrada por error' }).expect(201)).body;
    expect(anulada.horas.find((x: { id: number }) => x.id === propia.id)).toMatchObject({ estado: 'ANULADA', motivo_anulacion: 'REGISTRADA POR ERROR' });
    await admin().post(horas(`/${propia.id}/anular`)).send({ motivo: 'otra vez' }).expect(409);
  });

  it('con las horas el paquete pasa de su Meta: pide motivo (RN-08)', async () => {
    const [h] = (await residente().get(horas()).expect(200)).body.horas;
    // 900 de la orden + 180 de las horas = 1 080 sobre un Meta de 1 000.
    const r = await admin().post(horas(`/${h.id}/aprobar`)).send({}).expect(409);
    expect(r.body.codigo).toBe('HORAS_SOBRE_META');
  });

  it('el jefe aprueba: nace la OS adicional de pago simple y la original no cambia', async () => {
    const [h] = (await residente().get(horas()).expect(200)).body.horas.filter((x: { estado: string }) => x.estado === 'REGISTRADA');
    const r = (await admin().post(horas(`/${h.id}/aprobar`)).send({ motivo_sobre_meta: 'mayor turno por inauguración' }).expect(201)).body;
    const aprobada = r.horas.find((x: { id: number }) => x.id === h.id);
    expect(aprobada).toMatchObject({ estado: 'APROBADA', aprobado_por: 'e2e-admin' });
    expect(aprobada.id_orden_adicional).toBeGreaterThan(0);
    adicional = aprobada.id_orden_adicional;

    const [os] = (await db.query(`select monto::float as monto, estado, id_orden_base, id_ppto_paquete, id_anexo, clase_documento, interna from "documentosOrigen" where id = $1`, [adicional])).rows;
    expect(os).toMatchObject({ monto: 180, estado: 'REGISTRADO', id_orden_base: idOs, id_ppto_paquete: idPaquete, id_anexo: provA, clase_documento: 'ORDEN_SERVICIO', interna: false });
    const [original] = (await db.query(`select monto::float as monto from "documentosOrigen" where id = $1`, [idOs])).rows;
    expect(original.monto).toBe(900);

    const [contrato] = (await db.query(`select estado, adelanto_porcentaje::float as adelanto, garantia_porcentaje::float as garantia, numero_valorizaciones as n, meses_garantia as meses from contrato_valorizacion where id_documento_origen = $1`, [adicional])).rows;
    expect(contrato).toMatchObject({ estado: 'BORRADOR', adelanto: 100, garantia: 0, n: 1, meses: 0 });
    // Las horas ya aprobadas no se anulan: se anula su OS.
    expect((await admin().post(horas(`/${h.id}/anular`)).send({ motivo: 'tarde' }).expect(409)).body.codigo).toBe('HORA_YA_APROBADA');
    expect((await admin().post(horas(`/${h.id}/aprobar`)).send({}).expect(409)).body.codigo).toBe('HORA_NO_REGISTRADA');
  });

  it('a una OS adicional no se le registran más horas', async () => {
    const r = await admin().post(`/documentos/origen/${adicional}/horas-adicionales`).send({ fecha: hoy(), horas: 1, motivo: 'otra' }).expect(409);
    expect(r.body.codigo).toBe('ORDEN_ES_ADICIONAL');
  });

  // --------------------------------------------- la OS adicional se paga cualquier día

  it('con los dos vistos, la OS adicional se programa un martes sin urgencia y por todo el neto', async () => {
    const idContrato = (await db.query(`select id from contrato_valorizacion where id_documento_origen = $1`, [adicional])).rows[0].id as number;
    await admin().post(`/valorizaciones/contratos/${idContrato}/visto-operaciones`).expect(200);
    const vigente = (await admin().post(`/valorizaciones/administracion/contratos/${idContrato}/visto`).expect(200)).body;
    expect(vigente.contrato.estado).toBe('VIGENTE');
    const adelanto = vigente.cuotas.find((c: { tipo: string }) => c.tipo === 'ADELANTO');
    expect(adelanto.estado).toBe('APROBADA');
    const neto = num(adelanto.neto);
    expect(neto).toBeGreaterThan(0);

    const prog = (
      await admin()
        .post('/tesoreria/programacion')
        .send({ items: [{ id_documento_origen: adicional, fecha_programada: '2026-12-15', monto: neto.toFixed(2), medio_pago: 'TRANSFERENCIA', id_valorizacion: adelanto.id }] })
        .expect(201)
    ).body[0];
    expect(prog.urgente).toBe(false);
    expect(prog.fecha_programada).toContain('2026-12-15');
  });

  it('Gerencia cuenta la OS adicional como adicional del paquete, no como adjudicado base', async () => {
    const r = (await admin().get(`/gerencia/obras/${cc}/operativo`).expect(200)).body;
    const filas: Array<{ id_paquete?: number; id?: number; adjudicado_base: number; adicionales: number }> = r.paquetes ?? r.filas ?? [];
    const fila = filas.find((f) => (f.id_paquete ?? f.id) === idPaquete);
    expect(fila, JSON.stringify(r).slice(0, 400)).toBeDefined();
    expect(fila!.adicionales).toBeCloseTo(180, 2);
  });

  it('el contrato de la orden original sigue necesitando sus vistos', async () => {
    expect(idContratoOs).toBeGreaterThan(0);
    const r = await admin()
      .post('/tesoreria/programacion')
      .send({ items: [{ id_documento_origen: idOs, fecha_programada: '2026-12-15', monto: '10.00', medio_pago: 'TRANSFERENCIA' }] })
      .expect(409);
    expect(r.body.codigo).toBe('CONTRATO_SIN_VISTOS');
  });
});
