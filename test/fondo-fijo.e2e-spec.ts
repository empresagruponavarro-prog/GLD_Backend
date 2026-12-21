import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import 'dotenv/config';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import pg from 'pg';
import request from 'supertest';
import { App } from 'supertest/types';
import { apiConSesion, borrarUsuarioE2E, crearUsuarioE2E } from './helpers/sesion.js';
import { AppModule } from './../src/app.module.js';
import { AlmacenSql } from './../src/features/almacen/shared/almacen-sql.js';
import { cargarGastosObras } from './../src/features/gerencia/fuentes/gastos.js';
import { PortafolioHandler } from './../src/features/operaciones-obra/portafolio/portafolio.handler.js';
import { UPLOADS_ROOT } from './../src/platform/archivos/archivos.js';

/**
 * Fondo fijo de la obra de punta a punta (plan 19, AJ-4) contra la BD de DATABASE_URL: constituirlo por emergencia, el tope por gasto,
 * el gasto del residente (que solo tiene «ver»), el aviso semanal, la aprobación del jefe de proyecto, Gerencia, la devolución del
 * saldo y el requisito de la liquidación. Crea su obra, personas, usuarios y rol (`E2E-FF-*`) y los elimina al final.
 */
describe('Fondo fijo de la obra (e2e)', () => {
  let app: INestApplication<App>;
  let db: pg.Client;
  let jwt: JwtService;
  let sql: AlmacenSql;
  let portafolio: PortafolioHandler;
  const modoAnterior = process.env['PERMISOS_MODO'];
  let rolId = 0;
  let residente = 0;
  let jefe = 0;
  let otro = 0;
  let idObra = 0;
  let idIncidencia = 0;
  let idFondo = 0;
  let idRend = 0;
  let idDocumento = 0;

  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Lima' });
  const haceDias = (n: number) => new Date(Date.parse(`${hoy}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
  /** Diez días atrás siempre cae en una semana ya cerrada. */
  const FECHA = haceDias(10);

  const admin = () => apiConSesion(app);
  const como = (usuario: string) => {
    const auth = `Bearer ${jwt.sign({ sub: usuario, usuario: usuario.toLowerCase(), rol: 'E2E-FF' })}`;
    const server = app.getHttpServer();
    return {
      get: (url: string) => request(server).get(url).set('Authorization', auth),
      post: (url: string) => request(server).post(url).set('Authorization', auth),
    };
  };
  const delResidente = () => como('E2E-FF-RES');
  const delJefe = () => como('E2E-FF-JEFE');
  const ruta = () => `/operaciones/obra/${idObra}/fondo-fijo`;
  const gasto = (extra: Record<string, unknown> = {}) => ({
    id_fondo: idFondo, fecha: FECHA, monto: 45, descripcion: 'PINTURA E2E', id_centro_costo: idObra, tipo_comprobante: 'SIN_COMPROBANTE', medio_pago: 'EFECTIVO', ...extra,
  });
  const requisitoFondo = async () =>
    (await admin().get(`/operaciones/obra/${idObra}/liquidacion`).expect(200)).body.requisitos.find((r: { codigo: string }) => r.codigo === 'FONDO_FIJO');

  async function limpiar() {
    const obras = `(select id from "CentroCostos" where centro_costo like 'E2E-FF-%')`;
    const fondos = `(select id from caja_fondo where id_trabajador in (select id from anexos where "Anexo" like 'E2E-FF %'))`;
    const docs = await db.query(`select rd.id_documento_origen as id from caja_rendicion_documento rd join caja_rendicion r on r.id = rd.id_rendicion where r.id_fondo in ${fondos}`);
    for (const d of docs.rows) {
      await db.query('delete from pago where id_documento_origen = $1', [d.id]);
      await db.query('delete from "documentosOrigen" where id = $1', [d.id]);
    }
    const gastos = await db.query(`select id from caja_gasto where id_fondo in ${fondos}`);
    for (const g of gastos.rows) await rm(join(UPLOADS_ROOT, 'caja-chica', 'gastos', String(g.id)), { recursive: true, force: true });
    await db.query(`delete from caja_gasto where id_fondo in ${fondos}`);
    await db.query(`delete from caja_rendicion where id_fondo in ${fondos}`);
    await db.query(`delete from caja_fondo_ajuste where id_fondo in ${fondos}`);
    await db.query(`delete from caja_fondo where id in ${fondos}`);
    await db.query(`delete from obra_incidencias_rfi where id_centro_costo in ${obras}`);
    await db.query(`delete from obra_evento where id_centro_costo in ${obras}`);
    await db.query(`delete from obra_datos_generales where id_centro_costo in ${obras}`);
    await db.query(`delete from "CentroCostos" where centro_costo like 'E2E-FF-%'`);
    await db.query(`delete from usuarios where "IdUsuario" in ('E2E-FF-RES', 'E2E-FF-JEFE')`);
    await db.query(`delete from trabajador where id_anexo in (select id from anexos where "Anexo" like 'E2E-FF %')`);
    await db.query(`delete from anexos where "Anexo" like 'E2E-FF %'`);
    await db.query(`delete from rol where nombre = 'E2E-FF'`);
  }

  beforeAll(async () => {
    process.env['PERMISOS_MODO'] = 'estricto';
    db = new pg.Client({ connectionString: process.env['DATABASE_URL'] });
    await db.connect();
    await crearUsuarioE2E(db);
    await limpiar();

    const persona = async (nombre: string) => {
      const id = (await db.query(`insert into anexos ("tipoAnexo", "Anexo", estado) values ('Trabajador', $1, true) returning id`, [nombre])).rows[0].id as number;
      await db.query('insert into trabajador (id_anexo) values ($1)', [id]);
      return id;
    };
    residente = await persona('E2E-FF RESIDENTE');
    jefe = await persona('E2E-FF JEFE');
    otro = await persona('E2E-FF OTRO');

    const empresa = (await db.query('select id_empresa from empresas order by id_empresa limit 1')).rows[0].id_empresa;
    idObra = (
      await db.query(`insert into "CentroCostos" (centro_costo, estado, id_empresa, fecha_inicio, fecha_fin_prog) values ('E2E-FF-OBRA', 'ABIERTO', $1, $2, $3) returning id`, [
        empresa,
        haceDias(40),
        haceDias(-40),
      ])
    ).rows[0].id;
    await db.query(`insert into obra_datos_generales (id_centro_costo, estado_obra, id_residente, id_jefe_proyecto) values ($1, 'PROXIMO', $2, $3)`, [idObra, residente, jefe]);
    idIncidencia = (
      await db.query(`insert into obra_incidencias_rfi (id_centro_costo, codigo_incidencia, titulo, descripcion) values ($1, 'E2E-FF-INC', 'PARED MANCHADA', 'PARED MANCHADA') returning id`, [idObra])
    ).rows[0].id;

    // El rol solo tiene «ver»: lo demás sale de ser responsable del fondo o jefe de proyecto de la obra.
    rolId = (await db.query(`insert into rol (nombre, descripcion, es_sistema) values ('E2E-FF', 'rol e2e fondo fijo', false) returning id`)).rows[0].id;
    await db.query(
      `insert into rol_permiso (rol_id, modulo_id, ver, crear, editar, eliminar, aprobar, anular) select $1, m.id, true, false, false, false, false, false from modulo m where m.clave = 'caja-chica'`,
      [rolId],
    );
    await db.query(
      `insert into usuarios ("IdUsuario", "Nombres", "Usuario", "Clave", "Rol", activo, id_trabajador) values ('E2E-FF-RES', 'Residente e2e', 'e2e-ff-res', null, 'E2E-FF', true, $1), ('E2E-FF-JEFE', 'Jefe e2e', 'e2e-ff-jefe', null, 'E2E-FF', true, $2)`,
      [residente, jefe],
    );

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    jwt = moduleRef.get(JwtService);
    sql = moduleRef.get(AlmacenSql, { strict: false });
    portafolio = moduleRef.get(PortafolioHandler, { strict: false });
  });

  afterAll(async () => {
    await limpiar();
    await borrarUsuarioE2E(db);
    await db.end();
    await app?.close();
    if (modoAnterior === undefined) delete process.env['PERMISOS_MODO'];
    else process.env['PERMISOS_MODO'] = modoAnterior;
  });

  it('antes de la ejecución solo se constituye por emergencia, y solo Administración', async () => {
    const antes = (await admin().get(ruta()).expect(200)).body;
    expect(antes).toMatchObject({ en_ejecucion: false, fondo: null, parametros: { monto: '300.00', tope: '100.00' }, residente: { id: residente } });
    await delResidente().post(ruta()).send({ fecha: hoy, emergencia_motivo: 'ROTURA' }).expect(403);
    const sin = await admin().post(ruta()).send({ fecha: hoy }).expect(409);
    expect(sin.body.message).toMatch(/emergencia/);
    await admin().post(ruta()).send({ fecha: hoy, emergencia_motivo: 'ROTURA DE TUBERIA', monto: 400 }).expect(409);

    const r = (await admin().post(ruta()).send({ fecha: hoy, emergencia_motivo: 'ROTURA DE TUBERIA' }).expect(201)).body;
    idFondo = r.fondo.id;
    expect(r.fondo).toMatchObject({ tipo: 'FONDO_FIJO', id_trabajador: residente, monto_entregado: '300.00', saldo: '300.00', tope_gasto: '100.00', emergencia_motivo: 'ROTURA DE TUBERIA' });
    await admin().post(ruta()).send({ fecha: hoy, emergencia_motivo: 'OTRA VEZ' }).expect(409);
    await db.query(`update obra_datos_generales set estado_obra = 'EN_EJECUCION' where id_centro_costo = $1`, [idObra]);
    await admin().post(`/caja-chica/fondos/${idFondo}/cerrar`).expect(409);
  });

  it('Administración cambia el tope con su motivo', async () => {
    await delResidente().post(`${ruta()}/tope`).send({ tope_gasto: 500, motivo: 'NO DEBERIA' }).expect(403);
    await admin().post(`${ruta()}/tope`).send({ tope_gasto: 301, motivo: 'MAS QUE EL FONDO' }).expect(409);
    const r = (await admin().post(`${ruta()}/tope`).send({ tope_gasto: 120, motivo: 'COMPRAS DE ACABADOS' }).expect(200)).body;
    expect(r.fondo.tope_gasto).toBe('120.00');
    expect(r.fondo.ajustes[0]).toMatchObject({ concepto: 'TOPE', monto_anterior: '100.00', monto_nuevo: '120.00', motivo: 'COMPRAS DE ACABADOS' });
  });

  it('el residente registra en su fondo, hasta el tope y en su obra; nadie más sin permiso', async () => {
    const tope = await delResidente().post('/caja-chica/gastos').send(gasto({ monto: 130 })).expect(409);
    expect(tope.body.message).toMatch(/tope por gasto/);
    await delJefe().post('/caja-chica/gastos').send(gasto()).expect(403);
    const otraObra = (await db.query('select id from "CentroCostos" where id <> $1 order by id limit 1', [idObra])).rows[0].id;
    await delResidente().post('/caja-chica/gastos').send(gasto({ id_centro_costo: otraObra })).expect(409);

    const g = (await delResidente().post('/caja-chica/gastos').send(gasto({ id_obra_incidencia: idIncidencia })).expect(201)).body;
    expect(g).toMatchObject({ id_obra_incidencia: idIncidencia, incidencia: 'E2E-FF-INC' });
    await delResidente().post(`/caja-chica/gastos/${g.id}/archivos`).attach('archivo', PNG, 'boleta.png').expect(201);

    // En la caja chica de otra persona, solo «ver» no alcanza; y ahí no hay incidencias.
    const caja = (await admin().post('/caja-chica/fondos').send({ id_trabajador: otro, monto: 100, fecha: hoy }).expect(201)).body;
    await delResidente().post('/caja-chica/gastos').send(gasto({ id_fondo: caja.id })).expect(403);
    await admin().post('/caja-chica/gastos').send(gasto({ id_fondo: caja.id, id_obra_incidencia: idIncidencia })).expect(400);

    const lista = (await delResidente().get('/caja-chica/fondos').expect(200)).body;
    expect(lista.find((f: { id: number }) => f.id === idFondo)).toMatchObject({ es_responsable: true, es_jefe: false });
  });

  it('la semana cerrada sin rendir se muestra en la obra y en los avisos, una sola vez', async () => {
    const r = (await admin().get(ruta()).expect(200)).body;
    expect(r.semana_pendiente).toMatchObject({ cantidad: 1, total: 45 });
    expect(r.incidencias).toEqual([expect.objectContaining({ id: idIncidencia, gastado: '45.00' })]);

    await portafolio.sincronizar(true);
    await portafolio.sincronizar(true);
    const avisos = (await db.query(`select titulo, severidad from obra_evento where id_centro_costo = $1 and tipo = 'FONDO_FIJO'`, [idObra])).rows;
    expect(avisos).toHaveLength(1);
    expect(avisos[0].titulo).toMatch(/rendición semanal del fondo fijo pendiente/);
  });

  it('el residente rinde, el jefe de proyecto observa y aprueba sin revisión previa', async () => {
    const rend = (await delResidente().post('/caja-chica/rendiciones').send({ id_fondo: idFondo, desde: FECHA, hasta: FECHA, motivo: 'semana e2e', id_solicitado_por: jefe }).expect(201)).body;
    idRend = rend.id;
    expect(rend).toMatchObject({ tipo_fondo: 'FONDO_FIJO', total: '45.00' });
    await delResidente().post(`/caja-chica/rendiciones/${idRend}/enviar`).expect(200);
    await delResidente().post(`/caja-chica/rendiciones/${idRend}/aprobar`).expect(403);
    await delJefe().post(`/caja-chica/rendiciones/${idRend}/observar`).send({ comentario: 'FALTA EL DETALLE' }).expect(200);
    await delResidente().post(`/caja-chica/rendiciones/${idRend}/enviar`).expect(200);
    const ok = (await delJefe().post(`/caja-chica/rendiciones/${idRend}/aprobar`).expect(200)).body;
    expect(ok).toMatchObject({ estado: 'APROBADA', aprobado_por: 'e2e-ff-jefe' });
    idDocumento = ok.documentos[0].id_documento;
    const doc = (await db.query('select id_centro_costo, total, comentarios from "documentosOrigen" where id = $1', [idDocumento])).rows[0];
    expect(doc.id_centro_costo).toBe(idObra);
    expect(doc.comentarios).toMatch(/^Rendición de fondo fijo/);
  });

  it('Gerencia lee el gasto con su propia clase y la liquidación espera que el fondo se cierre', async () => {
    const { porObra } = await cargarGastosObras(sql, [idObra]);
    const gastos = porObra.get(idObra) ?? [];
    expect(gastos).toEqual([expect.objectContaining({ claseDocumento: 'FONDO_FIJO', monto: 45 })]);
    expect(await requisitoFondo()).toMatchObject({ cumplido: false });
  });

  it('se cierra devolviendo exactamente el saldo, cuando todo está repuesto', async () => {
    const antes = await admin().post(`${ruta()}/cerrar`).send({ fecha: hoy, monto: 255, nro_operacion: 'OP-E2E-FF' }).expect(409);
    expect(antes.body.message).toMatch(/no se reponen/);
    await db.query(
      `insert into pago (numero, id_documento_origen, concepto, fecha_pago, monto, moneda_cuenta, monto_cuenta, medio_pago, id_cuenta, estado)
       values ('PG-E2E-FF', $1, 'PROVEEDOR', current_date, 45, 'PEN', 45, 'EFECTIVO', (select id from cuenta_tesoreria order by id limit 1), 'REGISTRADO')`,
      [idDocumento],
    );
    const mal = await admin().post(`${ruta()}/cerrar`).send({ fecha: hoy, monto: 255, nro_operacion: 'OP-E2E-FF' }).expect(409);
    expect(mal.body.message).toMatch(/saldo a devolver es S\/ 300/);
    const r = (await admin().post(`${ruta()}/cerrar`).send({ fecha: hoy, monto: 300, nro_operacion: 'OP-E2E-FF' }).expect(200)).body;
    expect(r.fondo).toBeNull();
    expect(r.cerrados[0]).toMatchObject({ estado: 'CERRADO', saldo: '0.00', devolucion: { monto: '300.00', nro_operacion: 'OP-E2E-FF' } });
    expect(await requisitoFondo()).toMatchObject({ cumplido: true });
  });
});
