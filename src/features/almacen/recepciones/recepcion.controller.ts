import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseIntPipe, Post, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiCreatedResponse,
  ApiConflictResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { DocumentoResponseDto } from '../documentos/documento.dto.js';
import { RecepcionHandler } from './recepcion.handler.js';
import {
  AutorizacionSinGuiaDto,
  AutorizarSinGuiaDto,
  CreateRecepcionDto,
  PendientesQueryDto,
  RecepcionOrdenCompraResponseDto,
  RecepcionPendienteResponseDto,
} from './recepcion.dto.js';
import { Accion, Modulo } from '../../../platform/auth/decorators/permisos.decorator.js';
import { CurrentUser } from '../../../platform/auth/decorators/current-user.decorator.js';
import type { AuthUser } from '../../../platform/auth/jwt/auth-user.js';

@ApiTags('almacen/recepciones')
@Controller('almacen/recepciones')
@Modulo('almacen.recepciones')
export class RecepcionController {
  constructor(private readonly handler: RecepcionHandler) {}

  @Get('pendientes')
  @ApiOperation({ summary: 'Órdenes de compra con productos pendientes de recibir (clase=bienes) u órdenes de servicio esperando conformidad (clase=servicios)' })
  @ApiQuery({ name: 'search', required: false, description: 'Número u código de la orden' })
  @ApiQuery({ name: 'clase', required: false, enum: ['bienes', 'servicios'] })
  @ApiOkResponse({ type: RecepcionPendienteResponseDto, isArray: true })
  pendientes(@Query() query: PendientesQueryDto): Promise<RecepcionPendienteResponseDto[]> {
    return this.handler.pendientes(query.search, query.clase);
  }

  @Get('orden-compra/:id')
  @ApiOperation({ summary: 'Líneas recibibles (solo productos) de una OC con su saldo por recibir' })
  @ApiParam({ name: 'id', type: Number, description: 'ID de la OC (documento de origen)' })
  @ApiOkResponse({ type: RecepcionOrdenCompraResponseDto })
  @ApiNotFoundResponse({ description: 'La OC no existe' })
  getOrdenCompra(@Param('id', ParseIntPipe) id: number): Promise<RecepcionOrdenCompraResponseDto> {
    return this.handler.getOrdenCompra(id);
  }

  @Post()
  @ApiOperation({ summary: 'Recibir una OC en almacén: genera un ingreso COMPRA ligado a la OC' })
  @ApiCreatedResponse({ type: DocumentoResponseDto })
  @ApiBadRequestResponse({ description: 'Cantidad sobre el saldo, servicio, falta tipo de cambio o referencias inválidas' })
  @ApiConflictResponse({ description: 'GUIA_REQUERIDA (sin guía y sin autorización de Gerencia), COMPROBANTE_DUPLICADO' })
  recibir(@Body() dto: CreateRecepcionDto, @CurrentUser() user?: AuthUser): Promise<DocumentoResponseDto> {
    return this.handler.recibir(dto, user?.usuario);
  }
}

/** Autorización de Gerencia para recibir una compra sin guía de remisión (plan 20, RN-69). Es de Recepciones, acción «aprobar». */
@ApiTags('almacen/recepciones')
@Controller('documentos/origen')
@Modulo('almacen.recepciones')
export class AutorizarSinGuiaController {
  constructor(private readonly handler: RecepcionHandler) {}

  @Post(':id/autorizar-sin-guia')
  @Accion('aprobar')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'id', type: Number, description: 'ID de la orden de compra' })
  @ApiOperation({ summary: 'Autoriza recibir esta orden sin guía de remisión, con motivo; el ingreso queda «Por regularizar»' })
  @ApiOkResponse({ type: AutorizacionSinGuiaDto })
  @ApiConflictResponse({ description: 'YA_AUTORIZADA, SOLO_ORDEN_DE_COMPRA, DOCUMENTO_NO_REGISTRADO' })
  autorizar(@Param('id', ParseIntPipe) id: number, @Body() dto: AutorizarSinGuiaDto, @CurrentUser() user?: AuthUser): Promise<AutorizacionSinGuiaDto> {
    return this.handler.autorizarSinGuia(id, dto.motivo, user?.usuario ?? 'SISTEMA');
  }
}
