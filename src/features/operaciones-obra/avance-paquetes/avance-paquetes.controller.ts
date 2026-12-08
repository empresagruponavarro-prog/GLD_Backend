import { Body, Controller, Get, Param, ParseIntPipe, Put, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiParam, ApiQuery, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../../platform/auth/decorators/current-user.decorator.js';
import { Modulo } from '../../../platform/auth/decorators/permisos.decorator.js';
import { HoyQueryDto } from '../shared/control-avance/hoy-query.dto.js';
import { AvancePaquetesObraDto, GuardarAvancePaquetesDto, ResultadoAvancePaquetesDto } from './avance-paquetes.dto.js';
import { AvancePaquetesHandler } from './avance-paquetes.handler.js';

@ApiTags('Operaciones de Obra · Avance por paquete')
@Controller('operaciones/obra/:idCentroCosto/avance-paquetes')
@Modulo('obra')
@ApiParam({ name: 'idCentroCosto', type: Number })
export class AvancePaquetesController {
  constructor(private readonly handler: AvancePaquetesHandler) {}

  @Get()
  @ApiOperation({ summary: 'Grilla de avance por paquete: paquetes del presupuesto aprobado × semanas' })
  @ApiQuery({ name: 'hoy', required: false, description: 'YYYY-MM-DD; por defecto la fecha de hoy en Lima (solo lectura)' })
  @ApiOkResponse({ type: AvancePaquetesObraDto })
  obtener(@Param('idCentroCosto', ParseIntPipe) id: number, @Query() q: HoyQueryDto) {
    return this.handler.obtener(id, q.hoy);
  }

  @Put('semanas/:semana')
  @ApiOperation({
    summary: 'Registrar el avance de una semana por paquete (lo avanzado SOLO esa semana, 0-100). Rechaza semanas futuras y sumas mayores a 100',
  })
  @ApiParam({ name: 'semana', type: Number, description: '1 a 16' })
  @ApiOkResponse({ type: ResultadoAvancePaquetesDto })
  guardarSemana(
    @Param('idCentroCosto', ParseIntPipe) id: number,
    @Param('semana', ParseIntPipe) semana: number,
    @Body() dto: GuardarAvancePaquetesDto,
    @CurrentUser('id') usuario: string,
  ) {
    return this.handler.guardarSemana(id, semana, dto, usuario);
  }
}
