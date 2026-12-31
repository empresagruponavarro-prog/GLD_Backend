import { Body, Controller, HttpCode, Param, Post, Put, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBadRequestResponse, ApiBody, ApiConflictResponse, ApiConsumes, ApiOkResponse, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../../platform/auth/decorators/current-user.decorator.js';
import { Accion, Modulo } from '../../../platform/auth/decorators/permisos.decorator.js';
import type { AuthUser } from '../../../platform/auth/jwt/auth-user.js';
import { excelMulterOptions } from '../../operaciones-obra/importacion/importacion.controller.js';
import type { ArchivoExcel } from '../../operaciones-obra/importacion/importacion.handler.js';
import { EquivalenciasGuardadasDto, GuardarEquivalenciasDto, ImportarItemizadoQueryDto, VistaPreviaItemizadoDto } from './importar-itemizado.dto.js';
import { ImportarItemizadoHandler } from './importar-itemizado.handler.js';

@ApiTags('presupuestos / importar itemizado')
@Controller('presupuestos/:idOrCode')
@Modulo('presupuestos')
@ApiParam({ name: 'idOrCode', description: 'ID numérico o código IdPresupuesto' })
export class ImportarItemizadoController {
  constructor(private readonly handler: ImportarItemizadoHandler) {}

  @Post('importar-itemizado')
  @HttpCode(200)
  @Accion('editar') // es un POST, pero llena un presupuesto existente
  @ApiOperation({
    summary: 'Carga el Presupuesto Base desde un itemizado en Excel. Con confirmar=false (por defecto) solo devuelve la vista previa',
    description:
      'El archivo se manda de nuevo en cada llamada: no se guarda. `opciones` es un JSON con lo elegido (`OpcionesItemizadoDto`); los productos ' +
      'se eligen con `PUT …/itemizado-equivalencias`. Un importe combinado se cuenta una vez, en la primera fila del grupo.',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: { type: 'object', properties: { archivo: { type: 'string', format: 'binary' }, opciones: { type: 'string', description: 'JSON' } }, required: ['archivo'] },
  })
  @ApiOkResponse({ type: VistaPreviaItemizadoDto })
  @ApiBadRequestResponse({ description: 'No es un .xlsx, no trae ninguna tabla de partidas u `opciones` no es válido' })
  @ApiConflictResponse({ description: 'PRESUPUESTO_NO_EDITABLE, IMPORTACION_BLOQUEADA, PRESUPUESTO_CON_PARTIDAS o IMPORTACION_INCOMPLETA (con `pendientes`)' })
  @UseInterceptors(FileInterceptor('archivo', excelMulterOptions))
  importar(
    @Param('idOrCode') idOrCode: string,
    @Query() q: ImportarItemizadoQueryDto,
    @UploadedFile() archivo: ArchivoExcel | undefined,
    @Body('opciones') opciones: string | undefined,
    @CurrentUser() user: AuthUser | undefined,
  ): Promise<VistaPreviaItemizadoDto> {
    return this.handler.importar(idOrCode, archivo, opciones, q.confirmar === true, user);
  }

  @Put('itemizado-equivalencias')
  @ApiOperation({ summary: 'Recuerda a qué producto corresponde cada descripción de un itemizado; vale para los siguientes archivos' })
  @ApiOkResponse({ type: EquivalenciasGuardadasDto })
  guardarEquivalencias(
    @Param('idOrCode') idOrCode: string,
    @Body() dto: GuardarEquivalenciasDto,
    @CurrentUser() user: AuthUser | undefined,
  ): Promise<EquivalenciasGuardadasDto> {
    return this.handler.guardarEquivalencias(idOrCode, dto, user);
  }
}
