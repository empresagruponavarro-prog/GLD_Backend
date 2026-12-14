import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { borrarDeCarpeta, normalizarNombre, rutaEnCarpeta } from '../../../platform/archivos/archivos.js';
import type { AuthUser } from '../../../platform/auth/jwt/auth-user.js';
import { DB, type Database } from '../../../prisma/prisma.module.js';
import { AlmacenSql, B, I, T, sqlTag, type Tx } from '../../almacen/shared/almacen-sql.js';
import { bloquearRequerimiento } from '../shared/requerimiento-eventos.js';
import { carpetaCotizacion, errorArchivo, tipoDeArchivo } from './archivos-cotizacion.js';
import type { ArchivoCotizacionDto } from './cotizacion.dto.js';

/** Archivo recibido por multer (ya guardado en disco). */
export interface ArchivoRecibido {
  filename: string;
  originalname: string;
  size: number;
}

@Injectable()
export class ArchivosCotizacionHandler {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly sql: AlmacenSql,
  ) {}

  /** Guarda un archivo ya escrito en disco por multer; si la línea no lo admite, lo borra. */
  async adjuntar(idFur: number, idCot: number, idDet: number, file: ArchivoRecibido | undefined, user?: AuthUser): Promise<ArchivoCotizacionDto> {
    if (!file) throw new BadRequestException('Adjunte la foto o el PDF en el campo «archivo»');
    const clave = `${carpetaCotizacion(idCot)}/${file.filename}`;
    const nombre = normalizarNombre(file.originalname).slice(-200);
    const tipo = tipoDeArchivo(file.filename);
    try {
      return await this.db.transaction(async (tx) => {
        const q = sqlTag(this.sql);
        await this.exigirEnviado(tx, idFur);
        // La línea se bloquea para que dos subidas a la vez no pasen del límite.
        const [linea] = await q.rows<{ tipo_producto: string; cotiza: boolean }>({ tipo_producto: T, cotiza: B }, tx)`
          SELECT p.tipo_producto::text AS tipo_producto, x.cotiza
            FROM cotizacion_detalle x
            JOIN cotizacion c ON c.id = x.id_cotizacion
            JOIN requerimiento_detalle d ON d.id = x.id_requerimiento_detalle
            JOIN producto p ON p.id = d.id_producto
           WHERE x.id = ${idDet}::int AND c.id = ${idCot}::int AND c.id_requerimiento = ${idFur}::int
             FOR UPDATE OF x`;
        if (!linea) throw new NotFoundException('El ítem no existe en esa cotización');
        const [n] = await q.rows<{ fotos: number; fichas: number }>({ fotos: I, fichas: I }, tx)`
          SELECT count(*) FILTER (WHERE tipo = 'FOTO')::int AS fotos, count(*) FILTER (WHERE tipo = 'FICHA')::int AS fichas
            FROM cotizacion_detalle_archivo WHERE id_cotizacion_detalle = ${idDet}::int`;
        const error = errorArchivo({ tipoProducto: linea.tipo_producto, cotiza: linea.cotiza, fotos: n.fotos, fichas: n.fichas }, tipo);
        if (error) throw new ConflictException(error);
        const [a] = await q.rows<{ id: number }>({ id: I }, tx)`
          INSERT INTO cotizacion_detalle_archivo (id_cotizacion_detalle, tipo, archivo_url, nombre, bytes, registrado_por)
          VALUES (${idDet}::int, ${tipo}::text, ${clave}::text, ${nombre}::text, ${file.size}::int, ${user?.usuario ?? 'SISTEMA'}::text)
          RETURNING id`;
        return { id: a.id, tipo, nombre, bytes: file.size };
      });
    } catch (e) {
      await borrarDeCarpeta(carpetaCotizacion(idCot), clave);
      throw e;
    }
  }

  async quitar(idFur: number, idCot: number, idDet: number, idArch: number): Promise<{ deleted: boolean; id: number }> {
    const url = await this.db.transaction(async (tx) => {
      const q = sqlTag(this.sql);
      await this.exigirEnviado(tx, idFur);
      const [a] = await q.rows<{ url: string }>({ url: T }, tx)`
        DELETE FROM cotizacion_detalle_archivo a USING cotizacion_detalle x, cotizacion c
         WHERE a.id = ${idArch}::int AND a.id_cotizacion_detalle = x.id AND x.id = ${idDet}::int
           AND x.id_cotizacion = c.id AND c.id = ${idCot}::int AND c.id_requerimiento = ${idFur}::int
        RETURNING a.archivo_url::text AS url`;
      if (!a) throw new NotFoundException('El archivo no existe en ese ítem');
      return a.url;
    });
    await borrarDeCarpeta(carpetaCotizacion(idCot), url);
    return { deleted: true, id: idArch };
  }

  /** Ruta en disco y nombre de un archivo, para verlo o descargarlo. */
  async archivo(idArch: number): Promise<{ ruta: string; nombre: string }> {
    const [a] = await sqlTag(this.sql).rows<{ url: string; nombre: string; id_cotizacion: number }>({ url: T, nombre: T, id_cotizacion: I })`
      SELECT a.archivo_url::text AS url, a.nombre::text AS nombre, x.id_cotizacion
        FROM cotizacion_detalle_archivo a JOIN cotizacion_detalle x ON x.id = a.id_cotizacion_detalle
       WHERE a.id = ${idArch}::int`;
    if (!a) throw new NotFoundException('El archivo no existe');
    return { ruta: rutaEnCarpeta(carpetaCotizacion(a.id_cotizacion), a.url), nombre: a.nombre };
  }

  private async exigirEnviado(tx: Tx, idFur: number): Promise<void> {
    const fur = await bloquearRequerimiento(this.sql, tx, idFur);
    if (!fur) throw new NotFoundException(`Requerimiento ${idFur} no encontrado`);
    if (fur.estado !== 'ENVIADO') {
      throw new ConflictException(`Las fotos y la ficha solo cambian con el requerimiento ENVIADO (estado actual: ${fur.estado})`);
    }
  }
}
