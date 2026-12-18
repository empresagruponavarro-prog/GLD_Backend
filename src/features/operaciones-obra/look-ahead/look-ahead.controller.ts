import { Controller, Get, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Modulo } from '../../../platform/auth/decorators/permisos.decorator.js';
import { LookAheadDto, LookAheadQueryDto } from './look-ahead.dto.js';
import { LookAheadHandler } from './look-ahead.handler.js';

/** Plan de acción semanal de todas las obras en ejecución (módulo de permisos `operaciones`). */
@ApiTags('Operaciones · Look ahead')
@Controller('operaciones/look-ahead')
@Modulo('operaciones')
export class LookAheadController {
  constructor(private readonly handler: LookAheadHandler) {}

  @Get()
  @ApiOperation({
    summary: 'Look ahead: por obra en ejecución y semana, plazos, avance real, programado y proyectado al lunes siguiente, desempeño y actividades con su calendario diario',
  })
  @ApiOkResponse({ type: LookAheadDto })
  obtener(@Query() q: LookAheadQueryDto) {
    return this.handler.obtener(q);
  }
}
