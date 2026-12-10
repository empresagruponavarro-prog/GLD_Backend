import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { AuthUser } from '../../../platform/auth/jwt/auth-user.js';
import { DB, type Database } from '../../../prisma/prisma.module.js';
import { AlmacenSql, B, I, IN, T, TN, sqlTag } from '../../almacen/shared/almacen-sql.js';
import { errorGasto, hoyLima, normalizarComprobante, r2, saldoDelFondo, type EstadoFondo } from '../caja-chica.reglas.js';
import { SincronizarPagosService } from '../shared/sincronizar-pagos.service.js';
import type { CreateGastoDto } from './gastos.dto.js';

interface FilaGasto {
  id: number;
  id_fondo: number;
  id_rendicion: number | null;
  numero_rendicion: string | null;
  fecha: string;
  monto: string;
  comprobante: string | null;
  descripcion: string;
  id_centro_costo: number | null;
  destino: string;
  nota: string | null;
  adjunto_nombre: string | null;
  repuesto: boolean;
  estado_rendicion: string | null;
}

export interface GastoDto {
  id: number;
  id_fondo: number;
  id_rendicion: number | null;
  numero_rendicion: string | null;
  fecha: string;
  monto: string;
  comprobante: string | null;
  sin_comprobante: boolean;
  descripcion: string;
  id_centro_costo: number | null;
  destino: string;
  nota: string | null;
  /** Archivo (foto o PDF) de la boleta; por ahora solo su nombre. */
  adjunto_nombre: string | null;
  /** `SIN_RENDIR`, `EN_RENDICION` (la rendición aún no se paga) o `REPUESTO`. */
  situacion: 'SIN_RENDIR' | 'EN_RENDICION' | 'REPUESTO';
  /** Estado de la rendición donde está el gasto (`null` si aún no está en una). */
  estado_rendicion: string | null;
}

export interface DestinoDto {
  id: number;
  nombre: string;
}

const SPEC_GASTO = {
  id: I, id_fondo: I, id_rendicion: IN, numero_rendicion: TN, fecha: T, monto: T, comprobante: TN, descripcion: T,
  id_centro_costo: IN, destino: T, nota: TN, adjunto_nombre: TN, repuesto: B, estado_rendicion: TN,
} as const;


const mapGasto = (f: FilaGasto): GastoDto => ({
  id: f.id,
  id_fondo: f.id_fondo,
  id_rendicion: f.id_rendicion,
  numero_rendicion: f.numero_rendicion,
  fecha: f.fecha,
  monto: r2(Number(f.monto)).toFixed(2),
  comprobante: f.comprobante,
  sin_comprobante: !f.comprobante,
  descripcion: f.descripcion,
  id_centro_costo: f.id_centro_costo,
  destino: f.destino,
  nota: f.nota,
  adjunto_nombre: f.adjunto_nombre,
  estado_rendicion: f.estado_rendicion,
  situacion: f.repuesto ? 'REPUESTO' : f.id_rendicion === null ? 'SIN_RENDIR' : 'EN_RENDICION',
});

