// Registra en anexos, SIN TIPO (ni proveedor ni cliente), los RUC emisores del Excel de compras Sep-Nov 2026
// que no existen en la base (scripts/compras-sin-tipo.datos.json, 344 RUC). Se clasifican después desde Anexos
// (filtro "Seleccionar (sin tipo)").
// - Solo inserta si NO existe ya un anexo con ese número de documento (idempotente).
// - Tipo de documento = RUC. Sin especialidad, dirección, contacto ni correo (el Excel de compras no los trae).
//
//   node scripts/cargar-anexos-sin-tipo.js            → simulación (revierte)
//   node scripts/cargar-anexos-sin-tipo.js --aplicar  → aplica en una transacción
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const APLICAR = process.argv.includes('--aplicar');
const aqui = path.dirname(fileURLToPath(import.meta.url));
const datos = JSON.parse(fs.readFileSync(path.join(aqui, 'compras-sin-tipo.datos.json'), 'utf-8'));
const soloDigitos = (s) => String(s ?? '').replace(/\D/g, '');

const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
await db.query('BEGIN');
try {
  const [ruc] = await q(`select id from "anexo_TipoDocIDE" where "TipoAnexo"='Proveedor' and "Anexo_Documento_IDE"='RUC'`);
  if (!ruc) throw new Error('No existe el tipo de documento RUC');
  const existentes = new Set((await q(`select "NumeroDocIde" d from anexos`)).map((a) => soloDigitos(a.d)).filter((d) => d.length >= 8));
  let creados = 0, yaExistian = 0, importe = 0;
  for (const d of datos) {
    if (existentes.has(d.ruc)) { yaExistian++; continue; }
    await db.query(
      `insert into anexos ("NumeroDocIde","Anexo","AnexoTipoDocIdeId",estado,"tipoAnexo") values ($1,$2,$3,true,null)`,
      [d.ruc, d.razon, ruc.id],
    );
    existentes.add(d.ruc);
    creados++;
    importe += d.importe;
  }
  console.log({ enArchivo: datos.length, creados, yaExistian, importeComprasS: importe.toFixed(2) });
  console.table(await q(`select coalesce("tipoAnexo",'(sin tipo)') tipo, count(*) from anexos group by 1 order by 1`));
  await db.query(APLICAR ? 'COMMIT' : 'ROLLBACK');
  console.log(APLICAR ? '\nAPLICADO.' : '\nSIMULACIÓN: se revirtió. Agrega --aplicar.');
} catch (e) {
  await db.query('ROLLBACK').catch(() => {});
  console.error('ERROR:', e.message);
  process.exitCode = 1;
} finally {
  await db.end();
}
