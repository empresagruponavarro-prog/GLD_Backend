import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { AuthUser } from '../../../platform/auth/jwt/auth-user.js';
import { DB, type Database } from '../../../prisma/prisma.module.js';
import { AlmacenSql, I, T, TN, sqlTag, type Tx } from '../../almacen/shared/almacen-sql.js';
import {
  errorAjuste,
  errorCierre,
  hoyLima,
  r2,
  saldoDelFondo,
  type EstadoFondo,
} from '../caja-chica.reglas.js';
import { SincronizarPagosService } from '../shared/sincronizar-pagos.service.js';
import type { AjustarFondoDto, CreateFondoDto } from './fondos.dto.js';

interface FilaFondo {
  id: number;
  id_trabajador: number;
  responsable: string;
  area: string | null;
  empresa: string;
  entregado: string;
  fecha: string;
  estado: EstadoFondo;
  gastado: string;
}

interface FilaAjuste {
  id: number;
  id_fondo: number;
  anterior: string;
  nuevo: string;
  motivo: string;
  por: string | null;
  creado: string;
}

export interface AjusteDto {
  id: number;
  monto_anterior: string;
  monto_nuevo: string;
  motivo: string;
  registrado_por: string | null;
  fecha: string;
}

export interface FondoDto {
  id: number;
  id_trabajador: number;
  responsable: string;
  area: string | null;
  empresa: string;
  monto_entregado: string;
  fecha: string;
  estado: EstadoFondo;
  gastado_sin_reponer: string;
  saldo: string;
  ajustes: AjusteDto[];
}

export interface ResponsableDto {
  id: number;
  nombre: string;
  area: string | null;
}

export interface EmpresaDto {
  id: number;
  nombre: string;
}

const SPEC_FONDO = { id: I, id_trabajador: I, responsable: T, area: TN, empresa: T, entregado: T, fecha: T, estado: T, gastado: T } as const;

const m2 = (n: number): string => r2(n).toFixed(2);