/** Gastos de caja chica: se anotan boleta por boleta y quedan sin rendir hasta entrar en una rendición. */
@Injectable()
export class GastosHandler {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly sql: AlmacenSql,
    private readonly pagos: SincronizarPagosService,
  ) {}

  async listar(idFondo: number): Promise<GastoDto[]> {
    await this.pagos.sincronizar();
    return this.leer(idFondo, 0);
  }

  /** Gastos de un fondo (`idGasto` = 0) o uno solo (`idFondo` = 0). */
  private async leer(idFondo: number, idGasto: number): Promise<GastoDto[]> {
    const q = sqlTag(this.sql);
    const filas = await q.rows<FilaGasto>(SPEC_GASTO)`
  SELECT g.id, g.id_fondo, g.id_rendicion, r.numero::text AS numero_rendicion, g.fecha::text AS fecha, g.monto::text AS monto,
         g.comprobante::text AS comprobante, g.descripcion::text AS descripcion, g.id_centro_costo, g.destino::text AS destino,
         g.nota::text AS nota, g.adjunto_nombre::text AS adjunto_nombre, g.repuesto, r.estado::text AS estado_rendicion
    FROM caja_gasto g LEFT JOIN caja_rendicion r ON r.id = g.id_rendicion
     WHERE (${idFondo}::int = 0 OR g.id_fondo = ${idFondo}::int) AND (${idGasto}::int = 0 OR g.id = ${idGasto}::int)
     ORDER BY g.fecha DESC, g.id DESC`;
    return filas.map(mapGasto);
  }

  /** Obras (centros de costos) para el destino de un gasto; busca por nombre. */
  async destinos(texto?: string): Promise<DestinoDto[]> {
    const q = sqlTag(this.sql);
    const filas = await q.rows<{ id: number; nombre: string }>({ id: I, nombre: T })`
      SELECT id, centro_costo::text AS nombre FROM "CentroCostos"
       WHERE centro_costo IS NOT NULL AND (${texto?.trim() ?? ''}::text = '' OR centro_costo ILIKE '%' || ${texto?.trim() ?? ''}::text || '%')
       ORDER BY centro_costo LIMIT 40`;
    return filas;
  }

  async crear(dto: CreateGastoDto, user?: AuthUser): Promise<GastoDto> {
    const quien = user?.usuario ?? 'SISTEMA';
    const id = await this.db.transaction(async (tx) => {
      const q = sqlTag(this.sql);
      const [f] = await q.rows<{ estado: EstadoFondo; entregado: string; gastado: string }>({ estado: T, entregado: T, gastado: T }, tx)`
        SELECT f.estado::text AS estado, f.monto_entregado::text AS entregado,
               COALESCE((SELECT SUM(g.monto) FROM caja_gasto g WHERE g.id_fondo = f.id AND NOT g.repuesto), 0)::text AS gastado
          FROM caja_fondo f WHERE f.id = ${dto.id_fondo}::int FOR UPDATE OF f`;
      if (!f) throw new NotFoundException(`El fondo ${dto.id_fondo} no existe`);

      let destino = dto.destino?.trim() ?? '';
      if (dto.id_centro_costo !== undefined) {
        const [cc] = await q.rows<{ nombre: string }>({ nombre: T }, tx)`SELECT centro_costo::text AS nombre FROM "CentroCostos" WHERE id = ${dto.id_centro_costo}::int`;
        if (!cc) throw new BadRequestException(`El centro de costos ${dto.id_centro_costo} no existe`);
        destino = cc.nombre;
      }

      const comprobante = normalizarComprobante(dto.comprobante);
      const repetido = comprobante
        ? (await q.rows<{ id: number }>({ id: I }, tx)`SELECT id FROM caja_gasto WHERE id_fondo = ${dto.id_fondo}::int AND UPPER(comprobante) = ${comprobante}::text LIMIT 1`).length > 0
        : false;

      const problema = errorGasto(
        { fecha: dto.fecha, monto: dto.monto, descripcion: dto.descripcion, comprobante, nota: dto.nota, destino },
        { hoy: hoyLima(), saldo: saldoDelFondo(Number(f.entregado), Number(f.gastado)), fondoAbierto: f.estado === 'ABIERTO', comprobanteRepetido: repetido },
      );
      if (problema) throw new ConflictException(problema);

      const [fila] = await q.rows<{ id: number }>({ id: I }, tx)`
        INSERT INTO caja_gasto (id_fondo, fecha, monto, comprobante, descripcion, id_centro_costo, destino, nota, adjunto_nombre, registrado_por)
        VALUES (${dto.id_fondo}::int, ${dto.fecha}::date, ${String(dto.monto)}::numeric, NULLIF(${comprobante}::text, ''), ${dto.descripcion.trim()}::text,
                NULLIF(${dto.id_centro_costo ?? 0}::int, 0),${destino}::text, NULLIF(${dto.nota?.trim() ?? ''}::text, ''), NULLIF(${dto.adjunto_nombre?.trim() ?? ''}::text, ''), ${quien}::text)
        RETURNING id`;
      return fila.id;
    });
    return this.obtener(id);
  }

  /** Solo se borra un gasto que todavía no entró en una rendición. */
  async eliminar(id: number): Promise<{ deleted: boolean; id: number }> {
    await this.db.transaction(async (tx) => {
      const q = sqlTag(this.sql);
      const [g] = await q.rows<{ id_rendicion: number | null }>({ id_rendicion: IN }, tx)`SELECT id_rendicion FROM caja_gasto WHERE id = ${id}::int FOR UPDATE`;
      if (!g) throw new NotFoundException(`El gasto ${id} no existe`);
      if (g.id_rendicion !== null) throw new ConflictException('El gasto ya está en una rendición: quítelo anulando o eliminando la rendición');
      await q.run(tx)`DELETE FROM caja_gasto WHERE id = ${id}::int`;
    });
    return { deleted: true, id };
  }

  private async obtener(id: number): Promise<GastoDto> {
    const [g] = await this.leer(0, id);
    if (!g) throw new NotFoundException(`El gasto ${id} no existe`);
    return g;
  }
}
