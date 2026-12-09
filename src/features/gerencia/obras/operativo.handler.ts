import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { DB, type Database } from '../../../prisma/prisma.module.js';
import { AlmacenSql, sqlTag } from '../../almacen/shared/almacen-sql.js';
import { ConfiguracionHandler } from '../configuracion/configuracion.handler.js';
import { cargarDatosOperativos, paqueteDeObra } from '../fuentes/paquetes.js';
import { buscarObra, type ObraFila } from '../fuentes/obras.js';
import { calcularResultadoOperativo, type FilaOperativa, type TotalesOperativos, type UmbralesSemaforo } from '../shared/resultado-operativo.js';

export interface FilaOperativaConNota extends FilaOperativa {
  comentario: string | null;
  comentario_por: string | null;
  comentario_en: string | null;
}

export interface OperativoObra {
  obra: ObraFila;
  umbrales: UmbralesSemaforo;
  filas: FilaOperativaConNota[];
  totales: TotalesOperativos;
  avisos: { importes_sin_tipo_cambio: number };
}

/** Resultado operativo de una obra: Meta frente a adjudicado por paquete, con semáforo y comentarios (plan 18, RN-12 a RN-14). */
@Injectable()
export class OperativoHandler {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly sql: AlmacenSql,
    private readonly configuracion: ConfiguracionHandler,
  ) {}

  async operativo(idCentroCosto: number): Promise<OperativoObra> {
    const obra = await buscarObra(this.sql, idCentroCosto);
    if (!obra) throw new NotFoundException('La obra no existe o todavía no tiene un presupuesto aprobado');
    const [datos, parametros] = await Promise.all([cargarDatosOperativos(this.sql, idCentroCosto), this.configuracion.leerParametros()]);
    const umbrales: UmbralesSemaforo = { ahorroPct: parametros.semaforo_ahorro_pct, enMetaPct: parametros.semaforo_en_meta_pct };
    const r = calcularResultadoOperativo(datos.paquetes, datos.ordenes, datos.descuentos, umbrales);
    // El comentario es del paquete que da la fila.
    return {
      obra,
      umbrales,
      filas: r.filas.map((f) => {
        const nota = datos.notas.get(f.id_paquete);
        return { ...f, comentario: nota?.comentario ?? null, comentario_por: nota?.por ?? null, comentario_en: nota?.en ?? null };
      }),
      totales: r.totales,
      avisos: { importes_sin_tipo_cambio: datos.sinTipoCambio },
    };
  }

  /** Escribe (o borra, si llega vacío) el comentario de Gerencia sobre un paquete. */
  async comentar(idCentroCosto: number, idPaquete: number, comentario: string, usuario?: string): Promise<OperativoObra> {
    if (!(await buscarObra(this.sql, idCentroCosto))) throw new NotFoundException('La obra no existe o todavía no tiene un presupuesto aprobado');
    if (!(await paqueteDeObra(this.sql, idCentroCosto, idPaquete))) throw new BadRequestException('El paquete no pertenece a un presupuesto aprobado de la obra');
    const texto = comentario.trim();
    await this.db.transaction(async (tx) => {
      const q = sqlTag(this.sql);
      if (texto === '') {
        await q.run(tx)`DELETE FROM gerencia_paquete_nota WHERE id_centro_costo = ${idCentroCosto}::int AND id_ppto_paquete = ${idPaquete}::int`;
        return;
      }
      await q.run(tx)`
        INSERT INTO gerencia_paquete_nota (id_centro_costo, id_ppto_paquete, comentario, por, en)
        VALUES (${idCentroCosto}::int, ${idPaquete}::int, ${texto}::text, NULLIF(${usuario ?? ''}::text, ''), now())
        ON CONFLICT (id_centro_costo, id_ppto_paquete) DO UPDATE SET comentario = EXCLUDED.comentario, por = EXCLUDED.por, en = now()`;
    });
    return this.operativo(idCentroCosto);
  }
}
