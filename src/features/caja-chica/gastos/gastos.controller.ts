import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseIntPipe, Patch, Post, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConflictResponse, ApiConsumes, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { tipoMime } from '../../../platform/archivos/archivos.js';
import { Accion, Modulo } from '../../../platform/auth/decorators/permisos.decorator.js';
import { CurrentUser } from '../../../platform/auth/decorators/current-user.decorator.js';
import type { AuthUser } from '../../../platform/auth/jwt/auth-user.js';
import { CreateGastoDto, SinEvidenciaDto } from './gastos.dto.js';
import { GastosHandler, type ArchivoEvidencia } from './gastos.handler.js';
import { EVIDENCIA_EXTENSIONES, evidenciaMulterOptions } from './gastos.storage.js';

/**
 * Gastos de caja chica, boleta por boleta, con sus evidencias. Registrar, corregir y adjuntar son de quien tiene «crear» o, en el fondo
 * fijo, de su responsable (por eso esos métodos solo piden «ver» aquí y el handler comprueba el fondo); autorizar un gasto sin
 * evidencia es de Administración («aprobar»).
 */
@ApiTags('caja chica / gastos')
@Controller('caja-chica')
@Modulo('caja-chica')
export class GastosController {
  constructor(private readonly handler: GastosHandler) {}

  @Get('gastos')
  @ApiOperation({ summary: 'Gastos de un fondo, con sus evidencias, avisos y situación' })
  @ApiQuery({ name: 'id_fondo', required: true, type: Number })
  listar(@Query('id_fondo', ParseIntPipe) idFondo: number) {
    return this.handler.listar(idFondo);
  }

  @Get('destinos')
  @ApiOperation({ summary: 'Centros de costos a los que se carga un gasto' })
  @ApiQuery({ name: 'q', required: false })
  destinos(@Query('q') q?: string) {
    return this.handler.destinos(q);
  }

  @Get('proveedores')
  @ApiOperation({ summary: 'Proveedores registrados, por nombre o RUC' })
  @ApiQuery({ name: 'q', required: false })
  proveedores(@Query('q') q?: string) {
    return this.handler.proveedores(q);
  }

  @Accion('ver')
  @Post('gastos')
  @ApiOperation({ summary: 'Registrar un gasto en el fondo' })
  @ApiConflictResponse({ description: 'Fondo cerrado, faltan datos del comprobante, comprobante repetido o gasto mayor al saldo sin nota' })
  crear(@Body() dto: CreateGastoDto, @CurrentUser() user?: AuthUser) {
    return this.handler.crear(dto, user);
  }

  @Accion('ver')
  @Patch('gastos/:id')
  @ApiOperation({ summary: 'Corregir un gasto sin rendir o de una rendición en borrador u observada' })
  @ApiConflictResponse({ description: 'El gasto ya está en una rendición enviada' })
  actualizar(@Param('id', ParseIntPipe) id: number, @Body() dto: CreateGastoDto, @CurrentUser() user?: AuthUser) {
    return this.handler.actualizar(id, dto, user);
  }

  @Delete('gastos/:id')
  @ApiOperation({ summary: 'Borrar un gasto que todavía no está en una rendición' })
  eliminar(@Param('id', ParseIntPipe) id: number) {
    return this.handler.eliminar(id);
  }

  @Accion('aprobar')
  @Post('gastos/:id/sin-evidencia')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Autorizar que un gasto se rinda sin evidencia, con su motivo' })
  sinEvidencia(@Param('id', ParseIntPipe) id: number, @Body() dto: SinEvidenciaDto, @CurrentUser() user?: AuthUser) {
    return this.handler.autorizarSinEvidencia(id, dto.nota, user);
  }

  @Accion('ver')
  @Post('gastos/:id/archivos')
  @ApiOperation({ summary: `Subir una evidencia del gasto (${EVIDENCIA_EXTENSIONES.join(' ')}, máx. 10 MB)` })
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: { archivo: { type: 'string', format: 'binary' } }, required: ['archivo'] } })
  @UseInterceptors(FileInterceptor('archivo', evidenciaMulterOptions))
  adjuntar(@Param('id', ParseIntPipe) id: number, @UploadedFile() file?: ArchivoEvidencia, @CurrentUser() user?: AuthUser) {
    return this.handler.adjuntar(id, file, user);
  }

  @Get('gastos/:id/archivos/:idArchivo')
  @ApiOperation({ summary: 'Ver una evidencia' })
  async ver(@Param('id', ParseIntPipe) id: number, @Param('idArchivo', ParseIntPipe) idArchivo: number, @Res() res: Response) {
    const a = await this.handler.archivo(id, idArchivo);
    res.setHeader('Content-Type', tipoMime(a.nombre));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(a.nombre)}`);
    res.sendFile(a.ruta);
  }

  @Accion('ver')
  @Delete('gastos/:id/archivos/:idArchivo')
  @ApiOperation({ summary: 'Quitar una evidencia de un gasto que aún se puede corregir' })
  quitar(@Param('id', ParseIntPipe) id: number, @Param('idArchivo', ParseIntPipe) idArchivo: number, @CurrentUser() user?: AuthUser) {
    return this.handler.quitarArchivo(id, idArchivo, user);
  }
}
