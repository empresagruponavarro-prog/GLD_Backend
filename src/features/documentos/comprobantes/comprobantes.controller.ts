import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseIntPipe, Patch, Post, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConflictResponse, ApiConsumes, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { tipoMime } from '../../../platform/archivos/archivos.js';
import { CurrentUser } from '../../../platform/auth/decorators/current-user.decorator.js';
import { Accion, Modulo, TambienDesde } from '../../../platform/auth/decorators/permisos.decorator.js';
import type { AuthUser } from '../../../platform/auth/jwt/auth-user.js';
import type { Paginated } from '../../../platform/db/pagination.js';
import {
  ActualizarComprobanteDto,
  AnularComprobanteDto,
  CajaChicaQueryDto,
  ComprobanteCajaChicaDto,
  ComprobanteDto,
  ComprobantesPaginadosDto,
  CrearComprobanteDto,
  ListaComprobantesQueryDto,
  ResumenComprobantesDto,
  ResumenComprobantesQueryDto,
} from './comprobantes.dto.js';
import { ComprobantesHandler, type ArchivoSubido } from './comprobantes.handler.js';
import { COMPROBANTE_EXTENSIONES, comprobanteMulterOptions } from './comprobantes.storage.js';

/**
 * Registro único de comprobantes de sustento (plan 20, F6). Lo registran Almacén (en la recepción y el ingreso), Administración o quien
 * anota la factura de una cuota de valorización: por eso registrar, corregir y adjuntar también se admiten desde esos módulos
 * (`@TambienDesde`). La consulta y el tablero son del módulo `documentos.comprobantes`. Anular se hace con `editar`: el módulo no admite `anular`.
 */
@ApiTags('documentos / comprobantes')
@Controller('comprobantes')
@Modulo('documentos.comprobantes')
@ApiNotFoundResponse({ description: 'Comprobante, orden o archivo no encontrado' })
export class ComprobantesController {
  constructor(private readonly handler: ComprobantesHandler) {}

  @Get()
  @TambienDesde('almacen.recepciones', 'almacen.ingresos', 'documentos.administracion', 'valorizaciones.administracion')
  @ApiOperation({ summary: 'Consulta de comprobantes, con filtros por fechas, obra, proveedor, tipo y «sin archivo» (RN-21)' })
  @ApiOkResponse({ type: ComprobantesPaginadosDto })
  listar(@Query() query: ListaComprobantesQueryDto): Promise<Paginated<ComprobanteDto>> {
    return this.handler.listar(query);
  }

  @Get('resumen')
  @ApiOperation({ summary: 'Tablero: total por mes, obra y tipo, y las órdenes pagadas sin comprobante (RN-22)' })
  @ApiOkResponse({ type: ResumenComprobantesDto })
  resumen(@Query() query: ResumenComprobantesQueryDto): Promise<ResumenComprobantesDto> {
    return this.handler.resumen(query);
  }

  @Get('caja-chica')
  @ApiOperation({ summary: 'Comprobantes de caja chica y fondo fijo, solo lectura (RN-21)' })
  @ApiOkResponse({ type: [ComprobanteCajaChicaDto] })
  cajaChica(@Query() query: CajaChicaQueryDto): Promise<ComprobanteCajaChicaDto[]> {
    return this.handler.cajaChica(query);
  }

  @Get(':id')
  @TambienDesde('almacen.recepciones', 'almacen.ingresos', 'documentos.administracion', 'valorizaciones.administracion')
  @ApiOperation({ summary: 'Un comprobante con sus archivos' })
  @ApiOkResponse({ type: ComprobanteDto })
  obtener(@Param('id', ParseIntPipe) id: number): Promise<ComprobanteDto> {
    return this.handler.obtener(id);
  }

