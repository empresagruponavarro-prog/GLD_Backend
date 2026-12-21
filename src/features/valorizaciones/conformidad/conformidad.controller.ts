import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { ApiConflictResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../../platform/auth/decorators/current-user.decorator.js';
import { Accion, Modulo, TambienDesde } from '../../../platform/auth/decorators/permisos.decorator.js';
import type { AuthUser } from '../../../platform/auth/jwt/auth-user.js';
import { ConformidadDto, DarConformidadDto, ListaConformidadesQueryDto } from './conformidad.dto.js';
import { ConformidadHandler } from './conformidad.handler.js';

/**
 * Conformidad de las órdenes de servicio (plan 20, F6). Es de Recepciones («crear»), y el residente de obra puede darla con el módulo `obra`.
 * Vive en `valorizaciones/` porque en una OS de pago simple al 100 % cierra su contrato.
 */
@ApiTags('almacen/recepciones · servicios')
@Controller('almacen/recepciones/servicios')
@Modulo('almacen.recepciones')
export class ConformidadController {
  constructor(private readonly handler: ConformidadHandler) {}

  @Get()
  @TambienDesde('obra')
  @ApiOperation({ summary: 'Conformidades dadas (todas o las de una orden)' })
  @ApiOkResponse({ type: [ConformidadDto] })
  listar(@Query() query: ListaConformidadesQueryDto): Promise<ConformidadDto[]> {
    return this.handler.listar(query.id_documento_origen);
  }

  @Post()
  @Accion('crear')
  @TambienDesde('obra')
  @ApiOperation({ summary: 'Da la conformidad de una orden de servicio (RN-09). No mueve stock; en pago simple al 100 % cierra el contrato (RN-11)' })
  @ApiOkResponse({ type: ConformidadDto })
  @ApiConflictResponse({ description: 'SOLO_ORDEN_DE_SERVICIO, YA_CONFORME, CONFORMIDAD_NO_APLICA, CONTRATO_SIN_VISTOS, CONTRATO_ANULADO, ORDEN_INTERNA, DOCUMENTO_NO_REGISTRADO' })
  dar(@Body() dto: DarConformidadDto, @CurrentUser() user?: AuthUser): Promise<ConformidadDto> {
    return this.handler.dar(dto, user);
  }
}
