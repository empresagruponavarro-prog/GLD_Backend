import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import type { Varchar } from '@prisma/orm-postgres/target/codec-types';
import { SESION_INVALIDA } from '../../../platform/auth/guards/jwt-auth.guard.js';
import { DB, type Database } from '../../../prisma/prisma.module.js';
import { areaDeSesion, toUsuarioSesion, type TrabajadorSesionDto, UsuarioMeDto } from '../shared/usuario-sesion.dto.js';

@Injectable()
export class MeHandler {
  constructor(@Inject(DB) private readonly db: Database) {}

  /** Lee el usuario de la BD (rol vigente); si fue borrado la sesion deja de valer. */
  async me(id: string): Promise<UsuarioMeDto> {
    const row = await this.db.orm.public.Usuarios.first({
      IdUsuario: id as unknown as Varchar<255>,
    });
    if (!row) throw new UnauthorizedException(SESION_INVALIDA);
    const idTrabajador = row.id_trabajador ?? null;
    return {
      ...toUsuarioSesion(row, await areaDeSesion(this.db, row.id_area)),
      id_trabajador: idTrabajador,
      trabajador: await this.trabajadorDe(idTrabajador),
    };
  }

  /** Nombre del trabajador vinculado, como lo muestra Administración; `null` si no hay vínculo o el anexo ya no existe. */
  private async trabajadorDe(idTrabajador: number | null): Promise<TrabajadorSesionDto | null> {
    if (idTrabajador === null) return null;
    const anexo = await this.db.orm.public.Anexos.first({ id: idTrabajador });
    return anexo ? { id: idTrabajador, nombre: String(anexo.NombreComercial ?? anexo.Anexo ?? `Anexo ${idTrabajador}`) } : null;
  }
}
