import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import 'dotenv/config';
import pg from 'pg';
import request from 'supertest';
import { App } from 'supertest/types';
import { aDia, deDia, lunesDe } from '../src/features/operaciones-obra/shared/control-avance/calendario.js';
import { hoyLima } from '../src/features/operaciones-obra/shared/obra-shared.js';
import { apiConSesion, borrarUsuarioE2E, crearUsuarioE2E } from './helpers/sesion.js';
import { AppModule } from './../src/app.module.js';

/**
 * Plan 13 contra la BD de DATABASE_URL: paquetes de procura sobre un presupuesto aprobado (generar, resumen, hojas, bandeja, armar,
 * proteger lo cotizado, permisos y copia en una nueva versión). Crea sus datos (`E2E-PQ-*`) y los elimina al final.
 */
describe('Procura: paquetes del presupuesto aprobado (e2e)', () => {
  let app: INestApplication<App>;
  let db: pg.Client;

  const hoy = hoyLima();
  const w1 = lunesDe(aDia(hoy)) - 14;
  const inicio = deDia(w1);
  const fin = deDia(w1 + 33);
  const CODIGO = 'E2E-PQ-P1';

  let unidad = 0;
  let catA = 0;
  let catB = 0;
  let bien = 0;
  let servicio = 0;
  let proveedor = 0;
  let area = 0;
  let cc = 0;
  let idPpto = 0;
  /** Ítems: [0] bien cat. A (50), [1] servicio cat. B (30), [2] servicio cat. B en la otra fase (100). */
  let items: number[] = [];
  let subs: number[] = [];

  const api = () => apiConSesion(app);
  /** Usuario con solo «ver» en procura (lo que siembra la migración a quien ve Presupuestos). */
  const soloVer = () => {
    const auth = `Bearer ${app.get(JwtService, { strict: false }).sign({ sub: 'E2E-PQ', usuario: 'e2e-pq', rol: 'E2E-PQ-ROL' })}`;
    const server = app.getHttpServer();
    return {
      get: (url: string) => request(server).get(url).set('Authorization', auth),
      post: (url: string) => request(server).post(url).set('Authorization', auth),
    };
  };

  const ruta = (resto = '') => `/presupuestos/${idPpto}/paquetes${resto}`;
  const resumen = async () => (await api().get(ruta()).expect(200)).body;
  const paqueteDe = async (idItem: number) => (await db.query(`select id_paquete from "ppto_DetalleItems" where id = $1`, [idItem])).rows[0].id_paquete as number | null;
  const porCategoria = (r: { paquetes: Array<{ id: number; id_categoria: number }> }, categoria: number) => r.paquetes.find((p) => p.id_categoria === categoria)!;

  /** Cotización de un paquete (por SQL: la API de cotización por paquete llega en la fase 4). */
  const cotizar = async (idPaquete: number, lineas: Array<[number, number]>) => {
    const id = (
      await db.query(
        `insert into ppto_cotizacion (numero, id_presupuesto, id_paquete, id_proveedor, fecha, moneda_id, forma_pago, total_global, prorrateada)
         values ($1, $2, $3, $4, current_date, 'PEN', 'CONTADO', $5, true) returning id`,
        // Cada línea vale 1 por unidad: el total es la suma de las cantidades, como en un prorrateo real.
        [`E2E-PQ-${Math.random().toString(36).slice(2, 8)}`, idPpto, idPaquete, proveedor, lineas.reduce((s, [, cantidad]) => s + cantidad, 0)],
      )
    ).rows[0].id as number;
    for (const [item, cantidad] of lineas) {
      await db.query(`insert into ppto_cotizacion_detalle (id_cotizacion, id_ppto_item, cantidad, precio_unitario) values ($1, $2, $3, 1)`, [id, item, cantidad]);
    }
    return id;
  };

  beforeAll(async () => {
    db = new pg.Client({ connectionString: process.env['DATABASE_URL'] });
    await db.connect();
    await crearUsuarioE2E(db);

    unidad = (await db.query(`select id from unidad_medida order by id limit 1`)).rows[0].id;
    [catA, catB] = (await db.query(`select id from categoria order by id limit 2`)).rows.map((r) => r.id as number);
    const producto = async (tipo: string, categoria: number) =>
      (
        await db.query(`insert into producto (codigo, descripcion, id_categoria, id_unidad_medida, tipo_producto) values ($1, $2, $3, $4, $5) returning id`, [
          `ZZ-PQ-${Math.random().toString(36).slice(2, 8)}`,
          `${tipo} DE PRUEBA PROCURA`,
          categoria,
          unidad,
          tipo,
        ])
      ).rows[0].id as number;
    bien = await producto('PRODUCTO', catA);
    servicio = await producto('SERVICIO', catB);
    const anexo = async (tipo: string, nombre: string) =>
      (await db.query(`insert into anexos ("tipoAnexo", "Anexo", estado) values ($1, $2, true) returning id`, [tipo, nombre])).rows[0].id as number;
    proveedor = await anexo('Proveedor', 'E2E-PQ Proveedor');
    const cliente = await anexo('Cliente', 'E2E-PQ Cliente');
    area = (await db.query(`insert into area (codigo, nombre, estado) values ('E2E-PQ', 'E2E PQ OFICINA TECNICA', true) returning id`)).rows[0].id;
    const rol = (await db.query(`insert into rol (nombre, descripcion, es_sistema) values ('E2E-PQ-ROL', 'rol de prueba e2e', false) returning id`)).rows[0].id as number;
    await db.query(
      `insert into rol_permiso (rol_id, modulo_id, ver, crear, editar, eliminar, aprobar, anular)
       select $1, id, true, false, false, false, false, false from modulo where clave = 'procura'`,
      [rol],
    );
    await db.query(
      `insert into usuarios ("IdUsuario", "Nombres", "Usuario", "Clave", "Rol", activo, id_area) values ('E2E-PQ', 'Usuario e2e procura', 'e2e-pq', null, 'E2E-PQ-ROL', true, null)`,
    );

    cc = (
      await db.query(`insert into "CentroCostos" (centro_costo, estado, fecha_inicio, fecha_fin_prog, periodo, id_anexo) values ('E2E-PQ-OBRA', 'ABIERTO', $1, $2, 2026, $3) returning id`, [inicio, fin, cliente])
    ).rows[0].id;
    await db.query(`insert into "ppto_Fases" ("IdpptoFase", "FaseProyecto") values ('E2E-PQ-F1', 'E2E PQ FASE 1'), ('E2E-PQ-F2', 'E2E PQ FASE 2')`);
    await db.query(
      `insert into "ppto_FasesCategorias" ("IdpptoFaseCategoria", "IdpptoFase", "Descripcion") values ('E2E-PQ-C1', 'E2E-PQ-F1', 'E2E PQ SUBFASE 1'), ('E2E-PQ-C2', 'E2E-PQ-F2', 'E2E PQ SUBFASE 2')`,
    );

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();

    idPpto = (await api().post('/presupuestos').send({ IdPresupuesto: CODIGO, id_centro_costo: cc, TipoPpto: 'Principal', Proyecto: 'E2E PQ', Estado: 'PENDIENTE' }).expect(201)).body.id;
    const specs: Array<{ fase: string; sub: string; items: Array<[number, number, number]> }> = [
      { fase: 'E2E-PQ-F1', sub: 'E2E-PQ-C1', items: [[bien, 10, 5], [servicio, 2, 15]] },
      { fase: 'E2E-PQ-F2', sub: 'E2E-PQ-C2', items: [[servicio, 1, 100]] },
    ];
    for (const [k, s] of specs.entries()) {
      const costo = s.items.reduce((a, [, q, p]) => a + q * p, 0);
      const detalle = `E2E-PQ-DF${k}`;
      await db.query(`insert into "ppto_DetalleFases" ("IdPresupuestoDetalle", "IdPresupuesto", id_centro_costo, "IdpptoFase", "CostoDirecto") values ($1, $2, $3, $4, $5)`, [detalle, CODIGO, cc, s.fase, costo]);
      const sub = (
        await db.query(
          `insert into "ppto_DetalleFasesCate" ("IdPresupuestoDetalleCategoria", "IdPresupuesto", "IdPresupuestoDetalle", id_centro_costo, "IdpptoFase", "IdpptoFaseCategoria", "CostoDirecto")
           values ($1, $2, $3, $4, $5, $6, $7) returning id`,
          [`E2E-PQ-DC${k}`, CODIGO, detalle, cc, s.fase, s.sub, costo],
        )
      ).rows[0].id as number;
      subs.push(sub);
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
  });

  afterAll(async () => {
    if (db) {
      const ccs = `(select id from "CentroCostos" where centro_costo like 'E2E-PQ-%')`;
      await db.query(`delete from "ppto_Principal_Historial" where "IdPresupuesto" in (select "IdPresupuesto" from "ppto_Principal" where id_centro_costo in ${ccs})`);
      await db.query(`update "ppto_Principal" set id_version_de = null where id_centro_costo in ${ccs}`);
      await db.query(`delete from "ppto_Principal" where id_centro_costo in ${ccs}`);
      await db.query(`delete from "ppto_Fases" where "IdpptoFase" like 'E2E-PQ-%'`);
      await db.query(`delete from "ppto_FasesCategorias" where "IdpptoFaseCategoria" like 'E2E-PQ-%'`);
      await db.query(`delete from "CentroCostos" where centro_costo like 'E2E-PQ-%'`);
      await db.query(`delete from usuarios where "IdUsuario" = 'E2E-PQ'`);
      await db.query(`delete from rol where nombre = 'E2E-PQ-ROL'`);
      await db.query(`delete from area where codigo = 'E2E-PQ'`);
      await borrarUsuarioE2E(db);
      await db.query(`delete from anexos where "Anexo" like 'E2E-PQ %'`);
      await db.query(`delete from producto where id = any($1)`, [[bien, servicio].filter(Boolean)]);
      await db.end();
    }
    await app?.close();
  });

  describe('antes de aprobar: solo lectura', () => {
    it('el resumen muestra todo «Sin paquete» y no se puede escribir (409 PRESUPUESTO_NO_APROBADO)', async () => {
      const r = await resumen();
      expect(r).toMatchObject({ editable: false, paquetes: [], sin_paquete: { items: 3, meta_sin_igv: 180 } });
      for (const peticion of [() => api().post(ruta('/generar')), () => api().post(ruta()).send({ nombre: 'X' })]) {
        const res = await peticion().expect(409);
        expect(res.body.codigo).toBe('PRESUPUESTO_NO_APROBADO');
      }
    });
  });

  describe('al aprobar', () => {
    it('genera un paquete por categoría, con ítems de las dos fases, y cuadra con el Meta', async () => {
      const ok = (await api().post(`/presupuestos/${CODIGO}/aprobar`).expect(200)).body;
      expect(ok.paquetes_generados).toBe(2);

      const r = await resumen();
      expect(r).toMatchObject({
        editable: true,
        sin_paquete: { items: 0, meta_sin_igv: 0 },
        totales: { items: 3, meta_sin_igv: 180, meta_con_igv: 212.4, adjudicado: 180, diferencia: 0 },
        conciliacion: { meta_presupuesto: 180, en_paquetes: 180, sin_paquete: 0, sin_items: 0 },
      });
      expect(porCategoria(r, catA)).toMatchObject({ items: 1, meta_sin_igv: 50, estado: 'SIN_COTIZAR', modalidad: 'COTIZA' });
      expect(porCategoria(r, catB)).toMatchObject({ items: 2, meta_sin_igv: 130, meta_con_igv: 153.4 });
      expect(await paqueteDe(items[1])).toBe(await paqueteDe(items[2])); // un paquete cruza fases
    });

    it('generar de nuevo no cambia nada', async () => {
      const res = (await api().post(ruta('/generar')).expect(200)).body;
      expect(res).toMatchObject({ creados: 0, items_asignados: 0 });
      expect(res.paquetes).toHaveLength(2);
    });
  });

  describe('lecturas', () => {
    it('las hojas traen el detalle de los ítems de cada paquete', async () => {
      const h = (await api().get(ruta('/hojas')).expect(200)).body;
      expect(h).toMatchObject({ id_presupuesto: CODIGO, centro_costo: 'E2E-PQ-OBRA', sin_paquete: [] });
      const detalle = h.paquetes.flatMap((p: { detalle: Array<{ id: number }> }) => p.detalle.map((d) => d.id));
      expect(detalle.sort()).toEqual([...items].sort());
      expect(h.paquetes[0].detalle[0]).toMatchObject({ fase: 'E2E PQ FASE 1', subfase: 'E2E PQ SUBFASE 1' });
    });

    it('los ítems se filtran por paquete, subfase y texto', async () => {
      const r = await resumen();
      const ids = async (query: string) => (await api().get(ruta(`/items${query}`)).expect(200)).body.map((i: { id: number }) => i.id);
      expect(await ids('')).toHaveLength(3);
      expect(await ids(`?id_paquete=${porCategoria(r, catA).id}`)).toEqual([items[0]]);
      expect(await ids(`?id_subfase=${subs[1]}`)).toEqual([items[2]]);
      expect(await ids('?q=subfase 2')).toEqual([items[2]]);
      expect(await ids('?id_paquete=0')).toEqual([]);
      expect((await api().get(ruta('/items')).expect(200)).body[0]).toMatchObject({ total_meta: expect.any(Number), adjudicado: null });
    });

    it('la bandeja muestra el presupuesto y filtra por estado', async () => {
      const bandeja = async (query = '') => (await api().get(`/procura${query}`).expect(200)).body.find((p: { id: number }) => p.id === idPpto);
      expect(await bandeja()).toMatchObject({ paquetes: 2, meta_sin_igv: 180, por_estado: { SIN_COTIZAR: 2 }, items_sin_paquete: 0 });
      expect(await bandeja('?estado=SIN_COTIZAR')).toBeDefined();
      expect(await bandeja('?estado=POR_CONFIRMAR')).toBeUndefined();
      await api().get('/procura?estado=OTRO').expect(400);
      expect(await bandeja()).toMatchObject({ estado_ppto: 'APROBADO', abierto: true, adjudicado: 180 });
      expect(await bandeja('?estado_ppto=APROBADO')).toBeDefined();
      expect(await bandeja('?estado_ppto=EN_DESARROLLO')).toBeUndefined();
      await api().get('/procura?estado_ppto=ANULADO').expect(400);
    });

    it('la bandeja lista también el presupuesto sin aprobar, con su Meta y sin avance (plan 14)', async () => {
      const bandeja = async (query = '') => (await api().get(`/procura${query}`).expect(200)).body.find((p: { id: number }) => p.id === idPpto);
      await db.query(`update "ppto_Principal" set estado_ppto = 'EN_REVISION' where id = $1`, [idPpto]);
      try {
        expect(await bandeja()).toMatchObject({ estado_ppto: 'EN_REVISION', abierto: false, adjudicado: null, paquetes: 0, por_estado: {}, meta_sin_igv: 180 });
        expect(await bandeja('?estado_ppto=APROBADO')).toBeUndefined();
        expect(await bandeja('?estado=SIN_COTIZAR')).toBeUndefined();

        await db.query(`update "ppto_Principal" set estado_ppto = 'ANULADO' where id = $1`, [idPpto]);
        expect(await bandeja()).toBeUndefined();
      } finally {
        await db.query(`update "ppto_Principal" set estado_ppto = 'APROBADO' where id = $1`, [idPpto]);
      }
    });

    it('con solo «ver» se lee pero no se escribe (403)', async () => {
      await soloVer().get(ruta()).expect(200);
      await soloVer().get('/procura').expect(200);
      await soloVer().post(ruta('/generar')).expect(403);
      await soloVer().post(ruta()).send({ nombre: 'X' }).expect(403);
    });
  });

  describe('armar paquetes', () => {
    let partido = 0;

    it('parte un paquete: crea otro con los ítems elegidos', async () => {
      await api().post(ruta()).send({ ids_item: [items[2]] }).expect(400); // sin nombre
      await api().post(ruta()).send({ nombre: 'X', ids_item: [999999999] }).expect(400);
      await api().post(ruta()).send({ nombre: 'X', ids_item: [items[2]], id_detalle_categoria: subs[1] }).expect(400);
      const res = (await api().post(ruta()).send({ nombre: 'tanque elevado', ids_item: [items[2]] }).expect(201)).body;
      partido = res.id_paquete;
      expect(res.paquetes).toHaveLength(3);
      expect(res.paquetes.find((p: { id: number }) => p.id === partido)).toMatchObject({ codigo: 'PQ-03', nombre: 'TANQUE ELEVADO', meta_sin_igv: 100, id_categoria: catB });
      expect(res.conciliacion).toMatchObject({ en_paquetes: 180, sin_paquete: 0 });
    });

    it('mueve ítems en lote a «Sin paquete» y de vuelta', async () => {
      const fuera = (await api().put(ruta('/asignacion')).send({ id_paquete: null, ids_item: [items[2]] }).expect(200)).body;
      expect(fuera.sin_paquete).toMatchObject({ items: 1, meta_sin_igv: 100 });
      const dentro = (await api().put(ruta('/asignacion')).send({ id_paquete: partido, ids_item: [items[2]] }).expect(200)).body;
      expect(dentro.sin_paquete.items).toBe(0);
      await api().put(ruta('/asignacion')).send({ id_paquete: 999999999, ids_item: [items[2]] }).expect(400);
    });

    it('cambia la modalidad, el área y la observación (que conserva sus minúsculas)', async () => {
      await api().patch(ruta(`/${partido}`)).send({ id_area: area }).expect(400); // el área solo con OTRA_AREA
      const res = (await api().patch(ruta(`/${partido}`)).send({ modalidad: 'OTRA_AREA', id_area: area, observacion: 'Incluye tanque elevado' }).expect(200)).body;
      expect(res.paquetes.find((p: { id: number }) => p.id === partido)).toMatchObject({ modalidad: 'OTRA_AREA', area: 'E2E PQ OFICINA TECNICA', observacion: 'Incluye tanque elevado', estado: 'NO_COTIZA' });
      const vuelta = (await api().patch(ruta(`/${partido}`)).send({ modalidad: 'COTIZA' }).expect(200)).body;
      expect(vuelta.paquetes.find((p: { id: number }) => p.id === partido)).toMatchObject({ id_area: null, observacion: 'Incluye tanque elevado' });
      await api().patch(ruta('/999999999')).send({ orden: 1 }).expect(404);
    });

    it('une dos paquetes y el vacío desaparece; conserva el total', async () => {
      const r = await resumen();
      await api().post(ruta(`/${partido}/unir`)).send({ id_paquete_destino: partido }).expect(400);
      const destino = porCategoria(r, catA);
      const res = (await api().post(ruta(`/${partido}/unir`)).send({ id_paquete_destino: destino.id }).expect(200)).body;
      expect(res.paquetes).toHaveLength(2);
      expect(porCategoria(res, catA)).toMatchObject({ items: 2, meta_sin_igv: 150, nombre: `${destino.nombre} + TANQUE ELEVADO` });
      expect(res.nombre_recortado).toBe(false);
      expect(res.conciliacion).toMatchObject({ en_paquetes: 180, sin_paquete: 0 });
    });

    it('une varios a la vez, en el orden elegido y con el tipo de servicio que se indique (plan 16)', async () => {
      const crear = async (nombre: string, categoria?: number) =>
        (await api().post(ruta()).send({ nombre, id_categoria: categoria }).expect(201)).body.id_paquete as number;
      const uno = await crear('ENCHAPE', catA);
      const dos = await crear('CIVIL', catB);
      const tres = await crear('PINTURA');
      const union = { id_paquete_destino: uno, ids_origen: [tres] };
      const mala = await api().post(ruta(`/${dos}/unir`)).send({ ...union, id_categoria: 999999999 }).expect(400);
      expect(mala.body.codigo).toBe('CATEGORIA_INVALIDA');
      await api().post(ruta(`/${dos}/unir`)).send({ id_paquete_destino: uno, ids_origen: [999999999] }).expect(400);

      const res = (await api().post(ruta(`/${dos}/unir`)).send({ ...union, id_categoria: catB }).expect(200)).body;
      const unido = res.paquetes.find((p: { id: number }) => p.id === uno);
      expect(unido).toMatchObject({ nombre: 'ENCHAPE + CIVIL + PINTURA', id_categoria: catB, categoria: expect.any(String) });
      expect(res.paquetes.map((p: { id: number }) => p.id)).not.toEqual(expect.arrayContaining([dos]));
      expect(res.paquetes).toHaveLength(3);
      await api().delete(ruta(`/${uno}`)).expect(200);
    });

    it('arma un paquete desde una subpartida y lo elimina: sus ítems quedan sueltos hasta generar de nuevo', async () => {
      const creado = (await api().post(ruta()).send({ id_detalle_categoria: subs[1] }).expect(201)).body;
      expect(creado.paquetes.find((p: { id: number }) => p.id === creado.id_paquete)).toMatchObject({ nombre: 'E2E PQ SUBFASE 2', items: 1 });
      const sinEl = (await api().delete(ruta(`/${creado.id_paquete}`)).expect(200)).body;
      expect(sinEl.sin_paquete.items).toBe(1);
      const regenerado = (await api().post(ruta('/generar')).expect(200)).body;
      expect(regenerado).toMatchObject({ creados: 0, items_asignados: 1 }); // vuelve al paquete de su categoría
      expect(await paqueteDe(items[2])).toBe(porCategoria(regenerado, catB).id);
    });
  });

  describe('lo cotizado se protege', () => {
    let a = 0;
    let b = 0;
    let cotizacion = 0;

    beforeAll(async () => {
      const r = await resumen();
      a = porCategoria(r, catA).id;
      b = porCategoria(r, catB).id;
      const suyos = (await db.query(`select id, "Cantidad"::float as q from "ppto_DetalleItems" where id_paquete = $1 and "Cantidad" > 0 order by id`, [b])).rows;
      cotizacion = await cotizar(b, suyos.map((i) => [i.id, i.q]));
    });

    it('con cotizaciones no cambian sus ítems ni su modalidad, ni se une o elimina (409)', async () => {
      const suyo = (await db.query(`select id from "ppto_DetalleItems" where id_paquete = $1 order by id limit 1`, [b])).rows[0].id;
      const peticiones = [
        () => api().put(ruta('/asignacion')).send({ id_paquete: a, ids_item: [suyo] }),
        () => api().put(ruta('/asignacion')).send({ id_paquete: b, ids_item: [items[0]] }),
        () => api().patch(ruta(`/${b}`)).send({ modalidad: 'PERSONAL_PROPIO' }),
        () => api().post(ruta(`/${b}/unir`)).send({ id_paquete_destino: a }),
        () => api().post(ruta(`/${a}/unir`)).send({ id_paquete_destino: b }),
        () => api().delete(ruta(`/${b}`)),
      ];
      for (const peticion of peticiones) expect((await peticion().expect(409)).body.codigo).toBe('PAQUETE_CON_COTIZACIONES');
      await api().patch(ruta(`/${b}`)).send({ observacion: 'se puede anotar' }).expect(200);
    });

    it('el estado sigue a la cotización: cotizando, desactualizada y por confirmar', async () => {
      const estado = async () => (await resumen()).paquetes.find((p: { id: number }) => p.id === b).estado;
      expect(await estado()).toBe('COTIZANDO');
      await db.query(`update ppto_cotizacion_detalle set cantidad = cantidad + 1 where id_cotizacion = $1`, [cotizacion]);
      expect(await estado()).toBe('DESACTUALIZADO');
      await db.query(`update ppto_cotizacion_detalle set cantidad = cantidad - 1 where id_cotizacion = $1`, [cotizacion]);
      await db.query(`update ppto_paquete set id_cotizacion_propuesta = $1, propuesto_por = 'e2e', propuesto_en = now() where id = $2`, [cotizacion, b]);
      expect(await estado()).toBe('POR_CONFIRMAR');
      const jefe = (await api().get('/procura?estado=POR_CONFIRMAR').expect(200)).body.find((p: { id: number }) => p.id === idPpto);
      expect(jefe.por_estado).toMatchObject({ POR_CONFIRMAR: 1 });
    });
  });

  describe('nueva versión', () => {
    let v2 = { id: 0, codigo: '' };

    it('copia los paquetes, la asignación, las cotizaciones y la propuesta pendiente (RN-22)', async () => {
      // Plan 16: el pago simple también pasa a la copia (por SQL: con cotizaciones el check no se cambia).
      await db.query(`update ppto_paquete set pago_simple = true where id_presupuesto = $1 and id_categoria = $2`, [idPpto, catB]);
      const res = (await api().post(`/presupuestos/${idPpto}/nueva-version`).expect(201)).body;
      v2 = { id: res.id, codigo: res.id_presupuesto };
      expect(res).toMatchObject({ paquetes: 2, cotizaciones: 1, items: 3 });
      const r = (await api().get(`/presupuestos/${v2.id}/paquetes`).expect(200)).body;
      expect(r.editable).toBe(false);
      expect(porCategoria(r, catB)).toMatchObject({ codigo: expect.stringMatching(/^PQ-/), cotizaciones: 1, estado: 'POR_CONFIRMAR', propuesta: { por: 'e2e' } });
      expect(porCategoria(r, catB).id_propuesta).toBe(porCategoria(r, catB).ofertas[0].id);
      expect(r.paquetes.map((p: { pago_simple: boolean }) => p.pago_simple).sort()).toEqual([false, true]);
      expect(porCategoria(r, catB).pago_simple).toBe(true);
      expect(r.sin_paquete.items).toBe(0);
    });

    it('un ítem nuevo entra al paquete de su categoría y deja desactualizada su cotización (D-16)', async () => {
      const sub = (await db.query(`select id from "ppto_DetalleFasesCate" where "IdPresupuesto" = $1 order by id limit 1`, [v2.codigo])).rows[0].id;
      const actuales = (await api().get(`/presupuestos/categorias-asignadas/${sub}/items`).expect(200)).body.items;
      const envio = actuales.map((i: Record<string, unknown>) => ({
        id: i['id'], id_producto: i['id_producto'], id_unidad_medida: i['id_unidad_medida'], Cantidad: i['Cantidad'], CostoUnitario: i['CostoUnitario'], PrecioVenta: i['PrecioVenta'],
      }));
      await api()
        .put(`/presupuestos/categorias-asignadas/${sub}/items`)
        .send({ items: [...envio, { id_producto: servicio, id_unidad_medida: unidad, Cantidad: 3, CostoUnitario: 10, PrecioVenta: 0 }] })
        .expect(200);
      const r = (await api().get(`/presupuestos/${v2.id}/paquetes`).expect(200)).body;
      expect(porCategoria(r, catB)).toMatchObject({ items: 3, meta_sin_igv: 160, estado: 'DESACTUALIZADO' });
      expect(r.sin_paquete.items).toBe(0);
    });
  });
});
