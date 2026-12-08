import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { AuthUser } from '../../../platform/auth/jwt/auth-user.js';
import { DB, type Database } from '../../../prisma/prisma.module.js';
import { AlmacenSql, I, T, TN, sqlTag } from '../../almacen/shared/almacen-sql.js';
import type { ReversionProcuraDto } from './reversiones-procura.dto.js';

/** Cuántas se listan como máximo; las pendientes de revisar son pocas. */
const MAXIMO = 100;

type Fila = Omit<ReversionProcuraDto, 'documentos'> & { documentos: string };

/**
 * Aviso a Administración y Tesorería de las órdenes que Procura anuló al revertir una adjudicación (plan 16, RN-15b). El sistema no
 * envía correos: es una lista interna con «Marcar como revisado», que vale para toda el área. Las reversiones sin órdenes no avisan.
 */
@Injectable()
export class ReversionesProcuraHandler {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly sql: AlmacenSql,
  ) {}

  async list(soloPendientes: boolean): Promise<ReversionProcuraDto[]> {
    return this.leer(soloPendientes, 0);
  }

  /** Marcar de nuevo no cambia quién la revisó primero. */
  async revisar(id: number, user?: AuthUser): Promise<ReversionProcuraDto> {
    await this.db.transaction(async (tx) => {
      await sqlTag(this.sql).run(tx)`
        UPDATE ppto_paquete_reversion SET revisado_por = ${user?.usuario ?? 'SISTEMA'}::text, revisado_en = now()
         WHERE id = ${id}::int AND revisado_en IS NULL AND json_array_length(documentos) > 0`;
    });
    const [fila] = await this.leer(false, id);
    if (!fila) throw new NotFoundException(`Aviso de reversión ${id} no encontrado`);
    return fila;
  }

  private async leer(soloPendientes: boolean, id: number): Promise<ReversionProcuraDto[]> {
    const filas = await sqlTag(this.sql).rows<Fila>({
      id: I, presupuesto: T, centro_costo: TN, paquete: T, motivo: T, usuario: T, creado_en: T, revisado_por: TN, revisado_en: TN, documentos: T,
    })`
      SELECT v.id, COALESCE(p."IdPresupuesto", '')::text AS presupuesto, cc.centro_costo::text AS centro_costo, v.paquete::text AS paquete,
             v.motivo, v.usuario::text AS usuario, v.creado_en::text AS creado_en, v.revisado_por::text AS revisado_por,
             v.revisado_en::text AS revisado_en, v.documentos::text AS documentos
        FROM ppto_paquete_reversion v
        JOIN "ppto_Principal" p ON p.id = v.id_presupuesto
        LEFT JOIN "CentroCostos" cc ON cc.id = p.id_centro_costo
       WHERE json_array_length(v.documentos) > 0
         AND (${id}::int = 0 OR v.id = ${id}::int)
         AND (NOT ${soloPendientes}::boolean OR v.revisado_en IS NULL)
       ORDER BY v.id DESC
       LIMIT ${MAXIMO}::int`;
    return filas.map((f) => ({ ...f, documentos: JSON.parse(f.documentos) as ReversionProcuraDto['documentos'] }));
  }
}
