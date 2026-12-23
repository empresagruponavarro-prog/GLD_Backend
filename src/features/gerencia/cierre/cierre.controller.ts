import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { ApiBadRequestResponse, ApiConflictResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../../platform/auth/decorators/current-user.decorator.js';
import { Accion, Modulo } from '../../../platform/auth/decorators/permisos.decorator.js';
import type { AuthUser } from '../../../platform/auth/jwt/auth-user.js';
import { ReabrirMesDto } from './cierre.dto.js';
import { CierreHandler } from './cierre.handler.js';

/** Cierre mensual de costos (plan 18, F3): ver = `gerencia · ver`; cerrar y reabrir = `gerencia · aprobar`. */
@ApiTags('gerencia / cierre mensual')
@Controller('gerencia/periodos')
@Modulo('gerencia')
export class CierreController {
  constructor(private readonly cierre: CierreHandler) {}

  @Get()
  @ApiOperation({ summary: 'Meses desde el inicio del reparto hasta hoy, con su estado y si se pueden cerrar' })
  @ApiOkResponse({ description: 'Del más reciente al más antiguo' })
  listar() {
    return this.cierre.listar();
  }

  @Get(':mes')
  @ApiOperation({ summary: 'Un mes: la bolsa por rubro, las obras que reciben, el reparto y los pagos sin rubro (vista previa si está abierto)' })
  @ApiBadRequestResponse({ description: 'Mes inválido, anterior al inicio o futuro' })
  detalle(@Param('mes') mes: string) {
    return this.cierre.detalle(mes);
  }

  @Accion('aprobar')
  @Post(':mes/cerrar')
  @ApiOperation({ summary: 'Cerrar el mes: el reparto queda fijo' })
  @ApiConflictResponse({ description: 'MES_CERRADO, MES_NO_TERMINADO, MES_ANTERIOR_ABIERTO o GASTOS_SIN_RUBRO' })
  cerrar(@Param('mes') mes: string, @CurrentUser() user?: AuthUser) {
    return this.cierre.cerrar(mes, user?.usuario);
  }

  @Accion('aprobar')
  @Post(':mes/reabrir')
  @ApiOperation({ summary: 'Reabrir un mes cerrado (con motivo)' })
  @ApiConflictResponse({ description: 'MES_ABIERTO, MES_POSTERIOR_CERRADO u OBRA_LIQUIDADA' })
  reabrir(@Param('mes') mes: string, @Body() dto: ReabrirMesDto, @CurrentUser() user?: AuthUser) {
    return this.cierre.reabrir(mes, dto.motivo, user?.usuario);
  }
}
