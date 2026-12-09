import { Body, Controller, Get, Param, ParseIntPipe, Put } from '@nestjs/common';
import { ApiForbiddenResponse, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../../platform/auth/decorators/current-user.decorator.js';
import { Accion, Modulo, TambienDesde } from '../../../platform/auth/decorators/permisos.decorator.js';
import type { AuthUser } from '../../../platform/auth/jwt/auth-user.js';
import { CockpitHandler } from './cockpit.handler.js';
import { ComentarioPaqueteDto } from './obras.dto.js';

/**
 * Resultado económico dentro del cockpit de la obra (plan 18, RN-21). Entra con `obra · ver` (o `gerencia · ver`); el handler decide
 * cuánto devuelve según quién pregunta.
 */
@ApiTags('gerencia / cockpit')
@Controller('gerencia/cockpit')
@Modulo('obra')
export class CockpitController {
  constructor(private readonly cockpit: CockpitHandler) {}

  @Get(':idCc')
  @TambienDesde('gerencia')
  @ApiOperation({ summary: 'Resultado económico de la obra: completo (Gerencia, jefe de proyectos) o solo el operativo (Operaciones)' })
  @ApiOkResponse({ description: 'nivel COMPLETO u OPERATIVO' })
  @ApiNotFoundResponse({ description: 'La obra no existe o no tiene un presupuesto aprobado' })
  obtener(@Param('idCc', ParseIntPipe) idCc: number, @CurrentUser() user: AuthUser) {
    return this.cockpit.obtener(idCc, user);
  }

  /** Acción personal: el handler exige `gerencia · editar` o ser el jefe de proyectos de la obra. */
  @Accion('ver')
  @TambienDesde('gerencia')
  @Put(':idCc/paquetes/:idPq/comentario')
  @ApiOperation({ summary: 'Comentario de un paquete desde el cockpit (Gerencia con «editar» o el jefe de proyectos de la obra)' })
  @ApiForbiddenResponse({ description: 'Quien pregunta no puede comentar' })
  comentar(
    @Param('idCc', ParseIntPipe) idCc: number,
    @Param('idPq', ParseIntPipe) idPq: number,
    @Body() dto: ComentarioPaqueteDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.cockpit.comentar(idCc, idPq, dto.comentario, user);
  }
}
