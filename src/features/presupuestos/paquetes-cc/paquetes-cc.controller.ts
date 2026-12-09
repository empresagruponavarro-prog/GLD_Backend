import { Controller, Get, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { LecturaCompartida, Modulo } from '../../../platform/auth/decorators/permisos.decorator.js';
import { PaqueteCcDto, PaquetesCcQueryDto } from './paquetes-cc.dto.js';
import { PaquetesCcHandler } from './paquetes-cc.handler.js';

@ApiTags('Presupuestos')
@Controller('paquetes')
@Modulo('presupuestos')
export class PaquetesCcController {
  constructor(private readonly handler: PaquetesCcHandler) {}

  /** Lo usan los formularios de requerimientos y de documentos de origen, que no son del módulo de presupuestos. */
  @Get()
  @LecturaCompartida()
  @ApiOperation({ summary: 'Paquetes de los presupuestos aprobados de una obra (para imputar compras)' })
  @ApiOkResponse({ type: PaqueteCcDto, isArray: true })
  listar(@Query() query: PaquetesCcQueryDto): Promise<PaqueteCcDto[]> {
    return this.handler.listar(query.id_centro_costo);
  }
}
