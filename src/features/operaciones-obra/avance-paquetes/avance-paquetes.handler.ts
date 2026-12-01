import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { nowInstant } from '../../../platform/db/temporal.js';
import { toVarchar } from '../../../platform/db/varchar-helpers.js';
import { DB, type Database } from '../../../prisma/prisma.module.js';
import { AlmacenSql, B, I, T, sqlTag } from '../../almacen/shared/almacen-sql.js';
import { acumuladoHasta, familiasDePaquetes, leerAvancesDePaquetes, serieDeFamilia, type SerieDeAvance } from '../shared/avances-paquete.js';
import { aDia, deDia, semanaObra } from '../shared/control-avance/calendario.js';
import { cargarObra } from '../shared/control-avance/carga-obra.js';
import { registrarEvento } from '../shared/control-avance/registrar-evento.js';
import { hoyLima } from '../shared/obra-shared.js';
import { PAQUETE, exigirSemanaRegistrable, semanasDelCalendario, validarLineasDeAvance } from '../shared/validar-avance-semana.js';
import type { AvancePaquetesObraDto, GuardarAvancePaquetesDto, ResultadoAvancePaquetesDto } from './avance-paquetes.dto.js';

interface PaqueteDeObra {
  id: number;
  codigo: string;
  nombre: string;
  presupuesto: string;
  con_items: boolean;
}

interface PaqueteConAvance extends PaqueteDeObra {
  familia: number[];
  serie: SerieDeAvance;
}

/**
 * Avance semanal **por paquete** (plan 15, RN-10 a RN-12): lo llena Operaciones según los informes del residente y lo usan las valorizaciones
 * de las órdenes de servicio de cada paquete. El avance por subpartida (Curva S, situación) se lleva aparte y no cambia.
 */
@Injectable()
export class AvancePaquetesHandler {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly sql: AlmacenSql,
  ) {}

  async obtener(idCentroCosto: number, hoy: string = hoyLima()): Promise<AvancePaquetesObraDto> {
    const carga = await cargarObra(this.db.orm.public, idCentroCosto);
    if (!carga.inicio) throw new BadRequestException('Defina el inicio de la obra para registrar avance');
    const cal = semanaObra(aDia(carga.inicio), aDia(hoy));
    const paquetes = await this.paquetesDe(idCentroCosto);
    const conContrato = await this.paquetesConContrato(idCentroCosto);
    return {
      hoy,
      inicio_semana_1: deDia(cal.w1),
      semana_en_curso: cal.semanaEnCurso,
      semanas: semanasDelCalendario(cal),
      paquetes: paquetes.map((p) => ({
        id: p.id,
        codigo: p.codigo,
        nombre: p.nombre,
        presupuesto: p.presupuesto,
        con_contrato: p.familia.some((id) => conContrato.has(id)),
        avance: p.serie.avance,
        heredadas: p.serie.origen.flatMap((origen, i) => (origen !== null && origen !== p.id ? [i + 1] : [])),
        real_acumulado: acumuladoHasta(p.serie.avance) ?? 0,
      })),
    };
  }

  async guardarSemana(idCentroCosto: number, semana: number, dto: GuardarAvancePaquetesDto, usuario: string, hoy: string = hoyLima()): Promise<ResultadoAvancePaquetesDto> {
    await exigirSemanaRegistrable(this.db.orm.public, idCentroCosto, semana, hoy);
    const paquetes = new Map((await this.paquetesDe(idCentroCosto)).map((p) => [p.id, p]));
    const otrasSemanas = new Map(
      [...paquetes.values()].map((p) => [p.id, p.serie.avance.reduce<number>((a, v, i) => (i + 1 === semana ? a : a + (v ?? 0)), 0)] as const),
    );
    validarLineasDeAvance(
      dto.lineas.map((l) => ({ id: l.idPaquete, avance: l.avance })),
      new Set(paquetes.keys()),
      otrasSemanas,
      PAQUETE,
    );

    await this.db.transaction(async (tx) => {
      const t = tx.orm.public;
      for (const l of dto.lineas) {
        const fila = await t.obra_paquete_semana.first({ id_paquete: l.idPaquete, numero_semana: semana });
        if (l.avance === null || l.avance === undefined) {
          if (fila) await t.obra_paquete_semana.where({ id: fila.id }).delete();
          continue;
        }
        const registro = { avance: String(Math.round(l.avance * 10) / 10), registrado_por: toVarchar<255>(usuario), registrado_en: nowInstant() };
        if (fila) await t.obra_paquete_semana.where({ id: fila.id }).update(registro);
        else await t.obra_paquete_semana.create({ id_centro_costo: idCentroCosto, id_paquete: l.idPaquete, numero_semana: semana, ...registro });
      }
      await registrarEvento(t, {
        idCentroCosto,
        tipo: 'AVANCE',
        titulo: `Avance por paquete de la semana ${semana} (${dto.lineas.length} paquete${dto.lineas.length === 1 ? '' : 's'})`,
        detalle: dto.lineas.map((l) => `${paquetes.get(l.idPaquete)?.codigo}: ${l.avance === null || l.avance === undefined ? 'sin dato' : `${Math.round(l.avance * 10) / 10}%`}`).join(' · '),
        usuario,
      });
    });

    return { semana, lineas: dto.lineas.length };
  }

  // ---------------------------------------------------------------- privado

  /** Los paquetes que se cotizan del presupuesto aprobado de la obra (con ítems o con avance), cada uno con la serie de su familia. */
  private async paquetesDe(idCentroCosto: number): Promise<PaqueteConAvance[]> {
    const q = sqlTag(this.sql);
    const filas = await q.rows<PaqueteDeObra>({ id: I, codigo: T, nombre: T, presupuesto: T, con_items: B })`
      SELECT pq.id, pq.codigo::text AS codigo, pq.nombre::text AS nombre, p."IdPresupuesto"::text AS presupuesto,
             EXISTS (SELECT 1 FROM "ppto_DetalleItems" i WHERE i.id_paquete = pq.id) AS con_items
        FROM ppto_paquete pq JOIN "ppto_Principal" p ON p.id = pq.id_presupuesto
       WHERE p.id_centro_costo = ${idCentroCosto}::int AND p.estado_ppto::text = 'APROBADO' AND pq.modalidad::text = 'COTIZA'
       ORDER BY p.id, pq.orden, pq.id`;
    const familias = await familiasDePaquetes(this.sql, filas.map((f) => f.id));
    const avances = await leerAvancesDePaquetes(this.sql, idCentroCosto, [...new Set([...familias.values()].flat())]);
    return filas.flatMap((f) => {
      const familia = familias.get(f.id) ?? [f.id];
      const serie = serieDeFamilia(avances, familia);
      return f.con_items || serie.avance.some((v) => v !== null) ? [{ ...f, familia, serie }] : [];
    });
  }

  private async paquetesConContrato(idCentroCosto: number): Promise<Set<number>> {
    const q = sqlTag(this.sql);
    const filas = await q.rows<{ id: number }>({ id: I })`
      SELECT DISTINCT d.id_ppto_paquete AS id FROM "documentosOrigen" d
        JOIN contrato_valorizacion c ON c.id_documento_origen = d.id AND c.estado::text <> 'ANULADO'
       WHERE d.id_centro_costo = ${idCentroCosto}::int AND d.id_ppto_paquete IS NOT NULL`;
    return new Set(filas.map((f) => f.id));
  }
}
