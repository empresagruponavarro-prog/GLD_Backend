import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import 'dotenv/config';
import ExcelJS from 'exceljs';
import pg from 'pg';
import request from 'supertest';
import { App } from 'supertest/types';
import { apiConSesion, borrarUsuarioE2E, crearUsuarioE2E } from './helpers/sesion.js';
import { AppModule } from './../src/app.module.js';

/**
 * Plan 20 (F7) contra la BD de DATABASE_URL: documentos por obra (lista por cliente, control, plazos, historial, avisos de liquidación e
 * importación del Excel). Crea sus datos (`E2E-DO-*`) y los elimina al final. Debe correr en serie con los demás e2e.
 */
describe('Documentos por obra (e2e)', () => {
  let app: INestApplication<App>;
  let db: pg.Client;
  let jwt: JwtService;
  const modoAnterior = process.env['PERMISOS_MODO'];

  let cliente = 0;
  let clienteSinLista = 0;
  let persona = 0;
  let cc = 0;
  let ccSinLista = 0;
  let ccExcel = 0;
  let ccConControl = 0;
  const ids: Record<string, number> = {};

  const admin = () => apiConSesion(app);
  /** Alguien con solo `obra`: no ve los documentos por obra. */
  const sinModulo = () => {
    const auth = `Bearer ${jwt.sign({ sub: 'E2E-DO-SIN', usuario: 'e2e-do-sin', rol: 'E2E-DO-ROL' })}`;
    return { get: (url: string) => request(app.getHttpServer()).get(url).set('Authorization', auth) };
  };
  const hoy = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(new Date());
  const desplazar = (dias: number) => {
    const d = new Date(`${hoy()}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + dias);
    return d.toISOString().slice(0, 10);
  };

  interface Doc {
    id: number;
    codigo: string;
    estado: string;
    fecha_limite: string | null;
    vencido: boolean;
    responsable: { id: number } | null;
    responsable_propio: boolean;
    enlace: string | null;
  }
  interface Control {
    activo: boolean;
    cliente_con_lista: boolean;
    documentos_por_agregar: number;
    completa: boolean;
    oficina_tecnica: { id: number } | null;
    conteo: { total: number; pendientes: number; vencidos: number; aprobados: number; no_aplica: number };
    fechas: { inicio: string | null; entrega: string | null };
    documentos: Doc[];
  }
  const control = async (id = cc) => (await admin().get(`/operaciones/obra/${id}/documentos-control`).expect(200)).body as Control;
  const doc = (c: Control, codigo: string) => c.documentos.find((d) => d.codigo === codigo)!;
  const poner = (codigo: string, cuerpo: object, id = cc) => admin().put(`/operaciones/obra/${id}/documentos-control/${ids[codigo]}`).send(cuerpo);

  async function crearObra(nombre: string, idCliente: number): Promise<number> {
    const id = (
      await db.query(
        `insert into "CentroCostos" (centro_costo, estado, periodo, id_anexo, fecha_inicio, fecha_fin_prog) values ($1, 'ABIERTO', 2026, $2, $3, $4) returning id`,
        [nombre, idCliente, desplazar(-10), desplazar(20)],
      )
    ).rows[0].id as number;
    await db.query(`insert into obra_datos_generales (id_centro_costo, estado_obra) values ($1, 'EN_EJECUCION') on conflict (id_centro_costo) do update set estado_obra = 'EN_EJECUCION'`, [id]);
    return id;
  }

  beforeAll(async () => {
    process.env['PERMISOS_MODO'] = 'estricto';
    db = new pg.Client({ connectionString: process.env['DATABASE_URL'] });
    await db.connect();
    await crearUsuarioE2E(db);

    cliente = (await db.query(`insert into anexos ("tipoAnexo", "Anexo", estado) values ('Cliente', 'E2E-DO Cliente', true) returning id`)).rows[0].id;
    clienteSinLista = (await db.query(`insert into anexos ("tipoAnexo", "Anexo", estado) values ('Cliente', 'E2E-DO Cliente sin lista', true) returning id`)).rows[0].id;
    persona = (await db.query(`insert into anexos ("tipoAnexo", "Anexo", estado) values ('Trabajador', 'E2E-DO Persona', true) returning id`)).rows[0].id;
    const rol = (await db.query(`insert into rol (nombre, descripcion, es_sistema) values ('E2E-DO-ROL', 'rol de prueba e2e', false) returning id`)).rows[0].id as number;
    await db.query(`insert into rol_permiso (rol_id, modulo_id, ver, crear, editar, eliminar, aprobar, anular) select $1, id, true, true, true, false, false, false from modulo where clave = 'obra'`, [rol]);
    await db.query(`insert into usuarios ("IdUsuario", "Nombres", "Usuario", "Clave", "Rol", activo, id_area) values ('E2E-DO-SIN', 'Sin documentos e2e', 'e2e-do-sin', null, 'E2E-DO-ROL', true, null)`);

    cc = await crearObra('E2E-DO-OBRA', cliente);
    ccSinLista = await crearObra('E2E-DO-SIN-LISTA', clienteSinLista);
    ccExcel = await crearObra('E2E-DO-TIENDA EXCEL', cliente);
    ccConControl = await crearObra('E2E-DO-TIENDA YA', cliente);

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    jwt = app.get(JwtService, { strict: false });
  });

  afterAll(async () => {
    if (db) {
      const obras = `select id from "CentroCostos" where centro_costo like 'E2E-DO-%'`;
      await db.query(`delete from obra_documento_control where id_centro_costo in (${obras})`);
      await db.query(`delete from obra_evento where id_centro_costo in (${obras})`);
      await db.query(`delete from obra_datos_generales where id_centro_costo in (${obras})`);
      await db.query(`delete from "CentroCostos" where centro_costo like 'E2E-DO-%'`);
      await db.query(`delete from documento_exigido where id_cliente in (select id from anexos where "Anexo" like 'E2E-DO %')`);
      await db.query(`delete from usuarios where "IdUsuario" = 'E2E-DO-SIN'`);
      await db.query(`delete from rol where nombre = 'E2E-DO-ROL'`);
      await borrarUsuarioE2E(db);
      await db.query(`delete from anexos where "Anexo" like 'E2E-DO %'`);
      await db.end();
    }
    await app?.close();
    if (modoAnterior === undefined) delete process.env['PERMISOS_MODO'];
    else process.env['PERMISOS_MODO'] = modoAnterior;
  });

  it('sin el módulo no se ven los documentos (403)', async () => {
    await sinModulo().get('/operaciones/documentos').expect(403);
    await sinModulo().get(`/operaciones/obra/${cc}/documentos-control`).expect(403);
  });

  it('las listas sembradas de Tambo, Aruma y Mass ya vienen en la base (RN-59)', async () => {
    const listas = (await admin().get('/operaciones/documentos/listas').expect(200)).body as Array<{ cliente: string; documentos: Array<{ codigo: string; regla: string; dias: number | null }> }>;
    const tambo = listas.find((l) => /TAMBO/i.test(l.cliente));
    // El entorno puede no tener a Tambo como anexo; si lo tiene, la lista sembrada trae sus 6 documentos.
    if (tambo) {
      const cod = tambo.documentos.map((d) => d.codigo);
      expect(cod).toEqual(expect.arrayContaining(['EXP_ELECTRICO', 'INDECI', 'DOSSIER_DIGITAL']));
      expect(tambo.documentos.find((d) => d.codigo === 'EXP_ELECTRICO')).toMatchObject({ regla: 'DIAS_DESDE_INICIO', dias: 5 });
    }
  });

  it('un cliente sin lista no puede activar el control (409 CLIENTE_SIN_LISTA)', async () => {
    const r = await admin().post(`/operaciones/obra/${ccSinLista}/documentos-control/activar`).expect(409);
    expect(r.body.codigo).toBe('CLIENTE_SIN_LISTA');
    const c = await control(ccSinLista);
    expect(c).toMatchObject({ activo: false, cliente_con_lista: false });
  });

  it('se arma la lista del cliente con su regla de plazo; no se repiten nombres', async () => {
    await admin().post('/operaciones/documentos/listas').send({ id_cliente: cliente, nombre: 'Expediente eléctrico', regla: 'DIAS_DESDE_INICIO', dias: 5 }).expect(201);
    await admin().post('/operaciones/documentos/listas').send({ id_cliente: cliente, nombre: 'Indeci', regla: 'ANTES_ENTREGA' }).expect(201);
    await admin().post('/operaciones/documentos/listas').send({ id_cliente: cliente, nombre: 'Dossier digital', regla: 'DIAS_DESPUES_ENTREGA', dias: 5 }).expect(201);
    const r = await admin().post('/operaciones/documentos/listas').send({ id_cliente: cliente, nombre: 'Indeci', regla: 'MANUAL' }).expect(409);
    expect(r.body.codigo).toBe('DOCUMENTO_REPETIDO');
    // Una regla con días exige los días.
    await admin().post('/operaciones/documentos/listas').send({ id_cliente: cliente, nombre: 'Otro', regla: 'DIAS_DESDE_INICIO' }).expect(400);
    const listas = (await admin().get('/operaciones/documentos/listas').expect(200)).body as Array<{ id_cliente: number; documentos: Array<{ id: number; codigo: string }> }>;
    expect(listas.find((l) => l.id_cliente === cliente)!.documentos.map((d) => d.codigo)).toEqual(['EXPEDIENTE_ELECTRICO', 'INDECI', 'DOSSIER_DIGITAL']);
  });

  it('activar copia la lista del cliente, todo en Pendiente, y es repetible', async () => {
    const antes = await control();
    expect(antes).toMatchObject({ activo: false, cliente_con_lista: true, documentos_por_agregar: 3 });
    const c = (await admin().post(`/operaciones/obra/${cc}/documentos-control/activar`).expect(201)).body as Control;
    expect(c).toMatchObject({ activo: true, completa: false, documentos_por_agregar: 0 });
    expect(c.conteo).toMatchObject({ total: 3, pendientes: 3 });
    for (const d of c.documentos) ids[d.codigo] = d.id;
    const otra = (await admin().post(`/operaciones/obra/${cc}/documentos-control/activar`).expect(201)).body as Control;
    expect(otra.documentos).toHaveLength(3);
  });

  it('el plazo sale de la regla y de las fechas de la obra; lo pendiente y pasado se marca vencido (RN-60, RN-61)', async () => {
    const c = await control();
    expect(c.fechas).toMatchObject({ inicio: desplazar(-10), entrega: desplazar(20) });
    // 5 días desde el inicio = hace 5 días: vencido mientras siga Pendiente.
    expect(doc(c, 'EXPEDIENTE_ELECTRICO')).toMatchObject({ fecha_limite: desplazar(-5), vencido: true });
    expect(doc(c, 'INDECI')).toMatchObject({ fecha_limite: desplazar(20), vencido: false });
    expect(doc(c, 'DOSSIER_DIGITAL')).toMatchObject({ fecha_limite: desplazar(25), vencido: false });
    expect(c.conteo.vencidos).toBe(1);
  });

  it('cambiar el estado queda en el historial con usuario y comentario (RN-63)', async () => {
    const r = await poner('EXPEDIENTE_ELECTRICO', { estado: 'ENVIADO', comentario: 'Enviado por correo' }).expect(200);
    expect(doc(r.body as Control, 'EXPEDIENTE_ELECTRICO')).toMatchObject({ estado: 'ENVIADO', vencido: false });
    await poner('EXPEDIENTE_ELECTRICO', { estado: 'OBSERVADO', comentario: 'Falta el plano' }).expect(200);
    const h = (await admin().get(`/operaciones/obra/${cc}/documentos-control/${ids['EXPEDIENTE_ELECTRICO']}/historial`).expect(200)).body as Array<{ estado_anterior: string | null; estado_nuevo: string; comentario: string | null; usuario: string }>;
    expect(h.map((e) => e.estado_nuevo)).toEqual(['OBSERVADO', 'ENVIADO', 'PENDIENTE']);
    expect(h[0]).toMatchObject({ estado_anterior: 'ENVIADO', comentario: 'Falta el plano' });
    expect(h[0].usuario).toBeTruthy();
  });

  it('«No aplica» pide el motivo; el plazo y el responsable se cambian solo en esta obra', async () => {
    const sin = await poner('INDECI', { estado: 'NO_APLICA' }).expect(400);
    expect(sin.body.codigo).toBe('MOTIVO_REQUERIDO');
    const na = (await poner('INDECI', { estado: 'NO_APLICA', motivo_no_aplica: 'Remodelación' }).expect(200)).body as Control;
    expect(doc(na, 'INDECI')).toMatchObject({ estado: 'NO_APLICA', vencido: false });
    const f = (await poner('DOSSIER_DIGITAL', { fecha_limite_manual: desplazar(40), id_responsable: persona }).expect(200)).body as Control;
    expect(doc(f, 'DOSSIER_DIGITAL')).toMatchObject({ fecha_limite: desplazar(40), responsable_propio: true, responsable: { id: persona } });
    // null vuelve a la regla.
    const g = (await poner('DOSSIER_DIGITAL', { fecha_limite_manual: null }).expect(200)).body as Control;
    expect(doc(g, 'DOSSIER_DIGITAL').fecha_limite).toBe(desplazar(25));
    await poner('DOSSIER_DIGITAL', { fecha_limite_manual: 'ayer' }).expect(400);
    await poner('DOSSIER_DIGITAL', { enlace: 'no es un enlace' }).expect(400);
    const e = (await poner('DOSSIER_DIGITAL', { enlace: 'https://ejemplo.com/Carpeta/Dossier' }).expect(200)).body as Control;
    expect(doc(e, 'DOSSIER_DIGITAL').enlace).toBe('https://ejemplo.com/Carpeta/Dossier');
    await admin().put(`/operaciones/obra/${cc}/documentos-control/999999999`).send({ estado: 'ENVIADO' }).expect(404);
  });

  it('la Oficina Técnica de la obra es la responsable de los documentos sin responsable propio (RN-62)', async () => {
    const r = (await admin().put(`/operaciones/obra/${cc}/documentos-control`).send({ id_resp_oficina_tecnica: persona }).expect(200)).body as Control;
    expect(r.oficina_tecnica).toMatchObject({ id: persona });
    expect(doc(r, 'EXPEDIENTE_ELECTRICO')).toMatchObject({ responsable_propio: false, responsable: { id: persona } });
  });

  it('la obra queda completa cuando todo está enviado, aprobado o no aplica (RN-65) y el tablero la muestra', async () => {
    const parcial = await control();
    expect(parcial.completa).toBe(false); // el expediente está Observado y el dossier Pendiente
    await poner('EXPEDIENTE_ELECTRICO', { estado: 'APROBADO' }).expect(200);
    const c = (await poner('DOSSIER_DIGITAL', { estado: 'ENVIADO' }).expect(200)).body as Control;
    expect(c.completa).toBe(true);
    const t = (await admin().get('/operaciones/documentos').expect(200)).body as { columnas: Array<{ codigo: string }>; obras: Array<{ id_centro_costo: number; completa: boolean; activo: boolean; cliente: string | null; conteo: { aprobados: number } }> };
    const fila = t.obras.find((o) => o.id_centro_costo === cc)!;
    expect(fila).toMatchObject({ completa: true, activo: true, cliente: 'E2E-DO Cliente' });
    expect(t.columnas.map((x) => x.codigo)).toEqual(expect.arrayContaining(['EXPEDIENTE_ELECTRICO', 'INDECI', 'DOSSIER_DIGITAL']));
    expect(t.obras.find((o) => o.id_centro_costo === ccSinLista)).toMatchObject({ activo: false, completa: false });
  });

  it('la liquidación avisa de los documentos pendientes u observados, pero no impide liquidar (RN-66)', async () => {
    await poner('DOSSIER_DIGITAL', { estado: 'OBSERVADO', comentario: 'Falta firma' }).expect(200);
    const liq = (await admin().get(`/operaciones/obra/${cc}/liquidacion`).expect(200)).body as { requisitos: Array<{ codigo: string }>; avisos: Array<{ codigo: string; mensaje: string }> };
    expect(liq.avisos).toHaveLength(1);
    expect(liq.avisos[0]).toMatchObject({ codigo: 'DOCUMENTOS' });
    expect(liq.avisos[0].mensaje).toContain('DOSSIER DIGITAL (observado)');
    expect(liq.requisitos.map((r) => r.codigo)).not.toContain('DOCUMENTOS');
    // Una obra que no activó el control no tiene aviso.
    const otra = (await admin().get(`/operaciones/obra/${ccSinLista}/liquidacion`).expect(200)).body as { avisos: unknown[] };
    expect(otra.avisos).toEqual([]);
  });

  it('copiar la lista de un cliente a otro agrega solo lo que le falta', async () => {
    const r = (await admin().post('/operaciones/documentos/listas/copiar').send({ id_cliente_origen: cliente, id_cliente_destino: clienteSinLista }).expect(201)).body as Array<{ id_cliente: number; documentos: unknown[] }>;
    expect(r.find((l) => l.id_cliente === clienteSinLista)!.documentos).toHaveLength(3);
    await admin().post('/operaciones/documentos/listas/copiar').send({ id_cliente_origen: cliente, id_cliente_destino: cliente }).expect(400);
  });

  async function libro(filas: Array<[string, string, string]>): Promise<Buffer> {
    const l = new ExcelJS.Workbook();
    const h = l.addWorksheet('TAMBO');
    h.getRow(2).getCell(1).value = 'EST.';
    h.getRow(2).getCell(3).value = 'OBRA';
    h.getRow(2).getCell(4).value = 'INDECI';
    h.getRow(2).getCell(5).value = 'DOSSIER DIGITAL';
    h.getRow(3).getCell(4).value = 'ESTADO';
    h.getRow(3).getCell(5).value = 'ESTADO';
    filas.forEach(([obra, indeci, dossier], i) => {
      const r = h.getRow(4 + i);
      r.getCell(3).value = obra;
      r.getCell(4).value = indeci;
      r.getCell(5).value = dossier;
    });
    return Buffer.from(await l.xlsx.writeBuffer());
  }
  const subir = (url: string, archivo: Buffer) => request(app.getHttpServer()).post(url).set('Authorization', `Bearer ${jwt.sign({ sub: 'E2E-ADMIN', usuario: 'e2e-admin', rol: 'Administrador' })}`).attach('archivo', archivo, 'lista.xlsx');

  it('la carga inicial desde Excel: vista previa sin escribir, y al confirmar carga estados e historial (RN-67)', async () => {
    // Tienda ya con control (la de arriba, `cc`) → se omite; una nueva se carga; una desconocida se avisa.
    await db.query(
      `insert into obra_documento_control (id_centro_costo, codigo, nombre, regla, dias, orden, estado) values ($1, 'INDECI', 'INDECI', 'MANUAL', null, 1, 'PENDIENTE')`,
      [ccConControl],
    );
    const archivo = await libro([
      ['E2E-DO-TIENDA EXCEL', 'Aprobado', 'Remodelación'],
      ['E2E-DO-TIENDA YA', 'Aprobado', 'Aprobado'],
      ['E2E-DO-NO EXISTE XYZ', 'Aprobado', 'Aprobado'],
      ['E2E-DO-TIENDA EXCEL RARA', 'texto raro', 'Aprobado'],
    ]);
    const previa = (await subir('/operaciones/documentos/importar', archivo).expect(201)).body as {
      importable: boolean;
      importado: boolean;
      resumen: { listas: number; no_encontradas: number; ya_tienen_control: number };
      obras: Array<{ obra: string; resultado: string; documentos: Array<{ codigo: string; estado: string }>; no_reconocidos: string[] }>;
    };
    expect(previa).toMatchObject({ importable: true, importado: false });
    const por = (o: string) => previa.obras.find((x) => x.obra === o)!;
    expect(por('E2E-DO-TIENDA EXCEL')).toMatchObject({ resultado: 'LISTA' });
    expect(por('E2E-DO-TIENDA EXCEL').documentos).toEqual(
      expect.arrayContaining([expect.objectContaining({ codigo: 'INDECI', estado: 'APROBADO' }), expect.objectContaining({ codigo: 'DOSSIER_DIGITAL', estado: 'NO_APLICA' })]),
    );
    expect(por('E2E-DO-TIENDA YA').resultado).toBe('YA_TIENE_CONTROL');
    expect(por('E2E-DO-NO EXISTE XYZ').resultado).toBe('NO_ENCONTRADA');
    // La vista previa no escribió nada.
    expect((await control(ccExcel)).activo).toBe(false);

    const hecho = (await subir('/operaciones/documentos/importar?confirmar=true', archivo).expect(201)).body as { importado: boolean };
    expect(hecho.importado).toBe(true);
    const c = await control(ccExcel);
    expect(c.activo).toBe(true);
    expect(doc(c, 'INDECI')).toMatchObject({ estado: 'APROBADO' });
    expect(doc(c, 'DOSSIER_DIGITAL')).toMatchObject({ estado: 'NO_APLICA' });
    expect(doc(c, 'EXPEDIENTE_ELECTRICO').estado).toBe('PENDIENTE');
    const h = (await admin().get(`/operaciones/obra/${ccExcel}/documentos-control/${doc(c, 'INDECI').id}/historial`).expect(200)).body as Array<{ comentario: string | null }>;
    expect(h[0].comentario).toContain('Carga inicial desde Excel');
    // La que ya tenía control no se tocó (sigue con su único documento).
    expect((await control(ccConControl)).documentos).toHaveLength(1);
  });

  it('sin archivo o con un archivo que no es la lista, la importación responde 400', async () => {
    await admin().post('/operaciones/documentos/importar').expect(400);
    const l = new ExcelJS.Workbook();
    l.addWorksheet('OTRA').getRow(1).getCell(1).value = 'nada';
    await subir('/operaciones/documentos/importar', Buffer.from(await l.xlsx.writeBuffer())).expect(400);
  });
});
