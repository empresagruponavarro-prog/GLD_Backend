import { Body, Controller, Get, Param, ParseIntPipe, Post, Put, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiParam, ApiQuery, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../../platform/auth/decorators/current-user.decorator.js';
import { Modulo } from '../../../platform/auth/decorators/permisos.decorator.js';
import type { AuthUser } from '../../../platform/auth/jwt/auth-user.js';
import { HoyQueryDto } from '../shared/control-avance/hoy-query.dto.js';
import { ActualizarHitoDto, CrearHitoDto, CuadroLogisticaDto, GuardarHitoObraDto, HitoLogisticaDto } from './logistica.dto.js';
import { LogisticaHandler } from './logistica.handler.js';

/** Cuadro «Logística y proveedores» (plan 20, F4): lo ve y lo anota Logística (`operaciones.logistica`). */
@ApiTags('Operaciones de Obra · Logística')
@Controller('operaciones')
@Modulo('operaciones.logistica')
export class LogisticaController {
  constructor(private readonly handler: LogisticaHandler) {}

  @Get('logistica')
  @ApiOperation({ summary: 'Cuadro: una fila por obra y una columna por hito, con su color (gris cerrado, verde en fecha, rojo vencido, blanco sin programar)' })
  @ApiQuery({ name: 'hoy', required: false, description: 'YYYY-MM-DD; por defecto hoy en Lima (solo lectura)' })
  @ApiOkResponse({ type: CuadroLogisticaDto })
  cuadro(@Query() q: HoyQueryDto) {
    return this.handler.cuadro(q.hoy);
  }

  @Get('logistica/hitos')
  @ApiOperation({ summary: 'Catálogo de hitos (columnas), también los desactivados' })
  @ApiOkResponse({ type: [HitoLogisticaDto] })
  hitos() {
    return this.handler.hitos();
  }

  @Post('logistica/hitos')
  @ApiOperation({ summary: 'Agrega una columna manual al cuadro. 409 HITO_REPETIDO si el nombre ya existe' })
  @ApiOkResponse({ type: [HitoLogisticaDto] })
  crear(@Body() dto: CrearHitoDto) {
    return this.handler.crearHito(dto);
  }

  @Put('logistica/hitos/:id')
  @ApiParam({ name: 'id', type: Number })
  @ApiOperation({ summary: 'Renombra, reordena o desactiva un hito' })
  @ApiOkResponse({ type: [HitoLogisticaDto] })
  actualizar(@Param('id', ParseIntPipe) id: number, @Body() dto: ActualizarHitoDto) {
    return this.handler.actualizarHito(id, dto);
  }

  @Put('obra/:idCentroCosto/hitos/:idHito')
  @ApiParam({ name: 'idCentroCosto', type: Number })
  @ApiParam({ name: 'idHito', type: Number })
  @ApiOperation({ summary: 'Anota la fecha programada y el cierre de un hito manual de la obra. 409 HITO_AUTOMATICO en la entrega y los envíos' })
  @ApiOkResponse({ type: CuadroLogisticaDto })
  guardar(
    @Param('idCentroCosto', ParseIntPipe) id: number,
    @Param('idHito', ParseIntPipe) idHito: number,
    @Body() dto: GuardarHitoObraDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.handler.guardarHitoDeObra(id, idHito, dto, user?.usuario ?? 'SISTEMA');
  }
}
