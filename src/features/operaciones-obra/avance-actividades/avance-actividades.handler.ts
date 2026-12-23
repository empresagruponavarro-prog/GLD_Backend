import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { nowInstant } from '../../../platform/db/temporal.js';
import { toVarchar } from '../../../platform/db/varchar-helpers.js';
import { DB, type Database } from '../../../prisma/prisma.module.js';
import { AlmacenSql, I, T, sqlTag } from '../../almacen/shared/almacen-sql.js';
import { CODIGO_ACTIVIDAD_ENVIOS, cargarAvanceAutomatico, combinarConAutomatico } from '../shared/avance-envios.js';
import { acumuladoHastaSemana, avanceDePaquete, promedioPonderado, type ActividadDeObra } from '../shared/avances-actividad.js';
import { actividadesDePaquetesDeObra, paquetesVigentesDeObra } from '../shared/avances-actividad-obra.js';
import { aDia, deDia, semanaObra } from '../shared/control-avance/calendario.js';
import { cargarObra } from '../shared/control-avance/carga-obra.js';
import { SEMANAS_AVANCE } from '../shared/control-avance/control-avance.types.js';
import { registrarEvento } from '../shared/control-avance/registrar-evento.js';
import { hoyLima } from '../shared/obra-shared.js';
import { exigirSemanaRegistrable, semanasDelCalendario } from '../shared/validar-avance-semana.js';
import type {
  ActividadesDePaqueteDto,
  AvanceActividadesObraDto,
  ConfigurarActividadesDto,
  GuardarAvanceActividadesDto,
  ResultadoAvanceActividadesDto,
} from './avance-actividades.dto.js';

const redondear1 = (n: number): number => Math.round(n * 10) / 10;
const num = (v: unknown): number => Number(v ?? 0);

/**
 * Avance de la obra por **actividades de Operaciones** (plan 20, F2): el residente escribe cada semana el avance acumulado de cada
 * actividad (RN-26). Con `modo_avance = ACTIVIDADES` ese avance es el oficial de la obra (T-D1); en cualquier modo alimenta, por
 * paquete, la valorización de los contratistas (RN-29, RN-79).
 */
