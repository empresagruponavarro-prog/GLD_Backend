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
import { UPLOADS_ROOT } from './../src/platform/archivos/archivos.js';

/**
 * Caja chica de punta a punta contra la BD de DATABASE_URL y con la API en modo ESTRICTO: constituir el fondo a cargo de un
 * trabajador, registrar gastos (con las reglas de comprobante repetido y saldo), armar la rendición, observarla, aprobarla (nace el
 * documento CCH), simular el pago de Tesorería, ajustar el monto y cerrar. Crea su propio rol (E2E-CAJA), usuario auxiliar
 * (E2E-AUX), trabajador y datos, y los elimina al final.
 */
describe('Caja chica (e2e)', () => {
  let app: INestApplication<App>;
  let db: pg.Client;
  let jwt: JwtService;
  const modoAnterior = process.env['PERMISOS_MODO'];
  let rolId = 0;
  let idTrabajador = 0;
  let idObra = 0;
  let idFondo = 0;
  let idRend = 0;

  const admin = () => apiConSesion(app);
  const auxiliar = () => {
    const auth = `Bearer ${jwt.sign({ sub: 'E2E-AUX', usuario: 'e2e-aux', rol: 'E2E-CAJA' })}`;
    const server = app.getHttpServer();
    return {
      get: (url: string) => request(server).get(url).set('Authorization', auth),
      post: (url: string) => request(server).post(url).set('Authorization', auth),
      patch: (url: string) => request(server).patch(url).set('Authorization', auth),
      delete: (url: string) => request(server).delete(url).set('Authorization', auth),
    };
  };

  const gasto = (extra: Record<string, unknown> = {}) => ({
    id_fondo: idFondo, fecha: '2026-11-24', monto: 100, descripcion: 'MOVILIDAD E2E', id_centro_costo: idObra,
    tipo_comprobante: 'SIN_COMPROBANTE', medio_pago: 'EFECTIVO', ...extra,
  });
  const FACTURA = { tipo_comprobante: 'FACTURA', proveedor_ruc: '20123456789', proveedor_nombre: 'PROVEEDOR E2E SAC' };
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const adjuntar = (idGasto: number, nombre = 'boleta.png') => auxiliar().post(`/caja-chica/gastos/${idGasto}/archivos`).attach('archivo', PNG, nombre);
  const leerGastos = async () => (await auxiliar().get(`/caja-chica/gastos?id_fondo=${idFondo}`).expect(200)).body;
  let idFactura = 0;
  let idPeajes = 0;
  let idJefe = 0;
  let empresaObra = 0;
  let otraEmpresa = 0;
  let documentos: { id_documento: number; numero_documento: string; id_empresa: number; monto: string }[] = [];
  const armar = (desde: string, hasta: string, extra: Record<string, unknown> = {}) =>
    auxiliar().post('/caja-chica/rendiciones').send({ id_fondo: idFondo, desde, hasta, motivo: 'visita a tiendas e2e', id_solicitado_por: idJefe, ...extra });
  const pagar = (numero: string, idDoc: number, monto: string) =>
    db.query(
      `insert into pago (numero, id_documento_origen, concepto, fecha_pago, monto, moneda_cuenta, monto_cuenta, medio_pago, id_cuenta, estado)
       values ($1, $2, 'PROVEEDOR', current_date, $3, 'PEN', $3, 'EFECTIVO', (select id from cuenta_tesoreria order by id limit 1), 'REGISTRADO')`,
      [numero, idDoc, monto],
    );
  const gastoCajaChicaDeLaObra = async () =>
    Number((await admin().get(`/centros-costos/${idObra}/resumen-financiero`).expect(200)).body.gastosCajaChica);

  /** Borra todo lo que esta prueba pueda haber dejado. */
  async function limpiar() {
    const docs = await db.query(
      `select rd.id_documento_origen as id from caja_rendicion_documento rd join caja_rendicion r on r.id = rd.id_rendicion join caja_fondo f on f.id = r.id_fondo where f.id_trabajador = $1`,
      [idTrabajador],
    );
    for (const d of docs.rows) {
      await db.query('delete from pago where id_documento_origen = $1', [d.id]);
      await db.query('delete from "documentosOrigen" where id = $1', [d.id]);
    }
    await db.query('delete from "documentosOrigen" where id_anexo = $1', [idTrabajador]);
    const fondos = `(select id from caja_fondo where id_trabajador = $1)`;
    const gastos = await db.query(`select id from caja_gasto where id_fondo in ${fondos}`, [idTrabajador]);
    for (const g of gastos.rows) await rm(join(UPLOADS_ROOT, 'caja-chica', 'gastos', String(g.id)), { recursive: true, force: true });
    await db.query(`delete from caja_gasto where id_fondo in ${fondos}`, [idTrabajador]);
    await db.query(`delete from caja_rendicion where id_fondo in ${fondos}`, [idTrabajador]);
    await db.query(`delete from caja_fondo_ajuste where id_fondo in ${fondos}`, [idTrabajador]);
    await db.query('delete from caja_fondo where id_trabajador = $1', [idTrabajador]);
  }

  beforeAll(async () => {
    process.env['PERMISOS_MODO'] = 'estricto';
    db = new pg.Client({ connectionString: process.env['DATABASE_URL'] });
    await db.connect();
    await crearUsuarioE2E(db);
    await db.query(`delete from trabajador where id_anexo in (select id from anexos where "Anexo" = 'TRABAJADOR E2E CAJA')`);
    await db.query(`delete from anexos where "Anexo" = 'TRABAJADOR E2E CAJA'`);
    idTrabajador = (await db.query(`insert into anexos ("tipoAnexo", "Anexo", estado) values ('Trabajador', 'TRABAJADOR E2E CAJA', true) returning id`)).rows[0].id;
    await db.query('insert into trabajador (id_anexo) values ($1)', [idTrabajador]);
    await db.query(`delete from anexos where "Anexo" = 'JEFE E2E CAJA'`);
    idJefe = (await db.query(`insert into anexos ("tipoAnexo", "Anexo", estado) values ('Trabajador', 'JEFE E2E CAJA', true) returning id`)).rows[0].id;
    const obra = (await db.query('select id, id_empresa from "CentroCostos" where id_empresa is not null order by id limit 1')).rows[0];
    idObra = obra.id;
    empresaObra = obra.id_empresa;
    otraEmpresa = (await db.query('select id_empresa from empresas where id_empresa <> $1 order by id_empresa limit 1', [empresaObra])).rows[0].id_empresa;
    rolId = (await db.query(`insert into rol (nombre, descripcion, es_sistema) values ('E2E-CAJA', 'rol de prueba e2e caja chica', false) returning id`)).rows[0].id;
    await db.query(
      `insert into rol_permiso (rol_id, modulo_id, ver, crear, editar, eliminar, aprobar, anular)
       select $1, m.id, true, true, false, false, false, false from modulo m where m.clave = 'caja-chica'`,
      [rolId],
    );
    await db.query(`insert into usuarios ("IdUsuario", "Nombres", "Usuario", "Clave", "Rol", activo) values ('E2E-AUX', 'Auxiliar e2e', 'e2e-aux', null, 'E2E-CAJA', true)`);

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    jwt = moduleRef.get(JwtService);
  });

  afterAll(async () => {
    await limpiar();
    await db.query(`delete from usuarios where "IdUsuario" = 'E2E-AUX'`);
    await db.query('delete from trabajador where id_anexo = $1', [idTrabajador]);
    await db.query('delete from anexos where id in ($1, $2)', [idTrabajador, idJefe]);
    if (rolId) await db.query('delete from rol where id = $1', [rolId]);
    await borrarUsuarioE2E(db);
    await db.end();
    await app.close();
    if (modoAnterior === undefined) delete process.env['PERMISOS_MODO'];
    else process.env['PERMISOS_MODO'] = modoAnterior;
  });

  it('el responsable se elige entre los trabajadores y las empresas salen para el fondo', async () => {
    const r = await auxiliar().get('/caja-chica/fondos/responsables').expect(200);
    expect(r.body.some((x: { id: number; nombre: string }) => x.id === idTrabajador && x.nombre === 'TRABAJADOR E2E CAJA')).toBe(true);
    await auxiliar().get('/caja-chica/fondos/empresas').expect(200);
  });

  it('el auxiliar no puede constituir un fondo (no tiene «aprobar»)', async () => {
    await auxiliar().post('/caja-chica/fondos').send({ id_trabajador: idTrabajador, monto: 1000, fecha: '2026-11-10' }).expect(403);
  });

  it('Administración constituye el fondo y no se admite un segundo abierto para el mismo trabajador', async () => {
    const r = await admin().post('/caja-chica/fondos').send({ id_trabajador: idTrabajador, monto: 1000, fecha: '2026-11-10', empresa: 'RAD 415' }).expect(201);
    idFondo = r.body.id;
    expect(r.body).toMatchObject({ monto_entregado: '1000.00', saldo: '1000.00', estado: 'ABIERTO', responsable: 'TRABAJADOR E2E CAJA', modelo: 'NUEVO' });
    // Esta prueba recorre el modelo ANTERIOR (CCH al aprobar, por lo gastado): el nuevo se prueba en caja-chica-nuevo.e2e-spec.ts.
    await db.query(`update caja_fondo set modelo = 'ANTERIOR', id_documento_apertura = null where id = $1`, [idFondo]);
    await admin().post('/caja-chica/fondos').send({ id_trabajador: idTrabajador, monto: 500, fecha: '2026-11-11' }).expect(409);
    await admin().post('/caja-chica/fondos').send({ id_trabajador: 99999999, monto: 500, fecha: '2026-11-11' }).expect(400);
  });

  it('el auxiliar registra gastos: factura con su base e IGV y otro sin comprobante, y el saldo baja', async () => {
    const a = await auxiliar()
      .post('/caja-chica/gastos')
      .send(gasto({ monto: 120, comprobante: 'f001-123', ...FACTURA }))
      .expect(201);
    idFactura = a.body.id;
    expect(a.body).toMatchObject({
      monto: '120.00', comprobante: 'F001-123', sin_comprobante: false, situacion: 'SIN_RENDIR', id_centro_costo: idObra,
      tipo_comprobante: 'FACTURA', proveedor_ruc: '20123456789', base: '101.69', igv: '18.31', medio_pago: 'EFECTIVO', archivos: [], editable: true,
    });
    // La empresa sale del centro de costos.
    const cc = (await db.query('select id_empresa from "CentroCostos" where id = $1', [idObra])).rows[0];
    expect(a.body.id_empresa).toBe(cc.id_empresa);
    expect(a.body.avisos).toContain('Falta la evidencia.');
    const b = await auxiliar().post('/caja-chica/gastos').send(gasto({ monto: 30, fecha: '2026-11-25', descripcion: 'PEAJES' })).expect(201);
    idPeajes = b.body.id;
    expect(b.body).toMatchObject({ sin_comprobante: true, base: null });
    const f = (await admin().get('/caja-chica/fondos').expect(200)).body.find((x: { id: number }) => x.id === idFondo);
    expect(f).toMatchObject({ gastado_sin_reponer: '150.00', saldo: '850.00' });
  });

  it('pide centro de costos, número y proveedor según el comprobante', async () => {
    await auxiliar().post('/caja-chica/gastos').send(gasto({ id_centro_costo: undefined })).expect(400);
    await auxiliar().post('/caja-chica/gastos').send(gasto({ tipo_comprobante: 'BOLETA' })).expect(409);
    await auxiliar().post('/caja-chica/gastos').send(gasto({ comprobante: 'F9', ...FACTURA, proveedor_ruc: '123' })).expect(409);
    await auxiliar().post('/caja-chica/gastos').send(gasto({ comprobante: 'F9', ...FACTURA, base: 1, igv: 1 })).expect(409);
    await auxiliar().post('/caja-chica/gastos').send(gasto({ es_movilidad: true, origen: 'OFICINA' })).expect(409);
  });

  it('las evidencias se suben, se ven y se quitan; solo fotos y PDF', async () => {
    await adjuntar(idFactura, 'virus.exe').expect(400);
    const r = await adjuntar(idFactura, 'Boleta de ferretería.png').expect(201);
    expect(r.body.archivos).toHaveLength(1);
    expect(r.body.archivos[0]).toMatchObject({ nombre: 'Boleta de ferretería.png', es_pdf: false, bytes: PNG.length });
    expect(r.body.avisos).toEqual([]);
    const ver = await auxiliar().get(`/caja-chica/gastos/${idFactura}/archivos/${r.body.archivos[0].id}`).expect(200);
    expect(ver.headers['content-type']).toBe('image/png');
    await auxiliar().get(`/caja-chica/gastos/${idPeajes}/archivos/${r.body.archivos[0].id}`).expect(404);
    const sin = await auxiliar().delete(`/caja-chica/gastos/${idFactura}/archivos/${r.body.archivos[0].id}`).expect(200);
    expect(sin.body.archivos).toEqual([]);
    await adjuntar(idFactura).expect(201);
  });

  it('corrige un gasto y avisa del tope de movilidad y de una operación repetida', async () => {
    await db.query(`update caja_parametro set valor = '10' where clave = 'MOVILIDAD_TOPE_DIARIO'`);
    try {
      const cambios = gasto({
        monto: 30, fecha: '2026-11-25', descripcion: 'PEAJES', medio_pago: 'YAPE', nro_operacion: 'E2E-OP-1', id_empresa: otraEmpresa,
        es_movilidad: true, origen: 'OFICINA', destino_movilidad: 'TIENDA', motivo_movilidad: 'VISITA',
      });
      const r = await auxiliar().patch(`/caja-chica/gastos/${idPeajes}`).send(cambios).expect(200);
      expect(r.body).toMatchObject({ es_movilidad: true, origen: 'OFICINA', nro_operacion: 'E2E-OP-1' });
      expect(r.body.avisos.join(' ')).toMatch(/pasa el tope/);
      // Un número de operación ya registrado (en cualquier fondo) no se puede repetir, ni con otro espacio o minúsculas.
      const otro = await auxiliar().post('/caja-chica/gastos').send(gasto({ monto: 1, medio_pago: 'YAPE', nro_operacion: 'e2e-op-1' })).expect(409);
      expect(JSON.stringify(otro.body)).toMatch(/operación E2E-OP-1 ya existe/);
      // Con un medio de pago distinto de efectivo, el número de operación es obligatorio.
      const sinOperacion = await auxiliar().post('/caja-chica/gastos').send(gasto({ monto: 1, medio_pago: 'YAPE' })).expect(400);
      expect(JSON.stringify(sinOperacion.body)).toMatch(/número de operación/);
      await auxiliar().post('/caja-chica/gastos').send(gasto({ monto: 1, medio_pago: 'YAPE', nro_operacion: '   ' })).expect(400);
      // Una factura no pide número de operación aunque se pague por Yape.
      const facturaYape = await auxiliar().post('/caja-chica/gastos').send(gasto({ ...FACTURA, comprobante: 'F777-E2EOP', monto: 1, medio_pago: 'YAPE' })).expect(201);
      await admin().delete(`/caja-chica/gastos/${facturaYape.body.id}`).expect(200);
    } finally {
      await db.query(`update caja_parametro set valor = '' where clave = 'MOVILIDAD_TOPE_DIARIO'`);
    }
  });

  it('rechaza un comprobante repetido y un gasto mayor al saldo sin nota', async () => {
    await auxiliar().post('/caja-chica/gastos').send(gasto({ comprobante: 'F001-123', ...FACTURA })).expect(409);
    const m = await auxiliar().post('/caja-chica/gastos').send(gasto({ monto: 5000 })).expect(409);
    expect(m.body.message).toMatch(/supera el saldo/);
    await auxiliar().post('/caja-chica/gastos').send(gasto({ monto: 5000, nota: 'AUTORIZADO POR GERENCIA' })).expect(201);
  });

  it('un gasto sin rendir se puede borrar', async () => {
    const lista = (await auxiliar().get(`/caja-chica/gastos?id_fondo=${idFondo}`).expect(200)).body;
    const grande = lista.find((g: { monto: string }) => g.monto === '5000.00');
    await admin().delete(`/caja-chica/gastos/${grande.id}`).expect(200);
  });

  it('arma la rendición y los gastos quedan dentro de ella', async () => {
    await armar('2026-12-01', '2026-12-02').expect(409);
    await armar('2026-11-24', '2026-11-27', { motivo: undefined }).expect(400);
    await armar('2026-11-24', '2026-11-27', { id_solicitado_por: idTrabajador }).expect(409);
    const r = await armar('2026-11-24', '2026-11-27').expect(201);
    idRend = r.body.id;
    expect(r.body).toMatchObject({ estado: 'BORRADOR', total: '150.00', cantidad_gastos: 2, numero_documento: null, estado_pago: null });
    const det = (await auxiliar().get(`/caja-chica/rendiciones/${idRend}`).expect(200)).body;
    expect(det.gastos).toHaveLength(2);
    expect(det.gastos[0].situacion).toBe('EN_RENDICION');
  });

  it('no se puede ajustar el monto con una rendición sin aprobar', async () => {
    const r = await admin().post(`/caja-chica/fondos/${idFondo}/ajustar`).send({ monto: 1500, motivo: 'PRUEBA' }).expect(409);
    expect(r.body.message).toMatch(/sin aprobar/);
  });

  it('no se envía con gastos sin evidencia, salvo que Administración lo autorice por escrito', async () => {
    const r = await auxiliar().post(`/caja-chica/rendiciones/${idRend}/enviar`).expect(409);
    expect(r.body.message).toMatch(/sin evidencia/);
    await auxiliar().post(`/caja-chica/gastos/${idPeajes}/sin-evidencia`).send({ nota: 'SE PERDIO LA CAPTURA' }).expect(403);
    const ok = await admin().post(`/caja-chica/gastos/${idPeajes}/sin-evidencia`).send({ nota: 'SE PERDIO LA CAPTURA' }).expect(200);
    expect(ok.body.sin_evidencia_nota).toBe('SE PERDIO LA CAPTURA (e2e-admin)');
  });

  it('el auxiliar la envía; no puede aprobarla ni tocar ya los gastos', async () => {
    await auxiliar().post(`/caja-chica/rendiciones/${idRend}/enviar`).expect(200);
    await adjuntar(idFactura).expect(409);
    await auxiliar().patch(`/caja-chica/gastos/${idFactura}`).send(gasto({ monto: 120, comprobante: 'F001-123', ...FACTURA })).expect(409);
    expect((await leerGastos()).find((g: { id: number }) => g.id === idFactura).editable).toBe(false);
    await auxiliar().post(`/caja-chica/rendiciones/${idRend}/aprobar`).expect(403);
  });

  it('Administración la observa, el auxiliar la reenvía, se revisa y se aprueba: nace un documento CCH por empresa', async () => {
    await admin().post(`/caja-chica/rendiciones/${idRend}/observar`).send({ comentario: 'Falta la boleta de peajes' }).expect(200);
    const o = (await auxiliar().get(`/caja-chica/rendiciones/${idRend}`).expect(200)).body;
    expect(o).toMatchObject({ estado: 'OBSERVADA', comentario: 'Falta la boleta de peajes' });
    await auxiliar().post(`/caja-chica/rendiciones/${idRend}/enviar`).expect(200);

    // Mientras no se aprueba, la obra no suma ese gasto de caja chica.
    const antes = await gastoCajaChicaDeLaObra();
    const sin = await admin().post(`/caja-chica/rendiciones/${idRend}/aprobar`).expect(409);
    expect(sin.body.message).toMatch(/revisión/);
    await auxiliar().post(`/caja-chica/rendiciones/${idRend}/revisar`).expect(403);
    const revisada = await admin().post(`/caja-chica/rendiciones/${idRend}/revisar`).expect(200);
    expect(revisada.body).toMatchObject({ estado: 'EN_REVISION', revisado_por: 'e2e-admin' });
    await admin().post(`/caja-chica/rendiciones/${idRend}/revisar`).expect(409);
    const ok = await admin().post(`/caja-chica/rendiciones/${idRend}/aprobar`).expect(200);
    expect(ok.body).toMatchObject({ estado: 'APROBADA', aprobado_por: 'e2e-admin', estado_pago: 'SIN_PROGRAMAR', solicitado_por: 'JEFE E2E CAJA', motivo: 'VISITA A TIENDAS E2E' });

    documentos = ok.body.documentos;
    expect(documentos.map((d) => [d.id_empresa, d.monto]).sort()).toEqual([[empresaObra, '120.00'], [otraEmpresa, '30.00']].sort());
    for (const d of documentos) {
      expect(d.numero_documento).toMatch(/^CCH-/);
      const doc = (await db.query(`select clase_documento, total, id_anexo, estado, id_empresa from "documentosOrigen" where id = $1`, [d.id_documento])).rows[0];
      expect(doc).toMatchObject({ clase_documento: 'CAJA_CHICA', id_anexo: idTrabajador, estado: 'REGISTRADO', id_empresa: d.id_empresa });
      expect(Number(doc.total)).toBe(Number(d.monto));
    }
    // Tesorería ve la empresa de cada documento.
    const enLista = (await admin().get(`/administracion/documentos-origen/${documentos[0].id_documento}`).expect(200)).body;
    expect(JSON.stringify(enLista)).toContain(`"id_empresa":${documentos[0].id_empresa}`);

    const det = (await admin().get(`/caja-chica/rendiciones/${idRend}`).expect(200)).body;
    expect(det.formato.titulo).toBe('RENDICIÓN DE CAJA CHICA');
    expect(det.firmas.solicitado.nombre).toBe('JEFE E2E CAJA');
    expect(det.firmas.rinde.nombre).toBe('TRABAJADOR E2E CAJA');
    expect(det.firmas.revisado.nombre).toBeTruthy();

    // Ya aprobado, el gasto de la obra (S/ 150) entra al panel del centro de costos.
    expect((await gastoCajaChicaDeLaObra()) - antes).toBe(150);
  });

  it('no existe pagar desde caja chica: el pago es de Tesorería', async () => {
    await admin().post(`/caja-chica/rendiciones/${idRend}/pagar`).expect(404);
    await admin().post(`/caja-chica/rendiciones/${idRend}/enviar`).expect(409);
  });

  it('la rendición queda pagada solo cuando Tesorería paga todos sus documentos, y el fondo recupera su saldo', async () => {
    const antes = (await admin().get('/caja-chica/fondos').expect(200)).body.find((x: { id: number }) => x.id === idFondo);
    expect(antes).toMatchObject({ gastado_sin_reponer: '150.00', saldo: '850.00' });

    const leer = async () => (await admin().get(`/caja-chica/rendiciones?id_fondo=${idFondo}`).expect(200)).body.find((x: { id: number }) => x.id === idRend);
    await pagar('PG-E2E-CAJA-1', documentos[0].id_documento, documentos[0].monto);
    expect(await leer()).toMatchObject({ estado: 'APROBADA', estado_pago: 'PARCIAL' });
    await pagar('PG-E2E-CAJA-2', documentos[1].id_documento, documentos[1].monto);

    const r = await leer();
    expect(r).toMatchObject({ estado: 'PAGADA', pagado_por: 'Tesorería', estado_pago: 'PAGADO' });
    const f = (await admin().get('/caja-chica/fondos').expect(200)).body.find((x: { id: number }) => x.id === idFondo);
    expect(f).toMatchObject({ gastado_sin_reponer: '0.00', saldo: '1000.00' });
    await admin().post(`/caja-chica/rendiciones/${idRend}/anular`).send({ comentario: 'NO DEBERIA' }).expect(409);
  });

  it('ajusta el monto del fondo con su motivo y queda en el historial', async () => {
    await admin().post(`/caja-chica/fondos/${idFondo}/ajustar`).send({ monto: 1000, motivo: 'IGUAL' }).expect(409);
    const r = await admin().post(`/caja-chica/fondos/${idFondo}/ajustar`).send({ monto: 1500, motivo: 'LOS GASTOS DEL MES SUPERAN EL FONDO' }).expect(200);
    expect(r.body).toMatchObject({ monto_entregado: '1500.00', saldo: '1500.00' });
    expect(r.body.ajustes[0]).toMatchObject({ monto_anterior: '1000.00', monto_nuevo: '1500.00', motivo: 'LOS GASTOS DEL MES SUPERAN EL FONDO' });
  });

  it('anular una rendición aprobada anula su documento CCH si Tesorería aún no lo programó', async () => {
    const nuevo = await auxiliar().post('/caja-chica/gastos').send(gasto({ monto: 40, fecha: '2026-11-26', descripcion: 'OTRO GASTO' })).expect(201);
    await adjuntar(nuevo.body.id).expect(201);
    const r2 = (await armar('2026-11-26', '2026-11-26').expect(201)).body;
    await auxiliar().post(`/caja-chica/rendiciones/${r2.id}/enviar`).expect(200);
    await admin().post(`/caja-chica/rendiciones/${r2.id}/revisar`).expect(200);
    const aprobada = (await admin().post(`/caja-chica/rendiciones/${r2.id}/aprobar`).expect(200)).body;
    await admin().post(`/caja-chica/rendiciones/${r2.id}/anular`).send({ comentario: 'SE EQUIVOCARON' }).expect(200);
    const doc = (await db.query('select estado from "documentosOrigen" where numero_documento = $1', [aprobada.numero_documento])).rows[0];
    expect(doc.estado).toBe('ANULADO');
    const gastos = (await auxiliar().get(`/caja-chica/gastos?id_fondo=${idFondo}`).expect(200)).body;
    expect(gastos.find((g: { monto: string }) => g.monto === '40.00').situacion).toBe('SIN_RENDIR');
  });

  it('cierra el fondo cuando no queda nada por reponer y ya no admite gastos', async () => {
    const lista = (await auxiliar().get(`/caja-chica/gastos?id_fondo=${idFondo}`).expect(200)).body;
    const suelto = lista.find((g: { monto: string }) => g.monto === '40.00');
    await admin().delete(`/caja-chica/gastos/${suelto.id}`).expect(200);
    await admin().post(`/caja-chica/fondos/${idFondo}/cerrar`).expect(200);
    const r = await auxiliar().post('/caja-chica/gastos').send(gasto({ monto: 10, fecha: '2026-11-26', descripcion: 'OTRO' })).expect(409);
    expect(r.body.message).toMatch(/cerrado/);
  });

  it('reembolso sin fondo: se abre al primer uso, sin saldo ni tope, y se revisa y aprueba como las demás', async () => {
    const abrir = () => auxiliar().post('/caja-chica/fondos/reembolso').send({ id_trabajador: idTrabajador });
    const f = (await abrir().expect(200)).body;
    expect(f).toMatchObject({ tipo: 'REEMBOLSO', monto_entregado: '0.00', saldo: '0.00', estado: 'ABIERTO' });
    expect((await abrir().expect(200)).body.id).toBe(f.id);
    await admin().post(`/caja-chica/fondos/${f.id}/ajustar`).send({ monto: 100, motivo: 'NO APLICA' }).expect(409);

    const g = await auxiliar()
      .post('/caja-chica/gastos')
      .send(gasto({ id_fondo: f.id, monto: 8.9, fecha: '2026-11-23', descripcion: 'TAXI A TIENDA', medio_pago: 'YAPE', nro_operacion: 'E2E-OP-MOV', es_movilidad: true, origen: 'OFICINA', destino_movilidad: 'TIENDA', motivo_movilidad: 'VISITA' }))
      .expect(201);
    await adjuntar(g.body.id).expect(201);
    const r = (await armar('2026-11-23', '2026-11-23', { id_fondo: f.id }).expect(201)).body;
    expect(r).toMatchObject({ tipo_fondo: 'REEMBOLSO', total: '8.90' });
    await auxiliar().post(`/caja-chica/rendiciones/${r.id}/enviar`).expect(200);
    await admin().post(`/caja-chica/rendiciones/${r.id}/revisar`).expect(200);
    const ok = (await admin().post(`/caja-chica/rendiciones/${r.id}/aprobar`).expect(200)).body;
    const doc = (await db.query('select total, comentarios from "documentosOrigen" where id = $1', [ok.documentos[0].id_documento])).rows[0];
    expect(Number(doc.total)).toBe(8.9);
    expect(doc.comentarios).toMatch(/^Reembolso de gastos/);
    const det = (await admin().get(`/caja-chica/rendiciones/${r.id}`).expect(200)).body;
    expect(det.formato.titulo).toBe('REEMBOLSO DE GASTOS');
  });

  it('crear un documento directo de CAJA_CHICA también constituye el fondo en Caja chica y bloquea si ya tiene uno abierto', async () => {
    const doc = (
      await admin()
        .post('/administracion/documentos-origen/directo')
        .send({
          clase_documento: 'CAJA_CHICA',
          id_anexo: idTrabajador,
          concepto: 'ENTREGA CAJA CHICA E2E',
          monto: '350.00',
          fecha_emision: '2026-11-27',
          afecto_igv: false,
          id_centro_costo: idObra,
        })
        .expect(201)
    ).body;
    expect(doc.clase_documento).toBe('CAJA_CHICA');

    const fondos = (await admin().get('/caja-chica/fondos').expect(200)).body;
    const fondoCreado = fondos.find((f: { id_trabajador: number; tipo: string; estado: string }) => f.id_trabajador === idTrabajador && f.tipo === 'CAJA_CHICA' && f.estado === 'ABIERTO');
    expect(fondoCreado).toBeDefined();
    expect(fondoCreado.monto_entregado).toBe('350.00');
    expect(fondoCreado.fecha).toBe('2026-11-27');

    // Si el trabajador ya tiene un fondo abierto, no deja crear otro documento directo ni otro fondo.
    const dup = await admin()
      .post('/administracion/documentos-origen/directo')
      .send({
        clase_documento: 'CAJA_CHICA',
        id_anexo: idTrabajador,
        concepto: 'SEGUNDA CAJA CHICA E2E',
        monto: '100.00',
        fecha_emision: '2026-11-27',
        afecto_igv: false,
      })
      .expect(409);
    expect(dup.body.message).toMatch(/ya tiene un fondo abierto/);
    const docsRestantes = (await db.query(`select count(*)::int as n from "documentosOrigen" where id_anexo = $1 and comentarios = 'SEGUNDA CAJA CHICA E2E'`, [idTrabajador])).rows[0].n;
    expect(docsRestantes).toBe(0);
  });
});
