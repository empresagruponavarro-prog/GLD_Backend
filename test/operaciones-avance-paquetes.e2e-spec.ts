import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import 'dotenv/config';
import pg from 'pg';
import request from 'supertest';
import { App } from 'supertest/types';
import { aDia, deDia, lunesDe } from '../src/features/operaciones-obra/shared/control-avance/calendario.js';
import { hoyLima } from '../src/features/operaciones-obra/shared/obra-shared.js';
import { adjudicarPaquete } from './helpers/procura.js';
import { apiConSesion, borrarUsuarioE2E, crearUsuarioE2E, USUARIO_E2E } from './helpers/sesion.js';
import { AppModule } from './../src/app.module.js';

/**
 * Plan 15 contra la BD de DATABASE_URL: Operaciones registra el avance semanal por paquete, las valorizaciones de la orden de ese paquete
 * lo usan antes que el de la partida, y una versión nueva del presupuesto lo hereda. Crea sus datos (`E2E-AP-*`) y los elimina al final.
 */
describe('Avance por paquete (e2e)', () => {
  let app: INestApplication<App>;
  let db: pg.Client;
  const modoAnterior = process.env['PERMISOS_MODO'];

  const hoy = hoyLima();
  /** La obra empezó hace dos semanas: hoy cae en la semana 3. */
  const w1 = lunesDe(aDia(hoy)) - 14;
  const inicio = deDia(w1);
  const fin = deDia(w1 + 33);
  const CODIGO = 'E2E-AP-P1';

  let cc = 0;
  let provA = 0;
  let cliente = 0;
  let trabajador = 0;
  let productos: number[] = [];
  let idPpto = 0;
  let idPpto2 = 0;
  let items: number[] = [];
  let pqA = 0;
  let pqB = 0;
  let pqPropio = 0;
  let idContrato = 0;
  let idCuota = 0;

  const api = () => apiConSesion(app);
  const obra = (resto: string) => `/operaciones/obra/${cc}${resto}`;
  const grilla = async () => (await api().get(obra('/avance-paquetes')).expect(200)).body;
  const fila = async (id: number) => (await grilla()).paquetes.find((p: { id: number }) => p.id === id);
  const registrar = (semana: number, lineas: Array<{ idPaquete: number; avance: number | null }>) => api().put(obra(`/avance-paquetes/semanas/${semana}`)).send({ lineas });
  const borrador = async () => (await api().get(`/valorizaciones/cuotas/${idCuota}`).expect(200)).body;
  const avanceUsado = async () => (await borrador()).lineas.map((l: { origen_avance: string; avance_acumulado: number }) => [l.origen_avance, l.avance_acumulado]);
  /** Solo puede ver la obra. */
  const lector = () => {
    const auth = `Bearer ${app.get(JwtService, { strict: false }).sign({ sub: 'E2E-AP', usuario: 'e2e-ap', rol: 'E2E-AP-ROL' })}`;
    const server = app.getHttpServer();
    return {
      get: (url: string) => request(server).get(url).set('Authorization', auth),
      put: (url: string) => request(server).put(url).set('Authorization', auth),
    };
  };

  beforeAll(async () => {
    process.env['PERMISOS_MODO'] = 'estricto'; // el módulo `obra` solo bloquea en modo estricto
    db = new pg.Client({ connectionString: process.env['DATABASE_URL'] });
    await db.connect();
    await crearUsuarioE2E(db);

    const unidad = (await db.query(`select id from unidad_medida order by id limit 1`)).rows[0].id as number;
    const categoria = (await db.query(`select id from categoria order by id limit 1`)).rows[0].id as number;
    for (const tipo of ['SERVICIO', 'SERVICIO', 'PRODUCTO']) {
      productos.push(
        (
          await db.query(`insert into producto (codigo, descripcion, id_categoria, id_unidad_medida, tipo_producto) values ($1, $2, $3, $4, $5) returning id`, [
            `ZZ-AP-${Math.random().toString(36).slice(2, 8)}`,
            `${tipo} DE PRUEBA AVANCE POR PAQUETE`,
            categoria,
            unidad,
            tipo,
          ])
        ).rows[0].id as number,
      );
    }
    const anexo = async (tipo: string, nombre: string) =>
      (await db.query(`insert into anexos ("tipoAnexo", "Anexo", estado) values ($1, $2, true) returning id`, [tipo, nombre])).rows[0].id as number;
    provA = await anexo('Proveedor', 'E2E-AP Proveedor A');
    cliente = await anexo('Cliente', 'E2E-AP Cliente');
    trabajador = await anexo('Trabajador', 'E2E-AP Trabajador');
    await db.query(`insert into trabajador (id_anexo) values ($1)`, [trabajador]);
    await db.query(`update usuarios set id_trabajador = $1 where "IdUsuario" = $2`, [trabajador, USUARIO_E2E]);

    const rol = (await db.query(`insert into rol (nombre, descripcion, es_sistema) values ('E2E-AP-ROL', 'rol de prueba e2e', false) returning id`)).rows[0].id as number;
    await db.query(
      `insert into rol_permiso (rol_id, modulo_id, ver, crear, editar, eliminar, aprobar, anular) select $1, id, true, false, false, false, false, false from modulo where clave = 'obra'`,
      [rol],
    );
    await db.query(`insert into usuarios ("IdUsuario", "Nombres", "Usuario", "Clave", "Rol", activo, id_area) values ('E2E-AP', 'Usuario e2e avance', 'e2e-ap', null, 'E2E-AP-ROL', true, null)`);

    cc = (
      await db.query(`insert into "CentroCostos" (centro_costo, estado, fecha_inicio, fecha_fin_prog, periodo, id_anexo) values ('E2E-AP-OBRA', 'ABIERTO', $1, $2, 2026, $3) returning id`, [inicio, fin, cliente])
    ).rows[0].id;
    await db.query(`insert into "ppto_Fases" ("IdpptoFase", "FaseProyecto") values ('E2E-AP-F1', 'E2E AP FASE 1')`);
    await db.query(`insert into "ppto_FasesCategorias" ("IdpptoFaseCategoria", "IdpptoFase", "Descripcion") values ('E2E-AP-C1', 'E2E-AP-F1', 'E2E AP SUBFASE 1')`);

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();

    // Presupuesto: servicio 1 × 1000, servicio 1 × 50 y bien 10 × 5, en una sola subfase.
    idPpto = (await api().post('/presupuestos').send({ IdPresupuesto: CODIGO, id_centro_costo: cc, TipoPpto: 'Principal', Proyecto: 'E2E AP', Estado: 'PENDIENTE' }).expect(201)).body.id;
    const lineas: Array<[number, number, number]> = [[productos[0], 1, 1000], [productos[1], 1, 50], [productos[2], 10, 5]];
    const costo = lineas.reduce((a, [, q, p]) => a + q * p, 0);
    await db.query(`insert into "ppto_DetalleFases" ("IdPresupuestoDetalle", "IdPresupuesto", id_centro_costo, "IdpptoFase", "CostoDirecto") values ('E2E-AP-DF', $1, $2, 'E2E-AP-F1', $3)`, [CODIGO, cc, costo]);
    const sub = (
      await db.query(
        `insert into "ppto_DetalleFasesCate" ("IdPresupuestoDetalleCategoria", "IdPresupuesto", "IdPresupuestoDetalle", id_centro_costo, "IdpptoFase", "IdpptoFaseCategoria", "CostoDirecto")
         values ('E2E-AP-DC', $1, 'E2E-AP-DF', $2, 'E2E-AP-F1', 'E2E-AP-C1', $3) returning id`,
        [CODIGO, cc, costo],
      )
    ).rows[0].id as number;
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
    const paquete = async (nombre: string, ids: number[]) => (await api().post(`/presupuestos/${idPpto}/paquetes`).send({ nombre, ids_item: ids }).expect(201)).body.id_paquete as number;
    pqA = await paquete('E2E AP A', [items[0]]);
    pqB = await paquete('E2E AP B', [items[1]]);
    pqPropio = await paquete('E2E AP PROPIO', [items[2]]);
    await api().patch(`/presupuestos/${idPpto}/paquetes/${pqPropio}`).send({ modalidad: 'PERSONAL_PROPIO' }).expect(200);
  });

  afterAll(async () => {
    if (db) {
      const ccs = `(select id from "CentroCostos" where centro_costo like 'E2E-AP-%')`;
      const ordenes = `(select id from "documentosOrigen" where id_centro_costo in ${ccs})`;
      const contratos = `(select id from contrato_valorizacion where id_documento_origen in ${ordenes})`;
      await db.query(`delete from obra_paquete_semana where id_centro_costo in ${ccs}`);
      await db.query(`delete from valorizacion_linea where id_valorizacion in (select id from valorizacion where id_contrato in ${contratos})`);
      await db.query(`delete from valorizacion where id_contrato in ${contratos}`);
      await db.query(`delete from contrato_valorizacion where id_documento_origen in ${ordenes}`);
      await db.query(`delete from "ordenCompraDetalle" where id_orden_compra in ${ordenes}`);
      await db.query(`delete from "documentosOrigen" where id_centro_costo in ${ccs}`);
      await db.query(`update requerimiento set id_cotizacion_ganadora = null where id_centro_costo in ${ccs}`);
      await db.query(`delete from cotizacion where id_requerimiento in (select id from requerimiento where id_centro_costo in ${ccs})`);
      await db.query(`delete from requerimiento where id_centro_costo in ${ccs}`);
      await db.query(`delete from obra_datos_generales where id_centro_costo in ${ccs}`);
      await db.query(`delete from obra_partida where id_centro_costo in ${ccs}`);
      await db.query(`delete from "ppto_Principal_Historial" where "IdPresupuesto" in (select "IdPresupuesto" from "ppto_Principal" where id_centro_costo in ${ccs})`);
      await db.query(`update "ppto_Principal" set id_version_de = null where id_centro_costo in ${ccs}`);
      await db.query(`delete from "ppto_Principal" where id_centro_costo in ${ccs}`);
      await db.query(`delete from "ppto_Fases" where "IdpptoFase" like 'E2E-AP-%'`);
      await db.query(`delete from "ppto_FasesCategorias" where "IdpptoFaseCategoria" like 'E2E-AP-%'`);
      await db.query(`delete from "CentroCostos" where centro_costo like 'E2E-AP-%'`);
      await db.query(`delete from usuarios where "IdUsuario" = 'E2E-AP'`);
      await db.query(`delete from rol where nombre = 'E2E-AP-ROL'`);
      await borrarUsuarioE2E(db);
      await db.query(`delete from trabajador where id_anexo in (select id from anexos where "Anexo" like 'E2E-AP %')`);
      await db.query(`delete from anexos where "Anexo" like 'E2E-AP %'`);
      await db.query(`delete from producto where id = any($1)`, [productos]);
      await db.end();
    }
    await app?.close();
    if (modoAnterior === undefined) delete process.env['PERMISOS_MODO'];
    else process.env['PERMISOS_MODO'] = modoAnterior;
  });

  it('la grilla lista los paquetes que se cotizan, sin avance ni contrato', async () => {
    const g = await grilla();
    expect(g.semana_en_curso).toBe(3);
    const ids = g.paquetes.map((p: { id: number }) => p.id);
    expect(ids).toEqual(expect.arrayContaining([pqA, pqB]));
    expect(ids).not.toContain(pqPropio);
    expect(await fila(pqA)).toMatchObject({ presupuesto: CODIGO, con_contrato: false, real_acumulado: 0, heredadas: [] });
    expect((await fila(pqA)).avance.every((v: number | null) => v === null)).toBe(true);
  });

  it('solo se registra en una obra en ejecución', async () => {
    await registrar(1, [{ idPaquete: pqA, avance: 10 }]).expect(409);
    await api().patch(obra('/generales')).send({ id_distrito: '150101', id_jefe_proyecto: trabajador }).expect(200);
    await api().post(obra('/estado')).send({ estado: 'EN_EJECUCION' }).expect(201);
  });

  it('la orden de servicio del paquete lo marca con contrato', async () => {
    await adjudicarPaquete(api(), idPpto, pqA, provA, '900');
    expect((await fila(pqA)).con_contrato).toBe(true);
    expect((await fila(pqB)).con_contrato).toBe(false);
  });

  it('rechaza semanas futuras, valores fuera de rango y paquetes que no son de la grilla', async () => {
    expect((await registrar(4, [{ idPaquete: pqA, avance: 10 }]).expect(400)).body.message).toMatch(/aún no llega/);
    await registrar(17, [{ idPaquete: pqA, avance: 10 }]).expect(400);
    await registrar(1, [{ idPaquete: pqA, avance: 101 }]).expect(400);
    await registrar(1, [{ idPaquete: pqA, avance: 0.5 }]).expect(400);
    await registrar(1, [{ idPaquete: pqPropio, avance: 10 }]).expect(400);
    await registrar(1, [{ idPaquete: pqA, avance: 10 }, { idPaquete: pqA, avance: 5 }]).expect(400);
  });

  it('quien solo ve la obra lee la grilla pero no registra', async () => {
    await lector().get(obra('/avance-paquetes')).expect(200);
    await lector().put(obra('/avance-paquetes/semanas/1')).send({ lineas: [{ idPaquete: pqA, avance: 10 }] }).expect(403);
  });

  it('registra por semana, acumula, no pasa de 100 y deja su evento', async () => {
    await registrar(1, [{ idPaquete: pqA, avance: 25 }]).expect(200);
    await registrar(2, [{ idPaquete: pqA, avance: 15 }]).expect(200);
    expect((await registrar(3, [{ idPaquete: pqA, avance: 61 }]).expect(400)).body.message).toMatch(/sumaría 101%/);
    const p = await fila(pqA);
    expect(p.avance.slice(0, 3)).toEqual([25, 15, null]);
    expect(p.real_acumulado).toBe(40);
    const evento = (await db.query(`select titulo, detalle, usuario from obra_evento where id_centro_costo = $1 and tipo::text = 'AVANCE' order by id limit 1`, [cc])).rows[0];
    expect(evento).toMatchObject({ titulo: 'Avance por paquete de la semana 1 (1 paquete)', usuario: USUARIO_E2E });
    expect(evento.detalle).toMatch(/: 25%$/);
  });

  it('la valorización usa el avance del paquete al corte, antes que el de la partida', async () => {
    const sub = (await api().get(obra('/avance')).expect(200)).body.subpartidas[0].id;
    await api().put(obra('/avance/semanas/1')).send({ lineas: [{ idSubpartida: sub, avance: 70 }] }).expect(200);

    idContrato = (await db.query(`select c.id from contrato_valorizacion c join "documentosOrigen" d on d.id = c.id_documento_origen where d.id_centro_costo = $1`, [cc])).rows[0].id;
    await api().post(`/valorizaciones/contratos/${idContrato}/visto-operaciones`).expect(200);
    await api().post(`/valorizaciones/administracion/contratos/${idContrato}/visto`).expect(200);
    const creada = (await api().post(`/valorizaciones/contratos/${idContrato}/cuotas`).send({ fecha_corte: hoy }).expect(201)).body;
    idCuota = creada.id;
    expect(creada.avance_pct).toBe(40);
    expect(await avanceUsado()).toEqual([['PAQUETE', 40]]);
    expect((await borrador()).lineas[0]).toMatchObject({ avance_obra: 40, avance_manual: false });

    // Con un corte en la semana 1 solo cuenta lo de esa semana.
    await api().patch(`/valorizaciones/cuotas/${idCuota}`).send({ fecha_corte: deDia(w1 + 2) }).expect(200);
    expect(await avanceUsado()).toEqual([['PAQUETE', 25]]);
    await api().patch(`/valorizaciones/cuotas/${idCuota}`).send({ fecha_corte: hoy }).expect(200);
  });

  it('sin avance del paquete vuelve a usar el de la partida', async () => {
    await registrar(1, [{ idPaquete: pqA, avance: null }]).expect(200);
    await registrar(2, [{ idPaquete: pqA, avance: null }]).expect(200);
    expect(await avanceUsado()).toEqual([['OBRA', 70]]);
    await registrar(1, [{ idPaquete: pqA, avance: 25 }]).expect(200);
    expect(await avanceUsado()).toEqual([['PAQUETE', 25]]);
  });

  it('una versión nueva hereda el avance y lo que se registra en ella llega a la orden anterior', async () => {
    // Con avance por partida no se crea una versión nueva (regla anterior); el avance por paquete no la impide.
    await api().post(`/presupuestos/${idPpto}/nueva-version`).expect(409);
    const sub = (await api().get(obra('/avance')).expect(200)).body.subpartidas[0].id;
    await api().put(obra('/avance/semanas/1')).send({ lineas: [{ idSubpartida: sub, avance: null }] }).expect(200);
    const version = (await api().post(`/presupuestos/${idPpto}/nueva-version`).expect(201)).body;
    idPpto2 = version.id;
    await api().post(`/presupuestos/${version.id_presupuesto}/aprobar`).expect(200);
    const copias = (await db.query(`select id, id_paquete_origen as origen from ppto_paquete where id_presupuesto = $1`, [idPpto2])).rows as Array<{ id: number; origen: number }>;
    const a2 = copias.find((c) => c.origen === pqA)!.id;

    expect(await fila(a2)).toMatchObject({ presupuesto: version.id_presupuesto, con_contrato: true, real_acumulado: 25, heredadas: [1] });
    expect(await fila(pqA)).toBeUndefined(); // la grilla es la del presupuesto aprobado

    await registrar(2, [{ idPaquete: a2, avance: 20 }]).expect(200);
    expect((await registrar(3, [{ idPaquete: a2, avance: 60 }]).expect(400)).body.message).toMatch(/sumaría 105%/); // lo heredado cuenta
    expect(await avanceUsado()).toEqual([['PAQUETE', 45]]);

    // Escribir sobre una semana heredada manda sobre lo anterior.
    await registrar(1, [{ idPaquete: a2, avance: 10 }]).expect(200);
    expect(await fila(a2)).toMatchObject({ real_acumulado: 30, heredadas: [] });
    expect(await avanceUsado()).toEqual([['PAQUETE', 30]]);
  });

  it('un paquete con avance no se elimina ni se une, y su presupuesto tampoco se borra (RN-15)', async () => {
    const b2 = (await db.query(`select id from ppto_paquete where id_presupuesto = $1 and id_paquete_origen = $2`, [idPpto2, pqB])).rows[0].id as number;
    const otro = (await db.query(`select id from ppto_paquete where id_presupuesto = $1 and id_paquete_origen = $2`, [idPpto2, pqPropio])).rows[0].id as number;
    await registrar(1, [{ idPaquete: b2, avance: 5 }]).expect(200);
    const ruta = `/presupuestos/${idPpto2}/paquetes`;
    expect((await api().delete(`${ruta}/${b2}`).expect(409)).body.codigo).toBe('PAQUETE_CON_AVANCE');
    expect((await api().post(`${ruta}/${b2}/unir`).send({ id_paquete_destino: otro }).expect(409)).body.codigo).toBe('PAQUETE_CON_AVANCE');
    expect((await api().post(`${ruta}/${otro}/unir`).send({ id_paquete_destino: b2 }).expect(409)).body.codigo).toBe('PAQUETE_CON_AVANCE');
    expect((await api().delete(`/presupuestos/${idPpto2}`).expect(409)).body.codigo).toBe('PAQUETE_CON_AVANCE');
    expect((await db.query(`select count(*)::int as n from "ppto_DetalleFases" where "IdPresupuesto" = (select "IdPresupuesto" from "ppto_Principal" where id = $1)`, [idPpto2])).rows[0].n).toBe(1);

    await registrar(1, [{ idPaquete: b2, avance: null }]).expect(200);
    await api().delete(`${ruta}/${b2}`).expect(200);
  });
});
