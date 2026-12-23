import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { AuthUser } from '../../../platform/auth/jwt/auth-user.js';
import { exigirTrabajadorVinculado, trabajadorDelUsuario } from '../../../platform/auth/usuarios/trabajador-del-usuario.js';
import { DB, type Database } from '../../../prisma/prisma.module.js';
import { AlmacenSql, I, sqlTag, type Tx } from '../../almacen/shared/almacen-sql.js';
import { conflictosPorOrigen } from '../compromisos/cobertura-origen.js';
import { ConciliarCompromisosService } from '../compromisos/conciliar-compromisos.service.js';
import { aplicarAdjudicacion } from '../cotizaciones-ppto/aplicar-adjudicacion.js';
import { bloquearPresupuesto, type PresupuestoBloqueado } from '../cotizaciones-ppto/contexto-ppto.js';
import { exigirMotivoSobreMeta } from '../cotizaciones-ppto/motivo-sobre-meta.js';
import { cargarProcura, type DatosProcura, type PaqueteProcura } from './carga-procura.js';
import type { ConfirmacionResponseDto, ConfirmarGanadorDto, ObservarPropuestaDto, ProponerGanadorDto, ProponerOrdenInternaDto } from './confirmacion.dto.js';
import type { ResumenProcuraDto } from './paquetes.dto.js';
import { PaquetesHandler } from './paquetes.handler.js';
import { validarConfirmacion, validarConfirmacionInterna, validarObservacion, validarOrdenInterna, validarPropuesta, validarRetiro, type PaqueteParaDecidir } from './shared/estado-paquete.js';

interface Contexto {
  ppto: PresupuestoBloqueado;
  paquete: PaqueteProcura;
  datos: DatosProcura;
  decidir: PaqueteParaDecidir;
}

/**
 * Propuesta y confirmación del ganador de un paquete (plan 13, RN-14 a RN-19). Procura propone; el jefe de procura confirma —y ahí, en
 * la misma transacción, el ganador queda en los ítems y nacen el FUR y sus órdenes `REGISTRADO`— u observa con un motivo. Toda
 * escritura bloquea el presupuesto (`FOR UPDATE`) y la respuesta se arma **después del commit**.
 */
