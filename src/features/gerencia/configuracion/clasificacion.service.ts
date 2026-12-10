import { Injectable } from '@nestjs/common';
import { AlmacenSql, I, IN, sqlTag } from '../../almacen/shared/almacen-sql.js';
import { construirClasificador, type FormaRubro, type ReglaClasificable } from '../shared/clasificar.js';
import { claveReclasificacion, type ContextoClasificacion, type RubroConNombre } from '../shared/gastos.js';
import { ConfiguracionHandler } from './configuracion.handler.js';

export interface ContextoConFormas extends ContextoClasificacion {
  /** Forma de cada rubro (a la obra, común o por persona). */
  formas: ReadonlyMap<number, FormaRubro>;
}

/** Reglas, rubros y reclasificaciones vigentes: lo necesario para clasificar los gastos de cualquier obra o pago (plan 18, RN-03). */
@Injectable()
export class ClasificacionService {
  constructor(
    private readonly sql: AlmacenSql,
    private readonly configuracion: ConfiguracionHandler,
  ) {}

  async contexto(): Promise<ContextoConFormas> {
    const q = sqlTag(this.sql);
    const [rubros, reglas, reclasificaciones] = await Promise.all([
      this.configuracion.listarRubros(),
      this.configuracion.listarReglas(),
      q.rows<{ id_documento_origen: number | null; id_linea_documento: number | null; id_pago: number | null; id_rubro: number }>({
        id_documento_origen: IN,
        id_linea_documento: IN,
        id_pago: IN,
        id_rubro: I,
      })`
        SELECT id_documento_origen, id_linea_documento, id_pago, id_rubro
          FROM gerencia_ajuste
         WHERE tipo = 'RECLASIFICACION' AND estado = 'VIGENTE' AND id_rubro IS NOT NULL
         ORDER BY id`,
    ]);
    const conNombre: RubroConNombre[] = rubros.map((r) => ({ id: r.id, codigo: r.codigo, nombre: r.nombre, bloque: r.bloque }));
    const reglasActivas: ReglaClasificable[] = reglas.filter((r) => r.activo).map((r) => ({ tipo: r.tipo, valor: r.valor, idRubro: r.id_rubro }));
    const mapa = new Map<string, number>();
    for (const r of reclasificaciones) {
      if (r.id_pago !== null) mapa.set(claveReclasificacion.pago(r.id_pago), r.id_rubro);
      else if (r.id_linea_documento !== null) mapa.set(claveReclasificacion.linea(r.id_linea_documento), r.id_rubro);
      else if (r.id_documento_origen !== null) mapa.set(claveReclasificacion.documento(r.id_documento_origen), r.id_rubro);
    }
    return {
      clasificar: construirClasificador(reglasActivas, conNombre),
      rubros: new Map(conNombre.map((r) => [r.id, r])),
      reclasificaciones: mapa,
      formas: new Map(rubros.map((r) => [r.id, r.forma])),
    };
  }
}