/** Fondos de caja chica: constituir, ajustar el monto, cerrar y consultar el saldo. */
@Injectable()
export class FondosHandler {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly sql: AlmacenSql,
    private readonly pagos: SincronizarPagosService,
  ) {}

  async listar(): Promise<FondoDto[]> {
    await this.pagos.sincronizar();
    return this.leer(0);
  }

  async obtener(id: number): Promise<FondoDto> {
    const [f] = await this.leer(id);
    if (!f) throw new NotFoundException(`El fondo ${id} no existe`);
    return f;
  }

  /** Fondos con su saldo; `id` = 0 trae todos. */
  private async leer(id: number): Promise<FondoDto[]> {
    const q = sqlTag(this.sql);
    const filas = await q.rows<FilaFondo>(SPEC_FONDO)`
  SELECT f.id, f.id_trabajador, COALESCE(a."Anexo", 'Trabajador ' || f.id_trabajador::text)::text AS responsable, ar.nombre::text AS area,
         f.empresa::text AS empresa, f.monto_entregado::text AS entregado, f.fecha::text AS fecha, f.estado::text AS estado,
         COALESCE((SELECT SUM(g.monto) FROM caja_gasto g WHERE g.id_fondo = f.id AND NOT g.repuesto), 0)::text AS gastado
    FROM caja_fondo f LEFT JOIN anexos a ON a.id = f.id_trabajador
         LEFT JOIN trabajador t ON t.id_anexo = f.id_trabajador LEFT JOIN area ar ON ar.id = t.id_area
     WHERE (${id}::int = 0 OR f.id = ${id}::int) ORDER BY f.id DESC`;
    return this.armar(filas);
  }

  /** Trabajadores activos (anexos de tipo Trabajador): de entre ellos se elige a quien queda a cargo del fondo. */
  async responsables(): Promise<ResponsableDto[]> {
    const q = sqlTag(this.sql);
    return q.rows<ResponsableDto>({ id: I, nombre: T, area: TN })`
      SELECT a.id, a."Anexo"::text AS nombre, ar.nombre::text AS area
        FROM anexos a LEFT JOIN trabajador t ON t.id_anexo = a.id LEFT JOIN area ar ON ar.id = t.id_area
       WHERE a."tipoAnexo"::text = 'Trabajador' AND a.estado AND a."Anexo" IS NOT NULL ORDER BY a."Anexo"`;
  }

  /** Empresas del grupo, para indicar a cuál pertenece el fondo. */
  async empresas(): Promise<EmpresaDto[]> {
    const q = sqlTag(this.sql);
    return q.rows<EmpresaDto>({ id: I, nombre: T })`SELECT id_empresa AS id, razon_social::text AS nombre FROM empresas WHERE razon_social IS NOT NULL ORDER BY razon_social`;
  }

  async crear(dto: CreateFondoDto, user?: AuthUser): Promise<FondoDto> {
    const quien = user?.usuario ?? 'SISTEMA';
    const id = await this.db.transaction(async (tx) => {
      const q = sqlTag(this.sql);
      const [u] = await q.rows<{ id: number; nombre: string }>({ id: I, nombre: T }, tx)`
        SELECT a.id, a."Anexo"::text AS nombre FROM anexos a WHERE a.id = ${dto.id_trabajador}::int AND a."tipoAnexo"::text = 'Trabajador' AND a.estado`;
      if (!u) throw new BadRequestException('El responsable no es un trabajador activo');
      if (dto.fecha > hoyLima()) throw new BadRequestException('La fecha de entrega no puede ser futura');
      const [abierto] = await q.rows<{ id: number }>({ id: I }, tx)`SELECT id FROM caja_fondo WHERE id_trabajador = ${dto.id_trabajador}::int AND estado::text = 'ABIERTO'`;
      if (abierto) throw new ConflictException(`${u.nombre} ya tiene un fondo abierto. Ciérrelo antes de constituir otro.`);
      const [fila] = await q.rows<{ id: number }>({ id: I }, tx)`
        INSERT INTO caja_fondo (id_trabajador, empresa, monto_entregado, fecha, registrado_por)
        VALUES (${dto.id_trabajador}::int, ${dto.empresa?.trim() || 'RAD 415'}::text, ${String(dto.monto)}::numeric, ${dto.fecha}::date, ${quien}::text)
        RETURNING id`;
      return fila.id;
    });
    return this.obtener(id);
  }

  async ajustar(id: number, dto: AjustarFondoDto, user?: AuthUser): Promise<FondoDto> {
    const quien = user?.usuario ?? 'SISTEMA';
    await this.db.transaction(async (tx) => {
      const f = await this.bloquear(id, tx);
      const q = sqlTag(this.sql);
      const [r] = await q.rows<{ n: number }>({ n: I }, tx)`
        SELECT COUNT(*)::int AS n FROM caja_rendicion WHERE id_fondo = ${id}::int AND estado::text IN ('BORRADOR', 'EN_REVISION', 'OBSERVADA')`;
      const problema = errorAjuste(dto.monto, dto.motivo, { estado: f.estado, entregado: f.entregado, gastadoSinReponer: f.gastado, rendicionesSinAprobar: r.n });
      if (problema) throw new ConflictException(problema);
      await q.run(tx)`
        INSERT INTO caja_fondo_ajuste (id_fondo, monto_anterior, monto_nuevo, motivo, registrado_por)
        VALUES (${id}::int, ${String(f.entregado)}::numeric, ${String(dto.monto)}::numeric, ${dto.motivo.trim()}::text, ${quien}::text)`;
      await q.run(tx)`UPDATE caja_fondo SET monto_entregado = ${String(dto.monto)}::numeric WHERE id = ${id}::int`;
    });
    return this.obtener(id);
  }

  async cerrar(id: number): Promise<FondoDto> {
    await this.db.transaction(async (tx) => {
      const f = await this.bloquear(id, tx);
      const problema = errorCierre(f.estado, f.gastado);
      if (problema) throw new ConflictException(problema);
      const q = sqlTag(this.sql);
      const [r] = await q.rows<{ n: number }>({ n: I }, tx)`
        SELECT COUNT(*)::int AS n FROM caja_rendicion WHERE id_fondo = ${id}::int AND estado::text IN ('BORRADOR', 'EN_REVISION', 'OBSERVADA', 'APROBADA')`;
      if (r.n > 0) throw new ConflictException('Hay rendiciones sin terminar (sin aprobar o sin pagar). Termínelas antes de cerrar el fondo.');
      await q.run(tx)`UPDATE caja_fondo SET estado = 'CERRADO' WHERE id = ${id}::int`;
    });
    return this.obtener(id);
  }

  /** Lee el fondo con su saldo bloqueando la fila: serializa gastos, ajustes y cierre. */
  private async bloquear(id: number, tx: Tx): Promise<{ estado: EstadoFondo; entregado: number; gastado: number }> {
    const q = sqlTag(this.sql);
    const [f] = await q.rows<{ estado: EstadoFondo; entregado: string; gastado: string }>({ estado: T, entregado: T, gastado: T }, tx)`
      SELECT f.estado::text AS estado, f.monto_entregado::text AS entregado,
             COALESCE((SELECT SUM(g.monto) FROM caja_gasto g WHERE g.id_fondo = f.id AND NOT g.repuesto), 0)::text AS gastado
        FROM caja_fondo f WHERE f.id = ${id}::int FOR UPDATE OF f`;
    if (!f) throw new NotFoundException(`El fondo ${id} no existe`);
    return { estado: f.estado, entregado: Number(f.entregado), gastado: Number(f.gastado) };
  }

  private async armar(filas: FilaFondo[]): Promise<FondoDto[]> {
    if (filas.length === 0) return [];
    const q = sqlTag(this.sql);
    const ajustes = await q.rows<FilaAjuste>({ id: I, id_fondo: I, anterior: T, nuevo: T, motivo: T, por: TN, creado: T })`
      SELECT id, id_fondo, monto_anterior::text AS anterior, monto_nuevo::text AS nuevo, motivo::text AS motivo, registrado_por::text AS por, created_at::text AS creado
        FROM caja_fondo_ajuste ORDER BY id DESC`;
    return filas.map((f) => {
      const entregado = Number(f.entregado);
      const gastado = Number(f.gastado);
      return {
        id: f.id,
        id_trabajador: f.id_trabajador,
        responsable: f.responsable,
        area: f.area,
        empresa: f.empresa,
        monto_entregado: m2(entregado),
        fecha: f.fecha,
        estado: f.estado,
        gastado_sin_reponer: m2(gastado),
        saldo: m2(saldoDelFondo(entregado, gastado)),
        ajustes: ajustes
          .filter((a) => a.id_fondo === f.id)
          .map((a) => ({ id: a.id, monto_anterior: m2(Number(a.anterior)), monto_nuevo: m2(Number(a.nuevo)), motivo: a.motivo, registrado_por: a.por, fecha: a.creado.slice(0, 10) })),
      };
    });
  }
}
