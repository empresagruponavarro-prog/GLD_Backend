import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import 'dotenv/config';
import pg from 'pg';
import { App } from 'supertest/types';
import { aDia, deDia, lunesDe } from '../src/features/operaciones-obra/shared/control-avance/calendario.js';
import { hoyLima } from '../src/features/operaciones-obra/shared/obra-shared.js';
import { adjudicarPaquete, paqueteDeSubpartida } from './helpers/procura.js';
import { apiConSesion, borrarUsuarioE2E, crearUsuarioE2E, USUARIO_E2E } from './helpers/sesion.js';
import { AppModule } from './../src/app.module.js';

/**
 * Plan 12, C-1 y plan 13, contra la BD de DATABASE_URL: cada paquete confirmado emite su propia orden con las condiciones de su
 * cotización (adelanto, IGV…), aunque sea el mismo proveedor. La fusión de ofertas dentro de un grupo se prueba en
 * `plan-conciliacion.spec.ts`. Crea sus centros de costo (`E2E-CC-*`) y los elimina al final.
 */
describe('Conciliación: cada paquete confirmado, una orden con sus condiciones (e2e)', () => {
  let app: INestApplication<App>;
  let db: pg.Client;

  const hoy = hoyLima();
  const w1 = lunesDe(aDia(hoy)) - 14;
  const inicio = deDia(w1);
  const fin = deDia(w1 + 33);

  let servicio = 0;
  let unidad = 0;
  let provA = 0;
  let trabajadorId = 0;
  let idPpto = 0;
  let subs: number[] = [];

  const api = () => apiConSesion(app);
  const r2 = (n: number) => Math.round(n * 100) / 100;

  const adjudicar = async (idSub: number, total: string, extra: Record<string, unknown>) =>
    adjudicarPaquete(api(), idPpto, await paqueteDeSubpartida(api(), idPpto, idSub), provA, total, extra);

  const ordenes = async () =>
    (
      await db.query(
        `select d.id, d.clase_documento, d.estado, d.monto::float as monto, d.igv::float as igv, d.total::float as total, d.id_requerimiento, d.id_cotizacion
           from "documentosOrigen" d join requerimiento r on r.id = d.id_requerimiento
          where r.id_ppto_principal = $1 and r.estado <> 'ANULADO' and d.estado <> 'ANULADO' order by d.id`,
        [idPpto],
      )
    ).rows;

  beforeAll(async () => {
    db = new pg.Client({ connectionString: process.env['DATABASE_URL'] });
    await db.connect();
    await crearUsuarioE2E(db);

    unidad = (await db.query(`select id from unidad_medida order by id limit 1`)).rows[0].id;
    const categoria = (await db.query(`select id from categoria order by id limit 1`)).rows[0].id as number;
    servicio = (
      await db.query(`insert into producto (codigo, descripcion, id_categoria, id_unidad_medida, tipo_producto) values ($1, 'SERVICIO DE PRUEBA CONDICIONES', $2, $3, 'SERVICIO') returning id`, [
        `ZZ-CC-${Math.random().toString(36).slice(2, 8)}`,
        categoria,
        unidad,
      ])
    ).rows[0].id as number;
    const anexo = async (tipo: string, nombre: string) =>
      (await db.query(`insert into anexos ("tipoAnexo", "Anexo", estado) values ($1, $2, true) returning id`, [tipo, nombre])).rows[0].id as number;
    provA = await anexo('Proveedor', 'E2E-CC Proveedor A');
    const cliente = await anexo('Cliente', 'E2E-CC Cliente');
    trabajadorId = await anexo('Trabajador', 'E2E-CC Trabajador');
    await db.query(`insert into trabajador (id_anexo) values ($1)`, [trabajadorId]);
    await db.query(`update usuarios set id_trabajador = $1 where "IdUsuario" = $2`, [trabajadorId, USUARIO_E2E]);
    await db.query(`insert into "ppto_Fases" ("IdpptoFase", "FaseProyecto") values ('E2E-CC-F1', 'E2E CC FASE 1')`);
    await db.query(`insert into "ppto_FasesCategorias" ("IdpptoFaseCategoria", "IdpptoFase", "Descripcion") values ('E2E-CC-C1', 'E2E-CC-F1', 'E2E CC SUB 1'), ('E2E-CC-C2', 'E2E-CC-F1', 'E2E CC SUB 2'), ('E2E-CC-C3', 'E2E-CC-F1', 'E2E CC SUB 3'), ('E2E-CC-C4', 'E2E-CC-F1', 'E2E CC SUB 4')`);

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();

    const cc = (
      await db.query(`insert into "CentroCostos" (centro_costo, estado, fecha_inicio, fecha_fin_prog, periodo, id_anexo) values ('E2E-CC-OBRA', 'ABIERTO', $1, $2, 2026, $3) returning id`, [inicio, fin, cliente])
    ).rows[0].id as number;
    idPpto = (await api().post('/presupuestos').send({ IdPresupuesto: 'E2E-CC-P1', id_centro_costo: cc, TipoPpto: 'Principal', Proyecto: 'E2E CC', Estado: 'PENDIENTE' }).expect(201)).body.id as number;
    const items: Array<[number, number]> = [[2, 500], [1, 800], [1, 200], [1000, 1]]; // cantidad × precio: 1000, 800, 200 y 1000 en el Meta
    await db.query(`insert into "ppto_DetalleFases" ("IdPresupuestoDetalle", "IdPresupuesto", id_centro_costo, "IdpptoFase", "CostoDirecto") values ('E2E-CC-DF', 'E2E-CC-P1', $1, 'E2E-CC-F1', 3000)`, [cc]);
    for (const [k, [q, p]] of items.entries()) {
      const idCat = (
        await db.query(
          `insert into "ppto_DetalleFasesCate" ("IdPresupuestoDetalleCategoria", "IdPresupuesto", "IdPresupuestoDetalle", id_centro_costo, "IdpptoFase", "IdpptoFaseCategoria", "CostoDirecto")
           values ($1, 'E2E-CC-P1', 'E2E-CC-DF', $2, 'E2E-CC-F1', $3, $4) returning id`,
          [`E2E-CC-DC-${k}`, cc, `E2E-CC-C${k + 1}`, r2(q * p)],
        )
      ).rows[0].id as number;
      subs.push(idCat);
      await db.query(
        `insert into "ppto_DetalleItems" (id_detalle_categoria, "IdPresupuesto", id_producto, id_unidad_medida, "Cantidad", "CostoUnitario", "CostoTotal", "CostoTotalMeta", "Orden")
         values ($1, 'E2E-CC-P1', $2, $3, $4, $5, $6, $6, 0)`,
        [idCat, servicio, unidad, q, p, r2(q * p)],
      );
    }
  });

  afterAll(async () => {
    if (db) {
      const ccs = `(select id from "CentroCostos" where centro_costo like 'E2E-CC-%')`;
      await db.query(`delete from "ordenCompraDetalle" where id_orden_compra in (select id from "documentosOrigen" where id_centro_costo in ${ccs})`);
      await db.query(`delete from "documentosOrigen" where id_centro_costo in ${ccs}`);
      await db.query(`update requerimiento set id_cotizacion_ganadora = null where id_centro_costo in ${ccs}`);
      await db.query(`delete from cotizacion where id_requerimiento in (select id from requerimiento where id_centro_costo in ${ccs})`);
      await db.query(`delete from requerimiento where id_centro_costo in ${ccs}`);
      await db.query(`delete from "ppto_Principal_Historial" where "IdPresupuesto" in (select "IdPresupuesto" from "ppto_Principal" where id_centro_costo in ${ccs})`);
      await db.query(`delete from "ppto_Principal" where id_centro_costo in ${ccs}`);
      await db.query(`delete from "ppto_Fases" where "IdpptoFase" like 'E2E-CC-%'`);
      await db.query(`delete from "ppto_FasesCategorias" where "IdpptoFaseCategoria" like 'E2E-CC-%'`);
      await db.query(`delete from "CentroCostos" where centro_costo like 'E2E-CC-%'`);
      await borrarUsuarioE2E(db);
      await db.query(`delete from trabajador where id_anexo in (select id from anexos where "Anexo" like 'E2E-CC %')`);
      await db.query(`delete from anexos where "Anexo" like 'E2E-CC %'`);
      await db.query(`delete from producto where id = $1`, [servicio]);
      await db.end();
    }
    await app?.close();
  });

  it('antes de confirmar no hay órdenes, aunque el presupuesto ya esté aprobado', async () => {
    await api().post('/presupuestos/E2E-CC-P1/aprobar').expect(200);
    expect(await ordenes()).toEqual([]);
  });

  it('una oferta con IGV incluido genera su orden con el monto sin IGV', async () => {
    await adjudicar(subs[0], '1180', { incluye_igv: true, adelanto_porcentaje: '15' });
    const os = await ordenes();
    expect(os).toHaveLength(1);
    expect(os[0]).toMatchObject({ clase_documento: 'ORDEN_SERVICIO', estado: 'REGISTRADO', monto: 1000, igv: 180, total: 1180 });
  });

  it('cada paquete del mismo proveedor tiene su orden y su adelanto; no se mezclan ni se cambian las anteriores', async () => {
    const antes = await ordenes();
    await adjudicar(subs[1], '800', { incluye_igv: false, adelanto_porcentaje: '20' });
    await adjudicar(subs[2], '200', { incluye_igv: false, adelanto_porcentaje: '15' });
    const os = await ordenes();
    expect(os.map((o) => [o.monto, o.igv, o.total])).toEqual([
      [1000, 180, 1180],
      [800, 144, 944],
      [200, 36, 236],
    ]);
    expect(os[0]).toEqual(antes[0]);
    expect(new Set(os.map((o) => o.id_requerimiento)).size).toBe(3);
    const adelantos = [] as number[];
    for (const o of os) adelantos.push(Number((await api().get(`/administracion/documentos-origen/${o.id}`).expect(200)).body.cotizacion.adelanto_porcentaje));
    expect(adelantos).toEqual([15, 20, 15]);
  });

  it('la orden suma exactamente lo cotizado aunque el precio unitario tenga más de 4 decimales', async () => {
    await adjudicar(subs[3], '1000.05', { incluye_igv: false }); // 1 000 unidades a 1,00005
    const o = (await ordenes()).at(-1)!;
    expect(o).toMatchObject({ monto: 1000.05, igv: 180.01, total: 1180.06 });
    const lineas = (await db.query(`select sum(monto)::float as m from "ordenCompraDetalle" where id_orden_compra = $1`, [o.id])).rows[0];
    expect(lineas.m).toBe(1000.05);
  });
});
