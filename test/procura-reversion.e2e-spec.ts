import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import 'dotenv/config';
import pg from 'pg';
import request from 'supertest';
import { App } from 'supertest/types';
import { aDia, deDia, lunesDe } from '../src/features/operaciones-obra/shared/control-avance/calendario.js';
import { hoyLima } from '../src/features/operaciones-obra/shared/obra-shared.js';
import { adjudicarPaquete, cotizarPaquete } from './helpers/procura.js';
import { apiConSesion, borrarUsuarioE2E, crearUsuarioE2E, USUARIO_E2E } from './helpers/sesion.js';
import { AppModule } from './../src/app.module.js';

/**
 * Plan 16 contra la BD de DATABASE_URL: revertir la adjudicación de un paquete o de todo el presupuesto, lo que lo impide y el aviso a
 * Administración y Tesorería. Crea sus datos (`E2E-PR-*`) y los elimina al final.
 */
describe('Procura: revertir la adjudicación (e2e)', () => {
  let app: INestApplication<App>;
  let db: pg.Client;

  const w1 = lunesDe(aDia(hoyLima())) - 14;
  const CODIGO = 'E2E-PR-P1';

  let unidad = 0;
  let bien = 0;
  let servicio = 0;
  let provA = 0;
  let provB = 0;
  let trabajador = 0;
  let cc = 0;
  let idPpto = 0;
  /** Bienes y servicios (Meta 80): al confirmarlo nacen una OC y una OS. */
  let pqObra = 0;
  /** Solo un servicio (Meta 100). */
  let pqExtra = 0;

  const api = () => apiConSesion(app);
  const ruta = (resto: string) => `/presupuestos/${idPpto}${resto}`;
  const rutaPq = (idPq: number, resto: string) => ruta(`/paquetes/${idPq}${resto}`);
  const resumen = async () => (await api().get(ruta('/paquetes')).expect(200)).body;
  const paquete = async (id: number) => (await resumen()).paquetes.find((p: { id: number }) => p.id === id);
  const previa = async (idPq: number) => (await api().get(rutaPq(idPq, '/reversion')).expect(200)).body;
  const revertir = (idPq: number, motivo = 'se cargo mal') => api().post(rutaPq(idPq, '/revertir')).send({ motivo });
  const avisos = async (consulta = '') =>
    ((await api().get(`/administracion/reversiones-procura${consulta}`).expect(200)).body as { id: number; presupuesto: string }[]).filter((a) => a.presupuesto === CODIGO);

  const documentos = async (idPq: number) =>
    (
      await db.query(
        `select d.id, d.numero_documento as numero, d.clase_documento::text as clase, d.estado::text as estado, d.comentarios, r.id as id_fur, r.estado::text as estado_fur
           from "documentosOrigen" d join requerimiento r on r.id = d.id_requerimiento where d.id_ppto_paquete = $1 and r.id_ppto_principal = $2 order by d.id`,
        [idPq, idPpto],
      )
    ).rows;
  const vigentes = async (idPq: number) => (await documentos(idPq)).filter((d) => d.estado !== 'ANULADO');
  const cotizacionesDe = async (idPq: number) => Number((await db.query(`select count(*) as n from ppto_cotizacion where id_paquete = $1`, [idPq])).rows[0].n);
  const programar = async (idDoc: number) =>
    (await db.query(`insert into pago_programado (id_documento_origen, fecha_programada, monto, medio_pago) values ($1, $2, 1, 'TRANSFERENCIA') returning id`, [idDoc, hoyLima()])).rows[0].id as number;

  beforeAll(async () => {
    db = new pg.Client({ connectionString: process.env['DATABASE_URL'] });
    await db.connect();
    await crearUsuarioE2E(db);

    unidad = (await db.query(`select id from unidad_medida order by id limit 1`)).rows[0].id;
    const [catA, catB] = (await db.query(`select id from categoria order by id limit 2`)).rows.map((r) => r.id as number);
    const producto = async (tipo: string, categoria: number) =>
      (
        await db.query(`insert into producto (codigo, descripcion, id_categoria, id_unidad_medida, tipo_producto) values ($1, $2, $3, $4, $5) returning id`, [
          `ZZ-PR-${Math.random().toString(36).slice(2, 8)}`,
          `${tipo} DE PRUEBA REVERSION`,
          categoria,
          unidad,
          tipo,
        ])
      ).rows[0].id as number;
    bien = await producto('PRODUCTO', catA);
    servicio = await producto('SERVICIO', catB);
    const anexo = async (tipo: string, nombre: string) =>
      (await db.query(`insert into anexos ("tipoAnexo", "Anexo", estado) values ($1, $2, true) returning id`, [tipo, nombre])).rows[0].id as number;
    provA = await anexo('Proveedor', 'E2E-PR Proveedor A');
    provB = await anexo('Proveedor', 'E2E-PR Proveedor B');
    const cliente = await anexo('Cliente', 'E2E-PR Cliente');
    trabajador = await anexo('Trabajador', 'E2E-PR Trabajador');
    await db.query(`insert into trabajador (id_anexo) values ($1)`, [trabajador]);
    await db.query(`update usuarios set id_trabajador = $1 where "IdUsuario" = $2`, [trabajador, USUARIO_E2E]);

    // Un rol que solo mira Procura: no puede revertir.
    const rol = (await db.query(`insert into rol (nombre, descripcion, es_sistema) values ('E2E-PR-ROL', 'rol de prueba e2e', false) returning id`)).rows[0].id as number;
    await db.query(
      `insert into rol_permiso (rol_id, modulo_id, ver, crear, editar, eliminar, aprobar, anular)
       select $1, id, true, false, false, false, false, false from modulo where clave = 'procura'`,
      [rol],
    );
    await db.query(`insert into usuarios ("IdUsuario", "Nombres", "Usuario", "Clave", "Rol", activo, id_area) values ('E2E-PR', 'Usuario e2e reversion', 'e2e-pr', null, 'E2E-PR-ROL', true, null)`);

    cc = (
      await db.query(`insert into "CentroCostos" (centro_costo, estado, fecha_inicio, fecha_fin_prog, periodo, id_anexo) values ('E2E-PR-OBRA', 'ABIERTO', $1, $2, 2026, $3) returning id`, [
        deDia(w1),
        deDia(w1 + 33),
        cliente,
      ])
    ).rows[0].id;
    await db.query(`insert into "ppto_Fases" ("IdpptoFase", "FaseProyecto") values ('E2E-PR-F1', 'E2E PR FASE 1')`);
    await db.query(`insert into "ppto_FasesCategorias" ("IdpptoFaseCategoria", "IdpptoFase", "Descripcion") values ('E2E-PR-C1', 'E2E-PR-F1', 'E2E PR SUBFASE 1')`);

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();

    idPpto = (await api().post('/presupuestos').send({ IdPresupuesto: CODIGO, id_centro_costo: cc, TipoPpto: 'Principal', Proyecto: 'E2E PR', Estado: 'PENDIENTE' }).expect(201)).body.id;
    const lineas: Array<[number, number, number]> = [[bien, 10, 5], [servicio, 2, 15], [servicio, 1, 100]];
    const costo = lineas.reduce((a, [, q, p]) => a + q * p, 0);
    await db.query(`insert into "ppto_DetalleFases" ("IdPresupuestoDetalle", "IdPresupuesto", id_centro_costo, "IdpptoFase", "CostoDirecto") values ('E2E-PR-DF', $1, $2, 'E2E-PR-F1', $3)`, [CODIGO, cc, costo]);
    const sub = (
      await db.query(
        `insert into "ppto_DetalleFasesCate" ("IdPresupuestoDetalleCategoria", "IdPresupuesto", "IdPresupuestoDetalle", id_centro_costo, "IdpptoFase", "IdpptoFaseCategoria", "CostoDirecto")
         values ('E2E-PR-DC', $1, 'E2E-PR-DF', $2, 'E2E-PR-F1', 'E2E-PR-C1', $3) returning id`,
        [CODIGO, cc, costo],
      )
    ).rows[0].id as number;
    const items: number[] = [];
    for (const [orden, [idProd, q, p]] of lineas.entries()) {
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
    await api().post(`/presupuestos/${CODIGO}/aprobar`).expect(200);
    pqObra = (await api().post(ruta('/paquetes')).send({ nombre: 'E2E PR OBRA', ids_item: items.slice(0, 2) }).expect(201)).body.id_paquete;
    pqExtra = (await api().post(ruta('/paquetes')).send({ nombre: 'E2E PR EXTRA', ids_item: [items[2]] }).expect(201)).body.id_paquete;
  });

  afterAll(async () => {
    if (db) {
      const ccs = `(select id from "CentroCostos" where centro_costo like 'E2E-PR-%')`;
      const docs = `(select id from "documentosOrigen" where id_centro_costo in ${ccs})`;
      await db.query(`delete from pago_programado where id_documento_origen in ${docs}`);
      await db.query(`delete from valorizacion where id_contrato in (select id from contrato_valorizacion where id_documento_origen in ${docs})`);
      await db.query(`delete from "ordenCompraDetalle" where id_orden_compra in ${docs}`);
      await db.query(`delete from "documentosOrigen" where id_centro_costo in ${ccs}`);
      await db.query(`update requerimiento set id_cotizacion_ganadora = null where id_centro_costo in ${ccs}`);
      await db.query(`delete from cotizacion where id_requerimiento in (select id from requerimiento where id_centro_costo in ${ccs})`);
      await db.query(`delete from requerimiento where id_centro_costo in ${ccs}`);
      await db.query(`delete from obra_datos_generales where id_centro_costo in ${ccs}`);
      await db.query(`delete from obra_partida where id_centro_costo in ${ccs}`);
      await db.query(`delete from "ppto_Principal_Historial" where "IdPresupuesto" in (select "IdPresupuesto" from "ppto_Principal" where id_centro_costo in ${ccs})`);
      await db.query(`delete from "ppto_Principal" where id_centro_costo in ${ccs}`);
      await db.query(`delete from "ppto_Fases" where "IdpptoFase" like 'E2E-PR-%'`);
      await db.query(`delete from "ppto_FasesCategorias" where "IdpptoFaseCategoria" like 'E2E-PR-%'`);
      await db.query(`delete from "CentroCostos" where centro_costo like 'E2E-PR-%'`);
      await db.query(`delete from usuarios where "IdUsuario" = 'E2E-PR'`);
      await db.query(`delete from rol where nombre = 'E2E-PR-ROL'`);
      await borrarUsuarioE2E(db);
      await db.query(`delete from trabajador where id_anexo in (select id from anexos where "Anexo" like 'E2E-PR %')`);
      await db.query(`delete from anexos where "Anexo" like 'E2E-PR %'`);
      await db.query(`delete from producto where id = any($1)`, [[bien, servicio].filter(Boolean)]);
      await db.end();
    }
    await app?.close();
  });

  it('sin cotizaciones ni órdenes no hay nada que revertir', async () => {
    expect(await previa(pqObra)).toEqual({ paquetes: [], bloqueos: [], revertible: false });
    expect((await revertir(pqObra).expect(409)).body.codigo).toBe('NADA_QUE_REVERTIR');
    await api().get(rutaPq(999999999, '/reversion')).expect(404);
  });

  it('un paquete cotizado y propuesto, sin confirmar, se limpia y no genera aviso (RN-16b)', async () => {
    const cot = await cotizarPaquete(api(), idPpto, pqObra, provA, '75');
    await cotizarPaquete(api(), idPpto, pqObra, provB, '78');
    await api().put(rutaPq(pqObra, '/propuesta')).send({ id_cotizacion: cot.id }).expect(200);
    const vista = await previa(pqObra);
    expect(vista).toMatchObject({ revertible: true, bloqueos: [], paquetes: [{ id: pqObra, documentos: [], furs: [], adjudicado: 0 }] });
    expect(vista.paquetes[0].cotizaciones.map((c: { total: number }) => c.total)).toEqual([75, 78]);

    const res = (await revertir(pqObra).expect(200)).body;
    expect(res.paquetes.find((p: { id: number }) => p.id === pqObra)).toMatchObject({ estado: 'SIN_COTIZAR', cotizaciones: 0, id_propuesta: null });
    expect(await avisos('?pendientes=false')).toEqual([]);
  });

  it('exige motivo y el permiso «editar»', async () => {
    await adjudicarPaquete(api(), idPpto, pqObra, provA, '75');
    await api().post(rutaPq(pqObra, '/revertir')).send({}).expect(400);
    await revertir(pqObra, '   ').expect(400);
    const auth = `Bearer ${app.get(JwtService, { strict: false }).sign({ sub: 'E2E-PR', usuario: 'e2e-pr', rol: 'E2E-PR-ROL' })}`;
    await request(app.getHttpServer()).get(rutaPq(pqObra, '/reversion')).set('Authorization', auth).expect(200);
    await request(app.getHttpServer()).post(rutaPq(pqObra, '/revertir')).set('Authorization', auth).send({ motivo: 'X' }).expect(403);
    await request(app.getHttpServer()).post(ruta('/procura/revertir')).set('Authorization', auth).send({ motivo: 'X' }).expect(403);
    expect(await vigentes(pqObra)).toHaveLength(2);
  });

  it('con un pago programado no cambia nada y dice qué deshacer (RN-14)', async () => {
    const [primera] = await vigentes(pqObra);
    const pago = await programar(primera.id);
    const vista = await previa(pqObra);
    expect(vista.revertible).toBe(false);
    expect(vista.bloqueos).toEqual([`${primera.numero}: tiene pagos programados; cancélelos primero`]);
    const res = (await revertir(pqObra).expect(409)).body;
    expect(res).toMatchObject({ codigo: 'REVERSION_BLOQUEADA', bloqueos: vista.bloqueos });
    expect(await vigentes(pqObra)).toHaveLength(2);
    expect(await cotizacionesDe(pqObra)).toBe(1);
    expect((await paquete(pqObra)).estado).toBe('ADJUDICADO');
    await db.query(`delete from pago_programado where id = $1`, [pago]);
  });

  it('con una valorización aprobada tampoco', async () => {
    const os = (await vigentes(pqObra)).find((d) => d.clase === 'ORDEN_SERVICIO')!;
    const contrato = (await db.query(`select id from contrato_valorizacion where id_documento_origen = $1`, [os.id])).rows[0].id;
    const cuota = (
      await db.query(`insert into valorizacion (id_contrato, tipo, numero, estado, vigente) values ($1, 'VALORIZACION', 1, 'APROBADA', true) returning id`, [contrato])
    ).rows[0].id;
    const res = (await revertir(pqObra).expect(409)).body;
    expect(res.bloqueos).toEqual([expect.stringContaining(`${os.numero}: la orden tiene valorizaciones aprobadas`)]);
    expect(await vigentes(pqObra)).toHaveLength(2);
    await db.query(`delete from valorizacion where id = $1`, [cuota]);
  });

  it('revertir todo es todo o nada: un paquete bloqueado detiene a los demás (RN-11)', async () => {
    await adjudicarPaquete(api(), idPpto, pqExtra, provB, '90');
    const [os] = await vigentes(pqExtra);
    const pago = await programar(os.id);
    const res = (await api().post(ruta('/procura/revertir')).send({ motivo: 'todo' }).expect(409)).body;
    expect(res.bloqueos).toEqual([expect.stringMatching(/E2E PR EXTRA — OS-.*tiene pagos programados/)]);
    expect(await vigentes(pqObra)).toHaveLength(2);
    expect(await cotizacionesDe(pqExtra)).toBe(1);
    await db.query(`delete from pago_programado where id = $1`, [pago]);
  });

  it('revierte un paquete confirmado, aun con el contrato visado, y avisa a Administración y Tesorería (RN-12, RN-13, RN-15b)', async () => {
    const antes = await vigentes(pqObra);
    const os = antes.find((d) => d.clase === 'ORDEN_SERVICIO')!;
    await db.query(
      `update contrato_valorizacion set estado = 'VIGENTE', visto_operaciones_por = 'e2e', visto_operaciones_en = now(), visto_administracion_por = 'e2e', visto_administracion_en = now()
        where id_documento_origen = $1`,
      [os.id],
    );
    const vista = await previa(pqObra);
    expect(vista.paquetes[0].documentos.map((d: { numero: string }) => d.numero)).toEqual(antes.map((d) => d.numero));
    expect(vista.paquetes[0].furs).toHaveLength(1);
    expect(vista.paquetes[0].adjudicado).toBe(75);

    const res = (await revertir(pqObra, 'proveedor equivocado').expect(200)).body;
    expect(res.paquetes.find((p: { id: number }) => p.id === pqObra)).toMatchObject({ estado: 'SIN_COTIZAR', cotizaciones: 0, adjudicado: null, confirmacion: null, proveedores: [] });
    expect(res.totales.adjudicado).toBe(170); // lo revertido vuelve a su Meta (80) y el otro paquete sigue en 90

    const despues = await documentos(pqObra);
    expect(despues.map((d) => [d.estado, d.estado_fur])).toEqual([['ANULADO', 'ANULADO'], ['ANULADO', 'ANULADO']]);
    expect(despues[0].comentarios).toContain('ANULADO: Reversión de Procura: PROVEEDOR EQUIVOCADO');
    expect((await db.query(`select estado::text as estado from contrato_valorizacion where id_documento_origen = $1`, [os.id])).rows[0].estado).toBe('ANULADO');
    const items = (await db.query(`select count(*)::int as n from "ppto_DetalleItems" where id_paquete = $1 and (adjudicado_por is not null or id_ppto_cot_detalle_ganadora is not null)`, [pqObra])).rows[0].n;
    expect(items).toBe(0);

    const [aviso] = await avisos();
    expect(aviso).toMatchObject({
      presupuesto: CODIGO,
      centro_costo: 'E2E-PR-OBRA',
      paquete: expect.stringContaining('E2E PR OBRA'),
      motivo: 'PROVEEDOR EQUIVOCADO',
      usuario: 'e2e-admin',
      revisado_por: null,
      documentos: antes.map((d) => expect.objectContaining({ numero: d.numero, proveedor: 'E2E-PR Proveedor A' })),
    });

    const revisado = (await api().patch(`/administracion/reversiones-procura/${aviso.id}/revisado`).expect(200)).body;
    expect(revisado).toMatchObject({ revisado_por: 'e2e-admin' });
    expect(await avisos()).toEqual([]);
    expect(await avisos('?pendientes=false')).toHaveLength(1);
    await api().patch('/administracion/reversiones-procura/999999999/revisado').expect(404);
  });

  it('lo revertido se puede cotizar y confirmar de nuevo, y «revertir todo» deja todo sin cotizar', async () => {
    await adjudicarPaquete(api(), idPpto, pqObra, provB, '70');
    expect(await vigentes(pqObra)).toHaveLength(2);
    const vista = (await api().get(ruta('/procura/reversion')).expect(200)).body;
    expect(vista.paquetes.map((p: { id: number }) => p.id).sort()).toEqual([pqObra, pqExtra].sort());
    const res = (await api().post(ruta('/procura/revertir')).send({ motivo: 'empezar de nuevo' }).expect(200)).body;
    // Los paquetes que nacieron al aprobar quedaron vacíos: se miran los dos con ítems.
    expect(res.paquetes.filter((p: { items: number }) => p.items > 0).map((p: { estado: string }) => p.estado)).toEqual(['SIN_COTIZAR', 'SIN_COTIZAR']);
    expect([...(await vigentes(pqObra)), ...(await vigentes(pqExtra))]).toEqual([]);
    expect(await avisos()).toHaveLength(2);
  });
});
