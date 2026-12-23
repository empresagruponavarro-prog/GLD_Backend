import { Body, Controller, Get, Param, ParseIntPipe, Post, Put } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { Accion, Modulo } from '../../../platform/auth/decorators/permisos.decorator.js';
import { CurrentUser } from '../../../platform/auth/decorators/current-user.decorator.js';
import type { AuthUser } from '../../../platform/auth/jwt/auth-user.js';
import { ActualizarEnvioDto, AprobarEnvioDto, MotivoEnvioDto, ProgramarEnvioDto } from './envios.dto.js';
import { EnviosHandler } from './envios.handler.js';

@ApiTags('Operaciones de Obra · Envíos')
@Controller('operaciones/obra/:idCentroCosto/envios')
@Modulo('obra')
@ApiParam({ name: 'idCentroCosto', type: Number })
export class EnviosController {
  constructor(private readonly handler: EnviosHandler) {}

  @Get()
  @ApiOperation({ summary: 'Envíos de la obra con su estado calculado (RN-36)' })
  listar(@Param('idCentroCosto', ParseIntPipe) id: number) {
    return this.handler.listar(id);
  }

  @Get(':idEnvio')
  @ApiParam({ name: 'idEnvio', type: Number })
  @ApiOperation({ summary: 'Envío con sus líneas (stock, recibido, despachado), FUR y órdenes generadas, y avisos por grupo (RN-45)' })
  obtener(@Param('idCentroCosto', ParseIntPipe) id: number, @Param('idEnvio', ParseIntPipe) idEnvio: number) {
    return this.handler.obtener(id, idEnvio);
  }

  @Post()
  @ApiOperation({ summary: 'Programar un envío (fecha y plantilla): copia su lista (RN-35). 409 ENVIO_SIN_PAQUETE, PLANTILLA_INCOMPLETA, ENVIO_DUPLICADO' })
  programar(@Param('idCentroCosto', ParseIntPipe) id: number, @Body() dto: ProgramarEnvioDto, @CurrentUser('id') usuario: string) {
    return this.handler.programar(id, dto, usuario);
  }

  @Put(':idEnvio')
  @ApiParam({ name: 'idEnvio', type: Number })
  @ApiOperation({ summary: 'Cambiar cantidades, agregar o quitar productos y decidir cuánto sale de almacén. No cambia proveedor ni precio (T-D10)' })
  actualizar(
    @Param('idCentroCosto', ParseIntPipe) id: number,
    @Param('idEnvio', ParseIntPipe) idEnvio: number,
    @Body() dto: ActualizarEnvioDto,
    @CurrentUser('id') usuario: string,
  ) {
    return this.handler.actualizar(id, idEnvio, dto, usuario);
  }

  @Post(':idEnvio/aprobar')
  @Accion('aprobar')
  @ApiParam({ name: 'idEnvio', type: Number })
  @ApiOperation({ summary: 'Aprobar el envío: genera un FUR aprobado y una OC por proveedor (RN-39, RN-40). No puede aprobar quien lo preparó' })
  @ApiOkResponse({ description: '409 ENVIO_SIN_PRECIO, STOCK_INSUFICIENTE, ENVIO_SIN_SUBFASE, ENVIO_SOBRE_META, ENVIO_YA_APROBADO' })
  aprobar(
    @Param('idCentroCosto', ParseIntPipe) id: number,
    @Param('idEnvio', ParseIntPipe) idEnvio: number,
    @Body() dto: AprobarEnvioDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.handler.aprobar(id, idEnvio, dto, user);
  }

  @Post(':idEnvio/cerrar')
  @Accion('aprobar')
  @ApiParam({ name: 'idEnvio', type: Number })
  @ApiOperation({ summary: 'Cerrar un envío aprobado con faltantes, con motivo (RN-42)' })
  cerrar(
    @Param('idCentroCosto', ParseIntPipe) id: number,
    @Param('idEnvio', ParseIntPipe) idEnvio: number,
    @Body() dto: MotivoEnvioDto,
    @CurrentUser('id') usuario: string,
  ) {
    return this.handler.cerrar(id, idEnvio, dto.motivo, usuario);
  }

  @Post(':idEnvio/anular')
  @Accion('editar')
  @ApiParam({ name: 'idEnvio', type: Number })
  @ApiOperation({ summary: 'Anular un envío que aún no se aprobó, con motivo (RN-33)' })
  anular(
    @Param('idCentroCosto', ParseIntPipe) id: number,
    @Param('idEnvio', ParseIntPipe) idEnvio: number,
    @Body() dto: MotivoEnvioDto,
    @CurrentUser('id') usuario: string,
  ) {
    return this.handler.anular(id, idEnvio, dto.motivo, usuario);
  }
}
