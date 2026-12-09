import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * El módulo Gerencial debe poder separarse del sistema (plan 18, §9.1):
 *  1. fuera de `features/gerencia/` solo se importa `gerencia/publico.js`;
 *  2. dentro de `gerencia/` no se importan los controladores ni los handlers de otros módulos (solo helpers, `platform/`, `prisma/` y módulos de Nest).
 */
const RAIZ_SRC = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DIR_GERENCIA = resolve(RAIZ_SRC, 'features', 'gerencia');
const PUBLICO = join(DIR_GERENCIA, 'publico.ts');

function archivosTs(dir: string): string[] {
  return readdirSync(dir).flatMap((nombre) => {
    const ruta = join(dir, nombre);
    if (statSync(ruta).isDirectory()) return archivosTs(ruta);
    return ruta.endsWith('.ts') && !ruta.endsWith('.d.ts') ? [ruta] : [];
  });
}

/** Rutas relativas que importa (o reexporta) un archivo, resueltas a archivos `.ts`. */
function importacionesRelativas(archivo: string): string[] {
  const texto = readFileSync(archivo, 'utf8');
  const patron = /(?:^|\n)\s*(?:import|export)\b[^;'"]*?\bfrom\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g;
  const salida: string[] = [];
  for (const m of texto.matchAll(patron)) {
    const esp = m[1] ?? m[2];
    if (esp?.startsWith('.')) salida.push(resolve(dirname(archivo), esp).replace(/\.js$/, '.ts'));
  }
  return salida;
}

const dentro = (ruta: string, dir: string) => ruta === dir || ruta.startsWith(dir + sep);
const mostrar = (ruta: string) => relative(RAIZ_SRC, ruta).split(sep).join('/');

describe('aislamiento del módulo Gerencial', () => {
  const todos = archivosTs(RAIZ_SRC);
  const deGerencia = todos.filter((f) => dentro(f, DIR_GERENCIA));
  const deFuera = todos.filter((f) => !dentro(f, DIR_GERENCIA));

  it('fuera de gerencia/ solo se importa gerencia/publico', () => {
    const infracciones = deFuera.flatMap((f) =>
      importacionesRelativas(f)
        .filter((destino) => dentro(destino, DIR_GERENCIA) && destino !== PUBLICO)
        .map((destino) => `${mostrar(f)} → ${mostrar(destino)}`),
    );
    expect(infracciones).toEqual([]);
  });

  it('gerencia/ no importa controladores ni handlers de otros módulos', () => {
    const infracciones = deGerencia.flatMap((f) =>
      importacionesRelativas(f)
        .filter((destino) => !dentro(destino, DIR_GERENCIA) && /\.(controller|handler)\.ts$/.test(destino))
        .map((destino) => `${mostrar(f)} → ${mostrar(destino)}`),
    );
    expect(infracciones).toEqual([]);
  });

  it('detecta una importación prohibida (la prueba no es vacía)', () => {
    expect(deGerencia.length).toBeGreaterThan(0);
    expect(deGerencia).toContain(PUBLICO);
    expect(importacionesRelativas(PUBLICO)).toContain(join(DIR_GERENCIA, 'gerencia.module.ts'));
  });
});
