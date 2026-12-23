import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import 'dotenv/config';
import pg from 'pg';
import { App } from 'supertest/types';
import { diasDelMes, hoyLima, mesDe, mesSiguiente } from './../src/features/gerencia/shared/fechas.js';
import { apiConSesion, borrarUsuarioE2E, crearUsuarioE2E } from './helpers/sesion.js';
import { AppModule } from './../src/app.module.js';

/**
 * Gerencia · cierre mensual (plan 18, F3): la bolsa de los CC de gasto común se reparte entre las obras por Meta × días en
 * ejecución; vista previa del mes abierto, cerrar, reabrir y pagos posteriores al cierre.
 * Escribe en la BD de `DATABASE_URL` y limpia sus datos (CC `E2E-GER-C-*`, pagos `E2E-GER-C-P*`, el periodo del mes de la prueba).
 */
describe('Gerencia: cierre mensual (e2e)', () => {
  let app: INestApplication<App>;
  let db: pg.Client;
  const api = () => apiConSesion(app);

  // El mes de la prueba es el anterior al actual: ya terminó y se puede cerrar.
  const hoy = hoyLima();
  const [anio, mesNum] = mesDe(hoy).split('-').map(Number);
  const mes = mesNum === 1 ? `${anio - 1}-12` : `${anio}-${String(mesNum - 1).padStart(2, '0')}`;
  const mesActual = mesSiguiente(mes);
  const diasMes = diasDelMes(mes);

  let mesInicioOriginal: string | null = null;
  let idComun = 0;
  let idObraA = 0;
  let idObraB = 0;
  let idObraSinInicio = 0;
  let idCuenta = 0;
  let rubroComun = 0;
  const pagos: Record<string, number> = {};

  const limpiar = async () => {
    const ccs = `(select id from "CentroCostos" where centro_costo like 'E2E-GER-C-%')`;
    await db.query(`delete from gerencia_ajuste where numero like 'E2E-AJG-%'`);
    await db.query(`delete from gerencia_asignacion where id_centro_costo in ${ccs}`);
    await db.query(`delete from gerencia_reapertura where id_periodo in (select id from gerencia_periodo where desde = $1::date)`, [`${mes}-01`]);
    await db.query(`delete from gerencia_asignacion where id_periodo in (select id from gerencia_periodo where desde = $1::date)`, [`${mes}-01`]);
    await db.query(`delete from gerencia_periodo where desde = $1::date`, [`${mes}-01`]);
    await db.query(`delete from pago where numero like 'E2E-GER-C-P%'`);
    await db.query(`delete from "documentosOrigen" where id_centro_costo in ${ccs}`);
    await db.query(`delete from gerencia_cc_comun where id_centro_costo in ${ccs}`);
    await db.query(`delete from "ppto_Principal" where id_centro_costo in ${ccs}`);
    await db.query(`delete from "CentroCostos" where centro_costo like 'E2E-GER-C-%'`);
    await db.query(`delete from cuenta_tesoreria where codigo = 'E2E-GER-C-CTA'`);
  };

  const cc = async (nombre: string, inicio: string | null, meta: number | null): Promise<number> =>
    (
      await db.query(
        `insert into "CentroCostos" (centro_costo, estado, presupuesto_monto, fecha_inicio) values ($1, 'EN EJECUCION', $2, $3::date) returning id`,
        [nombre, meta, inicio],
      )
    ).rows[0].id;

  /** Un documento del CC común con su pago: `monto` sin IGV, total con IGV, `pagado` en soles. */
  const pagar = async (clave: string, clase: string, monto: number, pagado: number, fecha = `${mes}-10`): Promise<number> => {
    const doc = (
      await db.query(
        `insert into "documentosOrigen" (id_centro_costo, clase_documento, estado, monto, total, moneda_simbolo, fecha_emision)
         values ($1, $2, 'REGISTRADO', $3, $4, 'S/', now()) returning id`,
        [idComun, clase, monto, Math.round(monto * 118) / 100],
      )
    ).rows[0].id;
    const id = (
      await db.query(
        `insert into pago (numero, id_documento_origen, fecha_pago, monto, moneda_cuenta, monto_cuenta, medio_pago, id_cuenta)
         values ($1, $2, $3::date, $4, 'PEN', $4, 'TRANSFERENCIA', $5) returning id`,
        [`E2E-GER-C-P${clave}`, doc, fecha, pagado, idCuenta],
      )
    ).rows[0].id;
    pagos[clave] = id;
    return id;
  };

  const reclasificar = async (idPago: number, n: number) =>
    db.query(
      `insert into gerencia_ajuste (numero, tipo, mes, id_rubro, id_pago, motivo, estado) values ($1, 'RECLASIFICACION', $2::date, $3, $4, 'E2E', 'VIGENTE')`,
      [`E2E-AJG-${n}`, `${mes}-01`, rubroComun, idPago],
    );

  const mesDetalle = async () => (await api().get(`/gerencia/periodos/${mes}`).expect(200)).body;
  const monto = (d: { asignaciones: { id_centro_costo: number; id_rubro: number; monto: number }[] }, cc: number) =>
    Math.round(d.asignaciones.filter((a) => a.id_centro_costo === cc && a.id_rubro === rubroComun).reduce((s, a) => s + a.monto, 0) * 100) / 100;

  beforeAll(async () => {
    db = new pg.Client({ connectionString: process.env['DATABASE_URL'] });
    await db.connect();
    await crearUsuarioE2E(db);
    await limpiar();

    // El reparto empieza en el mes de la prueba (se restaura al terminar).
    mesInicioOriginal = (await db.query(`select valor from gerencia_parametro where clave = 'reparto.mes_inicio'`)).rows[0]?.valor ?? null;
    await db.query(
      `insert into gerencia_parametro (clave, valor) values ('reparto.mes_inicio', $1)
       on conflict (clave) do update set valor = excluded.valor`,
      [mes],
    );

    rubroComun = (await db.query(`select id from gerencia_rubro where forma = 'COMUN' and activo order by id limit 1`)).rows[0].id;
    idCuenta = (await db.query(`insert into cuenta_tesoreria (codigo, nombre, tipo, moneda_id) values ('E2E-GER-C-CTA', 'E2E GER CUENTA', 'BANCO', 'PEN') returning id`)).rows[0].id;

    idComun = await cc('E2E-GER-C-COMUN', null, null);
    await db.query(`insert into gerencia_cc_comun (id_centro_costo) values ($1)`, [idComun]);
    // A trabaja todo el mes; B desde el 16; la tercera no tiene fecha de inicio (no recibe).
    idObraA = await cc('E2E-GER-C-A', `${mes}-01`, 6000);
    idObraB = await cc('E2E-GER-C-B', `${mes}-16`, 4000);
    idObraSinInicio = await cc('E2E-GER-C-SIN-INICIO', null, 5000);
    for (const id of [idObraA, idObraB, idObraSinInicio]) await db.query(`insert into "ppto_Principal" (id_centro_costo, estado_ppto) values ($1, 'APROBADO')`, [id]);

    // Pago 1: documento de 1,000 sin IGV (1,180 con IGV) pagado a la mitad → 500 sin IGV. Pago 2: 200 pagado completo.
    await reclasificar(await pagar('1', 'ORDEN_COMPRA', 1000, 590), 1);
    await reclasificar(await pagar('2', 'ORDEN_COMPRA', 200, 236), 2);
    // Pago 3: un documento sin regla ni reclasificación → sin rubro.
    await pagar('3', 'OTRO', 100, 118);

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
  });

  afterAll(async () => {
    if (db) {
      await limpiar();
      if (mesInicioOriginal === null) await db.query(`delete from gerencia_parametro where clave = 'reparto.mes_inicio'`);
      else await db.query(`update gerencia_parametro set valor = $1 where clave = 'reparto.mes_inicio'`, [mesInicioOriginal]);
      await borrarUsuarioE2E(db);
      await db.end();
    }
    await app?.close();
  });

  it('lista los meses desde el inicio del reparto hasta hoy, el más reciente primero', async () => {
    const { body } = await api().get('/gerencia/periodos').expect(200);
    expect(body.mes_inicio).toBe(mes);
    expect(body.meses.map((m: { mes: string }) => m.mes)).toEqual([mesActual, mes]);
    expect(body.meses[0]).toMatchObject({ mes: mesActual, estado: 'ABIERTO', provisional: true, puede_cerrar: false });
    // El mes de la prueba tiene un pago sin rubro: todavía no se puede cerrar.
    expect(body.meses[1]).toMatchObject({ mes, estado: 'ABIERTO', provisional: true, puede_cerrar: false });
    expect(body.meses[1].sin_rubro).toBeGreaterThanOrEqual(1);
  });

  it('un mes inválido, anterior al inicio o futuro responde 400', async () => {
    await api().get('/gerencia/periodos/2026-13').expect(400);
    await api().get('/gerencia/periodos/enero').expect(400);
    await api().get(`/gerencia/periodos/${mesSiguiente(mesActual)}`).expect(400);
    const anterior = mesNum === 1 ? `${anio - 2}-12` : `${anio - 1}-${String(mesNum - 1).padStart(2, '0')}`;
    await api().get(`/gerencia/periodos/${anterior}`).expect(400);
  });

  it('la vista previa: bolsa por rubro, pago sin rubro y reparto por Meta × días', async () => {
    const d = await mesDetalle();
    expect(d).toMatchObject({ mes, estado: 'ABIERTO', provisional: true });
    // 500 + 200 clasificados; el de 100 queda sin rubro.
    const rubro = d.rubros.find((r: { id_rubro: number }) => r.id_rubro === rubroComun);
    expect(rubro.monto).toBeGreaterThanOrEqual(700);
    expect(d.sin_rubro.map((p: { id_pago: number; monto: number }) => [p.id_pago, p.monto])).toContainEqual([pagos['3'], 100]);

    const obras = new Map<number, { dias: number; peso: number }>(d.obras.map((o: { id_centro_costo: number; dias: number; peso: number }) => [o.id_centro_costo, o]));
    expect(obras.get(idObraA)?.dias).toBe(diasMes);
    expect(obras.get(idObraB)?.dias).toBe(diasMes - 15);
    expect(obras.has(idObraSinInicio)).toBe(false);

    // A y B reciben en proporción a su peso (Meta × días ÷ días del mes).
    const a = monto(d, idObraA);
    const b = monto(d, idObraB);
    expect(a).toBeGreaterThan(0);
    expect(b).toBeGreaterThan(0);
    expect(Math.abs(a / b - obras.get(idObraA)!.peso / obras.get(idObraB)!.peso)).toBeLessThan(0.01);
    // Lo repartido cuadra con la bolsa del rubro, al céntimo.
    const total = Math.round(d.asignaciones.filter((x: { id_rubro: number }) => x.id_rubro === rubroComun).reduce((s: number, x: { monto: number }) => s + x.monto, 0) * 100) / 100;
    expect(total).toBe(rubro.monto);
  });

  it('el resultado de la obra suma su parte del reparto y avisa que el mes es provisional', async () => {
    const { body } = await api().get(`/gerencia/obras/${idObraA}/resultado`).expect(200);
    expect(body.avisos.meses_provisionales).toContain(mes);
    const fila = body.resultado.rubros.find((r: { id_rubro?: number; idRubro?: number }) => (r.id_rubro ?? r.idRubro) === rubroComun);
    expect(fila).toBeDefined();
  });

  it('no deja cerrar con pagos sin rubro (409 GASTOS_SIN_RUBRO) ni con un mes que no terminó', async () => {
    const r = await api().post(`/gerencia/periodos/${mes}/cerrar`).expect(409);
    expect(r.body.code).toBe('GASTOS_SIN_RUBRO');
    const noTermino = await api().post(`/gerencia/periodos/${mesActual}/cerrar`).expect(409);
    expect(['MES_NO_TERMINADO', 'MES_ANTERIOR_ABIERTO']).toContain(noTermino.body.code);
  });

  it('cierra el mes cuando todo está clasificado: el reparto queda guardado y fijo', async () => {
    await reclasificar(pagos['3'], 3);
    const antes = await mesDetalle();
    expect(antes.sin_rubro).toEqual([]);

    const { body } = await api().post(`/gerencia/periodos/${mes}/cerrar`).expect(201);
    expect(body).toMatchObject({ mes, estado: 'CERRADO', provisional: false });
    expect(body.cerrado_en).toBeTruthy();
    expect(body.bolsa_total).toBe(antes.bolsa_total);

    // Lo guardado es lo calculado.
    const guardadas = (await db.query(`select id_centro_costo, id_rubro, monto::float8 as monto from gerencia_asignacion where id_periodo = (select id from gerencia_periodo where desde = $1::date)`, [`${mes}-01`])).rows;
    expect(guardadas.length).toBe(antes.asignaciones.length);
    expect(monto(body, idObraA)).toBe(monto(antes, idObraA));
    expect(monto(body, idObraB)).toBe(monto(antes, idObraB));

    const lista = (await api().get('/gerencia/periodos').expect(200)).body.meses;
    expect(lista.find((m: { mes: string }) => m.mes === mes)).toMatchObject({ estado: 'CERRADO', provisional: false, puede_cerrar: false });
  });

  it('cerrar un mes ya cerrado responde 409 MES_CERRADO', async () => {
    expect((await api().post(`/gerencia/periodos/${mes}/cerrar`).expect(409)).body.code).toBe('MES_CERRADO');
  });

  it('un pago registrado después del cierre entra en el mes siguiente y no mueve el mes cerrado', async () => {
    const cerrado = await mesDetalle();
    await pagar('4', 'ORDEN_COMPRA', 300, 354); // fecha de pago en el mes cerrado, registrado ahora
    await reclasificar(pagos['4'], 4);
    expect((await mesDetalle()).bolsa_total).toBe(cerrado.bolsa_total);

    const siguiente = (await api().get(`/gerencia/periodos/${mesActual}`).expect(200)).body;
    expect(siguiente).toMatchObject({ estado: 'ABIERTO', provisional: true });
    expect(siguiente.bolsa_total).toBeGreaterThanOrEqual(300);
  });

  it('reabrir exige el motivo, borra el reparto guardado y deja el rastro', async () => {
    await api().post(`/gerencia/periodos/${mes}/reabrir`).send({}).expect(400);
    const { body } = await api().post(`/gerencia/periodos/${mes}/reabrir`).send({ motivo: 'se corrige una reclasificación' }).expect(201);
    expect(body).toMatchObject({ mes, estado: 'ABIERTO', provisional: true });
    // Ahora el pago 4 vuelve al mes de su fecha.
    expect(body.bolsa_total).toBeGreaterThan(700);

    const periodo = (await db.query(`select id, estado, bolsa_total from gerencia_periodo where desde = $1::date`, [`${mes}-01`])).rows[0];
    expect(periodo.estado).toBe('ABIERTO');
    expect(periodo.bolsa_total).toBeNull();
    expect((await db.query(`select count(*)::int as n from gerencia_asignacion where id_periodo = $1`, [periodo.id])).rows[0].n).toBe(0);
    expect((await db.query(`select motivo from gerencia_reapertura where id_periodo = $1`, [periodo.id])).rows.map((r) => r.motivo)).toEqual(['SE CORRIGE UNA RECLASIFICACIÓN']);

    expect((await api().post(`/gerencia/periodos/${mes}/reabrir`).send({ motivo: 'otra vez' }).expect(409)).body.code).toBe('MES_ABIERTO');
  });

  it('no deja reabrir un mes cuya obra ya se liquidó (409 OBRA_LIQUIDADA)', async () => {
    await api().post(`/gerencia/periodos/${mes}/cerrar`).expect(201);
    await db.query(`update "CentroCostos" set fecha_liquidacion = now()::date where id = $1`, [idObraA]);
    const r = await api().post(`/gerencia/periodos/${mes}/reabrir`).send({ motivo: 'intento' }).expect(409);
    expect(r.body.code).toBe('OBRA_LIQUIDADA');
    await db.query(`update "CentroCostos" set fecha_liquidacion = NULL where id = $1`, [idObraA]);
    await api().post(`/gerencia/periodos/${mes}/reabrir`).send({ motivo: 'ya se puede' }).expect(201);
  });
});
