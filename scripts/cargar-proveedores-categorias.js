// Crea como PROVEEDOR los anexos que figuran como proveedor en "Categorias (5).xlsx" (hoja Anexos) y que tienen compras
// Sep-Nov 2026 pero no existen en la base. Datos: scripts/proveedores-categorias.datos.json (204 RUC).
// - Solo inserta si NO existe ya un anexo con ese número de documento (idempotente: se puede repetir).
// - AnexoTipoDocIdeId = RUC de proveedor; AnexoEspecialidadId = por nombre de la especialidad (si no existe en la base, queda sin especialidad).
//
//   node scripts/cargar-proveedores-categorias.js            → simulación (revierte)
//   node scripts/cargar-proveedores-categorias.js --aplicar  → aplica en una transacción
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const APLICAR = process.argv.includes('--aplicar');
const aqui = path.dirname(fileURLToPath(import.meta.url));
const datos = JSON.parse(fs.readFileSync(path.join(aqui, 'proveedores-categorias.datos.json'), 'utf-8'));
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim().toUpperCase();
const soloDigitos = (s) => String(s ?? '').replace(/\D/g, '');

const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
await db.query('BEGIN');
try {
  const [ruc] = await q(`select id from "anexo_TipoDocIDE" where "TipoAnexo"='Proveedor' and "Anexo_Documento_IDE"='RUC'`);
  if (!ruc) throw new Error('No existe el tipo de documento RUC de proveedor');
  const esp = new Map((await q(`select id, "Anexo Especialidad" n from "anexo_Especialidad" where "TipoAnexo"='Proveedor'`)).map((e) => [norm(e.n), e.id]));
  const existentes = new Set((await q(`select "NumeroDocIde" d from anexos`)).map((a) => soloDigitos(a.d)).filter((d) => d.length >= 8));
  let creados = 0, yaExistian = 0, sinEsp = 0, importe = 0;
  const sinEspecialidad = new Map();
  for (const d of datos) {
    if (existentes.has(d.ruc)) { yaExistian++; continue; }
    const idEsp = d.especialidad ? esp.get(norm(d.especialidad)) ?? null : null;
    if (!idEsp) { sinEsp++; sinEspecialidad.set(d.especialidad ?? '(vacía)', (sinEspecialidad.get(d.especialidad ?? '(vacía)') ?? 0) + 1); }
    await db.query(
      `insert into anexos ("NumeroDocIde","Anexo","NombreComercial","Direccion","Contacto","Telefono","Correo","AnexoEspecialidadId","AnexoTipoDocIdeId",estado,"tipoAnexo")
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'Proveedor')`,
      [d.ruc, d.razon, d.comercial, d.direccion, d.contacto, d.telefono, d.correo, idEsp, ruc.id, d.activo],
    );
    existentes.add(d.ruc);
    creados++;
    importe += d.importe;
  }
  console.log({ enArchivo: datos.length, creados, yaExistian, sinEspecialidad: sinEsp, importeComprasS: importe.toFixed(2) });
  if (sinEspecialidad.size) console.log('Especialidades que no existen en la base:', Object.fromEntries(sinEspecialidad));
  console.table(await q(`select a."tipoAnexo", count(*) from anexos a group by 1 order by 1`));
  await db.query(APLICAR ? 'COMMIT' : 'ROLLBACK');
  console.log(APLICAR ? '\nAPLICADO.' : '\nSIMULACIÓN: se revirtió. Agrega --aplicar.');
} catch (e) {
  await db.query('ROLLBACK').catch(() => {});
  console.error('ERROR:', e.message);
  process.exitCode = 1;
} finally {
  await db.end();
}
