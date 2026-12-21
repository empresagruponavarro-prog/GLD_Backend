import { Body, Controller, Param, ParseIntPipe, Put } from '@nestjs/common';
import { ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { Modulo } from '../../../platform/auth/decorators/permisos.decorator.js';
import { PreciosEnvioDto } from './envios.dto.js';
import { EnviosHandler } from './envios.handler.js';

/** Proveedor y precio de lo que se compra para un envío: es de Logística (`operaciones.logistica`), no de quien prepara las cantidades (T-D10). */
@ApiTags('Operaciones de Obra · Envíos')
@Controller('operaciones/obra/:idCentroCosto/envios')
@Modulo('operaciones.logistica')
@ApiParam({ name: 'idCentroCosto', type: Number })
export class EnviosPreciosController {
  constructor(private readonly handler: EnviosHandler) {}

  @Put(':idEnvio/precios')
  @ApiParam({ name: 'idEnvio', type: Number })
  @ApiOperation({ summary: 'Proveedor y precio unitario (sin IGV) de las líneas del envío. 409 ENVIO_YA_APROBADO después de aprobar' })
  precios(@Param('idCentroCosto', ParseIntPipe) id: number, @Param('idEnvio', ParseIntPipe) idEnvio: number, @Body() dto: PreciosEnvioDto) {
    return this.handler.precios(id, idEnvio, dto);
  }
}