  @Post()
  @Accion('crear')
  @TambienDesde('almacen.recepciones', 'almacen.ingresos', 'documentos.administracion', 'valorizaciones.administracion')
  @ApiOperation({ summary: 'Registra un comprobante de una orden (RN-13). Tipo, serie, número, fecha de emisión e importe; el archivo se sube después' })
  @ApiOkResponse({ type: ComprobanteDto })
  @ApiConflictResponse({ description: 'COMPROBANTE_DUPLICADO, COMPROBANTE_SUPERA_ORDEN, IMPORTE_INVALIDO, ORDEN_ANULADA, INGRESO_DE_OTRA_ORDEN, CUOTA_DE_OTRA_ORDEN' })
  registrar(@Body() dto: CrearComprobanteDto, @CurrentUser() user?: AuthUser): Promise<ComprobanteDto> {
    return this.handler.registrar(dto, user);
  }

  @Patch(':id')
  @Accion('editar')
  @TambienDesde('almacen.recepciones', 'almacen.ingresos', 'documentos.administracion', 'valorizaciones.administracion')
  @ApiOperation({ summary: 'Corrige un comprobante vigente' })
  @ApiOkResponse({ type: ComprobanteDto })
  @ApiConflictResponse({ description: 'COMPROBANTE_DUPLICADO, COMPROBANTE_SUPERA_ORDEN, COMPROBANTE_ANULADO' })
  actualizar(@Param('id', ParseIntPipe) id: number, @Body() dto: ActualizarComprobanteDto): Promise<ComprobanteDto> {
    return this.handler.actualizar(id, dto);
  }

  @Post(':id/anular')
  @Accion('editar')
  @TambienDesde('almacen.recepciones', 'almacen.ingresos', 'documentos.administracion', 'valorizaciones.administracion')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Anula un comprobante con motivo (no se borra: libera su número) (RN-17)' })
  @ApiOkResponse({ type: ComprobanteDto })
  anular(@Param('id', ParseIntPipe) id: number, @Body() dto: AnularComprobanteDto, @CurrentUser() user?: AuthUser): Promise<ComprobanteDto> {
    return this.handler.anular(id, dto, user);
  }

  @Post(':id/archivos')
  @Accion('crear')
  @TambienDesde('almacen.recepciones', 'almacen.ingresos', 'documentos.administracion', 'valorizaciones.administracion')
  @ApiOperation({ summary: `Sube un archivo del comprobante (${COMPROBANTE_EXTENSIONES.join(' ')}, máx. 10 MB, hasta 5)` })
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: { archivo: { type: 'string', format: 'binary' } }, required: ['archivo'] } })
  @ApiOkResponse({ type: ComprobanteDto })
  @UseInterceptors(FileInterceptor('archivo', comprobanteMulterOptions))
  adjuntar(@Param('id', ParseIntPipe) id: number, @UploadedFile() file?: ArchivoSubido, @CurrentUser() user?: AuthUser): Promise<ComprobanteDto> {
    return this.handler.adjuntar(id, file, user);
  }

  @Get(':id/archivos/:idArchivo')
  @TambienDesde('almacen.recepciones', 'almacen.ingresos', 'documentos.administracion', 'valorizaciones.administracion')
  @ApiOperation({ summary: 'Ver un archivo del comprobante' })
  async ver(@Param('id', ParseIntPipe) id: number, @Param('idArchivo', ParseIntPipe) idArchivo: number, @Res() res: Response): Promise<void> {
    const a = await this.handler.archivo(id, idArchivo);
    res.setHeader('Content-Type', tipoMime(a.nombre));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(a.nombre)}`);
    res.sendFile(a.ruta);
  }

  @Delete(':id/archivos/:idArchivo')
  @Accion('editar')
  @TambienDesde('almacen.recepciones', 'almacen.ingresos', 'documentos.administracion', 'valorizaciones.administracion')
  @ApiOperation({ summary: 'Quita un archivo de un comprobante vigente' })
  @ApiOkResponse({ type: ComprobanteDto })
  quitar(@Param('id', ParseIntPipe) id: number, @Param('idArchivo', ParseIntPipe) idArchivo: number): Promise<ComprobanteDto> {
    return this.handler.quitarArchivo(id, idArchivo);
  }
}
