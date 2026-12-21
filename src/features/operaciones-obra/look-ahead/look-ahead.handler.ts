import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { DB, type Database } from '../../../prisma/prisma.module.js';
import { ubicacionesDe } from '../../maestros/ubigeo/ubigeo.js';
import { aDia, semanaDeFecha } from '../shared/control-avance/calendario.js';
import { cargarObras, porLotes, type ObraCargada } from '../shared/control-avance/carga-obra.js';
import { construirEquipo, idsDeEquipo } from '../shared/control-avance/equipo.js';
import { calcularObra } from '../shared/control-avance/motor.js';
import { esFechaIso, hoyLima } from '../shared/obra-shared.js';
import { desempeno, diasDeActividad, diasDeLaSemana, entradaHastaSemana, fechaDeCalculo, lunesDeSemana, lunesSiguiente, plazosLookAhead } from '../shared/look-ahead.js';
import type { LookAheadActividadDto, LookAheadDto, LookAheadObraDto, LookAheadQueryDto } from './look-ahead.dto.js';

const fecha = (v: string | undefined, nombre: string): string | undefined => {
  if (v !== undefined && !esFechaIso(v)) throw new BadRequestException(`${nombre} inválida: ${v}`);
  return v;
};
const redondear1 = (n: number): number => Math.round(n * 10) / 10;

/**
 * Look ahead (plan 20, T-25): plan de acción semanal de todas las obras en ejecución. Para la semana elegida muestra los plazos, el avance
 * real, lo programado al corte y proyectado al lunes siguiente, el desempeño y, por actividad, su calendario diario y lo que el residente hará.
 */
@Injectable()
export class LookAheadHandler {
  constructor(@Inject(DB) private readonly db: Database) {}

