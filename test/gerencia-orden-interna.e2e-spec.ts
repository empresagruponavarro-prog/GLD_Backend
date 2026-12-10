import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import 'dotenv/config';
import pg from 'pg';
import { App } from 'supertest/types';
import { AlmacenSql } from '../src/features/almacen/shared/almacen-sql.js';
import { cargarGastosObras } from '../src/features/gerencia/fuentes/gastos.js';
import { aDia, deDia, lunesDe } from '../src/features/operaciones-obra/shared/control-avance/calendario.js';
import { hoyLima } from '../src/features/operaciones-obra/shared/obra-shared.js';
import { apiConSesion, borrarUsuarioE2E, crearUsuarioE2E, USUARIO_E2E } from './helpers/sesion.js';
import { AppModule } from './../src/app.module.js';

/**
 * Plan 18, F5 (RN-16 y RN-17) contra la BD de DATABASE_URL: la orden interna de un paquete de personal propio (la propone Procura, la confirma
 * el jefe, Tesorería no la paga) y el reparto del costo de una orden entre centros de costos (Gerencia lo respeta). Crea sus datos (`E2E-OI-*`).
 */
describe('Gerencia: orden interna y reparto de órdenes (e2e)', () => {
  let app: INestApplication<App>;
  let db: pg.Client;

  const hoy = hoyLima();
  const w1 = lunesDe(aDia(hoy)) - 14;
  const CODIGO = 'E2E-OI-P1';
  const RUC = '20999000111';
  const api = () => apiConSesion(app);

  let cc = 0;
  let cc2 = 0;
  let idPpto = 0;
  let idPaquete = 0;
  let idEmpresa = 0;
  let idAnexoEmpresa = 0;
  let trabajador = 0;
  let idOrden = 0;
  const base = () => `/presupuestos/${idPpto}/paquetes/${idPaquete}`;

  const limpiar = async () => {
    const ccs = `(select id from "CentroCostos" where centro_costo like 'E2E-OI-%')`;
    const docs = `(select id from "documentosOrigen" where id_centro_costo in ${ccs})`;
    await db.query(`delete from documento_reparto_cc where id_documento_origen in ${docs}`);
    await db.query(`delete from "ordenCompraDetalle" where id_orden_compra in ${docs}`);
    await db.query(`delete from pago_programado where id_documento_origen in ${docs}`);
    await db.query(`delete from "documentosOrigen" where id_centro_costo in ${ccs}`);
    await db.query(`delete from cotizacion_detalle where id_cotizacion in (select id from cotizacion where id_requerimiento in (select id from requerimiento where id_centro_costo in ${ccs}))`);
    await db.query(`delete from requerimiento_evento where id_requerimiento in (select id from requerimiento where id_centro_costo in ${ccs})`);
    await db.query(`update requerimiento set id_cotizacion_ganadora = null where id_centro_costo in ${ccs}`);
    await db.query(`delete from cotizacion where id_requerimiento in (select id from requerimiento where id_centro_costo in ${ccs})`);
    await db.query(`delete from requerimiento_detalle where id_requerimiento in (select id from requerimiento where id_centro_costo in ${ccs})`);
    await db.query(`delete from requerimiento where id_centro_costo in ${ccs}`);
    await db.query(`delete from "ppto_Principal_Historial" where "IdPresupuesto" in (select "IdPresupuesto" from "ppto_Principal" where id_centro_costo in ${ccs})`);
    await db.query(`delete from "ppto_Principal" where id_centro_costo in ${ccs}`);
    await db.query(`delete from "ppto_Fases" where "IdpptoFase" like 'E2E-OI-%'`);
    await db.query(`delete from "ppto_FasesCategorias" where "IdpptoFaseCategoria" like 'E2E-OI-%'`);
    await db.query(`delete from "CentroCostos" where centro_costo like 'E2E-OI-%'`);
  };

  beforeAll(async () => {
    db = new pg.Client({ connectionString: process.env['DATABASE_URL'] });
    await db.connect();
    await crearUsuarioE2E(db);
    await limpiar();
    await db.query(`delete from anexos where "Anexo" like 'E2E-OI %'`);
    await db.query(`delete from empresas where ruc = $1`, [RUC]);

    const unidad = (await db.query(`select id from unidad_medida order by id limit 1`)).rows[0].id;
    const categoria = (await db.query(`select id from categoria order by id limit 1`)).rows[0].id;
    const servicio = (
      await db.query(`insert into producto (codigo, descripcion, id_categoria, id_unidad_medida, tipo_producto) values ($1, 'SERVICIO DE PRUEBA INTERNO', $2, $3, 'SERVICIO') returning id`, [
        `ZZ-OI-${Math.random().toString(36).slice(2, 8)}`,
        categoria,
        unidad,
      ])
    ).rows[0].id as number;
    const cliente = (await db.query(`insert into anexos ("tipoAnexo", "Anexo", estado) values ('Cliente', 'E2E-OI Cliente', true) returning id`)).rows[0].id as number;
    trabajador = (await db.query(`insert into anexos ("tipoAnexo", "Anexo", estado) values ('Trabajador', 'E2E-OI Trabajador', true) returning id`)).rows[0].id as number;
    await db.query(`insert into trabajador (id_anexo) values ($1)`, [trabajador]);

    cc = (await db.query(`insert into "CentroCostos" (centro_costo, estado, fecha_inicio, fecha_fin_prog, periodo, id_anexo) values ('E2E-OI-OBRA', 'ABIERTO', $1, $2, 2026, $3) returning id`, [deDia(w1), deDia(w1 + 33), cliente])).rows[0].id;
    cc2 = (await db.query(`insert into "CentroCostos" (centro_costo, estado, periodo) values ('E2E-OI-OBRA-2', 'ABIERTO', 2026) returning id`)).rows[0].id;
    await db.query(`insert into "ppto_Fases" ("IdpptoFase", "FaseProyecto") values ('E2E-OI-F1', 'E2E OI FASE 1')`);
    await db.query(`insert into "ppto_FasesCategorias" ("IdpptoFaseCategoria", "IdpptoFase", "Descripcion") values ('E2E-OI-C1', 'E2E-OI-F1', 'E2E OI SUBFASE 1')`);

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();

    idPpto = (await api().post('/presupuestos').send({ IdPresupuesto: CODIGO, id_centro_costo: cc, TipoPpto: 'Principal', Proyecto: 'E2E OI', Estado: 'PENDIENTE' }).expect(201)).body.id;
    // Un paquete con dos servicios: 4 × 20 = 80 y 2 × 10 = 20 (Meta 100).
    await db.query(`insert into "ppto_DetalleFases" ("IdPresupuestoDetalle", "IdPresupuesto", id_centro_costo, "IdpptoFase", "CostoDirecto") values ('E2E-OI-DF', $1, $2, 'E2E-OI-F1', 100)`, [CODIGO, cc]);
    const sub = (
      await db.query(
        `insert into "ppto_DetalleFasesCate" ("IdPresupuestoDetalleCategoria", "IdPresupuesto", "IdPresupuestoDetalle", id_centro_costo, "IdpptoFase", "IdpptoFaseCategoria", "CostoDirecto")
         values ('E2E-OI-DC', $1, 'E2E-OI-DF', $2, 'E2E-OI-F1', 'E2E-OI-C1', 100) returning id`,
        [CODIGO, cc],
      )
    ).rows[0].id as number;
    for (const [orden, [q, p]] of [[4, 20], [2, 10]].entries()) {
      await db.query(
        `insert into "ppto_DetalleItems" (id_detalle_categoria, "IdPresupuesto", id_producto, id_unidad_medida, "Cantidad", "CostoUnitario", "CostoTotal", "CostoTotalMeta", "Orden")
         values ($1, $2, $3, $4, $5, $6, $7, $7, $8)`,
        [sub, CODIGO, servicio, unidad, q, p, q * p, orden],
      );
    }
    await api().post(`/presupuestos/${CODIGO}/aprobar`).expect(200);
    idPaquete = (await db.query(`select id from ppto_paquete where id_presupuesto = $1`, [idPpto])).rows[0].id;
  });

  afterAll(async () => {
    if (db) {
      await limpiar();
      await db.query(`update usuarios set id_trabajador = null where "IdUsuario" = $1`, [USUARIO_E2E]);
      await db.query(`delete from trabajador where id_anexo in (select id from anexos where "Anexo" like 'E2E-OI %')`);
      await db.query(`delete from anexos where "Anexo" like 'E2E-OI %'`);
      await db.query(`delete from empresas where ruc = $1`, [RUC]);
      await db.query(`delete from producto where descripcion = 'SERVICIO DE PRUEBA INTERNO'`);
      await borrarUsuarioE2E(db);
      await db.end();
    }
    await app?.close();
  });

  const fila = async () => (await api().get(`/presupuestos/${idPpto}/paquetes`).expect(200)).body.paquetes.find((p: { id: number }) => p.id === idPaquete);

  describe('RN-16: orden interna', () => {
    it('un paquete que se cotiza no admite orden interna', async () => {
      const r = await api().post(`${base()}/orden-interna`).send({ monto: 90 }).expect(409);
      expect(r.body.codigo).toBe('PAQUETE_NO_ES_PERSONAL_PROPIO');
    });

    it('procura propone el monto y el paquete queda por confirmar', async () => {
      await api().patch(base()).send({ modalidad: 'PERSONAL_PROPIO' }).expect(200);
      expect(await fila()).toMatchObject({ modalidad: 'PERSONAL_PROPIO', estado: 'NO_COTIZA', orden_interna: null });
      await api().post(`${base()}/orden-interna`).send({ monto: 0 }).expect(400);
      await api().post(`${base()}/orden-interna`).send({ monto: 90.5 }).expect(200);
      expect(await fila()).toMatchObject({ estado: 'POR_CONFIRMAR', orden_interna: { monto: 90.5, por: 'e2e-admin' } });
    });

    it('el jefe puede observarla (exige motivo) y procura la propone de nuevo', async () => {
      expect((await api().post(`${base()}/observar`).send({}).expect(409)).body.codigo).toBe('MOTIVO_REQUERIDO');
      await api().post(`${base()}/observar`).send({ motivo: 'El monto no coincide con la planilla' }).expect(200);
      expect(await fila()).toMatchObject({ estado: 'NO_COTIZA', orden_interna: null });
      await api().post(`${base()}/orden-interna`).send({ monto: 90.5 }).expect(200);
      await api().delete(`${base()}/propuesta`).expect(200);
      expect(await fila()).toMatchObject({ orden_interna: null });
      await api().post(`${base()}/orden-interna`).send({ monto: 100 }).expect(200);
    });

    it('sin empresa en el centro de costos, o sin la empresa como anexo, no se puede confirmar', async () => {
      await db.query(`update usuarios set id_trabajador = $1 where "IdUsuario" = $2`, [trabajador, USUARIO_E2E]);
      expect((await api().post(`${base()}/confirmar`).send({}).expect(409)).body.codigo).toBe('CC_SIN_EMPRESA');
      idEmpresa = (await db.query(`insert into empresas (ruc, razon_social) values ($1, 'E2E OI EMPRESA SAC') returning id_empresa`, [RUC])).rows[0].id_empresa;
      await db.query(`update "CentroCostos" set id_empresa = $1 where id = $2`, [idEmpresa, cc]);
      expect((await api().post(`${base()}/confirmar`).send({}).expect(409)).body.codigo).toBe('EMPRESA_SIN_ANEXO');
      idAnexoEmpresa = (await db.query(`insert into anexos ("tipoAnexo", "Anexo", "NumeroDocIde", estado) values ('Proveedor', 'E2E-OI Empresa', $1, true) returning id`, [RUC])).rows[0].id;
    });

    it('al confirmar nace el FUR y una OS interna a nombre de la empresa, sin contrato ni detracción', async () => {
      const r = (await api().post(`${base()}/confirmar`).send({}).expect(200)).body;
      expect(r.compromisos.creados).toHaveLength(1);
      expect(r.compromisos.creados[0].documentos).toEqual([expect.objectContaining({ clase: 'ORDEN_SERVICIO' })]);
      idOrden = r.compromisos.creados[0].documentos[0].id;

      const doc = (await db.query(`select * from "documentosOrigen" where id = $1`, [idOrden])).rows[0];
      expect(doc).toMatchObject({ interna: true, clase_documento: 'ORDEN_SERVICIO', estado: 'REGISTRADO', id_anexo: idAnexoEmpresa, id_ppto_paquete: idPaquete, id_centro_costo: cc });
      expect(Number(doc.monto)).toBe(100);
      expect(doc.afecto_igv).toBe(false);
      expect(doc.detraccion_monto).toBeNull();
      const lineas = (await db.query(`select monto from "ordenCompraDetalle" where id_orden_compra = $1 order by id`, [idOrden])).rows.map((l) => Number(l.monto));
      expect(lineas.reduce((a, b) => a + b, 0)).toBeCloseTo(100, 2);
      expect(lineas).toEqual([80, 20]); // según el Meta de cada ítem
      expect((await db.query(`select count(*)::int as n from contrato_valorizacion where id_documento_origen = $1`, [idOrden])).rows[0].n).toBe(0);
      const fur = (await db.query(`select origen, estado, id_ppto_paquete from requerimiento where id = $1`, [doc.id_requerimiento])).rows[0];
      expect(fur).toMatchObject({ origen: 'PPTO_ADJUDICACION', estado: 'APROBADO', id_ppto_paquete: idPaquete });
      expect(await fila()).toMatchObject({ estado: 'ADJUDICADO', orden_interna: null, confirmacion: { por: 'e2e-admin' } });
    });

    it('no se puede emitir otra mientras la orden siga vigente', async () => {
      expect((await api().post(`${base()}/orden-interna`).send({ monto: 50 }).expect(409)).body.codigo).toBe('PAQUETE_ADJUDICADO');
    });

    it('Tesorería no la lista, no la programa y no la paga (409 ORDEN_INTERNA)', async () => {
      const pendientes = (await api().get('/tesoreria/programacion/pendientes?pageSize=100').expect(200)).body;
      expect(pendientes.data.map((d: { id: number }) => d.id)).not.toContain(idOrden);

      const viernes = '2026-12-11';
      const programar = await api()
        .post('/tesoreria/programacion')
        .send({ items: [{ id_documento_origen: idOrden, fecha_programada: viernes, monto: '10.00', medio_pago: 'TRANSFERENCIA', urgente: true, observaciones: 'prueba' }] })
        .expect(409);
      expect(programar.body.codigo).toBe('ORDEN_INTERNA');
      const pagar = await api().post('/tesoreria/pagos/directo').send({ id_documento_origen: idOrden, fecha_pago: viernes, monto: '10.00', medio_pago: 'EFECTIVO', id_cuenta: 1 }).expect(409);
      expect(pagar.body.codigo).toBe('ORDEN_INTERNA');
    });

    it('la administración la ve marcada como interna', async () => {
      const numero = (await db.query(`select numero_documento from "documentosOrigen" where id = $1`, [idOrden])).rows[0].numero_documento as string;
      const lista = (await api().get(`/administracion/documentos-origen?search=${encodeURIComponent(numero)}&pageSize=50`).expect(200)).body;
      expect(lista.data.find((d: { id: number }) => d.id === idOrden)).toMatchObject({ interna: true });
    });
  });

  describe('RN-17: reparto del costo de una orden entre centros de costos', () => {
    const reparto = () => `/documentos/origen/${idOrden}/reparto-cc`;
    const costoDe = async (idCc: number) => {
      const g = await cargarGastosObras(app.get(AlmacenSql), [idCc]);
      return Math.round((g.porObra.get(idCc) ?? []).filter((x) => x.idDocumento === idOrden).reduce((a, x) => a + x.monto, 0) * 100) / 100;
    };

    it('sin reparto, todo el costo va al centro de costos principal', async () => {
      expect((await api().get(reparto()).expect(200)).body).toMatchObject({ monto_documento: 100, lineas: [] });
      expect(await costoDe(cc)).toBe(100);
      expect(await costoDe(cc2)).toBe(0);
    });

    it('los montos deben sumar la orden y los centros de costos no se repiten', async () => {
      const corto = await api().put(reparto()).send({ lineas: [{ id_centro_costo: cc, monto: 60 }, { id_centro_costo: cc2, monto: 30 }] }).expect(409);
      expect(corto.body.codigo).toBe('REPARTO_NO_CUADRA');
      await api().put(reparto()).send({ lineas: [{ id_centro_costo: cc, monto: 50 }, { id_centro_costo: cc, monto: 50 }] }).expect(400);
      await api().put(reparto()).send({ lineas: [{ id_centro_costo: 999999, monto: 100 }] }).expect(400);
    });

    it('guardado, cada obra recibe su parte en Gerencia y la orden sigue en su centro de costos principal', async () => {
      const r = (await api().put(reparto()).send({ lineas: [{ id_centro_costo: cc, monto: 60 }, { id_centro_costo: cc2, monto: 40 }] }).expect(200)).body;
      expect(r.lineas).toEqual([
        expect.objectContaining({ id_centro_costo: cc, monto: 60, porcentaje: 60, registrado_por: 'e2e-admin' }),
        expect.objectContaining({ id_centro_costo: cc2, monto: 40, porcentaje: 40 }),
      ]);
      expect(await costoDe(cc)).toBe(60);
      expect(await costoDe(cc2)).toBe(40);
      expect((await db.query(`select id_centro_costo from "documentosOrigen" where id = $1`, [idOrden])).rows[0].id_centro_costo).toBe(cc);
    });

    it('se corrige con otro PUT y una lista vacía lo quita', async () => {
      await api().put(reparto()).send({ lineas: [{ id_centro_costo: cc, monto: 25 }, { id_centro_costo: cc2, monto: 75 }] }).expect(200);
      expect(await costoDe(cc2)).toBe(75);
      const vacio = (await api().put(reparto()).send({ lineas: [] }).expect(200)).body;
      expect(vacio.lineas).toEqual([]);
      expect(await costoDe(cc)).toBe(100);
    });

    it('una orden anulada no admite reparto', async () => {
      await db.query(`update "documentosOrigen" set estado = 'ANULADO' where id = $1`, [idOrden]);
      const r = await api().put(reparto()).send({ lineas: [{ id_centro_costo: cc, monto: 100 }] }).expect(409);
      expect(r.body.codigo).toBe('DOCUMENTO_ANULADO');
      await api().get('/documentos/origen/999999999/reparto-cc').expect(404);
    });
  });
});
