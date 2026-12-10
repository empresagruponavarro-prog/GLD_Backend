import { Controller, Get, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Modulo } from '../../../platform/auth/decorators/permisos.decorator.js';
import { TableroQueryDto } from './tablero.dto.js';
import { TableroHandler } from './tablero.handler.js';

/** Tablero de resultados (plan 18, F6): `gerencia · ver`. */
@ApiTags('gerencia / tablero')
@Controller('gerencia/tablero')
@Modulo('gerencia')
export class TableroController {
  constructor(private readonly handler: TableroHandler) {}

  @Get()
  @ApiOperation({ summary: 'Compara las obras: Comercial, costo, utilidad y margen, con totales y cuadro por cliente' })
  @ApiOkResponse({ description: 'Totales, cuadro por cliente y una fila por obra (primero las pérdidas)' })
  tablero(@Query() q: TableroQueryDto) {
    return this.handler.tablero(q);
  }
}
