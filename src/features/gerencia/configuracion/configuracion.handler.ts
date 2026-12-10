import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { DB, type Database } from '../../../prisma/prisma.module.js';
import { AlmacenSql, B, I, T, TN, sqlTag, type Tx } from '../../almacen/shared/almacen-sql.js';
import { CODIGO_RUBRO_DIRECTO, type BloqueRubro, type FormaRubro, type TipoRegla } from '../shared/clasificar.js';
import {
  CLASES_DOCUMENTO,
  type CreateReglaDto,
  type CreateRubroDto,
  type UpdateParametrosDto,
  type UpdateReglaDto,
  type UpdateRubroDto,
} from './configuracion.dto.js';

export interface RubroFila {
  id: number;
  codigo: string;
  nombre: string;
  bloque: BloqueRubro;
  forma: FormaRubro;
  activo: boolean;
  orden: number;
  /** Reglas que apuntan a este rubro. */
  reglas: number;
  /** Ajustes y repartos cerrados que lo usan: con ellos ya no se cambia su bloque ni su forma. */
  en_uso: boolean;
}

export interface ReglaFila {
  id: number;
  tipo: TipoRegla;
  valor: string;
  /** Nombre legible del producto, categoría, proveedor, centro de costos o clase de documento. */
  etiqueta: string;
  id_rubro: number;
  rubro_codigo: string;
  rubro_nombre: string;
  activo: boolean;
}

export interface CentroCostoComunFila {
  id_centro_costo: number;
  centro_costo: string | null;
  marcado_por: string | null;
}

export interface ParametrosGerencia {
  semaforo_ahorro_pct: number;
  semaforo_en_meta_pct: number;
  reparto_mes_inicio: string;
}

export interface ConfiguracionGerencia {
  rubros: RubroFila[];
  reglas: ReglaFila[];
  cc_comunes: CentroCostoComunFila[];
  parametros: ParametrosGerencia;
}

/** Valores de fábrica de los parámetros (los que siembra la migración); sirven si alguien borra la fila. */
export const PARAMETROS_POR_DEFECTO: ParametrosGerencia = Object.freeze({
  semaforo_ahorro_pct: 3,
  semaforo_en_meta_pct: 0,
  reparto_mes_inicio: '2026-10',
});

const CLAVES_PARAMETRO = {
  semaforo_ahorro_pct: 'semaforo.ahorro_pct',
  semaforo_en_meta_pct: 'semaforo.en_meta_pct',
  reparto_mes_inicio: 'reparto.mes_inicio',
} as const satisfies Record<keyof ParametrosGerencia, string>;

/** Columnas de un rubro; `reglas` y `en_uso` se calculan en la misma consulta. */
const SPEC_RUBRO = { id: I, codigo: T, nombre: T, bloque: T, forma: T, activo: B, orden: I, reglas: I, en_uso: B } as const;