@Injectable()
export class AvanceActividadesHandler {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly sql: AlmacenSql,
  ) {}

  async obtener(idCentroCosto: number, hoy: string = hoyLima()): Promise<AvanceActividadesObraDto> {
    const orm = this.db.orm.public;
    const carga = await cargarObra(orm, idCentroCosto);
    if (!carga.inicio) throw new BadRequestException('Defina el inicio de la obra para registrar avance');
    const cal = semanaObra(aDia(carga.inicio), aDia(hoy));
    const gen = await orm.obra_datos_generales.first({ id_centro_costo: idCentroCosto });

    const [catalogo, deObra, paquetes] = await Promise.all([orm.actividad_operacion.all(), orm.obra_actividad.where({ id_centro_costo: idCentroCosto }).all(), this.paquetes(idCentroCosto)]);
    const semanas = deObra.length ? await orm.obra_actividad_semana.where((w) => w.id_obra_actividad.in(deObra.map((a) => a.id))).all() : [];
    const resuelto = await actividadesDePaquetesDeObra(this.sql, orm, idCentroCosto, paquetes.map((p) => p.id));
    // Plan 20 (RN-32): «Implementación de tienda» avanza sola con los envíos; lo escrito a mano manda.
    const automatico = (await cargarAvanceAutomatico(orm, new Map([[idCentroCosto, carga.inicio]]))).get(idCentroCosto);

    const porId = new Map(catalogo.map((c) => [c.id, c]));
    const filas = [...deObra]
      .flatMap((a) => (porId.has(a.id_actividad) ? [{ a, cat: porId.get(a.id_actividad) as NonNullable<ReturnType<typeof porId.get>> }] : []))
      .sort((x, y) => x.cat.orden - y.cat.orden || x.cat.id - y.cat.id);

    const actividades = filas.map(({ a, cat }) => {
      const avance = Array<number | null>(SEMANAS_AVANCE).fill(null);
      const textos = Array<string | null>(SEMANAS_AVANCE).fill(null);
      for (const w of semanas) {
        if (w.id_obra_actividad !== a.id || w.numero_semana < 1 || w.numero_semana > SEMANAS_AVANCE) continue;
        avance[w.numero_semana - 1] = w.avance == null ? null : num(w.avance);
        textos[w.numero_semana - 1] = w.actividades_a_realizar == null ? null : String(w.actividades_a_realizar);
      }
      const auto = String(cat.codigo) === CODIGO_ACTIVIDAD_ENVIOS ? (automatico ?? Array<number | null>(SEMANAS_AVANCE).fill(null)) : null;
      return { id: a.id_actividad, cat, peso: num(a.peso), avance, textos, auto, vigente: auto ? combinarConAutomatico(avance, auto) : avance };
    });

    const deLaObra = new Map<number, ActividadDeObra>(
      actividades.map((x) => [x.id, { id: x.id, codigo: String(x.cat.codigo), nombre: String(x.cat.nombre), peso: x.peso, acumulado: acumuladoHastaSemana(x.vigente) }]),
    );
    const idsPorPaquete = resuelto?.actividadesPorPaquete ?? new Map<number, number[]>();

    return {
      hoy,
      inicio_semana_1: deDia(cal.w1),
      semana_en_curso: cal.semanaEnCurso,
      semanas: semanasDelCalendario(cal),
      modo_avance: gen?.modo_avance ?? 'PARTIDAS',
      avance_obra: promedioPonderado([...deLaObra.values()]),
      actividades: actividades.map((x) => ({
        id_actividad: x.id,
        codigo: String(x.cat.codigo),
        nombre: String(x.cat.nombre),
        de_terceros: x.cat.de_terceros,
        peso: x.peso,
        avance: x.avance,
        avance_automatico: x.auto,
        actividades_a_realizar: x.textos,
        real_acumulado: acumuladoHastaSemana(x.vigente) ?? 0,
        paquetes: paquetes.filter((p) => (idsPorPaquete.get(p.id) ?? []).includes(x.id)),
      })),
      disponibles: catalogo
        .filter((c) => c.activo && !deLaObra.has(c.id))
        .sort((a, b) => a.orden - b.orden || a.id - b.id)
        .map((c) => ({ id: c.id, codigo: String(c.codigo), nombre: String(c.nombre), de_terceros: c.de_terceros })),
      paquetes: await Promise.all(
        paquetes.map(async (p) => {
          const ids = idsPorPaquete.get(p.id) ?? [];
          const propias = await orm.obra_paquete_actividad.first({ id_centro_costo: idCentroCosto, id_paquete: p.id });
          return { ...p, ids_actividad: ids, propias: propias !== undefined && propias !== null, avance: avanceDePaquete(ids, deLaObra).avance };
        }),
      ),
    };
  }

  /** Modo de avance y actividades de la obra (RN-28, RN-70). Sin lista, conserva las que ya tiene o arma las de por defecto. */
  async configurar(idCentroCosto: number, dto: ConfigurarActividadesDto, usuario: string): Promise<AvanceActividadesObraDto> {
    const orm = this.db.orm.public;
    const gen = await orm.obra_datos_generales.first({ id_centro_costo: idCentroCosto });
    if (!gen) throw new ConflictException('La obra no participa del control de avance: defina su estado primero');
    const catalogo = new Map((await orm.actividad_operacion.all()).map((c) => [c.id, c]));
    const actuales = await orm.obra_actividad.where({ id_centro_costo: idCentroCosto }).all();

    let deseadas: { idActividad: number; peso: number }[];
    if (dto.actividades !== undefined) {
      const vistos = new Set<number>();
      for (const a of dto.actividades) {
        const cat = catalogo.get(a.idActividad);
        if (!cat) throw new BadRequestException(`La actividad ${a.idActividad} no existe`);
        if (vistos.has(a.idActividad)) throw new BadRequestException(`La actividad ${cat.nombre} viene repetida`);
        vistos.add(a.idActividad);
        if (!cat.activo && !actuales.some((x) => x.id_actividad === a.idActividad)) throw new ConflictException(`La actividad ${cat.nombre} está desactivada`);
      }
      deseadas = dto.actividades.map((a) => ({ idActividad: a.idActividad, peso: a.peso ?? 1 }));
    } else if (actuales.length > 0) {
      deseadas = actuales.map((a) => ({ idActividad: a.id_actividad, peso: num(a.peso) }));
    } else {
      deseadas = await this.actividadesPorDefecto(idCentroCosto, catalogo);
    }
    if (dto.modoAvance === 'ACTIVIDADES' && deseadas.length === 0) throw new BadRequestException('Elija al menos una actividad para avanzar por actividades');

    // Una actividad con avance no se quita (RN-70): se corrige el dato primero.
    const quitar = actuales.filter((a) => !deseadas.some((d) => d.idActividad === a.id_actividad));
    if (quitar.length > 0) {
      const conAvance = await orm.obra_actividad_semana.where((w) => w.id_obra_actividad.in(quitar.map((a) => a.id))).all();
      const bloqueada = quitar.find((a) => conAvance.some((w) => w.id_obra_actividad === a.id && w.avance != null));
      if (bloqueada) {
        throw new ConflictException({
          codigo: 'ACTIVIDAD_CON_AVANCE',
          message: `La actividad ${catalogo.get(bloqueada.id_actividad)?.nombre} ya tiene avance: borre su avance antes de quitarla de la obra`,
        });
      }
    }

    await this.db.transaction(async (tx) => {
      const t = tx.orm.public;
      for (const a of quitar) {
        await t.obra_actividad_semana.where({ id_obra_actividad: a.id }).delete();
        await t.obra_actividad.where({ id: a.id }).delete();
      }
      for (const d of deseadas) {
        const fila = actuales.find((a) => a.id_actividad === d.idActividad);
        const peso = String(d.peso);
        if (fila) {
          if (num(fila.peso) !== d.peso) await t.obra_actividad.where({ id: fila.id }).update({ peso });
        } else {
          await t.obra_actividad.create({ id_centro_costo: idCentroCosto, id_actividad: d.idActividad, peso });
        }
      }
      if (gen.modo_avance !== dto.modoAvance) await t.obra_datos_generales.where({ id_centro_costo: idCentroCosto }).update({ modo_avance: dto.modoAvance });
      await registrarEvento(t, {
        idCentroCosto,
        tipo: 'AVANCE',
        titulo: `Avance por ${dto.modoAvance === 'ACTIVIDADES' ? 'actividades' : 'partidas'} (${deseadas.length} actividad${deseadas.length === 1 ? '' : 'es'})`,
        antes: gen.modo_avance,
        despues: dto.modoAvance,
        usuario,
      });
    });
    return await this.obtener(idCentroCosto);
  }

  /** Cambia las actividades que promedia un paquete en esta obra (RN-79); vacío = vuelve a la tabla de equivalencias. */
  async actividadesDePaquete(idCentroCosto: number, idPaquete: number, dto: ActividadesDePaqueteDto): Promise<AvanceActividadesObraDto> {
    const orm = this.db.orm.public;
    const vigentes = await paquetesVigentesDeObra(this.sql, idCentroCosto);
    if (!vigentes.some((p) => p.id === idPaquete)) throw new NotFoundException(`El paquete ${idPaquete} no es de un presupuesto aprobado de esta obra`);
    const ids = [...new Set(dto.idsActividad)];
    for (const id of ids) {
      const cat = await orm.actividad_operacion.first({ id });
      if (!cat) throw new BadRequestException(`La actividad ${id} no existe`);
    }
    await this.db.transaction(async (tx) => {
      const t = tx.orm.public;
      await t.obra_paquete_actividad.where({ id_paquete: idPaquete }).delete();
      for (const id of ids) await t.obra_paquete_actividad.create({ id_centro_costo: idCentroCosto, id_paquete: idPaquete, id_actividad: id });
    });
    return await this.obtener(idCentroCosto);
  }

  /** Avance acumulado de cada actividad al cierre de la semana. Un acumulado que baja pide motivo (409 `AVANCE_DISMINUYE`). */
  async guardarSemana(idCentroCosto: number, semana: number, dto: GuardarAvanceActividadesDto, usuario: string, hoy: string = hoyLima()): Promise<ResultadoAvanceActividadesDto> {
    const orm = this.db.orm.public;
    await exigirSemanaRegistrable(orm, idCentroCosto, semana, hoy);
    const deObra = await orm.obra_actividad.where({ id_centro_costo: idCentroCosto }).all();
    const porActividad = new Map(deObra.map((a) => [a.id_actividad, a]));
    const semanas = deObra.length ? await orm.obra_actividad_semana.where((w) => w.id_obra_actividad.in(deObra.map((a) => a.id))).all() : [];
    const catalogo = new Map((await orm.actividad_operacion.all()).map((c) => [c.id, String(c.nombre)]));

    const vistos = new Set<number>();
    for (const l of dto.lineas) {
      const nombre = catalogo.get(l.idActividad) ?? String(l.idActividad);
      const fila = porActividad.get(l.idActividad);
      if (!fila) throw new BadRequestException(`La actividad ${nombre} no pertenece a esta obra`);
      if (vistos.has(l.idActividad)) throw new BadRequestException(`La actividad ${nombre} viene repetida`);
      vistos.add(l.idActividad);
      if (l.avance === null || l.avance === undefined) continue;
      if (typeof l.avance !== 'number' || !Number.isFinite(l.avance) || l.avance < 0 || l.avance > 100) {
        throw new BadRequestException(`El avance de ${nombre} debe ser un número de 0 a 100 (acumulado, sin %)`);
      }
      const previo = semanas
        .filter((w) => w.id_obra_actividad === fila.id && w.numero_semana < semana && w.avance != null)
        .sort((a, b) => b.numero_semana - a.numero_semana)[0];
      if (previo && l.avance < num(previo.avance) && !l.motivoCorreccion?.trim()) {
        throw new ConflictException({
          codigo: 'AVANCE_DISMINUYE',
          message: `El avance acumulado de ${nombre} no puede bajar (${num(previo.avance)}% en la semana ${previo.numero_semana}): si es una corrección, indique el motivo`,
        });
      }
    }

    await this.db.transaction(async (tx) => {
      const t = tx.orm.public;
      for (const l of dto.lineas) {
        const obraActividad = porActividad.get(l.idActividad);
        if (!obraActividad) continue;
        const fila = await t.obra_actividad_semana.first({ id_obra_actividad: obraActividad.id, numero_semana: semana });
        if (l.avance === null || l.avance === undefined) {
          if (fila) await t.obra_actividad_semana.where({ id: fila.id }).delete();
          continue;
        }
        const registro = {
          avance: String(redondear1(l.avance)),
          actividades_a_realizar: toVarchar<500>(l.actividadesARealizar?.trim() || null),
          motivo_correccion: toVarchar<300>(l.motivoCorreccion?.trim() || null),
          registrado_por: toVarchar<255>(usuario),
          registrado_en: nowInstant(),
        };
        if (fila) await t.obra_actividad_semana.where({ id: fila.id }).update(registro);
        else await t.obra_actividad_semana.create({ id_obra_actividad: obraActividad.id, numero_semana: semana, ...registro });
      }
      await registrarEvento(t, {
        idCentroCosto,
        tipo: 'AVANCE',
        titulo: `Avance por actividades de la semana ${semana} (${dto.lineas.length} actividad${dto.lineas.length === 1 ? '' : 'es'})`,
        detalle: dto.lineas.map((l) => `${catalogo.get(l.idActividad)}: ${l.avance === null || l.avance === undefined ? 'sin dato' : `${redondear1(l.avance)}%`}`).join(' · '),
        usuario,
      });
    });
    return { semana, lineas: dto.lineas.length };
  }

  // ---------------------------------------------------------------- privado

  /** RN-70: las 13 del cuadro más las que tienen un paquete en el presupuesto aprobado de la obra. */
  private async actividadesPorDefecto(idCentroCosto: number, catalogo: Map<number, { id: number; activo: boolean; de_cuadro: boolean }>): Promise<{ idActividad: number; peso: number }[]> {
    const ids = new Set([...catalogo.values()].filter((c) => c.activo && c.de_cuadro).map((c) => c.id));
    const vigentes = await paquetesVigentesDeObra(this.sql, idCentroCosto);
    const resuelto = await actividadesDePaquetesDeObra(this.sql, this.db.orm.public, idCentroCosto, vigentes.map((p) => p.id));
    for (const lista of resuelto?.actividadesPorPaquete.values() ?? []) for (const id of lista) if (catalogo.get(id)?.activo) ids.add(id);
    return [...ids].map((idActividad) => ({ idActividad, peso: 1 }));
  }

  /** Paquetes vigentes de los presupuestos aprobados de la obra, con su código y nombre. */
  private async paquetes(idCentroCosto: number): Promise<{ id: number; codigo: string; nombre: string }[]> {
    const vigentes = await paquetesVigentesDeObra(this.sql, idCentroCosto);
    if (vigentes.length === 0) return [];
    const q = sqlTag(this.sql);
    return await q.rows<{ id: number; codigo: string; nombre: string }>({ id: I, codigo: T, nombre: T })`
      SELECT pq.id, pq.codigo::text AS codigo, pq.nombre::text AS nombre
        FROM ppto_paquete pq
       WHERE pq.id = ANY(string_to_array(${vigentes.map((p) => p.id).join(',')}::text, ',')::int[])
       ORDER BY pq.orden, pq.id`;
  }
}
