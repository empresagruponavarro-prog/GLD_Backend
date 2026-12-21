import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { DB, type Database } from '../../../prisma/prisma.module.js';
import { AlmacenSql, I, IN, T, sqlTag } from '../../almacen/shared/almacen-sql.js';
import { leerLibro } from '../importacion/leer-libro.js';
import type { ArchivoExcel } from '../importacion/importacion.handler.js';
import { hoyLima } from '../shared/obra-shared.js';
import type { DocumentoImportadoDto, ObraImportacionDto, ResumenImportacionDocumentosDto, VistaPreviaDocumentosDto } from './documentos-control.dto.js';
import { claveDeObra, interpretarLibroDocumentos } from './excel-documentos.js';

interface CentroCostoMini {
  id: number;
  centro_costo: string;
  id_cliente: number | null;
  controles: number;
}

/**
 * Carga inicial de los documentos por obra desde «LISTA DE DOCUMENTOS.xlsx» (plan 20, F7, RN-67). La vista previa no escribe nada; lo que no se
 * reconoce (obras, textos de estado) se lista y no se inventa. Una obra que ya tiene su control activo se omite: la carga inicial no pisa lo
 * que Oficina Técnica ya registró.
 */
@Injectable()
export class ImportarDocumentosHandler {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly sql: AlmacenSql,
  ) {}

  async vistaPrevia(archivo: ArchivoExcel | undefined): Promise<VistaPreviaDocumentosDto> {
    const a = await this.analizar(archivo);
    return { archivo: archivo!.originalname, importable: a.obras.some((o) => o.resultado === 'LISTA'), resumen: a.resumen, obras: a.obras, hojas: a.hojas, importado: false };
  }

  async importar(archivo: ArchivoExcel | undefined, usuario: string, hoy: string = hoyLima()): Promise<VistaPreviaDocumentosDto> {
    const a = await this.analizar(archivo);
    const listas = a.obras.filter((o) => o.resultado === 'LISTA' && o.id_centro_costo !== null);
    if (listas.length === 0) {
      throw new BadRequestException({ message: 'Ninguna obra del archivo se puede cargar: revise los nombres y las listas de documentos de sus clientes', obras: a.obras });
    }
    const q = sqlTag(this.sql);
    await this.db.transaction(async (tx) => {
      for (const o of listas) {
        const idCc = o.id_centro_costo as number;
        await q.run(tx)`
          WITH nuevos AS (
            INSERT INTO obra_documento_control (id_centro_costo, id_documento_exigido, codigo, nombre, regla, dias, orden, estado, actualizado_por)
            SELECT ${idCc}::int, e.id, e.codigo, e.nombre, e.regla, e.dias, e.orden, 'PENDIENTE', ${usuario}::text
              FROM documento_exigido e JOIN "CentroCostos" cc ON cc.id_anexo = e.id_cliente
             WHERE cc.id = ${idCc}::int AND e.activo
            ON CONFLICT (id_centro_costo, codigo) DO NOTHING
            RETURNING id)
          INSERT INTO obra_documento_evento (id_control, estado_anterior, estado_nuevo, comentario, usuario)
          SELECT id, NULL, 'PENDIENTE', 'Carga inicial desde Excel', ${usuario}::text FROM nuevos`;
        for (const d of o.documentos) {
          if (d.estado === 'PENDIENTE') continue;
          await q.run(tx)`
            UPDATE obra_documento_control
               SET estado = ${d.estado}::text, motivo_no_aplica = NULLIF(${d.motivo ?? ''}::text, ''), fecha_estado = ${hoy}::date, actualizado_por = ${usuario}::text, updated_at = now()
             WHERE id_centro_costo = ${idCc}::int AND codigo = ${d.codigo}::text`;
          await q.run(tx)`
            INSERT INTO obra_documento_evento (id_control, estado_anterior, estado_nuevo, comentario, usuario)
            SELECT id, 'PENDIENTE', ${d.estado}::text, ${`Carga inicial desde Excel${d.motivo ? ': ' + d.motivo : ''}`}::text, ${usuario}::text
              FROM obra_documento_control WHERE id_centro_costo = ${idCc}::int AND codigo = ${d.codigo}::text`;
        }
      }
    });
    return { archivo: archivo!.originalname, importable: true, resumen: a.resumen, obras: a.obras, hojas: a.hojas, importado: true };
  }

  private async analizar(archivo: ArchivoExcel | undefined): Promise<{ obras: ObraImportacionDto[]; resumen: ResumenImportacionDocumentosDto; hojas: string[] }> {
    if (!archivo?.buffer?.length) throw new BadRequestException('Falta el archivo .xlsx (campo «archivo»)');
    let hojas;
    try {
      hojas = interpretarLibroDocumentos(await leerLibro(archivo.buffer));
    } catch {
      throw new BadRequestException('No se pudo leer el archivo: debe ser un libro .xlsx válido');
    }
    if (hojas.length === 0) {
      throw new BadRequestException('El libro no trae las hojas TAMBO, ARUMA o MASS con la fila de títulos «EST.»');
    }

    const q = sqlTag(this.sql);
    const ccs = await q.rows<CentroCostoMini>({ id: I, centro_costo: T, id_cliente: IN, controles: I })`
      SELECT cc.id, cc.centro_costo::text AS centro_costo, cc.id_anexo AS id_cliente,
             (SELECT count(*)::int FROM obra_documento_control d WHERE d.id_centro_costo = cc.id) AS controles
        FROM "CentroCostos" cc WHERE cc.centro_costo IS NOT NULL`;
    const claves = ccs.map((c) => ({ c, clave: claveDeObra(c.centro_costo) }));
    const nombres = await q.rows<{ codigo: string; nombre: string; id_cliente: number }>({ codigo: T, nombre: T, id_cliente: I })`
      SELECT codigo::text AS codigo, nombre::text AS nombre, id_cliente FROM documento_exigido WHERE activo`;
    const lista = new Map<string, string>(); // `${cliente}:${codigo}` → nombre
    for (const n of nombres) lista.set(`${n.id_cliente}:${n.codigo}`, n.nombre);

    const obras: ObraImportacionDto[] = [];
    for (const h of hojas) {
      for (const f of h.obras) {
        const clave = claveDeObra(f.obra);
        let candidatos = claves.filter((x) => x.clave === clave);
        // Sin coincidencia exacta se acepta que el nombre del Excel esté contenido en el del centro de costos (o al revés), si es una sola obra.
        if (candidatos.length === 0 && clave.length >= 6) candidatos = claves.filter((x) => x.clave.includes(clave) || clave.includes(x.clave));
        const base: ObraImportacionDto = { hoja: h.hoja, fila: f.fila, obra: f.obra, resultado: 'LISTA', id_centro_costo: null, centro_costo: null, documentos: [], no_reconocidos: f.noReconocidos.map((n) => `${n.codigo}: «${n.texto}»`) };
        if (candidatos.length === 0) {
          obras.push({ ...base, resultado: 'NO_ENCONTRADA' });
          continue;
        }
        if (candidatos.length > 1) {
          obras.push({ ...base, resultado: 'AMBIGUA', centro_costo: candidatos.map((x) => x.c.centro_costo).join(' · ') });
          continue;
        }
        const cc = candidatos[0].c;
        const ident = { id_centro_costo: cc.id, centro_costo: cc.centro_costo };
        if (cc.controles > 0) {
          obras.push({ ...base, ...ident, resultado: 'YA_TIENE_CONTROL' });
          continue;
        }
        const documentos: DocumentoImportadoDto[] = [];
        for (const [codigo, e] of Object.entries(f.documentos)) {
          const nombre = cc.id_cliente === null ? undefined : lista.get(`${cc.id_cliente}:${codigo}`);
          if (nombre !== undefined) documentos.push({ codigo, nombre, estado: e.estado, motivo: e.motivo ?? null });
        }
        const clienteConLista = cc.id_cliente !== null && [...lista.keys()].some((k) => k.startsWith(`${cc.id_cliente}:`));
        obras.push({ ...base, ...ident, resultado: clienteConLista ? 'LISTA' : 'SIN_LISTA_CLIENTE', documentos: clienteConLista ? documentos : [] });
      }
    }

    // Una misma obra no puede venir de dos filas: la segunda se avisa como ambigua.
    const vistas = new Set<number>();
    for (const o of obras) {
      if (o.resultado !== 'LISTA' || o.id_centro_costo === null) continue;
      if (vistas.has(o.id_centro_costo)) o.resultado = 'AMBIGUA';
      else vistas.add(o.id_centro_costo);
    }
    const cuenta = (r: ObraImportacionDto['resultado']) => obras.filter((o) => o.resultado === r).length;
    const resumen: ResumenImportacionDocumentosDto = {
      obras_en_excel: obras.length,
      listas: cuenta('LISTA'),
      no_encontradas: cuenta('NO_ENCONTRADA'),
      ambiguas: cuenta('AMBIGUA'),
      sin_lista_cliente: cuenta('SIN_LISTA_CLIENTE'),
      ya_tienen_control: cuenta('YA_TIENE_CONTROL'),
      documentos: obras.filter((o) => o.resultado === 'LISTA').reduce((s, o) => s + o.documentos.length, 0),
      no_reconocidos: obras.reduce((s, o) => s + o.no_reconocidos.length, 0),
    };
    return { obras, resumen, hojas: hojas.map((h) => h.hoja) };
  }
}
