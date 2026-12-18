import { Body, Controller, Get, Param, ParseIntPipe, Put, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiParam, ApiQuery, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../../platform/auth/decorators/current-user.decorator.js';
import { Modulo } from '../../../platform/auth/decorators/permisos.decorator.js';
import { HoyQueryDto } from '../shared/control-avance/hoy-query.dto.js';
import {
  ActividadesDePaqueteDto,
  AvanceActividadesObraDto,
  ConfigurarActividadesDto,
  GuardarAvanceActividadesDto,
  ResultadoAvanceActividadesDto,
} from './avance-actividades.dto.js';
import { AvanceActividadesHandler } from './avance-actividades.handler.js';

@ApiTags('Operaciones de Obra · Avance por actividades')
@Controller('operaciones/obra/:idCentroCosto/actividades')
@Modulo('obra')
@ApiParam({ name: 'idCentroCosto', type: Number })
export class AvanceActividadesController {
  constructor(private readonly handler: AvanceActividadesHandler) {}

  @Get()
  @ApiOperation({ summary: 'Avance de Operaciones: actividades de la obra × semanas, con sus paquetes' })
  @ApiQuery({ name: 'hoy', required: false, description: 'YYYY-MM-DD; por defecto la fecha de hoy en Lima (solo lectura)' })
  @ApiOkResponse({ type: AvanceActividadesObraDto })
  obtener(@Param('idCentroCosto', ParseIntPipe) id: number, @Query() q: HoyQueryDto) {
    return this.handler.obtener(id, q.hoy);
  }

  @Put('configuracion')
  @ApiOperation({ summary: 'Elegir si el avance oficial sale de las partidas o de las actividades, y qué actividades tiene la obra' })
  @ApiOkResponse({ type: AvanceActividadesObraDto })
  configurar(@Param('idCentroCosto', ParseIntPipe) id: number, @Body() dto: ConfigurarActividadesDto, @CurrentUser('id') usuario: string) {
    return this.handler.configurar(id, dto, usuario);
  }

  @Put('paquetes/:idPaquete')
  @ApiOperation({ summary: 'Cambiar las actividades que promedia un paquete en esta obra (vacío = la tabla de equivalencias)' })
  @ApiParam({ name: 'idPaquete', type: Number })
  @ApiOkResponse({ type: AvanceActividadesObraDto })
  paquete(@Param('idCentroCosto', ParseIntPipe) id: number, @Param('idPaquete', ParseIntPipe) idPaquete: number, @Body() dto: ActividadesDePaqueteDto) {
    return this.handler.actividadesDePaquete(id, idPaquete, dto);
  }

  @Put('semanas/:semana')
  @ApiOperation({ summary: 'Registrar el avance acumulado de cada actividad al cierre de una semana. Un acumulado que baja pide motivo (409 AVANCE_DISMINUYE)' })
  @ApiParam({ name: 'semana', type: Number, description: '1 a 16' })
  @ApiOkResponse({ type: ResultadoAvanceActividadesDto })
  guardarSemana(
    @Param('idCentroCosto', ParseIntPipe) id: number,
    @Param('semana', ParseIntPipe) semana: number,
    @Body() dto: GuardarAvanceActividadesDto,
    @CurrentUser('id') usuario: string,
  ) {
    return this.handler.guardarSemana(id, semana, dto, usuario);
  }
}
