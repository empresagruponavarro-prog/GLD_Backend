import { Controller, Get, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Modulo } from '../../../platform/auth/decorators/permisos.decorator.js';
import { GastosTiendaQueryDto } from './gastos-tienda.dto.js';
import { GastosTiendaHandler } from './gastos-tienda.handler.js';

/** Informe de gastos por tienda (plan 18, F6): `gerencia · ver`. */
@ApiTags('gerencia / gastos por tienda')
@Controller('gerencia/gastos-tienda')
@Modulo('gerencia')
export class GastosTiendaController {
  constructor(private readonly handler: GastosTiendaHandler) {}

  @Get()
  @ApiOperation({ summary: 'Compras compartidas entre tiendas (reparto de órdenes) y gasto propio de cada una' })
  @ApiOkResponse({ description: 'Una fila por orden compartida, con la parte de cada tienda, y los totales por tienda' })
  informe(@Query() q: GastosTiendaQueryDto) {
    return this.handler.informe(q);
  }
}
