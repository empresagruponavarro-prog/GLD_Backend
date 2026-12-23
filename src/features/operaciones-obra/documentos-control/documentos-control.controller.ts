import { Body, Controller, Get, Param, ParseIntPipe, Post, Put, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiOkResponse, ApiOperation, ApiParam, ApiQuery, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../../platform/auth/decorators/current-user.decorator.js';
import { Accion, Modulo } from '../../../platform/auth/decorators/permisos.decorator.js';
import type { AuthUser } from '../../../platform/auth/jwt/auth-user.js';
import { excelMulterOptions } from '../importacion/importacion.controller.js';
import type { ArchivoExcel } from '../importacion/importacion.handler.js';
import { HoyQueryDto } from '../shared/control-avance/hoy-query.dto.js';
import {
  ActualizarDocumentoObraDto,
  ActualizarExigidoDto,
  ControlDocumentosObraDto,
  CopiarListaDto,
  CrearExigidoDto,
  EventoDocumentoDto,
  GuardarOficinaTecnicaDto,
  ImportarDocumentosQueryDto,
  ListaClienteDto,
  TableroDocumentosDto,
  VistaPreviaDocumentosDto,
} from './documentos-control.dto.js';
import { DocumentosControlHandler } from './documentos-control.handler.js';
import { ImportarDocumentosHandler } from './importar-documentos.handler.js';

/**
 * Control de documentos por obra (plan 20, F7): lo que cada cliente exige, su estado en cada obra y su historial. Módulo `obra.documentos`,
 * siempre estricto; Oficina Técnica actualiza estados, aprueba u observa y cambia listas y plazos con `editar`.
 */
@ApiTags('Operaciones de Obra · Documentos por obra')
@Controller('operaciones')
@Modulo('obra.documentos')
export class DocumentosControlController {
  constructor(
    private readonly handler: DocumentosControlHandler,
    private readonly importador: ImportarDocumentosHandler,
  ) {}

  @Get('documentos')
  @ApiOperation({ summary: 'Tablero: una fila por obra y una columna por documento, con su estado y si la obra está completa' })
  @ApiOkResponse({ type: TableroDocumentosDto })
  tablero(@Query() q: HoyQueryDto) {
    return this.handler.tablero(q.hoy);
  }

  @Get('documentos/listas')
  @ApiOperation({ summary: 'Documentos que exige cada cliente (RN-59)' })
  @ApiOkResponse({ type: [ListaClienteDto] })
  listas() {
    return this.handler.listas();
  }

  @Post('documentos/listas')
  @Accion('editar') // Oficina Técnica cambia las listas (RN-62): para ella agregar un documento es editar la lista
  @ApiOperation({ summary: 'Agrega un documento a la lista de un cliente. 409 DOCUMENTO_REPETIDO' })
  @ApiOkResponse({ type: [ListaClienteDto] })
  crearExigido(@Body() dto: CrearExigidoDto) {
    return this.handler.crearExigido(dto);
  }

  @Put('documentos/listas/:id')
  @Accion('editar')
  @ApiParam({ name: 'id', type: Number })
  @ApiOperation({ summary: 'Cambia nombre, regla del plazo, orden o activa/desactiva un documento de la lista. Las obras que ya lo copiaron lo conservan' })
  @ApiOkResponse({ type: [ListaClienteDto] })
  actualizarExigido(@Param('id', ParseIntPipe) id: number, @Body() dto: ActualizarExigidoDto) {
    return this.handler.actualizarExigido(id, dto);
  }

  @Post('documentos/listas/copiar')
  @Accion('editar')
  @ApiOperation({ summary: 'Copia a un cliente los documentos de otro que le falten' })
  @ApiOkResponse({ type: [ListaClienteDto] })
  copiar(@Body() dto: CopiarListaDto) {
    return this.handler.copiarLista(dto);
  }

  @Post('documentos/importar')
  @Accion('crear')
  @ApiOperation({ summary: 'Carga inicial desde «LISTA DE DOCUMENTOS.xlsx» (hojas TAMBO, ARUMA, MASS). Con confirmar=false (por defecto) solo devuelve la vista previa' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: { archivo: { type: 'string', format: 'binary' } }, required: ['archivo'] } })
  @ApiOkResponse({ type: VistaPreviaDocumentosDto })
  @UseInterceptors(FileInterceptor('archivo', excelMulterOptions))
  importar(@Query() q: ImportarDocumentosQueryDto, @UploadedFile() archivo: ArchivoExcel | undefined, @CurrentUser() user: AuthUser) {
    return q.confirmar ? this.importador.importar(archivo, user?.usuario ?? 'SISTEMA') : this.importador.vistaPrevia(archivo);
  }

  @Get('obra/:idCentroCosto/documentos-control')
  @ApiParam({ name: 'idCentroCosto', type: Number })
  @ApiQuery({ name: 'hoy', required: false })
  @ApiOperation({ summary: 'Documentos de una obra con su fecha límite, vencidos, responsable y si la obra está completa' })
  @ApiOkResponse({ type: ControlDocumentosObraDto })
  obtener(@Param('idCentroCosto', ParseIntPipe) id: number, @Query() q: HoyQueryDto) {
    return this.handler.obtener(id, q.hoy);
  }

  @Post('obra/:idCentroCosto/documentos-control/activar')
  @Accion('crear')
  @ApiParam({ name: 'idCentroCosto', type: Number })
  @ApiOperation({ summary: 'Activa el control: copia la lista del cliente (o agrega lo nuevo de ella). 409 CLIENTE_SIN_LISTA' })
  @ApiOkResponse({ type: ControlDocumentosObraDto })
  activar(@Param('idCentroCosto', ParseIntPipe) id: number, @CurrentUser() user: AuthUser) {
    return this.handler.activar(id, user?.usuario ?? 'SISTEMA');
  }

  @Put('obra/:idCentroCosto/documentos-control')
  @Accion('editar')
  @ApiParam({ name: 'idCentroCosto', type: Number })
  @ApiOperation({ summary: 'Fija la Oficina Técnica de la obra, responsable por defecto de sus documentos (RN-62)' })
  @ApiOkResponse({ type: ControlDocumentosObraDto })
  oficinaTecnica(@Param('idCentroCosto', ParseIntPipe) id: number, @Body() dto: GuardarOficinaTecnicaDto) {
    return this.handler.guardarOficinaTecnica(id, dto.id_resp_oficina_tecnica);
  }

  @Put('obra/:idCentroCosto/documentos-control/:idDocumento')
  @Accion('editar')
  @ApiParam({ name: 'idCentroCosto', type: Number })
  @ApiParam({ name: 'idDocumento', type: Number })
  @ApiOperation({ summary: 'Cambia estado, comentario, plazo, responsable o enlace de un documento. El cambio de estado queda en el historial' })
  @ApiOkResponse({ type: ControlDocumentosObraDto })
  actualizar(
    @Param('idCentroCosto', ParseIntPipe) id: number,
    @Param('idDocumento', ParseIntPipe) idDocumento: number,
    @Body() dto: ActualizarDocumentoObraDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.handler.actualizar(id, idDocumento, dto, user?.usuario ?? 'SISTEMA');
  }

  @Get('obra/:idCentroCosto/documentos-control/:idDocumento/historial')
  @ApiParam({ name: 'idCentroCosto', type: Number })
  @ApiParam({ name: 'idDocumento', type: Number })
  @ApiOperation({ summary: 'Historial de estados de un documento: fecha, usuario y comentario (RN-63)' })
  @ApiOkResponse({ type: [EventoDocumentoDto] })
  historial(@Param('idCentroCosto', ParseIntPipe) id: number, @Param('idDocumento', ParseIntPipe) idDocumento: number) {
    return this.handler.historial(id, idDocumento);
  }
}
