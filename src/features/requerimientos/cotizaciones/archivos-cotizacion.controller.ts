import { Controller, Delete, Get, Param, ParseIntPipe, Post, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConflictResponse, ApiConsumes, ApiNotFoundResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { tipoMime } from '../../../platform/archivos/archivos.js';
import { CurrentUser } from '../../../platform/auth/decorators/current-user.decorator.js';
import { Accion, Modulo, TambienDesde } from '../../../platform/auth/decorators/permisos.decorator.js';
import type { AuthUser } from '../../../platform/auth/jwt/auth-user.js';
import { ARCHIVO_EXTENSIONES, archivoCotizacionMulterOptions } from './archivos-cotizacion.js';
import { ArchivosCotizacionHandler, type ArchivoRecibido } from './archivos-cotizacion.handler.js';
import { ArchivoCotizacionDto } from './cotizacion.dto.js';

@ApiTags('requerimientos / cotizaciones')
@Controller('requerimientos')
@Modulo('requerimientos')
export class ArchivosCotizacionController {
  constructor(private readonly handler: ArchivosCotizacionHandler) {}

  @Post(':id/cotizaciones/:idCot/detalle/:idDet/archivos')
  @ApiOperation({ summary: `Subir una foto o la ficha técnica de un ítem cotizado (${ARCHIVO_EXTENSIONES.join(' ')}, máx. 10 MB)` })
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: { archivo: { type: 'string', format: 'binary' } }, required: ['archivo'] } })
  @ApiConflictResponse({ description: 'FUR fuera de ENVIADO o el ítem ya no admite más archivos' })
  @UseInterceptors(FileInterceptor('archivo', archivoCotizacionMulterOptions))
  adjuntar(
    @Param('id', ParseIntPipe) id: number,
    @Param('idCot', ParseIntPipe) idCot: number,
    @Param('idDet', ParseIntPipe) idDet: number,
    @UploadedFile() file?: ArchivoRecibido,
    @CurrentUser() user?: AuthUser,
  ): Promise<ArchivoCotizacionDto> {
    return this.handler.adjuntar(id, idCot, idDet, file, user);
  }

  @Accion('editar')
  @Delete(':id/cotizaciones/:idCot/detalle/:idDet/archivos/:idArch')
  @ApiOperation({ summary: 'Quitar una foto o la ficha técnica (solo con el FUR en ENVIADO)' })
  quitar(
    @Param('id', ParseIntPipe) id: number,
    @Param('idCot', ParseIntPipe) idCot: number,
    @Param('idDet', ParseIntPipe) idDet: number,
    @Param('idArch', ParseIntPipe) idArch: number,
  ): Promise<{ deleted: boolean; id: number }> {
    return this.handler.quitar(id, idCot, idDet, idArch);
  }

  @TambienDesde('requerimientos.aprobacion', 'documentos.administracion')
  @Get('cotizaciones/archivos/:idArch')
  @ApiOperation({ summary: 'Ver una foto o la ficha técnica' })
  @ApiNotFoundResponse({ description: 'No existe' })
  async ver(@Param('idArch', ParseIntPipe) idArch: number, @Res() res: Response): Promise<void> {
    const a = await this.handler.archivo(idArch);
    res.setHeader('Content-Type', tipoMime(a.nombre));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(a.nombre)}`);
    res.sendFile(a.ruta);
  }
}
