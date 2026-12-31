import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { AuthUser } from '../../../platform/auth/jwt/auth-user.js';
import { DB, type Database } from '../../../prisma/prisma.module.js';
import { AlmacenSql, B, I, IN, T, TN, sqlTag, type Tx } from '../../almacen/shared/almacen-sql.js';
import { csv } from '../../almacen/shared/oc-saldos.js';
import { impedimentosDePagoYAlmacen, marcarDocumentoAnulado } from '../../documentos/shared/anular-documento.js';
import { registrarEvento } from '../../requerimientos/shared/requerimiento-eventos.js';
import { impedimentoPorDescuentos, impedimentoPorValorizaciones } from '../../valorizaciones/shared/guardas.js';
import { coberturaPorOrigen } from '../compromisos/cobertura-origen.js';
import { bloquearPresupuesto, leerPresupuesto, type PresupuestoBloqueado } from '../cotizaciones-ppto/contexto-ppto.js';
import { cargarProcura } from './carga-procura.js';
import type { ResumenProcuraDto } from './paquetes.dto.js';
import { PaquetesHandler } from './paquetes.handler.js';
import type { ReversionPreviaDto, RevertirDto } from './reversion.dto.js';
import { exigirPresupuestoAprobado } from './shared/estado-paquete.js';
import { planReversion, type FurReversion, type PlanReversion } from './shared/plan-reversion.js';

interface FurRow {
  id: number;
  numero: string;
  estado: string;
  id_paquete: number | null;
  paquete_item: number | null;
  mezcla: boolean;
}

interface DocumentoRow {
  id: number;
  numero: string;
  clase: string;
  estado: string;
  id_fur: number;
  proveedor: string | null;
  monto: string;
  simbolo: string | null;
}

/**
 * Revertir la adjudicación de un paquete, o de todo el presupuesto (plan 16, RN-11 a RN-16b): anula las órdenes y los FUR que
 * nacieron al confirmar (con las guardas de «Anular documento»), quita el ganador de los ítems, borra las cotizaciones y deja
 * constancia en `ppto_paquete_reversion`. Todo en una transacción y todo o nada. `idPaquete` `null` = todo el presupuesto.
 */
