import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { AuthUser } from '../../../platform/auth/jwt/auth-user.js';
import { DB, type Database } from '../../../prisma/prisma.module.js';
import { AlmacenSql, B, I, T, TN, sqlTag } from '../../almacen/shared/almacen-sql.js';
import { errorDeFecha } from '../../documentos/comprobantes/comprobantes.reglas.js';
import { hoyLima } from '../../operaciones-obra/shared/obra-shared.js';
import { leerLineasOrden } from '../shared/datos.js';
import { ValorizacionHandler } from '../valorizacion/valorizacion.handler.js';
import type { ConformidadDto, DarConformidadDto } from './conformidad.dto.js';

const SPEC = { id: I, numero: T, id_documento_origen: I, numero_orden: TN, proveedor: TN, centro_costo: TN, fecha: T, dada_por: T, observacion: TN, cerro_contrato: B };

const MOTIVO_CIERRE = 'CONFORMIDAD DEL SERVICIO';

/**
 * Conformidad de una orden de servicio (plan 20, F6; RN-09 a RN-12): el residente o Almacén confirma que el servicio se cumplió. No mueve
 * stock. Con varias valorizaciones no aplica (el avance va por las cuotas); en una OS de pago simple con 100 % de adelanto cierra el
 * contrato en la misma transacción, con una única cuota final al 100 % de avance.
 */
@Injectable()
export class ConformidadHandler {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly sql: AlmacenSql,
    private readonly valorizaciones: ValorizacionHandler,
  ) {}

  async listar(idDocumentoOrigen?: number): Promise<ConformidadDto[]> {
    const idOrden = idDocumentoOrigen ?? 0;
    return sqlTag(this.sql).rows<ConformidadDto>(SPEC)`
      SELECT c.id, c.numero::text AS numero, c.id_documento_origen, COALESCE(NULLIF(o.numero_documento, ''), NULLIF(o.numero_oc, ''))::text AS numero_orden,
             COALESCE(pr."NombreComercial", pr."Anexo")::text AS proveedor, cc.centro_costo::text AS centro_costo, c.fecha::text AS fecha,
             c.dada_por::text AS dada_por, c.observacion, c.cerro_contrato
        FROM conformidad_servicio c
        JOIN "documentosOrigen" o ON o.id = c.id_documento_origen
        LEFT JOIN anexos pr ON pr.id = o.id_anexo
        LEFT JOIN "CentroCostos" cc ON cc.id = o.id_centro_costo
       WHERE (${idOrden}::int = 0 OR c.id_documento_origen = ${idOrden}::int)
       ORDER BY c.id DESC LIMIT 200`;
  }

  async dar(dto: DarConformidadDto, user?: AuthUser): Promise<ConformidadDto> {
    const quien = user?.usuario ?? 'SISTEMA';
    const hoy = hoyLima();
    const fecha = dto.fecha ?? hoy;
    const errFecha = errorDeFecha(fecha, hoy);
    if (errFecha) throw new BadRequestException(errFecha.replace('emisión', 'conformidad'));
    const id = await this.db.transaction(async (tx) => {
      const q = sqlTag(this.sql);
      const [o] = await q.rows<{ id: number; clase: string | null; estado: string; interna: boolean }>({ id: I, clase: TN, estado: T, interna: B }, tx)`
        SELECT id, clase_documento::text AS clase, estado::text AS estado, interna FROM "documentosOrigen" WHERE id = ${dto.id_documento_origen}::int FOR UPDATE`;
      if (!o) throw new NotFoundException(`La orden ${dto.id_documento_origen} no existe`);
      if (o.clase !== 'ORDEN_SERVICIO') throw new ConflictException({ codigo: 'SOLO_ORDEN_DE_SERVICIO', message: 'La conformidad es de las órdenes de servicio; las compras se reciben en almacén' });
      if (o.estado !== 'REGISTRADO') throw new ConflictException({ codigo: 'DOCUMENTO_NO_REGISTRADO', message: 'La orden no está registrada: no admite conformidad' });
      if (o.interna) throw new ConflictException({ codigo: 'ORDEN_INTERNA', message: 'Una orden interna no lleva conformidad' });
      const [previa] = await q.rows<{ numero: string }>({ numero: T }, tx)`SELECT numero::text AS numero FROM conformidad_servicio WHERE id_documento_origen = ${o.id}::int`;
      if (previa) throw new ConflictException({ codigo: 'YA_CONFORME', message: `La orden ya tiene la conformidad ${previa.numero}` });

      const [c] = await q.rows<{ id: number; estado: string; adelanto: string; n: number }>({ id: I, estado: T, adelanto: T, n: I }, tx)`
        SELECT id, estado::text AS estado, adelanto_porcentaje::text AS adelanto, numero_valorizaciones AS n FROM contrato_valorizacion WHERE id_documento_origen = ${o.id}::int`;
      if (c && c.n > 1) {
        throw new ConflictException({ codigo: 'CONFORMIDAD_NO_APLICA', message: 'La orden tiene varias valorizaciones: su avance se aprueba en cada cuota, no con una conformidad (RN-10)' });
      }
      // RN-11: pago simple con 100 % de adelanto: la conformidad liquida el contrato.
      const cierra = c !== undefined && Number(c.adelanto) >= 99.995 && c.estado !== 'LIQUIDADO';
      if (cierra && c.estado === 'BORRADOR') {
        throw new ConflictException({ codigo: 'CONTRATO_SIN_VISTOS', message: 'El contrato todavía no tiene los dos vistos (Operaciones y Administración): la conformidad lo cierra, así que primero deben darse' });
      }
      if (cierra && c.estado === 'ANULADO') throw new ConflictException({ codigo: 'CONTRATO_ANULADO', message: 'El contrato de la orden está anulado' });
      if (cierra) {
        const lineas = (await leerLineasOrden(this.sql, o.id, tx)).map((l) => ({ id_orden_detalle: l.id, avance_pct: 100 }));
        const idCuota = await this.valorizaciones.crearEnTx(tx, c.id, { fecha_corte: fecha, lineas, motivo_monto: MOTIVO_CIERRE }, quien);
        await this.valorizaciones.aprobarEnTx(tx, idCuota, quien);
      }

      const numero = await this.siguienteNumero(tx);
      const [fila] = await q.rows<{ id: number }>({ id: I }, tx)`
        INSERT INTO conformidad_servicio (numero, id_documento_origen, fecha, dada_por, observacion, cerro_contrato)
        VALUES (${numero}::text, ${o.id}::int, ${fecha}::date, ${quien}::text, NULLIF(${dto.observacion ?? ''}::text, ''), ${cierra}::boolean)
        RETURNING id`;
      return fila.id;
    });
    const [dada] = (await this.listar()).filter((x) => x.id === id);
    return dada;
  }

  /** `CS-000001`: la serie nace en el primer uso, sin depender de que la migración la haya sembrado. */
  private async siguienteNumero(tx: Parameters<Parameters<Database['transaction']>[0]>[0]): Promise<string> {
    const [row] = await sqlTag(this.sql).rows<{ ultimo: number }>({ ultimo: I }, tx)`
      INSERT INTO almacen_correlativo (serie, ultimo) VALUES ('CS', 1) ON CONFLICT (serie) DO UPDATE SET ultimo = almacen_correlativo.ultimo + 1 RETURNING ultimo`;
    return `CS-${String(row.ultimo).padStart(6, '0')}`;
  }
}
