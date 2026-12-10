import { Body, Controller, Delete, HttpCode, HttpStatus, Param, ParseIntPipe, Post, Put } from '@nestjs/common';
import { ApiBadRequestResponse, ApiConflictResponse, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../../platform/auth/decorators/current-user.decorator.js';
import { Accion, Modulo } from '../../../platform/auth/decorators/permisos.decorator.js';
import type { AuthUser } from '../../../platform/auth/jwt/auth-user.js';
import { ConfirmacionResponseDto, ConfirmarGanadorDto, ObservarPropuestaDto, ProponerGanadorDto, ProponerOrdenInternaDto } from './confirmacion.dto.js';
import { ConfirmacionHandler } from './confirmacion.handler.js';
import { ResumenProcuraDto } from './paquetes.dto.js';

@ApiTags('procura / propuesta y confirmación')
@Controller('presupuestos/:id/paquetes/:idPq')
@Modulo('procura')
@ApiParam({ name: 'id', type: Number, description: 'ID del presupuesto (`ppto_Principal.id`)' })
@ApiParam({ name: 'idPq', type: Number, description: 'ID del paquete' })
@ApiNotFoundResponse({ description: 'El presupuesto o el paquete no existe' })
export class ConfirmacionController {
  constructor(private readonly handler: ConfirmacionHandler) {}

  @Put('propuesta')
  @ApiOperation({
    summary: 'Procura propone (o cambia) al ganador del paquete',
    description: 'No emite órdenes. Si la oferta supera el Meta exige `motivo`, haya las cotizaciones que haya; la propuesta queda marcada.',
  })
  @ApiOkResponse({ type: ResumenProcuraDto })
  @ApiBadRequestResponse({ description: 'La cotización no es del paquete' })
  @ApiConflictResponse({
    description: 'PRESUPUESTO_NO_APROBADO, PAQUETE_NO_COTIZA, PAQUETE_ADJUDICADO, COTIZACION_DESACTUALIZADA o MOTIVO_SOBRE_META',
  })
  proponer(@Param('id', ParseIntPipe) id: number, @Param('idPq', ParseIntPipe) idPq: number, @Body() dto: ProponerGanadorDto, @CurrentUser() user?: AuthUser) {
    return this.handler.proponer(id, idPq, dto, user);
  }

  @Post('orden-interna')
  @Accion('editar')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Procura propone la orden interna de un paquete de personal propio',
    description:
      'Deja el monto pendiente del jefe de procura (`…/confirmar`), que emite el FUR y una OS interna a nombre de la empresa del centro de costos. ' +
      'La orden interna cuenta como costo de la obra; Tesorería no la programa ni la paga.',
  })
  @ApiOkResponse({ type: ResumenProcuraDto })
  @ApiConflictResponse({ description: 'PRESUPUESTO_NO_APROBADO, PAQUETE_NO_ES_PERSONAL_PROPIO, PAQUETE_VACIO o PAQUETE_ADJUDICADO' })
  ordenInterna(@Param('id', ParseIntPipe) id: number, @Param('idPq', ParseIntPipe) idPq: number, @Body() dto: ProponerOrdenInternaDto, @CurrentUser() user?: AuthUser) {
    return this.handler.proponerOrdenInterna(id, idPq, dto, user);
  }

  @Delete('propuesta')
  @Accion('editar')
  @ApiOperation({ summary: 'Retira la propuesta pendiente (o la orden interna propuesta)' })
  @ApiOkResponse({ type: ResumenProcuraDto })
  @ApiConflictResponse({ description: 'PRESUPUESTO_NO_APROBADO o SIN_PROPUESTA' })
  retirar(@Param('id', ParseIntPipe) id: number, @Param('idPq', ParseIntPipe) idPq: number) {
    return this.handler.retirar(id, idPq);
  }

  @Post('confirmar')
  @Accion('aprobar')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'El jefe de procura confirma la propuesta: se emiten el FUR y las órdenes registradas del paquete',
    description: 'Quien confirma firma el FUR con su trabajador vinculado.',
  })
  @ApiOkResponse({ type: ConfirmacionResponseDto })
  @ApiConflictResponse({ description: 'SIN_PROPUESTA, PROPUESTA_CAMBIADA, COTIZACION_DESACTUALIZADA, PAQUETE_ADJUDICADO, COMPROMISO_EN_CONFLICTO o usuario sin trabajador vinculado' })
  confirmar(@Param('id', ParseIntPipe) id: number, @Param('idPq', ParseIntPipe) idPq: number, @Body() dto: ConfirmarGanadorDto, @CurrentUser() user?: AuthUser) {
    return this.handler.confirmar(id, idPq, dto, user);
  }

  @Post('observar')
  @Accion('aprobar')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'El jefe de procura observa la propuesta: vuelve a procura con el motivo' })
  @ApiOkResponse({ type: ResumenProcuraDto })
  @ApiConflictResponse({ description: 'SIN_PROPUESTA o MOTIVO_REQUERIDO' })
  observar(@Param('id', ParseIntPipe) id: number, @Param('idPq', ParseIntPipe) idPq: number, @Body() dto: ObservarPropuestaDto, @CurrentUser() user?: AuthUser) {
    return this.handler.observar(id, idPq, dto, user);
  }
}
