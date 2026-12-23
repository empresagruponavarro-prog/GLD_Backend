import { Injectable, NotFoundException } from '@nestjs/common';
import type { AuthUser } from '../../../platform/auth/jwt/auth-user.js';
import { PermisosRolService } from '../../../platform/auth/permisos/permisos-rol.js';
import { sinPermiso } from '../../../platform/auth/usuarios/sin-permiso.js';
import { AlmacenSql, IN, T, sqlTag, type Tx } from '../../almacen/shared/almacen-sql.js';
import type { TipoFondo } from '../caja-chica.reglas.js';

/** Quién es el usuario frente a un fondo. */
export interface Identidad {
  /** Trabajador (anexo) vinculado al usuario; 0 si no tiene. */
  idTrabajador: number;
  crear: boolean;
  aprobar: boolean;
}

/**
 * Permisos de la caja chica que dependen del fondo (plan 19, RN-27). Los endpoints que usan esto solo exigen «ver» en el guard y
 * **siempre** comprueban aquí: hace falta el permiso del módulo o, en el fondo fijo, ser su responsable (para registrar y enviar) o el
 * jefe de proyecto de su obra (para aprobar y observar).
 */
@Injectable()
export class AccesoCajaService {
  constructor(
    private readonly sql: AlmacenSql,
    private readonly permisos: PermisosRolService,
  ) {}

  async identidad(user: AuthUser | undefined): Promise<Identidad> {
    if (!user) return { idTrabajador: 0, crear: false, aprobar: false };
    const p = await this.permisos.obtenerParaUsuario(user);
    const modulo = p.modulos.get('caja-chica');
    const puede = (accion: 'crear' | 'aprobar') => p.esAdministrador || (!!modulo?.activo && modulo.permisos[accion]);
    const [u] = await sqlTag(this.sql).rows<{ id: number | null }>({ id: IN })`SELECT id_trabajador AS id FROM usuarios WHERE "IdUsuario" = ${user.id}::text`;
    return { idTrabajador: u?.id ?? 0, crear: puede('crear'), aprobar: puede('aprobar') };
  }

  /** `crear`: registrar gastos y armar o enviar la rendición; `aprobar`: aprobarla u observarla. */
  async exigirEnFondo(user: AuthUser | undefined, accion: 'crear' | 'aprobar', idFondo: number, tx?: Tx): Promise<void> {
    const yo = await this.identidad(user);
    if (yo[accion]) return;
    const [f] = await sqlTag(this.sql).rows<{ tipo: TipoFondo; responsable: number; jefe: number | null }>(
      { tipo: T, responsable: IN, jefe: IN },
      tx,
    )`
      SELECT f.tipo::text AS tipo, f.id_trabajador AS responsable, o.id_jefe_proyecto AS jefe
        FROM caja_fondo f LEFT JOIN obra_datos_generales o ON o.id_centro_costo = f.id_centro_costo
       WHERE f.id = ${idFondo}::int`;
    if (!f) throw new NotFoundException(`El fondo ${idFondo} no existe`);
    const titular = accion === 'crear' ? f.responsable : f.jefe;
    if (f.tipo === 'FONDO_FIJO' && yo.idTrabajador > 0 && titular === yo.idTrabajador) return;
    throw sinPermiso(accion, 'Caja chica', 'caja-chica');
  }
}
