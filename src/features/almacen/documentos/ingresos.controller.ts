import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseIntPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBadRequestResponse, ApiConflictResponse, ApiCreatedResponse, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { type Paginated } from '../../../platform/db/pagination.js';
import { DocumentoHandler } from './documento.handler.js';
import { AnotarFacturaDto, CreateDocumentoDto, DocumentoResponseDto, ListDocumentoQueryDto } from './documento.dto.js';
import { Accion, Modulo } from '../../../platform/auth/decorators/permisos.decorator.js';
import { CurrentUser } from '../../../platform/auth/decorators/current-user.decorator.js';
import type { AuthUser } from '../../../platform/auth/jwt/auth-user.js';

@ApiTags('almacen/ingresos')
@Controller('almacen/ingresos')
@Modulo('almacen.ingresos')
export class IngresosController {
  constructor(private readonly handler: DocumentoHandler) {}

  @Get()
  @ApiOperation({ summary: 'Listar ingresos (paginado, con filtros)' })
  @ApiOkResponse({ description: 'Lista paginada' })
  list(@Query() query: ListDocumentoQueryDto): Promise<Paginated<DocumentoResponseDto>> {
    return this.handler.list('INGRESO', query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Obtener un ingreso con sus líneas' })
  @ApiOkResponse({ type: DocumentoResponseDto })
  @ApiNotFoundResponse({ description: 'No existe' })
  getById(@Param('id', ParseIntPipe) id: number): Promise<DocumentoResponseDto> {
    return this.handler.getById(id, 'INGRESO');
  }

  @Post()
  @ApiOperation({ summary: 'Registrar un ingreso' })
  @ApiCreatedResponse({ type: DocumentoResponseDto })
  @ApiBadRequestResponse({ description: 'Datos o referencias inválidas' })
  @ApiConflictResponse({ description: 'Stock insuficiente / regla de negocio' })
  create(@Body() dto: CreateDocumentoDto): Promise<DocumentoResponseDto> {
    return this.handler.registrar('INGRESO', dto);
  }

  @Accion('editar')
  @Patch(':id/factura')
  @ApiOperation({
    summary: 'Anotar o corregir la factura de un ingreso de compra',
    description: 'La factura suele llegar días después de la mercadería. No mueve stock ni costos. Escribe en el registro único de comprobantes (plan 20, RN-18).',
  })
  @ApiOkResponse({ type: DocumentoResponseDto })
  @ApiNotFoundResponse({ description: 'No existe' })
  @ApiConflictResponse({ description: 'No es un ingreso de compra o está anulado' })
  anotarFactura(@Param('id', ParseIntPipe) id: number, @Body() dto: AnotarFacturaDto, @CurrentUser() user?: AuthUser): Promise<DocumentoResponseDto> {
    return this.handler.anotarFactura(id, dto, user?.usuario);
  }

  @Accion('anular')
  @Post(':id/anular')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Anular un ingreso (genera el documento inverso)' })
  @ApiOkResponse({ type: DocumentoResponseDto })
  @ApiConflictResponse({ description: 'Ya anulado o el stock no permite revertir' })
  anular(@Param('id', ParseIntPipe) id: number): Promise<DocumentoResponseDto> {
    return this.handler.anular(id, 'INGRESO');
  }
}