  async obtener(q: LookAheadQueryDto): Promise<LookAheadDto> {
    const hoy = fecha(q.hoy, 'La fecha de hoy') ?? hoyLima();
    const lunes = lunesDeSemana(fecha(q.semana, 'La semana') ?? hoy);
    const siguiente = lunesSiguiente(lunes);
    const corte = fechaDeCalculo(lunes, hoy);
    const orm = this.db.orm.public;

    const cargas = (await cargarObras(orm)).filter((c): c is ObraCargada & { entrada: NonNullable<ObraCargada['entrada']> } => c.entrada !== null);
    const calculadas = cargas.flatMap((c) => {
      // Lo real es lo que se había informado hasta la semana vista; lo programado se calcula a su corte y al lunes siguiente.
      const entrada = entradaHastaSemana(c.entrada, corte);
      const r = calcularObra(entrada, corte);
      return r.estadoEfectivo === 'EN_EJECUCION' ? [{ c, r, proyeccion: calcularObra(entrada, siguiente) }] : [];
    });

    // Nombres: cliente, equipo y departamento, en una sola pasada.
    const idsCliente = calculadas.map(({ c }) => c.filas.cc.id_anexo).filter((v): v is number => v != null);
    const idsPersona = idsDeEquipo(calculadas.map(({ c }) => c.filas.gen));
    const anexos = await porLotes([...new Set([...idsCliente, ...idsPersona])], async (l) => await orm.Anexos.where((a) => a.id.in(l)).all());
    const nombrePersona = new Map(anexos.map((a) => [a.id, a.Anexo ?? a.NombreComercial ?? '']));
    const nombreCliente = new Map(anexos.map((a) => [a.id, a.NombreComercial ?? a.Anexo ?? '']));
    const ubicaciones = await ubicacionesDe(orm, calculadas.map(({ c }) => c.filas.gen?.id_distrito));

    // RN-54: lo que el residente hará esa semana, por actividad.
    const modoActividades = calculadas.filter(({ c }) => c.filas.gen?.modo_avance === 'ACTIVIDADES').map(({ c }) => c.idCentroCosto);
    const textos = await this.textosDeLaSemana(modoActividades, calculadas.filter(({ c }) => modoActividades.includes(c.idCentroCosto)).map(({ c }) => ({ id: c.idCentroCosto, inicio: c.inicio })), lunes);

    const obras: LookAheadObraDto[] = calculadas.map(({ c, r, proyeccion }) => {
      const gen = c.filas.gen;
      const equipo = construirEquipo(gen, nombrePersona);
      const idCliente = c.filas.cc.id_anexo;
      const cliente = idCliente != null ? (nombreCliente.get(idCliente) ?? null) : null;
      const tienda = gen?.tienda ?? null;
      const entregaReal = c.entrada.entregaReal ?? null;
      const plazos = plazosLookAhead({ inicio: c.entrada.inicio, fin: c.entrada.fin, hoy: corte, entregaReal });
      const proyectadas = new Map(proyeccion.partidas.map((p) => [p.item, p.programado]));
      const hechas = textos.get(c.idCentroCosto) ?? new Map<string, string>();
      const actividades: LookAheadActividadDto[] = r.partidas.map((p) => ({
        nombre: p.nombre,
        inicio: p.inicio,
        fin: p.fin,
        dias: diasDeActividad(p.inicio, p.fin, lunes),
        real: redondear1(p.real),
        programado: redondear1(p.programado),
        proyectado: redondear1(proyectadas.get(p.item) ?? p.programado),
        actividades_a_realizar: hechas.get(p.nombre) ?? null,
      }));
      return {
        id_centro_costo: c.idCentroCosto,
        codigo_obra: gen?.codigo_obra ?? null,
        nombre: [cliente, tienda].filter(Boolean).join(' ') || c.filas.cc.centro_costo || `Obra #${c.idCentroCosto}`,
        cliente,
        tienda,
        departamento: ubicaciones.get(gen?.id_distrito ?? '')?.departamento ?? null,
        jefe_proyecto: equipo.jefe_proyecto?.nombre ?? null,
        residente: equipo.residente?.nombre ?? null,
        inicio: c.entrada.inicio,
        fin: c.entrada.fin,
        fin_vigente: r.plazos.finVigente,
        entrega_real: entregaReal,
        plazo_cliente: plazos.plazoCliente,
        plazo_real: plazos.plazoReal,
        dias_para_entrega: plazos.diasParaEntrega,
        real: redondear1(r.real),
        programado: redondear1(r.programado),
        proyectado: redondear1(proyeccion.programado),
        desempeno: desempeno(r.real, r.programado),
        modo_avance: gen?.modo_avance ?? 'PARTIDAS',
        actividades,
      };
    });
    obras.sort((a, b) => b.programado - b.real - (a.programado - a.real) || a.nombre.localeCompare(b.nombre, 'es'));

    return {
      hoy,
      lunes,
      lunes_siguiente: siguiente,
      dias: diasDeLaSemana(lunes),
      obras,
      al_dia: obras.filter((o) => o.desempeno === 'AL_DIA').length,
      medio: obras.filter((o) => o.desempeno === 'MEDIO').length,
      atrasado: obras.filter((o) => o.desempeno === 'ATRASADO').length,
    };
  }

  /** `actividades_a_realizar` de la semana vista, por obra y nombre de actividad. */
  private async textosDeLaSemana(idsCc: number[], obras: { id: number; inicio: string | null }[], lunes: string): Promise<Map<number, Map<string, string>>> {
    const salida = new Map<number, Map<string, string>>();
    if (idsCc.length === 0) return salida;
    const orm = this.db.orm.public;
    const [deObra, catalogo] = await Promise.all([porLotes(idsCc, async (l) => await orm.obra_actividad.where((a) => a.id_centro_costo.in(l)).all()), orm.actividad_operacion.all()]);
    const semanas = await porLotes(
      deObra.map((a) => a.id),
      async (l) => await orm.obra_actividad_semana.where((w) => w.id_obra_actividad.in(l)).all(),
    );
    const nombre = new Map(catalogo.map((c) => [c.id, String(c.nombre)]));
    const inicioDe = new Map(obras.map((o) => [o.id, o.inicio]));
    for (const a of deObra) {
      const inicio = inicioDe.get(a.id_centro_costo);
      if (!inicio) continue;
      const numero = semanaDeFecha(aDia(lunesDeSemana(inicio)), aDia(lunes));
      const texto = semanas.find((w) => w.id_obra_actividad === a.id && w.numero_semana === numero)?.actividades_a_realizar;
      const actividad = nombre.get(a.id_actividad);
      if (!texto || !actividad) continue;
      salida.set(a.id_centro_costo, (salida.get(a.id_centro_costo) ?? new Map()).set(actividad, String(texto)));
    }
    return salida;
  }
}
