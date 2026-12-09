import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseIntPipe, Patch, Post, Put, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../../../platform/auth/decorators/current-user.decorator.js';
import { Accion, Modulo } from '../../../platform/auth/decorators/permisos.decorator.js';
import type { AuthUser } from '../../../platform/auth/jwt/auth-user.js';
import {
  AsignarItemsDto,
  CreatePaqueteDto,
  FiltroItemsDto,
  GenerarPaquetesResponseDto,
  HojasProcuraDto,
  ItemProcuraDto,
  PaqueteCreadoResponseDto,
  ResumenProcuraDto,
  UnirPaqueteDto,
  PaquetesUnidosResponseDto,
  UpdatePaqueteDto,
} from './paquetes.dto.js';
import { PaquetesHandler } from './paquetes.handler.js';

const NO_APROBADO = 'El presupuesto no está aprobado (PRESUPUESTO_NO_APROBADO)';
const PROTEGIDO = `${NO_APROBADO}, el paquete ya tiene cotizaciones (PAQUETE_CON_COTIZACIONES) o un ítem tiene orden registrada (ITEM_CUBIERTO)`;

@ApiTags('procura / paquetes')
@Controller('presupuestos/:id/paquetes')
@Modulo('procura')
@ApiParam({ name: 'id', type: Number, description: 'ID del presupuesto (`ppto_Principal.id`)' })
@ApiNotFoundResponse({ description: 'El presupuesto o el paquete no existe' })
export class PaquetesController {
  constructor(private readonly handler: PaquetesHandler) {}

  @Get()
  @ApiOperation({ summary: 'Resumen por categoría: paquetes con su Meta sin y con IGV y su estado, «Sin paquete» y conciliación' })
  @ApiOkResponse({ type: ResumenProcuraDto })
  resumen(@Param('id', ParseIntPipe) id: number) {
    return this.handler.resumen(id);
  }

  @Get('hojas')
  @ApiOperation({ summary: 'Todos los paquetes con el detalle de sus ítems, para las hojas, el Excel y la impresión' })
  @ApiOkResponse({ type: HojasProcuraDto })
  hojas(@Param('id', ParseIntPipe) id: number) {
    return this.handler.hojas(id);
  }

  @Get('items')
  @ApiOperation({ summary: 'Ítems del presupuesto con su paquete, para armar los paquetes (sin filtros, todos)' })
  @ApiOkResponse({ type: ItemProcuraDto, isArray: true })
  items(@Param('id', ParseIntPipe) id: number, @Query() filtro: FiltroItemsDto) {
    return this.handler.items(id, filtro);
  }

  @Post('generar')
  @Accion('editar')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Genera los paquetes desde las categorías de los ítems «Sin paquete» (idempotente)',
    description: 'La aprobación del presupuesto ya lo ejecuta; sirve para los presupuestos aprobados antes y para repartir lo que quedó suelto.',
  })
  @ApiOkResponse({ type: GenerarPaquetesResponseDto })
  @ApiConflictResponse({ description: NO_APROBADO })
  generar(@Param('id', ParseIntPipe) id: number, @CurrentUser() user?: AuthUser) {
    return this.handler.generar(id, user);
  }

  @Post()
  @ApiOperation({ summary: 'Crea un paquete: vacío, con los ítems elegidos (partir) o con los de una subpartida' })
  @ApiCreatedResponse({ type: PaqueteCreadoResponseDto })
  @ApiBadRequestResponse({ description: 'Sin nombre, ítems o subpartida ajenos, o área/categoría inexistente' })
  @ApiConflictResponse({ description: PROTEGIDO })
  crear(@Param('id', ParseIntPipe) id: number, @Body() dto: CreatePaqueteDto, @CurrentUser() user?: AuthUser) {
    return this.handler.crear(id, dto, user);
  }

  @Put('asignacion')
  @ApiOperation({ summary: 'Mueve ítems en lote a un paquete o a «Sin paquete»' })
  @ApiOkResponse({ type: ResumenProcuraDto })
  @ApiBadRequestResponse({ description: 'Paquete o ítems que no son del presupuesto' })
  @ApiConflictResponse({ description: PROTEGIDO })
  asignar(@Param('id', ParseIntPipe) id: number, @Body() dto: AsignarItemsDto) {
    return this.handler.asignar(id, dto);
  }

  @Patch(':idPq')
  @ApiOperation({ summary: 'Cambia nombre, modalidad, área, observación, orden o categoría del paquete' })
  @ApiOkResponse({ type: ResumenProcuraDto })
  @ApiConflictResponse({ description: PROTEGIDO })
  actualizar(@Param('id', ParseIntPipe) id: number, @Param('idPq', ParseIntPipe) idPq: number, @Body() dto: UpdatePaqueteDto) {
    return this.handler.actualizar(id, idPq, dto);
  }

  @Post(':idPq/unir')
  @Accion('editar')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Une paquetes: pasan sus ítems al destino, que toma los nombres unidos, y se eliminan los vacíos' })
  @ApiOkResponse({ type: PaquetesUnidosResponseDto })
  @ApiBadRequestResponse({ description: 'Paquete ajeno o igual al destino, o `CATEGORIA_INVALIDA`' })
  @ApiConflictResponse({ description: PROTEGIDO })
  unir(@Param('id', ParseIntPipe) id: number, @Param('idPq', ParseIntPipe) idPq: number, @Body() dto: UnirPaqueteDto) {
    return this.handler.unir(id, idPq, dto);
  }

  @Delete(':idPq')
  @ApiOperation({ summary: 'Elimina un paquete sin cotizaciones; sus ítems quedan «Sin paquete»' })
  @ApiOkResponse({ type: ResumenProcuraDto })
  @ApiConflictResponse({ description: PROTEGIDO })
  eliminar(@Param('id', ParseIntPipe) id: number, @Param('idPq', ParseIntPipe) idPq: number) {
    return this.handler.eliminar(id, idPq);
  }
}