@Injectable()
export class ReversionHandler {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly sql: AlmacenSql,
    private readonly paquetes: PaquetesHandler,
  ) {}

  async vistaPrevia(idPresupuesto: number, idPaquete: number | null): Promise<ReversionPreviaDto> {
    const ppto = await leerPresupuesto(this.sql, idPresupuesto);
    exigirPresupuestoAprobado(ppto.estado);
    const planes = await this.planes(ppto, idPaquete);
    const bloqueos = this.bloqueos(planes, idPaquete);
    return {
      paquetes: planes.map((p) => ({
        ...p.paquete,
        documentos: p.documentos.map(({ numero, clase, proveedor, monto, simbolo }) => ({ numero, clase, proveedor, monto, simbolo })),
        furs: p.furs.map((f) => f.numero),
        cotizaciones: p.cotizaciones,
        adjudicado: p.adjudicado,
      })),
      bloqueos,
      revertible: planes.length > 0 && bloqueos.length === 0,
    };
  }

  async revertir(idPresupuesto: number, idPaquete: number | null, dto: RevertirDto, user?: AuthUser): Promise<ResumenProcuraDto> {
    const motivo = dto.motivo.trim();
    if (!motivo) throw new BadRequestException('Indique el motivo de la reversión');
    await this.db.transaction(async (tx) => {
      const ppto = await bloquearPresupuesto(this.sql, tx, idPresupuesto);
      exigirPresupuestoAprobado(ppto.estado);
      // Las órdenes se bloquean antes de mirar sus pagos: tesorería bloquea la misma fila al programar.
      await sqlTag(this.sql).rows<{ id: number }>({ id: I }, tx)`
        SELECT d.id FROM "documentosOrigen" d JOIN requerimiento r ON r.id = d.id_requerimiento
         WHERE r.id_ppto_principal = ${ppto.id}::int AND r.origen::text = 'PPTO_ADJUDICACION' ORDER BY d.id FOR UPDATE OF d`;
      const planes = await this.planes(ppto, idPaquete, tx);
      if (planes.length === 0) {
        throw new ConflictException({ codigo: 'NADA_QUE_REVERTIR', message: 'No hay cotizaciones ni órdenes que revertir' });
      }
      const bloqueos = this.bloqueos(planes, idPaquete);
      if (bloqueos.length > 0) {
        throw new ConflictException({ codigo: 'REVERSION_BLOQUEADA', message: `No se revirtió nada. Primero: ${bloqueos.join(' · ')}`, bloqueos });
      }
      for (const plan of planes) await this.aplicar(tx, ppto, plan, motivo, user?.usuario ?? 'SISTEMA');
    });
    return this.paquetes.resumen(idPresupuesto);
  }

  // ---------------------------------------------------------------- privado

  /** Con todo el presupuesto, cada impedimento dice de qué paquete es. */
  private bloqueos(planes: PlanReversion[], idPaquete: number | null): string[] {
    return planes.flatMap((p) => (idPaquete === null ? p.bloqueos.map((b) => `${p.paquete.codigo} ${p.paquete.nombre} — ${b}`) : p.bloqueos));
  }

  private async aplicar(tx: Tx, ppto: PresupuestoBloqueado, plan: PlanReversion, motivo: string, usuario: string): Promise<void> {
    const q = sqlTag(this.sql);
    const { id, codigo, nombre } = plan.paquete;
    for (const d of plan.documentos) await marcarDocumentoAnulado(this.sql, tx, d.id, `Reversión de Procura: ${motivo}`);
    for (const f of plan.furs) {
      await q.run(tx)`UPDATE requerimiento SET estado = 'ANULADO' WHERE id = ${f.id}::int`;
      await registrarEvento(this.sql, tx, f.id, 'ANULAR', f.estado, 'ANULADO', null, `Reversión de Procura: ${motivo}`);
    }
    await q.run(tx)`
      UPDATE "ppto_DetalleItems"
         SET id_ppto_cot_detalle_ganadora = NULL, adjudicado_por = NULL, fecha_adjudicacion = NULL, comentario_adjudicacion = NULL
       WHERE "IdPresupuesto" = ${ppto.codigo}::text
         AND (id_paquete = ${id}::int OR id_ppto_cot_detalle_ganadora IN
              (SELECT d.id FROM ppto_cotizacion_detalle d JOIN ppto_cotizacion c ON c.id = d.id_cotizacion WHERE c.id_paquete = ${id}::int))`;
    await q.run(tx)`
      UPDATE ppto_paquete
         SET id_cotizacion_propuesta = NULL, propuesto_por = NULL, propuesto_en = NULL, comentario_propuesta = NULL,
             observado_por = NULL, observado_en = NULL, motivo_observacion = NULL, confirmado_por = NULL, confirmado_en = NULL,
             updated_at = now()
       WHERE id = ${id}::int`;
    await q.run(tx)`DELETE FROM ppto_cotizacion WHERE id_presupuesto = ${ppto.id}::int AND id_paquete = ${id}::int`;

    const documentos = plan.documentos.map(({ id: idDoc, numero, clase, proveedor, monto, simbolo }) => ({ id: idDoc, numero, clase, proveedor, monto, simbolo }));
    await q.run(tx)`
      INSERT INTO ppto_paquete_reversion (id_presupuesto, id_paquete, paquete, motivo, documentos, cotizaciones, adjudicado, usuario)
      VALUES (${ppto.id}::int, ${id}::int, ${`${codigo} ${nombre}`}::text, ${motivo}::text, ${JSON.stringify(documentos)}::text::json,
              ${JSON.stringify(plan.cotizaciones)}::text::json, ${plan.adjudicado.toFixed(2)}::numeric, ${usuario}::text)`;
  }

  /** El plan de cada paquete que tiene algo que revertir. */
  private async planes(ppto: PresupuestoBloqueado, idPaquete: number | null, tx?: Tx): Promise<PlanReversion[]> {
    const datos = (await cargarProcura(this.sql, [ppto], tx)).get(ppto.id);
    const elegidos = (datos?.paquetes ?? []).filter((p) => idPaquete === null || p.id === idPaquete);
    if (idPaquete !== null && elegidos.length === 0) {
      throw new NotFoundException(`Paquete ${idPaquete} no encontrado en el presupuesto ${ppto.id}`);
    }
    if (!datos || elegidos.length === 0) return [];
    const q = sqlTag(this.sql);
    const ids = csv(elegidos.map((p) => p.id));

    const furs = await q.rows<FurRow>({ id: I, numero: T, estado: T, id_paquete: IN, paquete_item: IN, mezcla: B }, tx)`
      SELECT r.id, r.numero::text AS numero, r.estado::text AS estado, r.id_ppto_paquete AS id_paquete,
             (SELECT min(i.id_paquete) FROM requerimiento_detalle rd JOIN "ppto_DetalleItems" i ON i.id = rd.id_ppto_item
               WHERE rd.id_requerimiento = r.id AND i.id_paquete = ANY(string_to_array(${ids}::text, ',')::int[])) AS paquete_item,
             EXISTS (SELECT 1 FROM requerimiento_detalle rd LEFT JOIN "ppto_DetalleItems" i ON i.id = rd.id_ppto_item
                      WHERE rd.id_requerimiento = r.id
                        AND (i.id_paquete IS NULL OR NOT (i.id_paquete = ANY(string_to_array(${ids}::text, ',')::int[])))) AS mezcla
        FROM requerimiento r
       WHERE r.id_ppto_principal = ${ppto.id}::int AND r.origen::text = 'PPTO_ADJUDICACION' AND r.estado::text NOT IN ('ANULADO', 'RECHAZADO')
         AND (r.id_ppto_paquete = ANY(string_to_array(${ids}::text, ',')::int[])
              OR EXISTS (SELECT 1 FROM requerimiento_detalle rd JOIN "ppto_DetalleItems" i ON i.id = rd.id_ppto_item
                          WHERE rd.id_requerimiento = r.id AND i.id_paquete = ANY(string_to_array(${ids}::text, ',')::int[])))
       ORDER BY r.id`;
    const documentos = furs.length
      ? await q.rows<DocumentoRow>({ id: I, numero: T, clase: T, estado: T, id_fur: I, proveedor: TN, monto: T, simbolo: TN }, tx)`
          SELECT d.id, COALESCE(d.numero_documento, '')::text AS numero, COALESCE(d.clase_documento::text, '') AS clase, d.estado::text AS estado,
                 d.id_requerimiento AS id_fur, COALESCE(a."NombreComercial", a."Anexo")::text AS proveedor,
                 COALESCE(d.total, d.monto, 0)::text AS monto, d.moneda_simbolo::text AS simbolo
            FROM "documentosOrigen" d LEFT JOIN anexos a ON a.id = d.id_anexo
           WHERE d.id_requerimiento = ANY(string_to_array(${csv(furs.map((f) => f.id))}::text, ',')::int[]) AND d.estado::text <> 'ANULADO'
           ORDER BY d.id`
      : [];
    const impedimentos = new Map<number, string[]>();
    for (const d of documentos) impedimentos.set(d.id, await this.impedimentos(d, tx));

    const cotizaciones = await q.rows<{ id_paquete: number; numero: string; proveedor: string | null; total: string | null; simbolo: string | null }>(
      { id_paquete: I, numero: T, proveedor: TN, total: TN, simbolo: TN },
      tx,
    )`
      SELECT c.id_paquete, c.numero::text AS numero, COALESCE(a."NombreComercial", a."Anexo")::text AS proveedor,
             c.total_global::text AS total, c.moneda_simbolo::text AS simbolo
        FROM ppto_cotizacion c LEFT JOIN anexos a ON a.id = c.id_proveedor
       WHERE c.id_presupuesto = ${ppto.id}::int AND c.id_paquete = ANY(string_to_array(${ids}::text, ',')::int[])
       ORDER BY c.id`;
    const anteriores = await coberturaPorOrigen(this.sql, ppto.codigo, tx);

    // Cada FUR es de un solo paquete: el suyo, o el menor de los que tocan sus líneas.
    const furDe = (idPq: number): FurReversion[] =>
      furs
        .filter((f) => (f.id_paquete !== null && elegidos.some((p) => p.id === f.id_paquete) ? f.id_paquete : f.paquete_item) === idPq)
        .map((f) => ({
          id: f.id,
          numero: f.numero,
          estado: f.estado,
          mezcla: f.mezcla,
          documentos: documentos
            .filter((d) => d.id_fur === f.id)
            .map((d) => ({
              id: d.id,
              numero: d.numero,
              clase: d.clase,
              proveedor: d.proveedor,
              monto: Number(d.monto),
              simbolo: d.simbolo,
              impedimentos: impedimentos.get(d.id) ?? [],
            })),
        }));

    return elegidos
      .map((p) => {
        const items = datos.items.filter((i) => i.idPaquete === p.id);
        return planReversion({
          paquete: { id: p.id, codigo: p.codigo, nombre: p.nombre },
          furs: furDe(p.id),
          cotizaciones: cotizaciones
            .filter((c) => c.id_paquete === p.id)
            .map((c) => ({ numero: c.numero, proveedor: c.proveedor, total: c.total === null ? null : Number(c.total), simbolo: c.simbolo })),
          ordenesAnteriores: [...new Set(items.flatMap((i) => anteriores.get(i.id)?.documentos ?? []))],
          adjudicado: Math.round(items.reduce((a, i) => a + (i.adjudicado ?? 0), 0) * 100) / 100,
          confirmado: p.confirmacion !== null,
          conGanador: items.some((i) => i.proveedor !== null || i.adjudicado !== null),
        });
      })
      .filter((p) => p.hayAlgo);
  }

  /** Las mismas guardas que «Anular documento», todas a la vez. */
  private async impedimentos(d: DocumentoRow, tx?: Tx): Promise<string[]> {
    if (d.estado === 'PROVISIONAL') return ['es una orden provisional (anterior a Procura) y no se puede anular'];
    const lista = await impedimentosDePagoYAlmacen(this.sql, tx, d.id);
    const valorizaciones = await impedimentoPorValorizaciones(this.sql, tx, d.id);
    const descuentos = await impedimentoPorDescuentos(this.sql, tx, d.id);
    return [...lista, ...(valorizaciones ? [valorizaciones] : []), ...(descuentos ? [descuentos] : [])];
  }
}
