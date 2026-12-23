import { Body, Controller, Get, Param, ParseIntPipe, Put } from '@nestjs/common';
import { ApiBadRequestResponse, ApiConflictResponse, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../../platform/auth/decorators/current-user.decorator.js';
import { Modulo } from '../../../platform/auth/decorators/permisos.decorator.js';
import type { AuthUser } from '../../../platform/auth/jwt/auth-user.js';
import { GuardarRepartoCcDto, RepartoCcDto } from './reparto-cc.dto.js';
import { RepartoCcHandler } from './reparto-cc.handler.js';

@ApiTags('documentos / origen')
@Controller('documentos/origen/:id/reparto-cc')
@Modulo('documentos.origen')
@ApiParam({ name: 'id', type: Number, description: 'ID del documento de origen' })
@ApiNotFoundResponse({ description: 'Documento de origen no encontrado' })
export class RepartoCcController {
  constructor(private readonly handler: RepartoCcHandler) {}

  @Get()
  @ApiOperation({ summary: 'Reparto del costo de la orden entre centros de costos (vacío = todo al principal)' })
  @ApiOkResponse({ type: RepartoCcDto })
  obtener(@Param('id', ParseIntPipe) id: number): Promise<RepartoCcDto> {
    return this.handler.obtener(id);
  }

  @Put()
  @ApiOperation({
    summary: 'Guarda (o quita, con lista vacía) el reparto del costo de la orden entre centros de costos',
    description: 'La orden conserva su centro de costos principal para Tesorería y la recepción: el reparto solo cambia a qué obras va el costo en Gerencia.',
  })
  @ApiOkResponse({ type: RepartoCcDto })
  @ApiBadRequestResponse({ description: 'Centro de costos repetido o inexistente' })
  @ApiConflictResponse({ description: 'DOCUMENTO_ANULADO o REPARTO_NO_CUADRA' })
  guardar(@Param('id', ParseIntPipe) id: number, @Body() dto: GuardarRepartoCcDto, @CurrentUser() user?: AuthUser): Promise<RepartoCcDto> {
    return this.handler.guardar(id, dto, user);
  }
}
