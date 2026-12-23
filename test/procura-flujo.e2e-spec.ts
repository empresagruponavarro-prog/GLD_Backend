import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import 'dotenv/config';
import pg from 'pg';
import request from 'supertest';
import { App } from 'supertest/types';
import { InventarioLedger } from '../src/features/almacen/shared/inventario-ledger.js';
import { aDia, deDia, lunesDe } from '../src/features/operaciones-obra/shared/control-avance/calendario.js';
import { DB, type Database } from '../src/prisma/prisma.module.js';
import { hoyLima } from '../src/features/operaciones-obra/shared/obra-shared.js';
import { cuerpoCotizacion } from './helpers/procura.js';
import { apiConSesion, borrarUsuarioE2E, crearUsuarioE2E, USUARIO_E2E } from './helpers/sesion.js';
import { AppModule } from './../src/app.module.js';

/**
 * Plan 13 contra la BD de DATABASE_URL: cotizar un paquete del presupuesto aprobado, proponer al ganador, confirmarlo (u observarlo)
 * y lo que eso emite y protege. Crea sus datos (`E2E-PF-*`) y los elimina al final.
 */
describe('Procura: cotización por paquete, propuesta y confirmación (e2e)', () => {
  let app: INestApplication<App>;
  let db: pg.Client;

  const hoy = hoyLima();
  const w1 = lunesDe(aDia(hoy)) - 14;
  const inicio = deDia(w1);
  const fin = deDia(w1 + 33);
  const CODIGO = 'E2E-PF-P1';

  let unidad = 0;
  let bien = 0;
  let servicio = 0;
  let provA = 0;
  let provB = 0;
  let provC = 0;
  let noProveedor = 0;
  let trabajadorId = 0;
  let cc = 0;
  let idPpto = 0;
  /**
   * [0] bien 10×5 = 50 (fase 1), [1] servicio 2×15 = 30 (fase 1), [2] bien 4×6 = 24 (fase 1),
   * [3] bien 3×8 = 24 (fase 2), [4] servicio 1×100 = 100 (fase 2).
   */
  let items: number[] = [];
  /** Paquete que mezcla bienes y servicios de las dos fases (ítems 0 a 3: Meta 128). */
  let pqObra = 0;
  /** Paquete con el ítem 4 (Meta 100). */
  let pqExtra = 0;
  let cotA = 0;
  let cotB = 0;
  /** Fila de `condicion_servicio` que crea la prueba del plan 15 (se borra al final). */
  let idCondicion = 0;

  const api = () => apiConSesion(app);
  const num = (v: string | number) => Number(v);
  /** Procura sin «aprobar»: cotiza y propone, pero no confirma. */
  const procura = () => {
    const auth = `Bearer ${app.get(JwtService, { strict: false }).sign({ sub: 'E2E-PF', usuario: 'e2e-pf', rol: 'E2E-PF-ROL' })}`;
    const server = app.getHttpServer();
    return {
      get: (url: string) => request(server).get(url).set('Authorization', auth),
      post: (url: string) => request(server).post(url).set('Authorization', auth),
      put: (url: string) => request(server).put(url).set('Authorization', auth),
    };
  };

  const ruta = (resto: string) => `/presupuestos/${idPpto}${resto}`;
  const rutaPq = (idPq: number, resto: string) => ruta(`/paquetes/${idPq}${resto}`);
  const resumen = async () => (await api().get(ruta('/paquetes')).expect(200)).body;
  const paquete = async (id: number) => (await resumen()).paquetes.find((p: { id: number }) => p.id === id);
  const cuadro = async (idPq: number) => (await api().get(ruta(`/cuadro-comparativo?id_paquete=${idPq}`)).expect(200)).body;
  const cotizar = (idPq: number, prov: number, total: string, extra: Record<string, unknown> = {}) =>
    api().post(ruta('/cotizaciones')).send(cuerpoCotizacion(idPq, prov, total, extra));
  const proponer = (idPq: number, idCot: number, extra: Record<string, unknown> = {}) => api().put(rutaPq(idPq, '/propuesta')).send({ id_cotizacion: idCot, ...extra });
  const confirmar = (idPq: number, cuerpo: Record<string, unknown> = {}) => api().post(rutaPq(idPq, '/confirmar')).send(cuerpo);

  const ordenes = async () =>
    (
      await db.query(
        `select d.id, d.numero_documento, d.clase_documento, d.estado, d.monto::float as monto, d.id_anexo, d.id_fase, d.id_categoria, d.id_ppto_paquete as paquete_doc, r.id as id_fur,
                r.id_fase as fase_fur, r.id_ppto_paquete, r.estado as estado_fur
           from "documentosOrigen" d join requerimiento r on r.id = d.id_requerimiento
          where r.id_ppto_principal = $1 order by d.id`,
        [idPpto],
      )
    ).rows;
  const vigentes = async () => (await ordenes()).filter((o) => o.estado !== 'ANULADO');
  /** Condiciones del plan de pagos de una orden. */
  const contratoDe = async (idDoc: number) =>
    (
      await db.query(
        `select id, adelanto_porcentaje::float as adelanto, garantia_porcentaje::float as garantia, numero_valorizaciones as numero, meses_garantia as meses
           from contrato_valorizacion where id_documento_origen = $1`,
        [idDoc],
      )
    ).rows[0];
  /** Las condiciones del contratista que se le cambian a la cotización de A (plan 15). */
  const CONDICIONES_A = { adelanto_porcentaje: '30', garantia_porcentaje: '5', numero_valorizaciones: 4, meses_garantia: 6 };

  beforeAll(async () => {
    db = new pg.Client({ connectionString: process.env['DATABASE_URL'] });
    await db.connect();
    await crearUsuarioE2E(db);

    unidad = (await db.query(`select id from unidad_medida order by id limit 1`)).rows[0].id;
    const [catA, catB] = (await db.query(`select id from categoria order by id limit 2`)).rows.map((r) => r.id as number);
    const producto = async (tipo: string, categoria: number) =>
      (
        await db.query(`insert into producto (codigo, descripcion, id_categoria, id_unidad_medida, tipo_producto) values ($1, $2, $3, $4, $5) returning id`, [
          `ZZ-PF-${Math.random().toString(36).slice(2, 8)}`,
          `${tipo} DE PRUEBA PROCURA FLUJO`,
          categoria,
          unidad,
          tipo,
        ])
      ).rows[0].id as number;
    bien = await producto('PRODUCTO', catA);
    servicio = await producto('SERVICIO', catB);
    const anexo = async (tipo: string, nombre: string) =>
      (await db.query(`insert into anexos ("tipoAnexo", "Anexo", estado) values ($1, $2, true) returning id`, [tipo, nombre])).rows[0].id as number;
    provA = await anexo('Proveedor', 'E2E-PF Proveedor A');
    provB = await anexo('Proveedor', 'E2E-PF Proveedor B');
    provC = await anexo('Proveedor', 'E2E-PF Proveedor C');
    noProveedor = await anexo('Cliente', 'E2E-PF Cliente');
    trabajadorId = await anexo('Trabajador', 'E2E-PF Trabajador');
    await db.query(`insert into trabajador (id_anexo) values ($1)`, [trabajadorId]);

    const rol = (await db.query(`insert into rol (nombre, descripcion, es_sistema) values ('E2E-PF-ROL', 'rol de prueba e2e', false) returning id`)).rows[0].id as number;
    await db.query(
      `insert into rol_permiso (rol_id, modulo_id, ver, crear, editar, eliminar, aprobar, anular)
       select $1, id, true, true, true, true, false, false from modulo where clave = 'procura'`,
      [rol],
    );
    await db.query(
      `insert into usuarios ("IdUsuario", "Nombres", "Usuario", "Clave", "Rol", activo, id_area) values ('E2E-PF', 'Usuario e2e procura', 'e2e-pf', null, 'E2E-PF-ROL', true, null)`,
    );

    cc = (
      await db.query(`insert into "CentroCostos" (centro_costo, estado, fecha_inicio, fecha_fin_prog, periodo, id_anexo) values ('E2E-PF-OBRA', 'ABIERTO', $1, $2, 2026, $3) returning id`, [inicio, fin, noProveedor])
    ).rows[0].id;
    await db.query(`insert into "ppto_Fases" ("IdpptoFase", "FaseProyecto") values ('E2E-PF-F1', 'E2E PF FASE 1'), ('E2E-PF-F2', 'E2E PF FASE 2')`);
    await db.query(
      `insert into "ppto_FasesCategorias" ("IdpptoFaseCategoria", "IdpptoFase", "Descripcion") values ('E2E-PF-C1', 'E2E-PF-F1', 'E2E PF SUBFASE 1'), ('E2E-PF-C2', 'E2E-PF-F2', 'E2E PF SUBFASE 2')`,
    );

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();

    idPpto = (await api().post('/presupuestos').send({ IdPresupuesto: CODIGO, id_centro_costo: cc, TipoPpto: 'Principal', Proyecto: 'E2E PF', Estado: 'PENDIENTE' }).expect(201)).body.id;
    const specs: Array<{ fase: string; sub: string; items: Array<[number, number, number]> }> = [
      { fase: 'E2E-PF-F1', sub: 'E2E-PF-C1', items: [[bien, 10, 5], [servicio, 2, 15], [bien, 4, 6]] },
      { fase: 'E2E-PF-F2', sub: 'E2E-PF-C2', items: [[bien, 3, 8], [servicio, 1, 100]] },
    ];
    for (const [k, s] of specs.entries()) {
      const costo = s.items.reduce((a, [, q, p]) => a + q * p, 0);
      const detalle = `E2E-PF-DF${k}`;
      await db.query(`insert into "ppto_DetalleFases" ("IdPresupuestoDetalle", "IdPresupuesto", id_centro_costo, "IdpptoFase", "CostoDirecto") values ($1, $2, $3, $4, $5)`, [detalle, CODIGO, cc, s.fase, costo]);
      const sub = (
        await db.query(
          `insert into "ppto_DetalleFasesCate" ("IdPresupuestoDetalleCategoria", "IdPresupuesto", "IdPresupuestoDetalle", id_centro_costo, "IdpptoFase", "IdpptoFaseCategoria", "CostoDirecto")
           values ($1, $2, $3, $4, $5, $6, $7) returning id`,
          [`E2E-PF-DC${k}`, CODIGO, detalle, cc, s.fase, s.sub, costo],
        )
      ).rows[0].id as number;
      for (const [orden, [idProd, q, p]] of s.items.entries()) {
        items.push(
          (
            await db.query(
              `insert into "ppto_DetalleItems" (id_detalle_categoria, "IdPresupuesto", id_producto, id_unidad_medida, "Cantidad", "CostoUnitario", "CostoTotal", "CostoTotalMeta", "Orden")
               values ($1, $2, $3, $4, $5, $6, $7, $7, $8) returning id`,
              [sub, CODIGO, idProd, unidad, q, p, q * p, orden],
            )
          ).rows[0].id as number,
        );
      }
    }
    await api().post(`/presupuestos/${CODIGO}/aprobar`).expect(200);

    // Un paquete con los ítems 0 a 3 (bienes y servicios de las dos fases) y otro con el ítem 4.
    pqObra = (await api().post(ruta('/paquetes')).send({ nombre: 'E2E PF OBRA', ids_item: items.slice(0, 4) }).expect(201)).body.id_paquete;
    pqExtra = (await api().post(ruta('/paquetes')).send({ nombre: 'E2E PF EXTRA', ids_item: [items[4]] }).expect(201)).body.id_paquete;
  });

  afterAll(async () => {
    if (db) {
      const ccs = `(select id from "CentroCostos" where centro_costo like 'E2E-PF-%')`;
      await db.query(`delete from pago_programado where id_documento_origen in (select id from "documentosOrigen" where id_centro_costo in ${ccs})`);
      await db.query(`delete from "ordenCompraDetalle" where id_orden_compra in (select id from "documentosOrigen" where id_centro_costo in ${ccs})`);
      await db.query(`delete from "documentosOrigen" where id_centro_costo in ${ccs}`);
      await db.query(`update requerimiento set id_cotizacion_ganadora = null where id_centro_costo in ${ccs}`);
      await db.query(`delete from cotizacion where id_requerimiento in (select id from requerimiento where id_centro_costo in ${ccs})`);
      await db.query(`delete from requerimiento where id_centro_costo in ${ccs}`);
      await db.query(`delete from obra_datos_generales where id_centro_costo in ${ccs}`);
      await db.query(`delete from obra_partida where id_centro_costo in ${ccs}`);
      await db.query(`delete from "ppto_Principal_Historial" where "IdPresupuesto" in (select "IdPresupuesto" from "ppto_Principal" where id_centro_costo in ${ccs})`);
      await db.query(`delete from "ppto_Principal" where id_centro_costo in ${ccs}`);
      await db.query(`delete from "ppto_Fases" where "IdpptoFase" like 'E2E-PF-%'`);
      await db.query(`delete from "ppto_FasesCategorias" where "IdpptoFaseCategoria" like 'E2E-PF-%'`);
      await db.query(`delete from "CentroCostos" where centro_costo like 'E2E-PF-%'`);
      await db.query(`delete from usuarios where "IdUsuario" = 'E2E-PF'`);
      await db.query(`delete from rol where nombre = 'E2E-PF-ROL'`);
      await db.query(`delete from condicion_servicio where id = $1`, [idCondicion]);
      await borrarUsuarioE2E(db);
      await db.query(`delete from trabajador where id_anexo in (select id from anexos where "Anexo" like 'E2E-PF %')`);
      await db.query(`delete from anexos where "Anexo" like 'E2E-PF %'`);
      await db.query(`delete from producto where id = any($1)`, [[bien, servicio].filter(Boolean)]);
      await db.end();
    }
    await app?.close();
  });

  describe('correlativo anual (plan 16)', () => {
    /** Serie de prueba: no toca la numeración real de las cotizaciones. */
    const SERIE = 'E2E';

    afterAll(async () => {
      await db.query(`delete from almacen_correlativo where serie like 'E2E-%'`);
    });

    it('crea la fila del año al primer uso, vuelve a 1 cada año y dos transacciones a la vez no repiten número', async () => {
      const ledger = app.get(InventarioLedger, { strict: false });
      const base = app.get<Database>(DB, { strict: false });
      const pedir = (anio: number) => base.transaction((tx) => ledger.siguienteNumeroAnual(tx, SERIE, anio));

      expect(await ledger.proximoNumeroAnual(SERIE, 1998)).toBe('E2E-1998-000001');
      const simultaneos = await Promise.all(Array.from({ length: 5 }, () => pedir(1998)));
      expect(simultaneos.sort()).toEqual([1, 2, 3, 4, 5].map((n) => `E2E-1998-00000${n}`));
      expect(await ledger.proximoNumeroAnual(SERIE, 1998)).toBe('E2E-1998-000006');
      expect(await pedir(1999)).toBe('E2E-1999-000001');
    });
  });

  describe('cotizar un paquete (RN-12)', () => {
    it('un total se prorratea entre los ítems de las dos fases según su Meta', async () => {
      const anio = hoy.slice(0, 4);
      const previsto = (await api().get(ruta('/cotizaciones/siguiente-numero')).expect(200)).body;
      expect(previsto).toEqual({ numero: expect.stringMatching(new RegExp(`^COT-${anio}-\\d{6}$`)), referencial: true });
      await api().get('/presupuestos/999999999/cotizaciones/siguiente-numero').expect(404);

      const res = await cotizar(pqObra, provA, '115.2', { referencia: 'A-001' }).expect(201); // 90 % del Meta (128)
      cotA = res.body.id;
      // Plan 16: correlativo anual. El previsto es referencial; nada más cotiza mientras corre esta suite.
      expect(res.body.numero).toBe(previsto.numero);
      expect(res.body).toMatchObject({ id_paquete: pqObra, paquete: 'E2E PF OBRA', es_propuesta: false, protegida: false, items_adjudicados: 0, id_detalle_fase: null, registrado_por: 'e2e-admin' });
      expect(num(res.body.total_sin_igv)).toBe(115.2);
      expect(res.body.lineas.map((l: { subtotal_sin_igv: string }) => num(l.subtotal_sin_igv))).toEqual([45, 27, 21.6, 21.6]);
      // Plan 15 (CF-01): sin tocar las condiciones del contratista quedan guardadas las del tipo de servicio del paquete.
      const sugeridas = (await api().get(ruta(`/cotizaciones/sugeridas?id_paquete=${pqObra}`)).expect(200)).body;
      expect(res.body).toMatchObject({
        garantia_porcentaje: sugeridas.garantia_porcentaje,
        numero_valorizaciones: sugeridas.numero_valorizaciones,
        meses_garantia: sugeridas.meses_garantia,
      });
    });

    it('un porcentaje del Meta se convierte en total, en la base de IGV de la cotización', async () => {
      const res = await cotizar(pqObra, provB, '0', { total: undefined, porcentaje_meta: 25, incluye_igv: true }).expect(201); // 160 + IGV
      cotB = res.body.id;
      expect(num(res.body.total_global)).toBe(188.8);
      expect(num(res.body.total_sin_igv)).toBe(160);
    });

    it('valida proveedor, paquete, total y moneda (400), y una cotización por proveedor (409)', async () => {
      await cotizar(pqExtra, noProveedor, '100').expect(400);
      await cotizar(999999999, provC, '100').expect(400);
      await cotizar(pqExtra, provC, '0').expect(400);
      await cotizar(pqExtra, provC, '100', { porcentaje_meta: 1 }).expect(400); // total y porcentaje a la vez
      await cotizar(pqExtra, provC, '0', { total: undefined }).expect(400); // ninguno
      await cotizar(pqExtra, provC, '0', { total: undefined, porcentaje_meta: 1, moneda_id: 'USD', moneda_simbolo: 'US$' }).expect(400);
      await cotizar(pqObra, provA, '100').expect(409);
    });

    it('un paquete que no se cotiza no admite cotizaciones', async () => {
      await api().patch(rutaPq(pqExtra, '')).send({ modalidad: 'PERSONAL_PROPIO' }).expect(200);
      expect((await cotizar(pqExtra, provA, '90').expect(409)).body.codigo).toBe('PAQUETE_NO_COTIZA');
      await api().patch(rutaPq(pqExtra, '')).send({ modalidad: 'COTIZA' }).expect(200);
    });

    it('editar el total vuelve a prorratear; cambiar el IGV exige el total', async () => {
      await api().patch(ruta(`/cotizaciones/${cotA}`)).send({ incluye_igv: true }).expect(400);
      const res = await api().patch(ruta(`/cotizaciones/${cotA}`)).send({ porcentaje_meta: -10 }).expect(200);
      expect(num(res.body.total_global)).toBe(115.2);
      const condiciones = await api().patch(ruta(`/cotizaciones/${cotA}`)).send({ forma_pago: 'Contado', dias_credito: 0 }).expect(200);
      expect(num(condiciones.body.total_global)).toBe(115.2);
    });

    it('las condiciones del contratista se cambian dentro de sus rangos y salen en el cuadro (plan 15)', async () => {
      for (const fuera of [{ garantia_porcentaje: '101' }, { numero_valorizaciones: 0 }, { numero_valorizaciones: 13 }, { meses_garantia: 37 }]) {
        await api().patch(ruta(`/cotizaciones/${cotA}`)).send(fuera).expect(400);
      }
      const res = await api().patch(ruta(`/cotizaciones/${cotA}`)).send(CONDICIONES_A).expect(200);
      expect(res.body).toMatchObject({ numero_valorizaciones: 4, meses_garantia: 6 });
      expect([num(res.body.adelanto_porcentaje), num(res.body.garantia_porcentaje)]).toEqual([30, 5]);
      expect(num(res.body.total_global)).toBe(115.2); // cambiar condiciones no toca el precio
      const oferta = (await cuadro(pqObra)).proveedores.find((p: { id_cotizacion: number }) => p.id_cotizacion === cotA);
      expect(oferta).toMatchObject({ numero_valorizaciones: 4, meses_garantia: 6 });
    });

    it('Procura ve el plan de pagos que saldría de la oferta sin permiso de Valorizaciones (plan 15)', async () => {
      const plan = (await procura().post('/valorizaciones/plan-pagos/simular').send({ total: '115.2', ...CONDICIONES_A }).expect(200)).body;
      expect(plan.cuotas.map((c: { tipo: string }) => c.tipo)).toEqual(['ADELANTO', 'VALORIZACION', 'VALORIZACION', 'VALORIZACION', 'VALORIZACION']);
      expect(plan.devolucion_garantia.meses).toBe(6);
      await procura().post('/valorizaciones/plan-pagos/simular').send({ total: '115.2' }).expect(400);
    });

    it('el cuadro es del paquete, no sugiere ganador y resume un total por proveedor', async () => {
      const c = await cuadro(pqObra);
      expect(c).toMatchObject({ id_paquete: pqObra, paquete: 'E2E PF OBRA', estado: 'APROBADO', items_total: 4, items_adjudicados: 0, id_cotizacion_ganadora: null, id_cotizacion_propuesta: null });
      expect(num(c.meta_sin_igv)).toBe(128);
      expect(c.lineas.map((l: { tipo_producto: string }) => l.tipo_producto)).toEqual(['PRODUCTO', 'SERVICIO', 'PRODUCTO', 'PRODUCTO']);
      expect(c.proveedores.map((p: { es_ganadora: boolean }) => p.es_ganadora)).toEqual([false, false]);
      expect((await api().get(ruta(`/cotizaciones?id_paquete=${pqObra}`)).expect(200)).body).toHaveLength(2);
      await api().get(ruta('/cuadro-comparativo')).expect(400);
      expect((await api().get(ruta(`/cotizaciones/sugeridas?id_paquete=${pqObra}`)).expect(200)).body).toHaveProperty('adelanto_porcentaje');
    });

    it('la adjudicación directa se retiró (410)', async () => {
      await api().put(ruta('/adjudicacion')).send({ id_detalle_categoria: 1, id_cotizacion: cotA }).expect(410);
    });
  });

  describe('proponer y observar (RN-14 a RN-16)', () => {
    it('una oferta sobre el Meta exige la justificación y queda marcada con sus cotizaciones (plan 14)', async () => {
      const r = await proponer(pqObra, cotB).expect(409);
      expect(r.body).toMatchObject({ codigo: 'MOTIVO_SOBRE_META', cotizaciones: 2 });
      expect((await proponer(pqObra, cotB, { motivo: '   ' }).expect(409)).body.codigo).toBe('MOTIVO_SOBRE_META');
      const ok = (await proponer(pqObra, cotB, { motivo: 'unico con stock' }).expect(200)).body;
      expect(ok.paquetes.find((p: { id: number }) => p.id === pqObra)).toMatchObject({
        estado: 'POR_CONFIRMAR',
        id_propuesta: cotB,
        propuesta: { por: 'e2e-admin', comentario: '[SOBRE EL META · 2 COTIZACIONES] UNICO CON STOCK' },
      });
      expect((await cuadro(pqObra)).comentario_propuesta).toBe('[SOBRE EL META · 2 COTIZACIONES] UNICO CON STOCK');
    });

    it('proponer no emite órdenes, y la cotización propuesta no se edita ni se elimina', async () => {
      expect(await ordenes()).toEqual([]);
      for (const peticion of [() => api().patch(ruta(`/cotizaciones/${cotB}`)).send({ total: '1' }), () => api().delete(ruta(`/cotizaciones/${cotB}`))]) {
        expect((await peticion().expect(409)).body.codigo).toBe('COTIZACION_PROPUESTA');
      }
    });

    it('procura cambia la propuesta o la retira', async () => {
      const cambiada = (await proponer(pqObra, cotA).expect(200)).body; // dentro del Meta: basta una
      expect(cambiada.paquetes.find((p: { id: number }) => p.id === pqObra).id_propuesta).toBe(cotA);
      await api().delete(rutaPq(pqObra, '/propuesta')).expect(200);
      expect((await paquete(pqObra)).estado).toBe('COTIZANDO');
      expect((await api().delete(rutaPq(pqObra, '/propuesta')).expect(409)).body.codigo).toBe('SIN_PROPUESTA');
      await proponer(pqExtra, cotA).expect(400); // la cotización es de otro paquete
    });

    it('sin el permiso «aprobar» se propone pero no se confirma ni se observa (403)', async () => {
      await procura().put(rutaPq(pqObra, '/propuesta')).send({ id_cotizacion: cotA }).expect(200);
      await procura().post(rutaPq(pqObra, '/confirmar')).send({}).expect(403);
      await procura().post(rutaPq(pqObra, '/observar')).send({ motivo: 'X' }).expect(403);
    });

    it('el jefe observa con motivo: la propuesta vuelve a procura', async () => {
      expect((await api().post(rutaPq(pqObra, '/observar')).send({}).expect(409)).body.codigo).toBe('MOTIVO_REQUERIDO');
      const r = (await api().post(rutaPq(pqObra, '/observar')).send({ motivo: 'pida descuento' }).expect(200)).body;
      expect(r.paquetes.find((p: { id: number }) => p.id === pqObra)).toMatchObject({
        estado: 'COTIZANDO',
        id_propuesta: null,
        observacion_jefe: { por: 'e2e-admin', motivo: 'PIDA DESCUENTO' },
      });
      expect((await confirmar(pqObra).expect(409)).body.codigo).toBe('SIN_PROPUESTA');
    });
  });

  describe('confirmar (RN-17, RN-18)', () => {
    it('quien confirma necesita un trabajador vinculado (409) y confirma la propuesta que vio', async () => {
      const r = (await proponer(pqObra, cotA).expect(200)).body;
      expect(r.paquetes.find((p: { id: number }) => p.id === pqObra).observacion_jefe).toBeNull(); // la nueva propuesta la responde
      const sin = await confirmar(pqObra);
      expect(sin.status).toBe(409);
      expect(sin.body.message).toMatch(/trabajador vinculado/);
      await db.query(`update usuarios set id_trabajador = $1 where "IdUsuario" = $2`, [trabajadorId, USUARIO_E2E]);
      expect((await confirmar(pqObra, { id_cotizacion: cotB }).expect(409)).body.codigo).toBe('PROPUESTA_CAMBIADA');
      expect(await ordenes()).toEqual([]);
    });

    it('emite un FUR y una orden registrada por clase para todo el paquete, aunque cruce fases (CF-05)', async () => {
      const res = (await confirmar(pqObra, { id_cotizacion: cotA }).expect(200)).body;
      expect(res.compromisos.creados).toHaveLength(1);
      expect(res.compromisos.creados[0]).toMatchObject({ fase: 'VARIAS FASES', id_proveedor: provA });
      const o = await vigentes();
      // Plan 14: la orden de servicio nace con su plan de pagos (contrato en borrador) aunque VALORIZACIONES_ALTA sea «manual»; la de compra no.
      const contratos = (
        await db.query(`select cv.estado::text as estado, d.clase_documento::text as clase from contrato_valorizacion cv join "documentosOrigen" d on d.id = cv.id_documento_origen where d.id_centro_costo = $1`, [cc])
      ).rows;
      expect(contratos).toEqual([{ estado: 'BORRADOR', clase: 'ORDEN_SERVICIO' }]);
      expect(o.map((d) => [d.clase_documento, d.estado, d.monto, d.id_anexo]).sort()).toEqual([
        ['ORDEN_COMPRA', 'REGISTRADO', 88.2, provA], // 45 + 21.6 + 21.6
        ['ORDEN_SERVICIO', 'REGISTRADO', 27, provA],
      ]);
      expect(o.every((d) => d.id_ppto_paquete === pqObra && d.paquete_doc === pqObra && d.fase_fur === null && d.id_fase === null && d.estado_fur === 'APROBADO')).toBe(true);
      // Plan 15: el contrato de la OS nace con las condiciones de la cotización ganadora y da las mismas cuotas que su vista previa (CF-02).
      const os = o.find((d) => d.clase_documento === 'ORDEN_SERVICIO')!;
      const contrato = await contratoDe(os.id);
      expect(contrato).toMatchObject({ adelanto: 30, garantia: 5, numero: 4, meses: 6 });
      const matriz = (await api().get(`/valorizaciones/contratos/${contrato.id}`).expect(200)).body.matriz;
      const previa = (await api().post('/valorizaciones/plan-pagos/simular').send({ total: String(os.monto), id_proveedor: provA, ...CONDICIONES_A }).expect(200)).body;
      expect(matriz.map(({ situacion: _s, id: _i, ...cuota }: Record<string, unknown>) => cuota)).toEqual(previa.cuotas);
      // La cabecera de la orden (RN-09): el paquete y las condiciones del contrato; la orden de compra no lleva condiciones (RN-07).
      const documento = async (id: number) => (await api().get(`/administracion/documentos-origen/${id}`).expect(200)).body;
      const detalleOs = await documento(os.id);
      expect(detalleOs.paquete).toMatchObject({ id: pqObra, nombre: 'E2E PF OBRA' });
      expect(detalleOs.condiciones).toMatchObject({ origen: 'CONTRATO', numero_valorizaciones: 4, meses_garantia: 6 });
      expect([num(detalleOs.condiciones.adelanto_porcentaje), num(detalleOs.condiciones.garantia_porcentaje)]).toEqual([30, 5]);
      const detalleOc = await documento(o.find((d) => d.clase_documento === 'ORDEN_COMPRA')!.id);
      expect([detalleOc.paquete.id, detalleOc.condiciones]).toEqual([pqObra, null]);
      const lineas = (await db.query(`select id_ppto_item, id_ppto_detalle_categoria from requerimiento_detalle where id_requerimiento = $1`, [o[0].id_fur])).rows;
      expect(lineas.map((l) => l.id_ppto_item).sort()).toEqual(items.slice(0, 4).sort());
      expect(lineas.every((l) => l.id_ppto_detalle_categoria !== null)).toBe(true); // cada línea conserva su subfase
      const eventos = (await db.query(`select accion from requerimiento_evento where id_requerimiento = $1 order by id`, [o[0].id_fur])).rows;
      expect(eventos.map((e) => e.accion)).toEqual(['CREAR', 'APROBAR']);
      const copia = (
        await db.query(`select c.id_proveedor, c.garantia_porcentaje::float as garantia, c.numero_valorizaciones as numero, c.meses_garantia as meses, (select count(*)::int from cotizacion_detalle d where d.id_cotizacion = c.id) as lineas from requerimiento r join cotizacion c on c.id = r.id_cotizacion_ganadora where r.id = $1`, [o[0].id_fur])
      ).rows[0];
      expect(copia).toEqual({ id_proveedor: provA, garantia: 5, numero: 4, meses: 6, lineas: 4 }); // la cotización ganadora viaja copiada al FUR

      expect(res.paquetes.find((p: { id: number }) => p.id === pqObra)).toMatchObject({
        estado: 'ADJUDICADO',
        id_propuesta: null,
        confirmacion: { por: 'e2e-admin' },
        adjudicado: 115.2,
        diferencia: -12.8,
        proveedores: ['E2E-PF Proveedor A'],
      });
    });

    it('cada ítem del presupuesto muestra sus cotizaciones, el ganador y su orden', async () => {
      const sub = (await db.query(`select id_detalle_categoria as id from "ppto_DetalleItems" where id = $1`, [items[0]])).rows[0].id;
      const r = (await api().get(`/presupuestos/categorias-asignadas/${sub}/items`).expect(200)).body;
      const primero = r.items.find((i: { id: number }) => i.id === items[0]);
      expect(primero.cotizacion).toMatchObject({ cotizaciones: 2, cubierto: true, compromiso: { estado_documento: 'REGISTRADO' } });
      expect(primero.cotizacion.adjudicado).toMatchObject({ id_cotizacion: cotA, proveedor: 'E2E-PF Proveedor A' });
    });

    it('la orden confirmada protege su cotización, sus ítems y el paquete', async () => {
      const cotizacion = (await api().get(ruta(`/cotizaciones/${cotA}`)).expect(200)).body;
      expect(cotizacion).toMatchObject({ protegida: true, items_adjudicados: 4 });
      await api().patch(ruta(`/cotizaciones/${cotA}`)).send({ total: '1' }).expect(409);
      await api().delete(ruta(`/cotizaciones/${cotA}`)).expect(409);
      await api().put(ruta('/paquetes/asignacion')).send({ id_paquete: pqExtra, ids_item: [items[0]] }).expect(409);
      expect((await proponer(pqObra, cotB).expect(409)).body.codigo).toBe('PAQUETE_ADJUDICADO');
      expect((await confirmar(pqObra).expect(409)).body.codigo).toBe('SIN_PROPUESTA');
    });

    it('la orden entra a tesorería y «Generar FURs» no vuelve a pedir esos ítems', async () => {
      const oc = (await vigentes()).find((d) => d.clase_documento === 'ORDEN_COMPRA')!;
      await api()
        .post('/tesoreria/programacion')
        .send({ items: [{ id_documento_origen: oc.id, fecha_programada: '2026-12-04', monto: '10', medio_pago: 'TRANSFERENCIA', urgente: true, observaciones: 'PRUEBA E2E' }] })
        .expect(201);
      const preview = (await api().get(`/presupuestos/${CODIGO}/furs-preview`).expect(200)).body;
      expect(preview).toMatchObject({ fases: [], items_en_procura: 1 }); // el ítem del paquete EXTRA lo pide Procura
      const panel = (await api().get(ruta('/compromisos')).expect(200)).body;
      expect(panel.compromisos.map((c: { estado: string }) => c.estado)).toEqual(['REGISTRADO']);
      expect(panel.compromisos[0]).toMatchObject({ id_paquete: pqObra, paquete: 'E2E PF OBRA', fase: null });
    });

    it('el Meta vs Adjudicado del presupuesto compara solo lo confirmado y deja el resto pendiente', async () => {
      const r = (await api().get(`/presupuestos/${idPpto}/meta-adjudicado`).expect(200)).body;
      expect(r.totales).toMatchObject({ adjudicado: '115.20', meta_adjudicado: '128.00', diferencia: '-12.80', pendiente: '100.00' });
      const items = r.fases.flatMap((f: { subfases: Array<{ items: unknown[] }> }) => f.subfases.flatMap((s) => s.items));
      expect(items.filter((i: { adjudicado: boolean }) => i.adjudicado)).toHaveLength(4);
    });

    it('el Meta vs Adjudicado convierte a soles una oferta en otra moneda; sin tipo de cambio la deja pendiente', async () => {
      // Monedas inventadas: no se toca ningún tipo de cambio real de la BD.
      const moneda = (id: string, simbolo: string) =>
        db.query('update ppto_cotizacion set moneda_id = $2, moneda_simbolo = $3 where id = $1', [cotA, id, simbolo]);
      const reporte = async () => (await api().get(`/presupuestos/${idPpto}/meta-adjudicado`).expect(200)).body;
      try {
        await db.query(`insert into tipo_cambio_diario (fecha, moneda_id, compra, venta) values ('2000-01-01', 'E2X', 1.9, 2)`);
        await moneda('E2X', 'X');
        const convertido = await reporte();
        expect(convertido.totales).toMatchObject({ adjudicado: '230.40', meta_adjudicado: '128.00', pendiente: '100.00' });
        expect(convertido.items_sin_tipo_cambio).toBe(0);

        await moneda('E2Y', 'Y');
        const sinTc = await reporte();
        expect(sinTc.totales).toMatchObject({ adjudicado: '0.00', meta_adjudicado: '0.00', pendiente: '228.00' });
        expect(sinTc.items_sin_tipo_cambio).toBe(4);
        expect((await api().get(ruta('/adjudicado')).expect(200)).body.items_sin_tipo_cambio).toBe(4);
      } finally {
        await moneda('PEN', 'S/');
        await db.query(`delete from tipo_cambio_diario where moneda_id = 'E2X'`);
      }
    });

    it('el Adjudicado por categoría y por fase dan el mismo total (CF-09)', async () => {
      const porFase = (await api().get(ruta('/adjudicado')).expect(200)).body;
      const porPaquete = (await api().get(`/presupuestos/${CODIGO}/adjudicado?agrupar=paquete`).expect(200)).body;
      expect(porPaquete.totales).toEqual(porFase.totales);
      expect(porPaquete.totales.adjudicado).toBe(215.2); // 115.2 del paquete OBRA + 100 del Meta del EXTRA
      expect(porPaquete.paquetes.map((p: { paquete: string; estado: string }) => [p.paquete, p.estado])).toEqual([
        ['E2E PF OBRA', 'ADJUDICADO'],
        ['E2E PF EXTRA', 'SIN_ADJUDICAR'],
      ]);
      await api().get(ruta('/adjudicado?agrupar=otro')).expect(400);
    });
  });

  describe('oferta sobre el Meta (plan 14, RC-11)', () => {
    it('con una sola cotización se acepta si lleva justificación; bajo el Meta con IGV no se pide nada', async () => {
      const cara = (await cotizar(pqExtra, provA, '150').expect(201)).body.id; // Meta del paquete: 100 sin IGV -> 118.00 con IGV
      expect((await proponer(pqExtra, cara).expect(409)).body).toMatchObject({ codigo: 'MOTIVO_SOBRE_META', cotizaciones: 1, meta: '118.00' });
      await proponer(pqExtra, cara, { motivo: 'proveedor unico' }).expect(200);
      expect((await paquete(pqExtra)).propuesta.comentario).toBe('[SOBRE EL META · 1 COTIZACIÓN] PROVEEDOR UNICO');
      await api().delete(rutaPq(pqExtra, '/propuesta')).expect(200);

      const barata = (await cotizar(pqExtra, provB, '110', { afecto_igv: false }).expect(201)).body.id; // 110 <= 118.00 Meta con IGV
      await proponer(pqExtra, barata).expect(200);
      expect((await paquete(pqExtra)).propuesta.comentario).toBeNull();
      await api().delete(rutaPq(pqExtra, '/propuesta')).expect(200);
      for (const id of [cara, barata]) await api().delete(ruta(`/cotizaciones/${id}`)).expect(200);
      await api().get(ruta(`/cotizaciones/${barata}`)).expect(404);
      await api().get('/presupuestos/999999999/cotizaciones').expect(404);
      await api().get('/presupuestos/NO-EXISTE-9/adjudicado').expect(404);
    });
  });

  describe('cambiar de proveedor anulando la orden (RN-19)', () => {
    let cotResto = 0;

    it('anulada la orden de servicio, el paquete queda parcial y se cotiza solo lo que falta', async () => {
      const os = (await vigentes()).find((d) => d.clase_documento === 'ORDEN_SERVICIO')!;
      await api().post(`/administracion/documentos-origen/${os.id}/anular`).send({ motivo: 'PROVEEDOR NO CUMPLE' }).expect(200);
      expect(['PARCIAL', 'DESACTUALIZADO']).toContain((await paquete(pqObra)).estado);
      const res = await cotizar(pqObra, provC, '25').expect(201);
      cotResto = res.body.id;
      expect(res.body.lineas.map((l: { id_ppto_item: number }) => l.id_ppto_item)).toEqual([items[1]]);
      expect((await paquete(pqObra)).ofertas.find((o: { id: number }) => o.id === cotResto).desactualizada).toBe(false);
    });

    it('al confirmar al proveedor nuevo nace su orden; la orden de compra vigente no se toca', async () => {
      const antes = (await vigentes()).find((d) => d.clase_documento === 'ORDEN_COMPRA')!;
      // Plan 15 (RN-03 y RN-05): una cotización sin condiciones (anterior al plan) toma las del tipo de servicio de la categoría DEL PAQUETE,
      // que aquí no es la de su línea de servicio.
      const categoria = (
        await db.query(
          `select c.id from categoria c where not exists (select 1 from condicion_servicio s where s.id_categoria = c.id)
              and c.id not in (select id_categoria from producto where id = any($1)) order by c.id limit 1`,
          [[bien, servicio]],
        )
      ).rows[0].id as number;
      idCondicion = (
        await db.query(
          `insert into condicion_servicio (id_categoria, adelanto_porcentaje, garantia_porcentaje, numero_valorizaciones, meses_garantia) values ($1, 12, 7, 2, 9) returning id`,
          [categoria],
        )
      ).rows[0].id;
      await db.query(`update ppto_paquete set id_categoria = $2 where id = $1`, [pqObra, categoria]);
      await db.query(`update ppto_cotizacion set adelanto_porcentaje = null, garantia_porcentaje = null, numero_valorizaciones = null, meses_garantia = null where id = $1`, [cotResto]);
      await proponer(pqObra, cotResto).expect(200);
      const res = (await confirmar(pqObra, { id_cotizacion: cotResto }).expect(200)).body;
      expect(res.compromisos.creados).toHaveLength(1);
      const o = await vigentes();
      expect(o.map((d) => [d.clase_documento, d.monto, d.id_anexo]).sort()).toEqual([
        ['ORDEN_COMPRA', 88.2, provA],
        ['ORDEN_SERVICIO', 25, provC],
      ]);
      expect(o.find((d) => d.clase_documento === 'ORDEN_COMPRA')!.id).toBe(antes.id);
      expect(await contratoDe(o.find((d) => d.clase_documento === 'ORDEN_SERVICIO')!.id)).toMatchObject({ adelanto: 12, garantia: 7, numero: 2, meses: 9 });
      // La línea anulada del FUR anterior queda sin saldo: no se puede volver a pedir desde él.
      const saldo = (await db.query(`select cantidad_aprobada::float as a from requerimiento_detalle where id_requerimiento = $1 and id_ppto_item = $2`, [antes.id_fur, items[1]])).rows[0];
      expect(saldo.a).toBe(0);
      expect(res.paquetes.find((p: { id: number }) => p.id === pqObra)).toMatchObject({ estado: 'ADJUDICADO', adjudicado: 113.2 });

      // El Adjudicado sigue «parcial» mientras el otro paquete no tenga orden, y dice quién confirmó el que sí.
      const adj = (await procura().get(`/presupuestos/${CODIGO}/adjudicado?agrupar=paquete`).expect(200)).body;
      expect(adj.situacion).toBe('PARCIAL');
      expect(adj.confirmaciones).toEqual([expect.objectContaining({ paquete: 'E2E PF OBRA', por: 'e2e-admin' })]);
      await procura().get(`/presupuestos/${idPpto}/compromisos`).expect(200); // con permiso de Procura, sin el de Presupuestos
      await procura().get(`/presupuestos/${CODIGO}/meta-adjudicado`).expect(200);
      await procura().get(`/presupuestos/${CODIGO}/furs-preview`).expect(200);
    });

    it('un FUR manual imputado al paquete no entra en la conciliación de Procura (plan 15, CF-06)', async () => {
      const manual = (
        await api()
          .post('/requerimientos')
          .send({ fecha: hoy, id_centro_costo: cc, id_solicitante: trabajadorId, justificacion: 'pedido de obra', id_ppto_paquete: pqObra, lineas: [{ id_producto: bien, cantidad: '1' }] })
          .expect(201)
      ).body;
      const antes = (await api().get(ruta('/compromisos')).expect(200)).body.compromisos;
      expect(antes.map((c: { id_requerimiento: number }) => c.id_requerimiento)).not.toContain(manual.id);

      const os = (await vigentes()).find((d) => d.clase_documento === 'ORDEN_SERVICIO')!;
      await api().post(`/administracion/documentos-origen/${os.id}/anular`).send({ motivo: 'CAMBIO' }).expect(200);
      await proponer(pqObra, cotResto).expect(200);
      const res = (await confirmar(pqObra).expect(200)).body;
      expect([...res.compromisos.actualizados, ...res.compromisos.anulados].map((c: { id_requerimiento: number }) => c.id_requerimiento)).not.toContain(manual.id);
      expect((await api().get(`/requerimientos/${manual.id}`).expect(200)).body).toMatchObject({ estado: 'BORRADOR', origen: 'MANUAL', id_ppto_paquete: pqObra, ordenes_compra: [] });
      await api().delete(`/requerimientos/${manual.id}`).expect(200);
    });

    it('anuladas todas las órdenes de un FUR, al confirmar de nuevo el FUR se anula y nace otro', async () => {
      const os = (await vigentes()).find((d) => d.clase_documento === 'ORDEN_SERVICIO')!;
      await api().post(`/administracion/documentos-origen/${os.id}/anular`).send({ motivo: 'CAMBIO' }).expect(200);
      await proponer(pqObra, cotResto).expect(200); // el mismo proveedor, de nuevo
      const res = (await confirmar(pqObra).expect(200)).body;
      expect(res.compromisos.creados).toHaveLength(1);
      expect((await db.query(`select estado from requerimiento where id = $1`, [os.id_fur])).rows[0].estado).toBe('ANULADO');
      const nueva = (await vigentes()).find((d) => d.clase_documento === 'ORDEN_SERVICIO')!;
      expect(nueva).toMatchObject({ estado: 'REGISTRADO', id_anexo: provC, monto: 25 });
      expect(nueva.id_fur).not.toBe(os.id_fur);
    });
  });

  describe('paquete de pago simple (plan 16, RN-22 a RN-26)', () => {
    const FIJAS = { garantia_porcentaje: expect.stringMatching(/^0(\.0+)?$/), numero_valorizaciones: 1, meses_garantia: 0 };

    it('se marca sin cotizaciones y al cotizar solo cuenta el adelanto', async () => {
      await api().patch(rutaPq(pqExtra, '')).send({ pago_simple: 'si' }).expect(400);
      await api().patch(rutaPq(pqExtra, '')).send({ pago_simple: true }).expect(200);
      expect(await paquete(pqExtra)).toMatchObject({ pago_simple: true, cotizaciones: 0 });
      expect((await api().get(ruta(`/cotizaciones/sugeridas?id_paquete=${pqExtra}`)).expect(200)).body).toMatchObject({
        garantia_porcentaje: '0',
        numero_valorizaciones: 1,
        meses_garantia: 0,
      });

      // Lo que llegue en las condiciones fijas se ignora, al crear y al editar.
      const otras = { garantia_porcentaje: '10', numero_valorizaciones: 5, meses_garantia: 12 };
      const creada = (await cotizar(pqExtra, provA, '90', { adelanto_porcentaje: '40', ...otras }).expect(201)).body;
      expect(creada).toMatchObject(FIJAS);
      expect(num(creada.adelanto_porcentaje)).toBe(40);
      expect((await api().patch(ruta(`/cotizaciones/${creada.id}`)).send(otras).expect(200)).body).toMatchObject(FIJAS);
    });

    it('con cotizaciones el check no se cambia', async () => {
      expect((await api().patch(rutaPq(pqExtra, '')).send({ pago_simple: false }).expect(409)).body.codigo).toBe('PAQUETE_CON_COTIZACIONES');
      await api().patch(rutaPq(pqExtra, '')).send({ pago_simple: true, observacion: 'sin cambio de condiciones' }).expect(200);
      expect((await paquete(pqExtra)).pago_simple).toBe(true);
    });

    it('la orden de servicio abre su contrato con una valorización y sin garantía', async () => {
      const [cot] = (await api().get(ruta(`/cotizaciones?id_paquete=${pqExtra}`)).expect(200)).body;
      await proponer(pqExtra, cot.id).expect(200);
      await confirmar(pqExtra).expect(200);
      const os = (await vigentes()).find((d) => d.paquete_doc === pqExtra)!;
      expect(os).toMatchObject({ clase_documento: 'ORDEN_SERVICIO', monto: 90, id_anexo: provA });
      expect(await contratoDe(os.id)).toMatchObject({ adelanto: 40, garantia: 0, numero: 1, meses: 0 });
    });
  });
});
