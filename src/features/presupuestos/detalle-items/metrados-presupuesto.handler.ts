import { Injectable, NotFoundException } from '@nestjs/common';
import { AlmacenSql, B, I, IN, T, TN, sqlTag } from '../../almacen/shared/almacen-sql.js';
import { leerMetrados } from './metrado-item.js';
import type { ItemMetradoDto, MetradosPresupuestoResponseDto } from './metrado.dto.js';

type Cabecera = Omit<MetradosPresupuestoResponseDto, 'items' | 'items_sin_metrado'>;
type Fila = Omit<ItemMetradoDto, 'metrado'>;

/** Todas las hojas de metrados de un presupuesto (plan 21, F3), en el orden de sus partidas. No lee ningún precio. */
@Injectable()
export class MetradosPresupuestoHandler {
  constructor(private readonly sql: AlmacenSql) {}

  async metrados(idOrCode: string): Promise<MetradosPresupuestoResponseDto> {
    const q = sqlTag(this.sql);
    // Primero por código, como en el resto de lecturas del presupuesto; si no, por id.
    const [ppto] = await q.rows<Cabecera>({ id: I, id_presupuesto: TN, estado_ppto: T, numero_version: I, proyecto: TN, centro_costo: TN, cliente: TN })`
      SELECT p.id, p."IdPresupuesto"::text AS id_presupuesto, p.estado_ppto::text AS estado_ppto, COALESCE(p.numero_version, 1)::int AS numero_version,
             p."Proyecto"::text AS proyecto, cc.centro_costo::text AS centro_costo, COALESCE(a."NombreComercial", a."Anexo")::text AS cliente
        FROM "ppto_Principal" p
        LEFT JOIN "CentroCostos" cc ON cc.id = p.id_centro_costo
        LEFT JOIN anexos a ON a.id = cc.id_anexo
       WHERE p."IdPresupuesto" = ${idOrCode}::text OR p.id::text = ${idOrCode}::text
       ORDER BY (p."IdPresupuesto" = ${idOrCode}::text) DESC NULLS LAST LIMIT 1`;
    if (!ppto) throw new NotFoundException(`Presupuesto "${idOrCode}" no encontrado`);

    const filas = await q.rows<Fila>({
      id: I, numero: TN, codigo: T, descripcion: T, unidad: T, id_fase: IN, fase: T, id_subfase: I, subfase: T, id_paquete: IN, paquete: TN,
    })`
      SELECT i.id, i."Item"::text AS numero, pr.codigo::text AS codigo, pr.descripcion::text AS descripcion, COALESCE(u.simbolo, u.codigo, '')::text AS unidad,
             df.id AS id_fase, COALESCE(m."FaseProyecto", df."IdpptoFase", 'SIN FASE')::text AS fase, c.id AS id_subfase,
             COALESCE((SELECT fc."Descripcion" FROM "ppto_FasesCategorias" fc WHERE fc."IdpptoFaseCategoria" = c."IdpptoFaseCategoria" LIMIT 1),
                      'Subfase #' || c.id::text)::text AS subfase,
             i.id_paquete, pq.nombre::text AS paquete
        FROM "ppto_DetalleItems" i
        JOIN "ppto_DetalleFasesCate" c ON c.id = i.id_detalle_categoria
        LEFT JOIN "ppto_DetalleFases" df ON df."IdPresupuestoDetalle" = c."IdPresupuestoDetalle" AND df."IdPresupuesto" = i."IdPresupuesto"
        LEFT JOIN "ppto_Fases" m ON m."IdpptoFase" = df."IdpptoFase"
        JOIN producto pr ON pr.id = i.id_producto
        LEFT JOIN unidad_medida u ON u.id = i.id_unidad_medida
        LEFT JOIN ppto_paquete pq ON pq.id = i.id_paquete
       WHERE i."IdPresupuesto" = ${ppto.id_presupuesto ?? ''}::text
       ORDER BY df.id, c.id, i."Orden", i.id`;

    const hojas = await leerMetrados(
      this.sql,
      filas.map((f) => f.id),
    );
    const items = filas.flatMap((f) => {
      const metrado = hojas.get(f.id);
      return metrado ? [{ ...f, metrado }] : [];
    });
    return { ...ppto, items_sin_metrado: filas.length - items.length, items };
  }
}
