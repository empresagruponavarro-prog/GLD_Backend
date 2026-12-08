import { Controller, Get, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Modulo } from '../../../platform/auth/decorators/permisos.decorator.js';
import { BandejaProcuraDto, FiltroBandejaDto } from './paquetes.dto.js';
import { PaquetesHandler } from './paquetes.handler.js';

@ApiTags('procura / bandeja')
@Controller('procura')
@Modulo('procura')
export class BandejaProcuraController {
  constructor(private readonly handler: PaquetesHandler) {}

  @Get()
  @ApiOperation({
    summary: 'Presupuestos no anulados con su estado y, los aprobados, el avance de sus paquetes',
    description: '`estado_ppto` filtra por el estado del presupuesto. Con `estado=POR_CONFIRMAR` es la bandeja del jefe de procura.',
  })
  @ApiOkResponse({ type: BandejaProcuraDto, isArray: true })
  bandeja(@Query() filtro: FiltroBandejaDto) {
    return this.handler.bandeja(filtro.estado, filtro.estado_ppto);
  }
}
