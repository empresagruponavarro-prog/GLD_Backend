import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { nowInstant } from '../../../platform/db/temporal.js';
import { toVarchar } from '../../../platform/db/varchar-helpers.js';
import { DB, type Database } from '../../../prisma/prisma.module.js';
import { realAcumulado, truncar } from '../shared/control-avance/avance.js';
import { aDia, deDia, semanaObra } from '../shared/control-avance/calendario.js';
import { cargarObra } from '../shared/control-avance/carga-obra.js';
import { SEMANAS_AVANCE } from '../shared/control-avance/control-avance.types.js';
import { metasEfectivas } from '../shared/control-avance/metas.js';
import { calcularObra } from '../shared/control-avance/motor.js';
import { registrarEvento } from '../shared/control-avance/registrar-evento.js';
import { hoyLima } from '../shared/obra-shared.js';
import { SUBPARTIDA, exigirSemanaRegistrable, semanasDelCalendario, validarLineasDeAvance } from '../shared/validar-avance-semana.js';
import type { AvanceObraDto, GuardarAvanceSemanaDto, ResultadoGuardarAvanceDto } from './avance.dto.js';

@Injectable()
export class AvanceHandler {
  constructor(@Inject(DB) private readonly db: Database) {}

  /** Grilla de la obra: subpartidas × semanas, con las metas efectivas y el avance reportado. */
  async obtener(idCentroCosto: number, hoy: string = hoyLima()): Promise<AvanceObraDto> {
    const carga = await cargarObra(this.db.orm.public, idCentroCosto);
    if (!carga.inicio) throw new BadRequestException('Defina el inicio de la obra para registrar avance');
    const cal = semanaObra(aDia(carga.inicio), aDia(hoy));

    // Sin estado de obra la entrada del motor no existe, pero la grilla sí se puede mostrar.
    const origen = carga.partidas;

    return {
      hoy,
      inicio_semana_1: deDia(cal.w1),
      semana_en_curso: cal.semanaEnCurso,
      semanas: semanasDelCalendario(cal),
      subpartidas: origen.flatMap((p) =>
        p.subpartidas.map((s) => {
          const metas = metasEfectivas({ inicio: aDia(s.inicio), fin: aDia(s.fin) }, cal.w1, s.metas);
          const avance = Array.from({ length: SEMANAS_AVANCE }, (_v, i) => s.avance?.[i] ?? null);
          return {
            id: carga.ids.subpartidas.get(s.item) ?? 0,
            item: s.item,
            partida_item: p.item,
            partida_nombre: p.nombre,
            nombre: s.nombre,
            fecha_inicio: s.inicio,
            fecha_fin: s.fin,
            metas,
            avance,
            real_acumulado: realAcumulado(avance) ?? 0,
          };
        }),
      ),
    };
  }

  async guardarSemana(idCentroCosto: number, semana: number, dto: GuardarAvanceSemanaDto, usuario: string, hoy: string = hoyLima()): Promise<ResultadoGuardarAvanceDto> {
    const { obra: antes } = await exigirSemanaRegistrable(this.db.orm.public, idCentroCosto, semana, hoy);

    // Validar cada línea contra la estructura y la suma acumulada de la subpartida.
    const idsValidos = new Set(antes.ids.subpartidas.values());
    const otrasSemanas = new Map<number, number>(); // suma de las demás semanas por subpartida
    const filas = await this.db.orm.public.obra_subpartida_semana.where((s) => s.id_subpartida.in([...idsValidos])).all();
    for (const f of filas) {
      if (f.avance != null && f.numero_semana !== semana) otrasSemanas.set(f.id_subpartida, (otrasSemanas.get(f.id_subpartida) ?? 0) + Number(f.avance));
    }
    validarLineasDeAvance(
      dto.lineas.map((l) => ({ id: l.idSubpartida, avance: l.avance })),
      idsValidos,
      otrasSemanas,
      SUBPARTIDA,
    );

    const realAntes = antes.entrada ? truncar(calcularObra(antes.entrada, hoy).real) : null;
    let realDespues: number | null = null;

    await this.db.transaction(async (tx) => {
      const t = tx.orm.public;
      for (const l of dto.lineas) {
        const fila = await t.obra_subpartida_semana.first({ id_subpartida: l.idSubpartida, numero_semana: semana });
        if (l.avance === null || l.avance === undefined) {
          if (fila) {
            if (fila.meta == null) await t.obra_subpartida_semana.where({ id: fila.id }).delete();
            else await t.obra_subpartida_semana.where({ id: fila.id }).update({ avance: null, registrado_por: null, registrado_en: null });
          }
          continue;
        }
        const valor = String(Math.round(l.avance * 10) / 10);
        const registro = { avance: valor, registrado_por: toVarchar<255>(usuario), registrado_en: nowInstant() };
        if (fila) await t.obra_subpartida_semana.where({ id: fila.id }).update(registro);
        else await t.obra_subpartida_semana.create({ id_subpartida: l.idSubpartida, numero_semana: semana, ...registro });
      }

      const despues = await cargarObra(t, idCentroCosto);
      realDespues = despues.entrada ? truncar(calcularObra(despues.entrada, hoy).real) : null;
      await registrarEvento(t, {
        idCentroCosto,
        tipo: 'AVANCE',
        titulo: `Avance de la semana ${semana} (${dto.lineas.length} subpartida${dto.lineas.length === 1 ? '' : 's'})`,
        antes: realAntes === null ? null : `${realAntes}%`,
        despues: realDespues === null ? null : `${realDespues}%`,
        usuario,
      });
    });

    return { semana, lineas: dto.lineas.length, real_antes: realAntes, real_despues: realDespues };
  }
}
