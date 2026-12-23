import { ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import type { AuthUser } from '../../../platform/auth/jwt/auth-user.js';
import { PermisosRolService } from '../../../platform/auth/permisos/permisos-rol.js';
import { AlmacenSql, I, sqlTag } from '../../almacen/shared/almacen-sql.js';
import { FotoService, type PosteriorALaLiquidacion } from '../liquidacion/foto.service.js';
import { ObrasHandler, type ObraDetalle } from './obras.handler.js';
import { OperativoHandler, type OperativoObra } from './operativo.handler.js';

export type NivelCockpit = 'COMPLETO' | 'OPERATIVO';

export interface CockpitObra {
  /** `COMPLETO` = utilidad incluida (Gerencia o el jefe de proyectos de la obra); `OPERATIVO` = solo el resultado por paquete. */
  nivel: NivelCockpit;
  /** Puede escribir comentarios por paquete. */
  puede_comentar: boolean;
  operativo: OperativoObra;
  /** Solo en el nivel completo. */
  resultado: ObraDetalle | null;
  /** La obra ya se liquidó: lo que se ve es la foto económica de ese día, que no cambia. */
  foto: {
    en: string;
    por: string | null;
    comercial_pendiente: boolean;
    /** Lo que llegó después de liquidar; solo en el nivel completo (con la utilidad). */
    posterior: PosteriorALaLiquidacion | null;
  } | null;
}

/**
 * Sección «Resultado económico» del cockpit de la obra (plan 18, RN-21). Quien tiene `obra · ver` ve el resultado operativo, **sin** el
 * Comercial; la utilidad, el Comercial y los costos indirectos solo los ven quien tiene `gerencia · ver` y el jefe de proyectos de la obra
 * (usuario vinculado al trabajador que figura como jefe en la ficha).
 */
@Injectable()
export class CockpitHandler {
  constructor(
    private readonly sql: AlmacenSql,
    private readonly permisosRol: PermisosRolService,
    private readonly obras: ObrasHandler,
    private readonly operativo: OperativoHandler,
    private readonly fotos: FotoService,
  ) {}

  private async esJefeDeLaObra(idCentroCosto: number, idUsuario: string): Promise<boolean> {
    const q = sqlTag(this.sql);
    const [fila] = await q.rows<{ id: number }>({ id: I })`
      SELECT o.id_centro_costo AS id
        FROM obra_datos_generales o
        JOIN usuarios u ON u.id_trabajador = o.id_jefe_proyecto
       WHERE o.id_centro_costo = ${idCentroCosto}::int AND u."IdUsuario" = ${idUsuario}::text`;
    return !!fila;
  }

  private async acceso(idCentroCosto: number, user: AuthUser) {
    const permisos = await this.permisosRol.obtenerParaUsuario(user);
    const gerencia = permisos.modulos.get('gerencia');
    const verGerencia = permisos.esAdministrador || (gerencia?.activo === true && gerencia.permisos.ver);
    const editarGerencia = permisos.esAdministrador || (gerencia?.activo === true && gerencia.permisos.editar);
    const jefe = await this.esJefeDeLaObra(idCentroCosto, user.id);
    return { completo: verGerencia || jefe, puedeComentar: editarGerencia || jefe };
  }

  async obtener(idCentroCosto: number, user: AuthUser): Promise<CockpitObra> {
    const acceso = await this.acceso(idCentroCosto, user);
    // Liquidada la obra, se muestra la foto de ese día (RN-15): lo vivo se ve aparte como «posterior a la liquidación».
    const foto = await this.fotos.leer(idCentroCosto);
    const operativo = foto ? foto.datos.operativo : await this.operativo.operativo(idCentroCosto);
    if (acceso.completo) {
      return {
        nivel: 'COMPLETO',
        puede_comentar: acceso.puedeComentar && !foto,
        operativo,
        resultado: foto ? foto.datos.resultado : await this.obras.resultado(idCentroCosto),
        foto: foto ? { en: foto.en, por: foto.por, comercial_pendiente: foto.comercial_pendiente, posterior: await this.fotos.posterior(foto) } : null,
      };
    }
    // El Comercial no sale del nivel operativo.
    return {
      nivel: 'OPERATIVO',
      puede_comentar: false,
      operativo: { ...operativo, obra: { ...operativo.obra, comercial: null } },
      resultado: null,
      foto: foto ? { en: foto.en, por: foto.por, comercial_pendiente: false, posterior: null } : null,
    };
  }

  async comentar(idCentroCosto: number, idPaquete: number, comentario: string, user: AuthUser): Promise<CockpitObra> {
    const acceso = await this.acceso(idCentroCosto, user);
    if (!acceso.puedeComentar) throw new ForbiddenException('Solo Gerencia y el jefe de proyectos de la obra escriben comentarios');
    if (await this.fotos.leer(idCentroCosto)) throw new ConflictException({ message: 'La obra ya está liquidada: su resultado quedó congelado', code: 'OBRA_LIQUIDADA' });
    await this.operativo.comentar(idCentroCosto, idPaquete, comentario, user.usuario);
    return this.obtener(idCentroCosto, user);
  }
}