@Injectable()
export class ConfirmacionHandler {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly sql: AlmacenSql,
    private readonly conciliacion: ConciliarCompromisosService,
    private readonly paquetes: PaquetesHandler,
  ) {}

  async proponer(idPresupuesto: number, idPaquete: number, dto: ProponerGanadorDto, user?: AuthUser): Promise<ResumenProcuraDto> {
    await this.escribir(idPresupuesto, idPaquete, async (tx, c) => {
      validarPropuesta(
        c.decidir,
        c.paquete.cotizaciones.find((x) => x.id === dto.id_cotizacion),
      );
      const comentario = await exigirMotivoSobreMeta(
        this.sql,
        tx,
        { idPaquete, idCotizacion: dto.id_cotizacion, idsItem: this.porAdjudicar(c) },
        dto.motivo,
      );
      await sqlTag(this.sql).run(tx)`
        UPDATE ppto_paquete
           SET id_cotizacion_propuesta = ${dto.id_cotizacion}::int, propuesto_por = ${user?.usuario ?? 'SISTEMA'}::text, propuesto_en = now(),
               comentario_propuesta = NULLIF(${comentario ?? ''}::text, ''),
               observado_por = NULL, observado_en = NULL, motivo_observacion = NULL, updated_at = now()
         WHERE id = ${idPaquete}::int`;
    });
    return this.paquetes.resumen(idPresupuesto);
  }

  /** Plan 18 (RN-16): procura deja la orden interna de un paquete de personal propio pendiente del jefe de procura. */
  async proponerOrdenInterna(idPresupuesto: number, idPaquete: number, dto: ProponerOrdenInternaDto, user?: AuthUser): Promise<ResumenProcuraDto> {
    await this.escribir(idPresupuesto, idPaquete, async (tx, c) => {
      validarOrdenInterna(c.decidir);
      await sqlTag(this.sql).run(tx)`
        UPDATE ppto_paquete
           SET orden_interna_monto = ${dto.monto.toFixed(2)}::numeric, orden_interna_por = ${user?.usuario ?? 'SISTEMA'}::text, orden_interna_en = now(),
               comentario_propuesta = NULLIF(${dto.comentario ?? ''}::text, ''),
               observado_por = NULL, observado_en = NULL, motivo_observacion = NULL, updated_at = now()
         WHERE id = ${idPaquete}::int`;
    });
    return this.paquetes.resumen(idPresupuesto);
  }

  async retirar(idPresupuesto: number, idPaquete: number): Promise<ResumenProcuraDto> {
    await this.escribir(idPresupuesto, idPaquete, async (tx, c) => {
      validarRetiro(c.decidir);
      await sqlTag(this.sql).run(tx)`
        UPDATE ppto_paquete SET id_cotizacion_propuesta = NULL, propuesto_por = NULL, propuesto_en = NULL, comentario_propuesta = NULL,
               orden_interna_monto = NULL, orden_interna_por = NULL, orden_interna_en = NULL, updated_at = now()
         WHERE id = ${idPaquete}::int`;
    });
    return this.paquetes.resumen(idPresupuesto);
  }

  async observar(idPresupuesto: number, idPaquete: number, dto: ObservarPropuestaDto, user?: AuthUser): Promise<ResumenProcuraDto> {
    await this.escribir(idPresupuesto, idPaquete, async (tx, c) => {
      const motivo = validarObservacion(c.decidir, dto.motivo);
      // Quién había propuesto se conserva: la observación es la respuesta a esa propuesta.
      await sqlTag(this.sql).run(tx)`
        UPDATE ppto_paquete
           SET id_cotizacion_propuesta = NULL, orden_interna_monto = NULL, orden_interna_por = NULL, orden_interna_en = NULL,
               observado_por = ${user?.usuario ?? 'SISTEMA'}::text, observado_en = now(),
               motivo_observacion = ${motivo}::text, updated_at = now()
         WHERE id = ${idPaquete}::int`;
    });
    return this.paquetes.resumen(idPresupuesto);
  }

  async confirmar(idPresupuesto: number, idPaquete: number, dto: ConfirmarGanadorDto, user?: AuthUser): Promise<ConfirmacionResponseDto> {
    const compromisos = await this.escribir(idPresupuesto, idPaquete, async (tx, c) => {
      if (c.paquete.modalidad === 'PERSONAL_PROPIO') return this.confirmarInterna(tx, c, user);
      const elegida = dto.id_cotizacion ?? c.paquete.idPropuesta;
      // Una cotización ajena al paquete con propuesta pendiente es «la propuesta cambió», no un dato mal formado.
      const cotizacion =
        c.paquete.cotizaciones.find((x) => x.id === elegida) ??
        (elegida !== null && c.paquete.idPropuesta !== null ? { id: elegida, desactualizada: false } : undefined);
      validarConfirmacion(c.decidir, cotizacion);
      const idCotizacion = c.paquete.idPropuesta!;
      // Quien confirma firma el FUR con su trabajador vinculado (RN-18).
      if (user) await trabajadorDelUsuario(tx.orm.public, user.id, user.usuario);
      else exigirTrabajadorVinculado(null, '(sin sesión)');

      const q = sqlTag(this.sql);
      const lineas = await q.rows<{ id: number; id_ppto_item: number }>({ id: I, id_ppto_item: I }, tx)`
        SELECT id, id_ppto_item FROM ppto_cotizacion_detalle WHERE id_cotizacion = ${idCotizacion}::int AND cotiza`;
      const lineaDeItem = new Map(lineas.map((l) => [l.id_ppto_item, l.id]));
      const comentario = c.paquete.propuesta?.comentario ?? null;
      await aplicarAdjudicacion(this.sql, tx, {
        presupuesto: c.ppto,
        cambios: this.porAdjudicar(c).map((idItem) => ({ idItem, idCotDetalle: lineaDeItem.get(idItem)! })),
        usuario: user?.usuario ?? 'SISTEMA',
        comentario,
      });

      const propios = new Set(c.datos.items.filter((i) => i.idPaquete === idPaquete).map((i) => i.id));
      const conflictos = (await conflictosPorOrigen(this.sql, c.ppto.codigo, tx)).filter((x) => propios.has(x.id_ppto_item));
      if (conflictos.length > 0) {
        const lista = conflictos.slice(0, 5).map((x) => `${x.codigo} (${x.documentos.join(', ')})`).join('; ');
        throw new ConflictException({
          codigo: 'COMPROMISO_EN_CONFLICTO',
          message: `Una versión anterior ya pidió ${conflictos.length} ítem(s) a otro proveedor: ${lista}. Anule esas órdenes o confirme al mismo proveedor`,
        });
      }

      await this.conciliacion.liberarFursSinOrden(tx, c.ppto, idPaquete, `Orden anulada: se confirma de nuevo la categoría ${c.paquete.nombre}`);
      const emitidos = await this.conciliacion.conciliar(tx, c.ppto, user, idPaquete);
      await q.run(tx)`
        UPDATE ppto_paquete
           SET id_cotizacion_propuesta = NULL, confirmado_por = ${user?.usuario ?? 'SISTEMA'}::text, confirmado_en = now(),
               observado_por = NULL, observado_en = NULL, motivo_observacion = NULL, updated_at = now()
         WHERE id = ${idPaquete}::int`;
      return emitidos;
    });
    return { ...(await this.paquetes.resumen(idPresupuesto)), compromisos };
  }

  // ---------------------------------------------------------------- privado

  /** Plan 18 (RN-16): confirma la orden interna propuesta: nacen el FUR y la OS interna, y el paquete queda confirmado. */
  private async confirmarInterna(tx: Tx, c: Contexto, user?: AuthUser) {
    const monto = validarConfirmacionInterna(c.decidir);
    // Quien confirma firma el FUR con su trabajador vinculado (RN-18).
    if (user) await trabajadorDelUsuario(tx.orm.public, user.id, user.usuario);
    else exigirTrabajadorVinculado(null, '(sin sesión)');
    const emitido = await this.conciliacion.emitirOrdenInterna(tx, c.ppto, user, c.paquete.id, monto);
    await sqlTag(this.sql).run(tx)`
      UPDATE ppto_paquete
         SET orden_interna_monto = NULL, orden_interna_por = NULL, orden_interna_en = NULL, confirmado_por = ${user?.usuario ?? 'SISTEMA'}::text,
             confirmado_en = now(), observado_por = NULL, observado_en = NULL, motivo_observacion = NULL, updated_at = now()
       WHERE id = ${c.paquete.id}::int`;
    return { creados: [emitido], actualizados: [], anulados: [], sin_cambio: 0 };
  }

  /** Ítems con cantidad del paquete que todavía no tienen una orden registrada. */
  private porAdjudicar(c: Contexto): number[] {
    return c.datos.items.filter((i) => i.idPaquete === c.paquete.id && i.cantidad > 0 && !i.cubierto).map((i) => i.id);
  }

  private async escribir<T>(idPresupuesto: number, idPaquete: number, trabajo: (tx: Tx, c: Contexto) => Promise<T>): Promise<T> {
    return this.db.transaction(async (tx) => {
      const ppto = await bloquearPresupuesto(this.sql, tx, idPresupuesto);
      const datos = (await cargarProcura(this.sql, [ppto], tx)).get(ppto.id);
      const paquete = datos?.paquetes.find((p) => p.id === idPaquete);
      if (!datos || !paquete) throw new NotFoundException(`Paquete ${idPaquete} no encontrado en el presupuesto ${idPresupuesto}`);
      const decidir: PaqueteParaDecidir = {
        estadoPpto: ppto.estado,
        nombre: paquete.nombre,
        modalidad: paquete.modalidad,
        items: datos.items.filter((i) => i.idPaquete === paquete.id),
        idPropuesta: paquete.idPropuesta,
        ordenInternaMonto: paquete.ordenInterna?.monto ?? null,
      };
      return trabajo(tx, { ppto, paquete, datos, decidir });
    });
  }
}
