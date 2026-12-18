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
 * Plan 20 · F2 contra la BD de DATABASE_URL: el residente escribe el avance acumulado por actividad, el de la obra y el de cada paquete
 * salen de ahí y la valorización del contratista lo usa (origen `ACTIVIDAD`). Crea sus datos (`E2E-AA-*`) y los elimina al final.
 */
describe('Avance por actividades de Operaciones (e2e)', () => {
  let app: INestApplication<App>;
  let db: pg.Client;
  const modoAnterior = process.env['PERMISOS_MODO'];

  const hoy = hoyLima();
  /** La obra empezó hace dos semanas: hoy cae en la semana 3. */
  const w1 = lunesDe(aDia(hoy)) - 14;
  const inicio = deDia(w1);
  const fin = deDia(w1 + 33);
  const CODIGO = 'E2E-AA-P1';

  let cc = 0;
  let provA = 0;
  let cliente = 0;
  let trabajador = 0;
  let productos: number[] = [];
  let idPpto = 0;
  let pqCivil = 0;
  let pqElec = 0;
  let idCuota = 0;
  const act: Record<string, number> = {};

  const api = () => apiConSesion(app);
  const obra = (resto: string) => `/operaciones/obra/${cc}${resto}`;
  const grilla = async () => (await api().get(obra('/actividades')).expect(200)).body;
  const fila = async (codigo: string) => (await grilla()).actividades.find((a: { codigo: string }) => a.codigo === codigo);
  const paquete = async (id: number) => (await grilla()).paquetes.find((p: { id: number }) => p.id === id);
  const registrar = (semana: number, lineas: Array<Record<string, unknown>>) => api().put(obra(`/actividades/semanas/${semana}`)).send({ lineas });
  const linea = (codigo: string, avance: number | null, extra: Record<string, unknown> = {}) => ({ idActividad: act[codigo], avance, ...extra });
  const borrador = async () => (await api().get(`/valorizaciones/cuotas/${idCuota}`).expect(200)).body;
  const lector = () => {
    const auth = `Bearer ${app.get(JwtService, { strict: false }).sign({ sub: 'E2E-AA', usuario: 'e2e-aa', rol: 'E2E-AA-ROL' })}`;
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
    for (const tipo of ['SERVICIO', 'SERVICIO']) {
      productos.push(
        (
          await db.query(`insert into producto (codigo, descripcion, id_categoria, id_unidad_medida, tipo_producto) values ($1, $2, $3, $4, $5) returning id`, [
            `ZZ-AA-${Math.random().toString(36).slice(2, 8)}`,
            `${tipo} DE PRUEBA AVANCE POR ACTIVIDADES`,
            categoria,
            unidad,
            tipo,
          ])
        ).rows[0].id as number,
      );
    }
    const anexo = async (tipo: string, nombre: string) =>
      (await db.query(`insert into anexos ("tipoAnexo", "Anexo", estado) values ($1, $2, true) returning id`, [tipo, nombre])).rows[0].id as number;
    provA = await anexo('Proveedor', 'E2E-AA Proveedor A');
    cliente = await anexo('Cliente', 'E2E-AA Cliente');
    trabajador = await anexo('Trabajador', 'E2E-AA Trabajador');
    await db.query(`insert into trabajador (id_anexo) values ($1)`, [trabajador]);
    await db.query(`update usuarios set id_trabajador = $1 where "IdUsuario" = $2`, [trabajador, USUARIO_E2E]);

    const rol = (await db.query(`insert into rol (nombre, descripcion, es_sistema) values ('E2E-AA-ROL', 'rol de prueba e2e', false) returning id`)).rows[0].id as number;
    await db.query(
      `insert into rol_permiso (rol_id, modulo_id, ver, crear, editar, eliminar, aprobar, anular) select $1, id, true, false, false, false, false, false from modulo where clave = 'obra'`,
      [rol],
    );
    await db.query(`insert into usuarios ("IdUsuario", "Nombres", "Usuario", "Clave", "Rol", activo, id_area) values ('E2E-AA', 'Usuario e2e actividades', 'e2e-aa', null, 'E2E-AA-ROL', true, null)`);

    for (const r of (await db.query(`select id, codigo from actividad_operacion`)).rows) act[r.codigo as string] = r.id as number;

    cc = (
      await db.query(`insert into "CentroCostos" (centro_costo, estado, fecha_inicio, fecha_fin_prog, periodo, id_anexo) values ('E2E-AA-OBRA', 'ABIERTO', $1, $2, 2026, $3) returning id`, [inicio, fin, cliente])
    ).rows[0].id;
    await db.query(`insert into "ppto_Fases" ("IdpptoFase", "FaseProyecto") values ('E2E-AA-F1', 'E2E AA FASE 1')`);
    await db.query(`insert into "ppto_FasesCategorias" ("IdpptoFaseCategoria", "IdpptoFase", "Descripcion") values ('E2E-AA-C1', 'E2E-AA-F1', 'E2E AA SUBFASE 1')`);

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();

    idPpto = (await api().post('/presupuestos').send({ IdPresupuesto: CODIGO, id_centro_costo: cc, TipoPpto: 'Principal', Proyecto: 'E2E AA', Estado: 'PENDIENTE' }).expect(201)).body.id;
    const lineas: Array<[number, number, number]> = [[productos[0], 1, 1000], [productos[1], 1, 500]];
    const costo = lineas.reduce((a, [, q, p]) => a + q * p, 0);
    await db.query(`insert into "ppto_DetalleFases" ("IdPresupuestoDetalle", "IdPresupuesto", id_centro_costo, "IdpptoFase", "CostoDirecto") values ('E2E-AA-DF', $1, $2, 'E2E-AA-F1', $3)`, [CODIGO, cc, costo]);
    const sub = (
      await db.query(
        `insert into "ppto_DetalleFasesCate" ("IdPresupuestoDetalleCategoria", "IdPresupuesto", "IdPresupuestoDetalle", id_centro_costo, "IdpptoFase", "IdpptoFaseCategoria", "CostoDirecto")
         values ('E2E-AA-DC', $1, 'E2E-AA-DF', $2, 'E2E-AA-F1', 'E2E-AA-C1', $3) returning id`,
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
    const nuevo = async (nombre: string, ids: number[], codigoCategoria: string) => {
      const id = (await api().post(`/presupuestos/${idPpto}/paquetes`).send({ nombre, ids_item: ids }).expect(201)).body.id_paquete as number;
      const idCategoria = (await db.query(`select id from categoria where codigo = $1`, [codigoCategoria])).rows[0].id as number;
      await api().patch(`/presupuestos/${idPpto}/paquetes/${id}`).send({ id_categoria: idCategoria }).expect(200);
      return id;
    };
    pqCivil = await nuevo('E2E AA CIVIL', [items[0]], 'CONS');
    pqElec = await nuevo('E2E AA ELECTRICO', [items[1]], 'ELEC');
  });

  afterAll(async () => {
    if (db) {
      const ccs = `(select id from "CentroCostos" where centro_costo like 'E2E-AA-%')`;
      const ordenes = `(select id from "documentosOrigen" where id_centro_costo in ${ccs})`;
      const contratos = `(select id from contrato_valorizacion where id_documento_origen in ${ordenes})`;
      await db.query(`delete from obra_actividad_semana where id_obra_actividad in (select id from obra_actividad where id_centro_costo in ${ccs})`);
      await db.query(`delete from obra_actividad where id_centro_costo in ${ccs}`);
      await db.query(`delete from obra_paquete_actividad where id_centro_costo in ${ccs}`);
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
      await db.query(`delete from "ppto_Fases" where "IdpptoFase" like 'E2E-AA-%'`);
      await db.query(`delete from "ppto_FasesCategorias" where "IdpptoFaseCategoria" like 'E2E-AA-%'`);
      await db.query(`delete from "CentroCostos" where centro_costo like 'E2E-AA-%'`);
      await db.query(`delete from actividad_equivalencia where id_actividad in (select id from actividad_operacion where codigo like 'E2E_AA_%')`);
      await db.query(`delete from actividad_operacion where codigo like 'E2E_AA_%'`);
      await db.query(`delete from usuarios where "IdUsuario" = 'E2E-AA'`);
      await db.query(`delete from rol where nombre = 'E2E-AA-ROL'`);
      await borrarUsuarioE2E(db);
      await db.query(`delete from trabajador where id_anexo in (select id from anexos where "Anexo" like 'E2E-AA %')`);
      await db.query(`delete from anexos where "Anexo" like 'E2E-AA %'`);
      await db.query(`delete from producto where id = any($1)`, [productos]);
      await db.end();
    }
    await app?.close();
    if (modoAnterior === undefined) delete process.env['PERMISOS_MODO'];
    else process.env['PERMISOS_MODO'] = modoAnterior;
  });

  it('el catálogo trae las 19 actividades y la equivalencia de cada categoría; las que faltan caen en «Otros»', async () => {
    const lista = (await api().get('/proyectos/catalogos/actividades').expect(200)).body as Array<{ codigo: string; de_cuadro: boolean; categorias: number[] }>;
    expect(lista.length).toBeGreaterThanOrEqual(19);
    expect(lista.filter((a) => a.de_cuadro)).toHaveLength(13);
    const eq = (await api().get('/proyectos/catalogos/actividades/equivalencias').expect(200)).body as Array<{ codigo: string; id_actividad: number; definida: boolean }>;
    expect(eq.find((e) => e.codigo === 'CONS')).toMatchObject({ id_actividad: act['OBRA_CIVIL'], definida: true });
    expect(eq.find((e) => e.codigo === 'ELEC')).toMatchObject({ id_actividad: act['INST_ELECTRICAS'], definida: true });
    expect(eq.find((e) => e.codigo === 'EDMT')).toMatchObject({ id_actividad: act['OTROS'], definida: true });
  });

  it('se crea, se asigna y se elimina una actividad propia; «Otros» no se toca', async () => {
    const creada = (await api().post('/proyectos/catalogos/actividades').send({ codigo: 'E2E_AA_PRUEBA', nombre: 'E2E prueba' }).expect(201)).body;
    await api().post('/proyectos/catalogos/actividades').send({ codigo: 'E2E_AA_PRUEBA', nombre: 'repetida' }).expect(409);
    const cat = (await db.query(`select id from categoria where codigo = 'MUNIG'`)).rows[0].id as number;
    await api().put(`/proyectos/catalogos/actividades/equivalencias/${cat}`).send({ id_actividad: creada.id }).expect(200);
    await api().put(`/proyectos/catalogos/actividades/equivalencias/${cat}`).send({ id_actividad: act['OTROS'] }).expect(200); // vuelve a lo de antes
    await api().patch(`/proyectos/catalogos/actividades/${act['OTROS']}`).send({ activo: false }).expect(409);
    await api().delete(`/proyectos/catalogos/actividades/${act['OTROS']}`).expect(409);
    await api().delete(`/proyectos/catalogos/actividades/${creada.id}`).expect(200);
  });

  it('antes de configurar, la obra no tiene actividades y cada paquete ya sabe cuáles le tocan (RN-79)', async () => {
    const g = await grilla();
    expect(g.modo_avance).toBe('PARTIDAS');
    expect(g.actividades).toEqual([]);
    const civil = await paquete(pqCivil);
    expect(civil.ids_actividad.sort()).toEqual([act['OBRA_CIVIL'], act['OBRAS_PRELIMINARES'], act['DEMOLICION']].sort());
    expect(civil.propias).toBe(false);
    expect((await paquete(pqElec)).ids_actividad.sort()).toEqual([act['INST_ELECTRICAS'], act['FIBRA_OPTICA']].sort());
  });

  it('configurar por actividades arma las 13 del cuadro y las de sus paquetes (RN-70)', async () => {
    const g = (await api().put(obra('/actividades/configuracion')).send({ modoAvance: 'ACTIVIDADES' }).expect(200)).body;
    expect(g.modo_avance).toBe('ACTIVIDADES');
    expect(g.actividades).toHaveLength(13);
    expect(g.actividades.every((a: { peso: number }) => a.peso === 1)).toBe(true);
    expect(g.disponibles.map((d: { codigo: string }) => d.codigo)).toEqual(expect.arrayContaining(['OTROS', 'TRANSPORTE']));
    expect((await fila('OBRA_CIVIL')).paquetes.map((p: { id: number }) => p.id)).toEqual([pqCivil]);
  });

  it('solo una obra en ejecución registra avance', async () => {
    await registrar(1, [linea('OBRA_CIVIL', 10)]).expect(409);
    await api().patch(obra('/generales')).send({ id_distrito: '150101', id_jefe_proyecto: trabajador }).expect(200);
    await api().post(obra('/estado')).send({ estado: 'EN_EJECUCION' }).expect(201);
    const sinSellados = (await grilla()).disponibles.find((d: { codigo: string }) => d.codigo === 'TRANSPORTE');
    expect((await registrar(1, [{ idActividad: sinSellados.id, avance: 10 }]).expect(400)).body.message).toMatch(/no pertenece a esta obra/);
  });

  it('rechaza valores fuera de rango, actividades repetidas y semanas futuras', async () => {
    await registrar(1, [linea('OBRA_CIVIL', 101)]).expect(400);
    await registrar(1, [linea('OBRA_CIVIL', -1)]).expect(400);
    await registrar(1, [linea('OBRA_CIVIL', 10), linea('OBRA_CIVIL', 20)]).expect(400);
    expect((await registrar(4, [linea('OBRA_CIVIL', 10)]).expect(400)).body.message).toMatch(/aún no llega/);
    await registrar(17, [linea('OBRA_CIVIL', 10)]).expect(400);
  });

  it('quien solo ve la obra lee las actividades pero no registra', async () => {
    await lector().get(obra('/actividades')).expect(200);
    await lector().put(obra('/actividades/semanas/1')).send({ lineas: [linea('OBRA_CIVIL', 10)] }).expect(403);
  });

  it('registra el acumulado por semana, el avance de la obra y el de cada paquete son promedios', async () => {
    await registrar(1, [linea('OBRA_CIVIL', 50, { actividadesARealizar: 'VACIADO DE LOSA' }), linea('OBRAS_PRELIMINARES', 100), linea('DEMOLICION', 100)]).expect(200);
    await registrar(2, [linea('OBRA_CIVIL', 70)]).expect(200);
    const civil = await fila('OBRA_CIVIL');
    expect(civil.avance.slice(0, 3)).toEqual([50, 70, null]);
    expect(civil.actividades_a_realizar[0]).toBe('VACIADO DE LOSA');
    expect(civil.real_acumulado).toBe(70);
    const g = await grilla();
    expect(g.avance_obra).toBeCloseTo(20.77, 2); // (70 + 100 + 100) / 13
    expect((await paquete(pqCivil)).avance).toBeCloseTo(90, 2); // (70 + 100 + 100) / 3
    expect((await paquete(pqElec)).avance).toBeNull();
    const evento = (await db.query(`select titulo, usuario from obra_evento where id_centro_costo = $1 and tipo::text = 'AVANCE' and titulo like 'Avance por actividades de la semana%' order by id limit 1`, [cc])).rows[0];
    expect(evento).toMatchObject({ titulo: 'Avance por actividades de la semana 1 (3 actividades)', usuario: USUARIO_E2E });
  });

  it('el acumulado no puede bajar sin motivo (AVANCE_DISMINUYE)', async () => {
    const r = await registrar(3, [linea('OBRA_CIVIL', 60)]).expect(409);
    expect(r.body.codigo).toBe('AVANCE_DISMINUYE');
    await registrar(3, [linea('OBRA_CIVIL', 60, { motivoCorreccion: 'Se midió de nuevo con el supervisor' })]).expect(200);
    expect((await fila('OBRA_CIVIL')).real_acumulado).toBe(60);
    await registrar(3, [linea('OBRA_CIVIL', 70)]).expect(200);
  });

  it('el motor calcula el avance oficial de la obra con sus actividades (T-D1)', async () => {
    const control = (await api().get(obra('/control')).expect(200)).body;
    expect(control.configurada).toBe(true);
    expect(control.resultado.real).toBeGreaterThanOrEqual(20);
    expect(control.resultado.real).toBeLessThan(21);
  });

  it('la valorización del contratista del paquete usa el avance de las actividades (origen ACTIVIDAD)', async () => {
    await adjudicarPaquete(api(), idPpto, pqCivil, provA, '900');
    const idContrato = (await db.query(`select c.id from contrato_valorizacion c join "documentosOrigen" d on d.id = c.id_documento_origen where d.id_centro_costo = $1`, [cc])).rows[0].id;
    await api().post(`/valorizaciones/contratos/${idContrato}/visto-operaciones`).expect(200);
    await api().post(`/valorizaciones/administracion/contratos/${idContrato}/visto`).expect(200);
    const creada = (await api().post(`/valorizaciones/contratos/${idContrato}/cuotas`).send({ fecha_corte: hoy }).expect(201)).body;
    idCuota = creada.id;
    expect(creada.avance_pct).toBe(90);
    const l = (await borrador()).lineas[0];
    expect(l).toMatchObject({ origen_avance: 'ACTIVIDAD', avance_acumulado: 90, actividad_compartida: false });
    expect(l.actividades.map((a: { codigo: string }) => a.codigo).sort()).toEqual(['DEMOLICION', 'OBRAS_PRELIMINARES', 'OBRA_CIVIL']);

    // Con un corte en la semana 1: (50 + 100 + 100) / 3
    await api().patch(`/valorizaciones/cuotas/${idCuota}`).send({ fecha_corte: deDia(w1 + 2) }).expect(200);
    expect((await borrador()).lineas[0].avance_acumulado).toBeCloseTo(83.33, 1);
    await api().patch(`/valorizaciones/cuotas/${idCuota}`).send({ fecha_corte: hoy }).expect(200);
  });

  it('lo escrito en el paquete manda sobre las actividades; sin ello vuelven las actividades', async () => {
    await api().put(obra('/avance-paquetes/semanas/1')).send({ lineas: [{ idPaquete: pqCivil, avance: 12 }] }).expect(200);
    expect((await borrador()).lineas[0]).toMatchObject({ origen_avance: 'PAQUETE', avance_acumulado: 12 });
    await api().put(obra('/avance-paquetes/semanas/1')).send({ lineas: [{ idPaquete: pqCivil, avance: null }] }).expect(200);
    expect((await borrador()).lineas[0].origen_avance).toBe('ACTIVIDAD');
  });

  it('una actividad compartida con otro paquete avisa en la valorización (RN-30)', async () => {
    await api().put(obra(`/actividades/paquetes/${pqElec}`)).send({ idsActividad: [act['OBRA_CIVIL']] }).expect(200);
    expect(await paquete(pqElec)).toMatchObject({ propias: true, ids_actividad: [act['OBRA_CIVIL']] });
    const b = await borrador();
    expect(b.lineas[0].actividad_compartida).toBe(true);
    expect(b.alertas.join(' ')).toMatch(/comparten varios paquetes/);
    await api().put(obra(`/actividades/paquetes/${pqElec}`)).send({ idsActividad: [] }).expect(200);
    expect((await paquete(pqElec)).propias).toBe(false);
  });

  it('una actividad con avance no se quita de la obra; sin avance, sí', async () => {
    const actuales = (await grilla()).actividades.map((a: { id_actividad: number; peso: number }) => ({ idActividad: a.id_actividad, peso: a.peso }));
    const sinCivil = actuales.filter((a: { idActividad: number }) => a.idActividad !== act['OBRA_CIVIL']);
    expect((await api().put(obra('/actividades/configuracion')).send({ modoAvance: 'ACTIVIDADES', actividades: sinCivil }).expect(409)).body.codigo).toBe('ACTIVIDAD_CON_AVANCE');
    const sinSellados = actuales.filter((a: { idActividad: number }) => a.idActividad !== act['SELLADOS']);
    const g = (await api().put(obra('/actividades/configuracion')).send({ modoAvance: 'ACTIVIDADES', actividades: sinSellados }).expect(200)).body;
    expect(g.actividades).toHaveLength(12);
    expect(g.avance_obra).toBeCloseTo(22.5, 1); // (70 + 100 + 100) / 12
  });

  it('con un peso mayor la actividad pesa más en el promedio', async () => {
    const actuales = (await grilla()).actividades.map((a: { id_actividad: number; peso: number }) => ({ idActividad: a.id_actividad, peso: a.id_actividad === act['OBRA_CIVIL'] ? 2 : 1 }));
    const g = (await api().put(obra('/actividades/configuracion')).send({ modoAvance: 'ACTIVIDADES', actividades: actuales }).expect(200)).body;
    expect(g.avance_obra).toBeCloseTo((140 + 200) / 13, 1);
  });

  it('el Look ahead lista la obra con sus plazos, el avance y las actividades de la semana (T-25)', async () => {
    const l = (await api().get(`/operaciones/look-ahead?semana=${deDia(w1)}`).expect(200)).body;
    expect(l.lunes).toBe(deDia(w1));
    expect(l.lunes_siguiente).toBe(deDia(w1 + 7));
    expect(l.dias).toHaveLength(6);
    const o = l.obras.find((x: { id_centro_costo: number }) => x.id_centro_costo === cc);
    expect(o).toBeDefined();
    expect(o).toMatchObject({ modo_avance: 'ACTIVIDADES', inicio, fin, plazo_cliente: 34, entrega_real: null });
    expect(['AL_DIA', 'MEDIO', 'ATRASADO']).toContain(o.desempeno);
    expect(o.proyectado).toBeGreaterThanOrEqual(o.programado);
    expect(l.al_dia + l.medio + l.atrasado).toBe(l.obras.length);
    // Se ve como quedó la semana 1: el domingo de esa semana.
    const civil = o.actividades.find((a: { nombre: string }) => a.nombre === 'Obra civil');
    expect(civil).toMatchObject({ real: 50, actividades_a_realizar: 'VACIADO DE LOSA' });
    expect(civil.dias).toEqual([true, true, true, true, true, true]);
    expect(o.actividades).toHaveLength(12);

    // Con la semana en curso, lo real es lo último informado y no hay texto.
    const actual = (await api().get('/operaciones/look-ahead').expect(200)).body;
    const hoyObra = actual.obras.find((x: { id_centro_costo: number }) => x.id_centro_costo === cc);
    expect(hoyObra.actividades.find((a: { nombre: string }) => a.nombre === 'Obra civil')).toMatchObject({ real: 70, actividades_a_realizar: null });
    await api().get('/operaciones/look-ahead?semana=ayer').expect(400);
  });

  it('el Look ahead lo ve quien tiene Operaciones, no quien solo ve la obra', async () => {
    await lector().get('/operaciones/look-ahead').expect(403);
  });

  it('volver a partidas deja el avance por actividades guardado', async () => {
    const g = (await api().put(obra('/actividades/configuracion')).send({ modoAvance: 'PARTIDAS' }).expect(200)).body;
    expect(g.modo_avance).toBe('PARTIDAS');
    expect(g.actividades.length).toBeGreaterThan(0);
    expect((await fila('OBRA_CIVIL')).real_acumulado).toBe(70);
  });
});
