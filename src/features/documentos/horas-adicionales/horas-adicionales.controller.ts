import { Body, Controller, Get, Param, ParseIntPipe, Post } from '@nestjs/common';
import { ApiConflictResponse, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../../platform/auth/decorators/current-user.decorator.js';
import { Accion, Modulo } from '../../../platform/auth/decorators/permisos.decorator.js';
import type { AuthUser } from '../../../platform/auth/jwt/auth-user.js';
import { AnularHoraAdicionalDto, AprobarHoraAdicionalDto, HorasAdicionalesDto, RegistrarHoraAdicionalDto } from './horas-adicionales.dto.js';
import { HorasAdicionalesHandler } from './horas-adicionales.handler.js';

/** Horas adicionales de una orden de servicio de pago simple (plan 20, F5). Las trabaja la obra: módulo `obra`. */
@ApiTags('documentos / horas adicionales')
@Controller('documentos/origen/:id/horas-adicionales')
@Modulo('obra')
@ApiParam({ name: 'id', type: Number, description: 'ID de la orden de servicio original' })
@ApiNotFoundResponse({ description: 'Orden o registro de horas no encontrado' })
export class HorasAdicionalesController {
  constructor(private readonly handler: HorasAdicionalesHandler) {}

  @Get()
  @ApiOperation({ summary: 'Horas adicionales de la orden, con la tarifa por hora de su cotización (RN-06)' })
  @ApiOkResponse({ type: HorasAdicionalesDto })
  listar(@Param('id', ParseIntPipe) id: number): Promise<HorasAdicionalesDto> {
    return this.handler.listar(id);
  }

  @Post()
  @ApiOperation({ summary: 'Registra horas adicionales (residente). Sin `tarifa` se usa la de la cotización del paquete' })
  @ApiOkResponse({ type: HorasAdicionalesDto })
  @ApiConflictResponse({ description: 'ORDEN_NO_ES_PAGO_SIMPLE, ORDEN_ES_ADICIONAL, SOLO_ORDEN_DE_SERVICIO, DOCUMENTO_NO_REGISTRADO, ORDEN_INTERNA' })
  registrar(@Param('id', ParseIntPipe) id: number, @Body() dto: RegistrarHoraAdicionalDto, @CurrentUser() user: AuthUser): Promise<HorasAdicionalesDto> {
    return this.handler.registrar(id, dto, user);
  }

  @Post(':idHora/aprobar')
  @Accion('aprobar')
  @ApiParam({ name: 'idHora', type: Number })
  @ApiOperation({ summary: 'Aprueba las horas (jefe de proyecto, otra persona que quien las registró) y crea la OS adicional de pago simple' })
  @ApiOkResponse({ type: HorasAdicionalesDto })
  @ApiConflictResponse({ description: 'APROBADOR_ES_REGISTRANTE, HORA_NO_REGISTRADA, HORAS_SOBRE_META, SIN_PLAN_DE_PAGOS' })
  aprobar(
    @Param('id', ParseIntPipe) id: number,
    @Param('idHora', ParseIntPipe) idHora: number,
    @Body() dto: AprobarHoraAdicionalDto,
    @CurrentUser() user: AuthUser,
  ): Promise<HorasAdicionalesDto> {
    return this.handler.aprobar(id, idHora, dto, user);
  }

  @Post(':idHora/anular')
  @Accion('editar')
  @ApiParam({ name: 'idHora', type: Number })
  @ApiOperation({ summary: 'Anula horas aún no aprobadas. Las aprobadas se deshacen anulando su OS adicional (409 HORA_YA_APROBADA)' })
  @ApiOkResponse({ type: HorasAdicionalesDto })
  anular(
    @Param('id', ParseIntPipe) id: number,
    @Param('idHora', ParseIntPipe) idHora: number,
    @Body() dto: AnularHoraAdicionalDto,
    @CurrentUser() user: AuthUser,
  ): Promise<HorasAdicionalesDto> {
    return this.handler.anular(id, idHora, dto, user);
  }
}
