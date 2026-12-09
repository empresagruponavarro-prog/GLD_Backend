import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import 'dotenv/config';
import pg from 'pg';
import { App } from 'supertest/types';
import { hoyLima, mesDe, mesSiguiente } from './../src/features/gerencia/shared/fechas.js';
import { apiConSesion, borrarUsuarioE2E, crearUsuarioE2E } from './helpers/sesion.js';
import { AppModule } from './../src/app.module.js';

/**
 * Gerencia · ajustes gerenciales (plan 18, F3): cargos (costo sin documento) y reclasificaciones (otro rubro para un gasto), con
 * número `AJG-AAAA-NNNNNN`, anulación con motivo y mes cerrado fijo. Escribe en la BD de `DATABASE_URL` y limpia sus datos (CC `E2E-GER-J-*`).
 */
describe('Gerencia: ajustes (e2e)', () => {
  let app: INestApplication<App>;
  let db: pg.Client;
  const api = () => apiConSesion(app);
  const mes = mesDe(hoyLima());
  let idObra = 0;
  let idSinPresupuesto = 0;
  let idDocumento = 0;
  let rubroVariable = 0;
  let rubroIndirecto = 0;

  const limpiar = async () => {
    const ccs = `(select id from "CentroCostos" where centro_costo like 'E2E-GER-J-%')`;
    await db.query(`delete from gerencia_ajuste where id_centro_costo in ${ccs} or id_documento_origen in (select id from "documentosOrigen" where id_centro_costo in ${ccs})`);
    await db.query(`delete from gerencia_periodo where desde = $1::date and estado = 'CERRADO' and bolsa_total = 0.01`, [`${mes}-01`]);
    await db.query(`delete from "documentosOrigen" where id_centro_costo in ${ccs}`);
    await db.query(`delete from "ppto_Principal" where id_centro_costo in ${ccs}`);
    await db.query(`delete from "CentroCostos" where centro_costo like 'E2E-GER-J-%'`);
  };

  const resultado = async () => (await api().get(`/gerencia/obras/${idObra}/resultado`).expect(200)).body;

  beforeAll(async () => {
    db = new pg.Client({ connectionString: process.env['DATABASE_URL'] });
    await db.connect();
    await crearUsuarioE2E(db);
    await limpiar();
    rubroVariable = (await db.query(`select id from gerencia_rubro where bloque = 'GG_VARIABLE' and activo order by id limit 1`)).rows[0].id;
    rubroIndirecto = (await db.query(`select id from gerencia_rubro where bloque = 'INDIRECTO' and activo order by id limit 1`)).rows[0].id;
    idObra = (await db.query(`insert into "CentroCostos" (centro_costo, estado, presupuesto_monto) values ('E2E-GER-J-OBRA', 'EN EJECUCION', 5000) returning id`)).rows[0].id;
    await db.query(`insert into "ppto_Principal" (id_centro_costo, estado_ppto) values ($1, 'APROBADO')`, [idObra]);
    idSinPresupuesto = (await db.query(`insert into "CentroCostos" (centro_costo, estado) values ('E2E-GER-J-SIN-PPTO', 'ABIERTO') returning id`)).rows[0].id;
    // Un documento sin regla de clasificación: se cuenta como directo y se avisa.
    idDocumento = (
      await db.query(`insert into "documentosOrigen" (id_centro_costo, clase_documento, estado, monto, moneda_simbolo, fecha_emision) values ($1, 'OTRO', 'REGISTRADO', 200, 'S/', now()) returning id`, [idObra])
    ).rows[0].id;

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
  });

  afterAll(async () => {
    if (db) {
      await limpiar();
      await borrarUsuarioE2E(db);
      await db.end();
    }
    await app?.close();
  });

  it('un cargo suma costo sin documento al rubro de la obra y recibe número AJG', async () => {
    const antes = (await resultado()).resultado.gg_variables.monto;
    const { body } = await api().post('/gerencia/ajustes').send({ tipo: 'CARGO', mes, id_rubro: rubroVariable, id_centro_costo: idObra, monto: 250, motivo: 'viáticos sin sustento' }).expect(201);
    expect(body).toMatchObject({ tipo: 'CARGO', estado: 'VIGENTE', mes, id_centro_costo: idObra, monto: 250, id_rubro: rubroVariable });
    expect(body.numero).toMatch(/^AJG-\d{4}-\d{6}$/);
    expect((await resultado()).resultado.gg_variables.monto).toBe(Math.round((antes + 250) * 100) / 100);
  });

  it('valida los datos de cada tipo', async () => {
    const base = { mes, id_rubro: rubroVariable, motivo: 'prueba' };
    await api().post('/gerencia/ajustes').send({ ...base, tipo: 'CARGO', monto: 10 }).expect(400); // sin obra
    await api().post('/gerencia/ajustes').send({ ...base, tipo: 'CARGO', id_centro_costo: idObra }).expect(400); // sin monto
    await api().post('/gerencia/ajustes').send({ ...base, tipo: 'CARGO', id_centro_costo: idObra, monto: -5 }).expect(400);
    await api().post('/gerencia/ajustes').send({ ...base, tipo: 'CARGO', id_centro_costo: idObra, monto: 10, id_pago: 1 }).expect(400);
    await api().post('/gerencia/ajustes').send({ ...base, tipo: 'CARGO', id_centro_costo: idSinPresupuesto, monto: 10 }).expect(404);
    await api().post('/gerencia/ajustes').send({ ...base, tipo: 'RECLASIFICACION' }).expect(400); // sin pago, línea ni documento
    await api().post('/gerencia/ajustes').send({ ...base, tipo: 'RECLASIFICACION', id_pago: 1, id_documento_origen: idDocumento }).expect(400);
    await api().post('/gerencia/ajustes').send({ ...base, tipo: 'RECLASIFICACION', id_documento_origen: 999999999 }).expect(404);
    await api().post('/gerencia/ajustes').send({ ...base, tipo: 'CARGO', id_centro_costo: idObra, monto: 10, id_rubro: 999999 }).expect(400);
    await api().post('/gerencia/ajustes').send({ ...base, tipo: 'CARGO', id_centro_costo: idObra, monto: 10, mes: mesSiguiente(mes) }).expect(400);
    await api().post('/gerencia/ajustes').send({ ...base, tipo: 'CARGO', id_centro_costo: idObra, monto: 10, mes: '2026-13' }).expect(400);
  });

  it('reclasificar un documento sin regla lo saca de «sin rubro»; otra reclasificación reemplaza a la anterior', async () => {
    expect((await resultado()).avisos.gastos_sin_rubro).toBe(1);
    const primera = (await api().post('/gerencia/ajustes').send({ tipo: 'RECLASIFICACION', mes, id_rubro: rubroVariable, id_documento_origen: idDocumento, motivo: 'es de oficina' }).expect(201)).body;
    expect(primera).toMatchObject({ tipo: 'RECLASIFICACION', estado: 'VIGENTE', id_documento_origen: idDocumento, monto: null });
    expect((await resultado()).avisos.gastos_sin_rubro).toBe(0);

    const segunda = (await api().post('/gerencia/ajustes').send({ tipo: 'RECLASIFICACION', mes, id_rubro: rubroIndirecto, id_documento_origen: idDocumento, motivo: 'mejor indirecto' }).expect(201)).body;
    const lista = (await api().get(`/gerencia/ajustes?tipo=RECLASIFICACION&id_centro_costo=${idObra}`).expect(200)).body.ajustes;
    // La reclasificación de un documento no lleva obra: se busca por el documento.
    expect(lista).toEqual([]);
    const todas = (await api().get(`/gerencia/ajustes?mes=${mes}&tipo=RECLASIFICACION`).expect(200)).body.ajustes.filter((a: { id_documento_origen: number }) => a.id_documento_origen === idDocumento);
    expect(todas.map((a: { numero: string; estado: string }) => [a.numero, a.estado])).toEqual([
      [segunda.numero, 'VIGENTE'],
      [primera.numero, 'ANULADO'],
    ]);
    expect(todas[1].motivo_anulacion).toContain(segunda.numero);
  });

  it('anular exige motivo, revierte el efecto y no se repite', async () => {
    const cargo = (await api().get(`/gerencia/ajustes?tipo=CARGO&estado=VIGENTE&id_centro_costo=${idObra}`).expect(200)).body.ajustes[0];
    const antes = (await resultado()).resultado.gg_variables.monto;
    await api().post(`/gerencia/ajustes/${cargo.id}/anular`).send({}).expect(400);
    const { body } = await api().post(`/gerencia/ajustes/${cargo.id}/anular`).send({ motivo: 'se cargó dos veces' }).expect(201);
    expect(body).toMatchObject({ estado: 'ANULADO', motivo_anulacion: 'SE CARGÓ DOS VECES' });
    expect((await resultado()).resultado.gg_variables.monto).toBe(Math.round((antes - 250) * 100) / 100);
    expect((await api().post(`/gerencia/ajustes/${cargo.id}/anular`).send({ motivo: 'otra vez' }).expect(409)).body.code).toBe('AJUSTE_ANULADO');
    await api().post('/gerencia/ajustes/999999999/anular').send({ motivo: 'no existe' }).expect(404);
  });

  it('un mes cerrado no admite ajustes (409 MES_CERRADO)', async () => {
    await db.query(`insert into gerencia_periodo (desde, hasta, estado, bolsa_total, cerrado_en) values ($1::date, $1::date, 'CERRADO', 0.01, now()) on conflict (desde) do nothing`, [`${mes}-01`]);
    const cerrado = (await db.query(`select estado from gerencia_periodo where desde = $1::date`, [`${mes}-01`])).rows[0].estado;
    if (cerrado !== 'CERRADO') return; // el mes ya existía abierto: no se toca
    const r = await api().post('/gerencia/ajustes').send({ tipo: 'CARGO', mes, id_rubro: rubroVariable, id_centro_costo: idObra, monto: 10, motivo: 'tarde' }).expect(409);
    expect(r.body.code).toBe('MES_CERRADO');
  });
});
