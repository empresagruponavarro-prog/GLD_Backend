// UN SOLO script con todas las cargas de anexos del Excel de compras Sep-Nov 2026 (una transacción):
//   1) 204 proveedores de "Categorias (5).xlsx" que tienen compras y no existían      (scripts/proveedores-categorias.datos.json)
//   2) Proveedor para Hard Discount, Ajiles y Rash (hoy solo figuran como Cliente)
//   3) 344 RUC de las compras sin tipo, para clasificarlos después                      (scripts/compras-sin-tipo.datos.json)
// Es idempotente: no duplica nada si se repite.
//
//   node scripts/cargar-anexos-compras-2026-11.js            → simulación (revierte)
//   node scripts/cargar-anexos-compras-2026-11.js --aplicar  → aplica
//   node scripts/cargar-anexos-compras-2026-11.js --probar   → prueba: borra lo ya cargado, vuelve a cargar y revierte siempre
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const APLICAR = process.argv.includes('--aplicar');
const PROBAR = process.argv.includes('--probar');
const aqui = path.dirname(fileURLToPath(import.meta.url));
const leer = (f) => JSON.parse(fs.readFileSync(path.join(aqui, f), 'utf-8'));
const proveedores = leer('proveedores-categorias.datos.json');
const sinTipo = leer('compras-sin-tipo.datos.json');
const ahoraProveedor = [
  { ruc: '20608280333', razon: 'COMPAÑIA HARD DISCOUNT S.A.C.', comercial: 'COMPAÑIA HARD DISCOUNT S.A.C.', direccion: null, especialidad: 'IMPRESIONES DE INDUCCION /PLANOS/ EMICADOS' },
  { ruc: '20612232203', razon: 'AJILES PERU S.A.C.', comercial: 'AJILES PERU S.A.C.', direccion: 'AV. JAVIER PRADO ESTE NRO. S/N - SURCO-  AV. AURELIO GARCIA Y GARCIA 1806', especialidad: 'UTILERIA DE LIMPIEZA' },
  { ruc: '20378890161', razon: 'RASH PERU S.R.L', comercial: 'RASH PERU S.R.L', direccion: 'AV. SALAVERRY NRO. 3310 (A DOS CDRAS. AV. EJERCITO) LIMA - LIMA - MAGDALENA DEL MAR', especialidad: 'SERVICIOS GENERALES' },
];
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim().toUpperCase();
const digitos = (s) => String(s ?? '').replace(/\D/g, '');

const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
await db.query('BEGIN');
try {
  if (PROBAR) {
    const r1 = await db.query(`delete from anexos where "NumeroDocIde" = any($1) and "tipoAnexo" is not distinct from 'Proveedor' and "NumeroDocIde" = any($1)`, [[...proveedores.map((d) => d.ruc), ...ahoraProveedor.map((d) => d.ruc)]]);
    const r2 = await db.query(`delete from anexos where "NumeroDocIde" = any($1) and "tipoAnexo" is null`, [sinTipo.map((d) => d.ruc)]);
    console.log(`(prueba) se borraron ${r1.rowCount} proveedores y ${r2.rowCount} sin tipo para volver a cargarlos`);
  }
  const [ruc] = await q(`select id from "anexo_TipoDocIDE" where "TipoAnexo"='Proveedor' and "Anexo_Documento_IDE"='RUC'`);
  if (!ruc) throw new Error('No existe el tipo de documento RUC de proveedor');
  const esp = new Map((await q(`select id, "Anexo Especialidad" n from "anexo_Especialidad" where "TipoAnexo"='Proveedor'`)).map((e) => [norm(e.n), e.id]));
  const existentes = new Set((await q(`select "NumeroDocIde" d from anexos`)).map((a) => digitos(a.d)).filter((d) => d.length >= 8));
  const sinEspecialidad = new Map();
  const insertar = async (d, tipo, activo = true) => {
    const idEsp = d.especialidad ? esp.get(norm(d.especialidad)) ?? null : null;
    if (d.especialidad && !idEsp) sinEspecialidad.set(d.especialidad, (sinEspecialidad.get(d.especialidad) ?? 0) + 1);
    await db.query(
      `insert into anexos ("NumeroDocIde","Anexo","NombreComercial","Direccion","Contacto","Telefono","Correo","AnexoEspecialidadId","AnexoTipoDocIdeId",estado,"tipoAnexo") values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [d.ruc, d.razon, d.comercial ?? null, d.direccion ?? null, d.contacto ?? null, d.telefono ?? null, d.correo ?? null, idEsp, ruc.id, activo, tipo],
    );
  };
  const r = { proveedores: 0, proveedoresYaExistian: 0, clienteAProveedor: 0, clienteAProveedorYaExistian: 0, sinTipo: 0, sinTipoYaExistian: 0 };
  for (const d of proveedores) {
    if (existentes.has(d.ruc)) { r.proveedoresYaExistian++; continue; }
    await insertar(d, 'Proveedor', d.activo);
    existentes.add(d.ruc);
    r.proveedores++;
  }
  for (const d of ahoraProveedor) {
    const ya = await q(`select 1 from anexos where "NumeroDocIde"=$1 and "tipoAnexo"='Proveedor'`, [d.ruc]);
    if (ya.length) { r.clienteAProveedorYaExistian++; continue; }
    await insertar(d, 'Proveedor');
    r.clienteAProveedor++;
  }
  for (const d of sinTipo) {
    if (existentes.has(d.ruc)) { r.sinTipoYaExistian++; continue; }
    await insertar(d, null);
    existentes.add(d.ruc);
    r.sinTipo++;
  }
  console.log(r);
  if (sinEspecialidad.size) console.log('Especialidades que no existen en la base (quedan sin especialidad):', Object.fromEntries(sinEspecialidad));
  console.table(await q(`select coalesce("tipoAnexo",'(sin tipo)') tipo, count(*) from anexos group by 1 order by 1`));
  const ok = APLICAR && !PROBAR;
  await db.query(ok ? 'COMMIT' : 'ROLLBACK');
  console.log(ok ? '\nAPLICADO.' : PROBAR ? '\nPRUEBA: se revirtió todo.' : '\nSIMULACIÓN: se revirtió. Agrega --aplicar.');
} catch (e) {
  await db.query('ROLLBACK').catch(() => {});
  console.error('ERROR:', e.message);
  process.exitCode = 1;
} finally {
  await db.end();
}