@Injectable()
export class ConfiguracionHandler {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly sql: AlmacenSql,
  ) {}

  /** Todo lo que necesita la pantalla «Rubros y reglas» en una sola lectura. */
  async obtener(): Promise<ConfiguracionGerencia> {
    const [rubros, reglas, cc_comunes, parametros] = await Promise.all([this.listarRubros(), this.listarReglas(), this.listarCcComunes(), this.leerParametros()]);
    return { rubros, reglas, cc_comunes, parametros };
  }

  // ---------------------------------------------------------------- rubros

  async listarRubros(tx?: Tx): Promise<RubroFila[]> {
    const q = sqlTag(this.sql);
    const filas = await q.rows<Record<string, string | number | boolean>>(SPEC_RUBRO, tx)`
      SELECT r.id, r.codigo, r.nombre, r.bloque, r.forma, r.activo, r.orden,
             (SELECT count(*)::int FROM gerencia_regla g WHERE g.id_rubro = r.id) AS reglas,
             (EXISTS (SELECT 1 FROM gerencia_asignacion a WHERE a.id_rubro = r.id)
              OR EXISTS (SELECT 1 FROM gerencia_ajuste j WHERE j.id_rubro = r.id AND j.estado = 'VIGENTE')) AS en_uso
        FROM gerencia_rubro r
       ORDER BY r.orden, r.id`;
    return filas.map((f) => ({
      id: f['id'] as number,
      codigo: f['codigo'] as string,
      nombre: f['nombre'] as string,
      bloque: f['bloque'] as BloqueRubro,
      forma: f['forma'] as FormaRubro,
      activo: f['activo'] as boolean,
      orden: f['orden'] as number,
      reglas: f['reglas'] as number,
      en_uso: f['en_uso'] as boolean,
    }));
  }

  async crearRubro(dto: CreateRubroDto): Promise<RubroFila> {
    const id = await this.db.transaction(async (tx) => {
      const q = sqlTag(this.sql);
      const [dup] = await q.rows<{ id: number }>({ id: I }, tx)`SELECT id FROM gerencia_rubro WHERE codigo = ${dto.codigo}::text`;
      if (dup) throw new ConflictException(`Ya existe el rubro ${dto.codigo}`);
      const [fila] = await q.rows<{ id: number }>({ id: I }, tx)`
        INSERT INTO gerencia_rubro (codigo, nombre, bloque, forma, activo, orden)
        VALUES (${dto.codigo}::text, ${dto.nombre}::text, ${dto.bloque}::text, ${dto.forma}::text, true,
                COALESCE(NULLIF(${dto.orden ?? 0}::int, 0), (SELECT COALESCE(max(orden), 0) + 1 FROM gerencia_rubro)))
        RETURNING id`;
      return fila.id;
    });
    return this.unRubro(id);
  }

  async actualizarRubro(id: number, dto: UpdateRubroDto): Promise<RubroFila> {
    const actual = await this.unRubro(id);
    if (actual.codigo === CODIGO_RUBRO_DIRECTO && dto.activo === false) {
      throw new ConflictException('El rubro COSTO_DIRECTO lo usa el sistema para las órdenes de Procura: no se puede desactivar');
    }
    const cambiaClasificacion = (dto.bloque !== undefined && dto.bloque !== actual.bloque) || (dto.forma !== undefined && dto.forma !== actual.forma);
    if (cambiaClasificacion && actual.en_uso) {
      throw new ConflictException('El rubro ya tiene meses cerrados o ajustes: cree otro rubro en lugar de cambiar su bloque o su forma');
    }
    await this.db.transaction(async (tx) => {
      const q = sqlTag(this.sql);
      await q.run(tx)`
        UPDATE gerencia_rubro SET
          nombre = CASE WHEN ${dto.nombre !== undefined}::boolean THEN ${dto.nombre ?? ''}::text ELSE nombre END,
          bloque = CASE WHEN ${dto.bloque !== undefined}::boolean THEN ${dto.bloque ?? actual.bloque}::text ELSE bloque END,
          forma = CASE WHEN ${dto.forma !== undefined}::boolean THEN ${dto.forma ?? actual.forma}::text ELSE forma END,
          activo = CASE WHEN ${dto.activo !== undefined}::boolean THEN ${dto.activo ?? true}::boolean ELSE activo END,
          orden = CASE WHEN ${dto.orden !== undefined}::boolean THEN ${dto.orden ?? 0}::int ELSE orden END
         WHERE id = ${id}::int`;
    });
    return this.unRubro(id);
  }

  private async unRubro(id: number): Promise<RubroFila> {
    const fila = (await this.listarRubros()).find((r) => r.id === id);
    if (!fila) throw new NotFoundException(`Rubro ${id} no encontrado`);
    return fila;
  }

  // ---------------------------------------------------------------- reglas

  async listarReglas(): Promise<ReglaFila[]> {
    const q = sqlTag(this.sql);
    const filas = await q.rows<Record<string, string | number | boolean | null>>(
      { id: I, tipo: T, valor: T, etiqueta: TN, id_rubro: I, codigo: T, nombre: T, activo: B },
    )`
      SELECT g.id, g.tipo, g.valor,
             CASE g.tipo
               WHEN 'PRODUCTO' THEN (SELECT p.descripcion FROM producto p WHERE p.id::text = g.valor)
               WHEN 'CATEGORIA' THEN (SELECT c.descripcion FROM categoria c WHERE c.id::text = g.valor)
               WHEN 'PROVEEDOR' THEN (SELECT COALESCE(NULLIF(a."NombreComercial", ''), a."Anexo") FROM anexos a WHERE a.id::text = g.valor)
               WHEN 'CENTRO_COSTO' THEN (SELECT cc.centro_costo FROM "CentroCostos" cc WHERE cc.id::text = g.valor)
               ELSE g.valor
             END AS etiqueta,
             g.id_rubro, r.codigo, r.nombre, g.activo
        FROM gerencia_regla g
        JOIN gerencia_rubro r ON r.id = g.id_rubro
       ORDER BY array_position(ARRAY['PRODUCTO','CATEGORIA','PROVEEDOR','CENTRO_COSTO','CLASE_DOCUMENTO'], g.tipo), g.id`;
    return filas.map((f) => ({
      id: f['id'] as number,
      tipo: f['tipo'] as TipoRegla,
      valor: f['valor'] as string,
      etiqueta: (f['etiqueta'] as string | null) ?? (f['valor'] as string),
      id_rubro: f['id_rubro'] as number,
      rubro_codigo: f['codigo'] as string,
      rubro_nombre: f['nombre'] as string,
      activo: f['activo'] as boolean,
    }));
  }

  async crearRegla(dto: CreateReglaDto, usuario?: string): Promise<ReglaFila> {
    const valor = dto.valor.trim();
    const id = await this.db.transaction(async (tx) => {
      const q = sqlTag(this.sql);
      await this.exigirRubroActivo(dto.id_rubro, tx);
      await this.exigirObjetivo(dto.tipo, valor, tx);
      const [dup] = await q.rows<{ id: number }>({ id: I }, tx)`SELECT id FROM gerencia_regla WHERE tipo = ${dto.tipo}::text AND valor = ${valor}::text`;
      if (dup) throw new ConflictException('Ya existe una regla para ese elemento: edítela');
      const [fila] = await q.rows<{ id: number }>({ id: I }, tx)`
        INSERT INTO gerencia_regla (tipo, valor, id_rubro, activo, creado_por)
        VALUES (${dto.tipo}::text, ${valor}::text, ${dto.id_rubro}::int, true, NULLIF(${usuario ?? ''}::text, ''))
        RETURNING id`;
      return fila.id;
    });
    return this.unaRegla(id);
  }

  async actualizarRegla(id: number, dto: UpdateReglaDto): Promise<ReglaFila> {
    await this.unaRegla(id);
    await this.db.transaction(async (tx) => {
      const q = sqlTag(this.sql);
      if (dto.id_rubro !== undefined) await this.exigirRubroActivo(dto.id_rubro, tx);
      await q.run(tx)`
        UPDATE gerencia_regla SET
          id_rubro = CASE WHEN ${dto.id_rubro !== undefined}::boolean THEN ${dto.id_rubro ?? 0}::int ELSE id_rubro END,
          activo = CASE WHEN ${dto.activo !== undefined}::boolean THEN ${dto.activo ?? true}::boolean ELSE activo END
         WHERE id = ${id}::int`;
    });
    return this.unaRegla(id);
  }

  async eliminarRegla(id: number): Promise<{ eliminada: true }> {
    await this.unaRegla(id);
    await this.db.transaction(async (tx) => {
      await sqlTag(this.sql).run(tx)`DELETE FROM gerencia_regla WHERE id = ${id}::int`;
    });
    return { eliminada: true };
  }

  private async unaRegla(id: number): Promise<ReglaFila> {
    const fila = (await this.listarReglas()).find((r) => r.id === id);
    if (!fila) throw new NotFoundException(`Regla ${id} no encontrada`);
    return fila;
  }

  private async exigirRubroActivo(idRubro: number, tx: Tx): Promise<void> {
    const [r] = await sqlTag(this.sql).rows<{ activo: boolean }>({ activo: B }, tx)`SELECT activo FROM gerencia_rubro WHERE id = ${idRubro}::int`;
    if (!r) throw new BadRequestException(`El rubro ${idRubro} no existe`);
    if (!r.activo) throw new BadRequestException('El rubro está desactivado: actívelo o elija otro');
  }

  /** La regla debe apuntar a algo que existe (un id válido o una clase de documento conocida). */
  private async exigirObjetivo(tipo: TipoRegla, valor: string, tx: Tx): Promise<void> {
    if (tipo === 'CLASE_DOCUMENTO') {
      if (!(CLASES_DOCUMENTO as readonly string[]).includes(valor)) throw new BadRequestException(`Clase de documento inválida: ${valor}`);
      return;
    }
    if (!/^\d{1,9}$/.test(valor)) throw new BadRequestException('El valor de la regla debe ser el id del elemento');
    const q = sqlTag(this.sql);
    const id = Number(valor);
    const existe = async (rows: Promise<{ id: number }[]>) => (await rows).length > 0;
    const ok =
      tipo === 'PRODUCTO'
        ? await existe(q.rows<{ id: number }>({ id: I }, tx)`SELECT id FROM producto WHERE id = ${id}::int`)
        : tipo === 'CATEGORIA'
          ? await existe(q.rows<{ id: number }>({ id: I }, tx)`SELECT id FROM categoria WHERE id = ${id}::int`)
          : tipo === 'PROVEEDOR'
            ? await existe(q.rows<{ id: number }>({ id: I }, tx)`SELECT id FROM anexos WHERE id = ${id}::int`)
            : await existe(q.rows<{ id: number }>({ id: I }, tx)`SELECT id FROM "CentroCostos" WHERE id = ${id}::int`);
    if (!ok) throw new BadRequestException(`No existe el elemento ${valor} para una regla de tipo ${tipo}`);
  }

  // ---------------------------------------------------------- CC comunes

  async listarCcComunes(): Promise<CentroCostoComunFila[]> {
    const q = sqlTag(this.sql);
    return q.rows<CentroCostoComunFila>({ id_centro_costo: I, centro_costo: TN, marcado_por: TN })`
      SELECT c.id_centro_costo, cc.centro_costo, c.marcado_por
        FROM gerencia_cc_comun c
        LEFT JOIN "CentroCostos" cc ON cc.id = c.id_centro_costo
       ORDER BY cc.centro_costo, c.id_centro_costo`;
  }

  async marcarCcComun(dto: { id_centro_costo: number }, usuario?: string): Promise<CentroCostoComunFila[]> {
    await this.db.transaction(async (tx) => {
      const q = sqlTag(this.sql);
      const [cc] = await q.rows<{ id: number }>({ id: I }, tx)`SELECT id FROM "CentroCostos" WHERE id = ${dto.id_centro_costo}::int`;
      if (!cc) throw new BadRequestException(`El centro de costos ${dto.id_centro_costo} no existe`);
      const [obra] = await q.rows<{ id: number }>({ id: I }, tx)`
        SELECT id FROM gerencia_comercial WHERE id_centro_costo = ${dto.id_centro_costo}::int AND vigente LIMIT 1`;
      if (obra) throw new ConflictException('Ese centro de costos ya tiene un Comercial de obra: no puede ser de gasto común');
      await q.run(tx)`
        INSERT INTO gerencia_cc_comun (id_centro_costo, marcado_por)
        VALUES (${dto.id_centro_costo}::int, NULLIF(${usuario ?? ''}::text, ''))
        ON CONFLICT (id_centro_costo) DO NOTHING`;
    });
    return this.listarCcComunes();
  }

  async desmarcarCcComun(idCentroCosto: number): Promise<CentroCostoComunFila[]> {
    await this.db.transaction(async (tx) => {
      const n = await sqlTag(this.sql).run(tx)`DELETE FROM gerencia_cc_comun WHERE id_centro_costo = ${idCentroCosto}::int`;
      if (n === 0) throw new NotFoundException(`El centro de costos ${idCentroCosto} no está marcado como gasto común`);
    });
    return this.listarCcComunes();
  }

  // ------------------------------------------------------------ parámetros

  async leerParametros(tx?: Tx): Promise<ParametrosGerencia> {
    const filas = await sqlTag(this.sql).rows<{ clave: string; valor: string }>({ clave: T, valor: T }, tx)`SELECT clave, valor FROM gerencia_parametro`;
    const porClave = new Map(filas.map((f) => [f.clave, f.valor]));
    const numero = (clave: string, defecto: number): number => {
      const n = Number(porClave.get(clave));
      return porClave.has(clave) && Number.isFinite(n) ? n : defecto;
    };
    return {
      semaforo_ahorro_pct: numero(CLAVES_PARAMETRO.semaforo_ahorro_pct, PARAMETROS_POR_DEFECTO.semaforo_ahorro_pct),
      semaforo_en_meta_pct: numero(CLAVES_PARAMETRO.semaforo_en_meta_pct, PARAMETROS_POR_DEFECTO.semaforo_en_meta_pct),
      reparto_mes_inicio: porClave.get(CLAVES_PARAMETRO.reparto_mes_inicio) ?? PARAMETROS_POR_DEFECTO.reparto_mes_inicio,
    };
  }

  async actualizarParametros(dto: UpdateParametrosDto, usuario?: string): Promise<ParametrosGerencia> {
    const actual = await this.leerParametros();
    const ahorro = dto.semaforo_ahorro_pct ?? actual.semaforo_ahorro_pct;
    const enMeta = dto.semaforo_en_meta_pct ?? actual.semaforo_en_meta_pct;
    if (ahorro < enMeta) throw new BadRequestException('El umbral de AHORRO no puede ser menor que el de EN META');
    const nuevos: Array<[string, string]> = [];
    if (dto.semaforo_ahorro_pct !== undefined) nuevos.push([CLAVES_PARAMETRO.semaforo_ahorro_pct, String(dto.semaforo_ahorro_pct)]);
    if (dto.semaforo_en_meta_pct !== undefined) nuevos.push([CLAVES_PARAMETRO.semaforo_en_meta_pct, String(dto.semaforo_en_meta_pct)]);
    if (dto.reparto_mes_inicio !== undefined) nuevos.push([CLAVES_PARAMETRO.reparto_mes_inicio, dto.reparto_mes_inicio]);
    await this.db.transaction(async (tx) => {
      const q = sqlTag(this.sql);
      for (const [clave, valor] of nuevos) {
        await q.run(tx)`
          INSERT INTO gerencia_parametro (clave, valor, actualizado_por, actualizado_en)
          VALUES (${clave}::text, ${valor}::text, NULLIF(${usuario ?? ''}::text, ''), now())
          ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor, actualizado_por = EXCLUDED.actualizado_por, actualizado_en = EXCLUDED.actualizado_en`;
      }
    });
    return this.leerParametros();
  }
}
