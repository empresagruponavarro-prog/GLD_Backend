import { Body, Controller, Delete, Get, GoneException, Param, ParseIntPipe, Patch, Post, Put, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiGoneResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../../../platform/auth/decorators/current-user.decorator.js';
import { Accion, Modulo } from '../../../platform/auth/decorators/permisos.decorator.js';
import type { AuthUser } from '../../../platform/auth/jwt/auth-user.js';
import { CotizacionPptoHandler } from './cotizacion-ppto.handler.js';
import {
  CreatePptoCotizacionDto,
  PptoCotizacionResponseDto,
  PptoCuadroComparativoDto,
  PptoSiguienteNumeroDto,
  UpdatePptoCotizacionDto,
} from './cotizacion-ppto.dto.js';

@ApiTags('procura / cotizaciones por paquete')
@Controller('presupuestos/:id')
@Modulo('procura')
@ApiParam({ name: 'id', type: Number, description: 'ID del presupuesto (`ppto_Principal.id`)' })
export class CotizacionPptoController {
  constructor(private readonly handler: CotizacionPptoHandler) {}

  @Get('cotizaciones')
  @ApiOperation({ summary: 'Cotizaciones del presupuesto (todas o de un paquete), con líneas y totales sin/con IGV' })
  @ApiQuery({ name: 'id_paquete', required: false, type: Number })
  @ApiQuery({ name: 'id_detalle_fase', required: false, type: Number, description: 'Solo cotizaciones anteriores a los paquetes' })
  @ApiQuery({ name: 'id_detalle_categoria', required: false, type: Number, description: 'Solo cotizaciones anteriores a los paquetes' })
  @ApiOkResponse({ type: PptoCotizacionResponseDto, isArray: true })
  @ApiNotFoundResponse({ description: 'El presupuesto no existe' })
  list(
    @Param('id', ParseIntPipe) id: number,
    @Query('id_paquete', new ParseIntPipe({ optional: true })) idPaquete?: number,
    @Query('id_detalle_fase', new ParseIntPipe({ optional: true })) idFase?: number,
    @Query('id_detalle_categoria', new ParseIntPipe({ optional: true })) idSubpartida?: number,
  ): Promise<PptoCotizacionResponseDto[]> {
    return this.handler.list(id, { idPaquete, idFase, idSubpartida });
  }

  @Post('cotizaciones')
  @Accion('editar')
  @ApiOperation({
    summary: 'Registra la cotización de un proveedor para un paquete (un total, o un % del Meta, que se prorratea entre sus ítems)',
    description:
      'El proveedor da un solo total por todo el paquete; el sistema lo reparte entre sus ítems según el costo Meta. Una cotización por ' +
      'proveedor y paquete. No elige ganador: eso es la propuesta y la confirmación del paquete. Solo con el presupuesto aprobado.',
  })
  @ApiCreatedResponse({ type: PptoCotizacionResponseDto })
  @ApiBadRequestResponse({ description: 'Paquete ajeno, total inválido, paquete sin costo Meta, porcentaje en otra moneda o proveedor que no es un Proveedor' })
  @ApiConflictResponse({ description: 'Presupuesto no aprobado (PRESUPUESTO_NO_APROBADO), paquete que no se cotiza (PAQUETE_NO_COTIZA) o proveedor repetido' })
  create(@Param('id', ParseIntPipe) id: number, @Body() dto: CreatePptoCotizacionDto, @CurrentUser() user?: AuthUser): Promise<PptoCotizacionResponseDto> {
    return this.handler.create(id, dto, user);
  }

  @Get('cotizaciones/sugeridas')
  @ApiOperation({ summary: 'Condiciones que se proponen al cotizar el paquete (adelanto, garantía) según su tipo de servicio' })
  @ApiQuery({ name: 'id_paquete', required: true, type: Number })
  sugeridas(@Param('id', ParseIntPipe) id: number, @Query('id_paquete', ParseIntPipe) idPaquete: number) {
    return this.handler.condicionesSugeridas(id, idPaquete);
  }

  @Get('cotizaciones/siguiente-numero')
  @ApiOperation({
    summary: 'Número interno que tocaría a la próxima cotización (referencial)',
    description: 'Correlativo anual de toda la empresa, `COT-AAAA-NNNNNN`. No lo reserva: si otra persona guarda antes, se asigna el siguiente.',
  })
  @ApiOkResponse({ type: PptoSiguienteNumeroDto })
  @ApiNotFoundResponse({ description: 'El presupuesto no existe' })
  siguienteNumero(@Param('id', ParseIntPipe) id: number): Promise<PptoSiguienteNumeroDto> {
    return this.handler.siguienteNumero(id);
  }

  @Get('cuadro-comparativo')
  @ApiOperation({ summary: 'Cuadro comparativo de un paquete: un total por proveedor y su desglose por ítem (no sugiere ganador)' })
  @ApiQuery({ name: 'id_paquete', required: true, type: Number })
  @ApiOkResponse({ type: PptoCuadroComparativoDto })
  @ApiBadRequestResponse({ description: 'El paquete no es del presupuesto' })
  cuadro(@Param('id', ParseIntPipe) id: number, @Query('id_paquete', ParseIntPipe) idPaquete: number): Promise<PptoCuadroComparativoDto> {
    return this.handler.cuadroComparativo(id, idPaquete);
  }

  @Get('cotizaciones/:idCot')
  @ApiOperation({ summary: 'Detalle de una cotización del presupuesto' })
  @ApiOkResponse({ type: PptoCotizacionResponseDto })
  @ApiNotFoundResponse({ description: 'No existe' })
  get(@Param('id', ParseIntPipe) id: number, @Param('idCot', ParseIntPipe) idCot: number): Promise<PptoCotizacionResponseDto> {
    return this.handler.getById(id, idCot);
  }

  @Patch('cotizaciones/:idCot')
  @ApiOperation({ summary: 'Edita la cotización; con `total` o `porcentaje_meta` se vuelve a prorratear' })
  @ApiOkResponse({ type: PptoCotizacionResponseDto })
  @ApiConflictResponse({ description: 'Es la propuesta pendiente (COTIZACION_PROPUESTA) o sostiene una orden registrada' })
  update(
    @Param('id', ParseIntPipe) id: number,
    @Param('idCot', ParseIntPipe) idCot: number,
    @Body() dto: UpdatePptoCotizacionDto,
  ): Promise<PptoCotizacionResponseDto> {
    return this.handler.update(id, idCot, dto);
  }

  @Delete('cotizaciones/:idCot')
  @Accion('editar')
  @ApiOperation({ summary: 'Elimina la cotización (sus ítems ganados quedan sin ganador)' })
  @ApiConflictResponse({ description: 'Es la propuesta pendiente (COTIZACION_PROPUESTA) o sostiene una orden registrada' })
  remove(@Param('id', ParseIntPipe) id: number, @Param('idCot', ParseIntPipe) idCot: number) {
    return this.handler.delete(id, idCot);
  }

  @Put('adjudicacion')
  @ApiOperation({ summary: 'Retirado: el ganador se propone y se confirma por paquete', deprecated: true })
  @ApiGoneResponse({ description: 'Use PUT presupuestos/:id/paquetes/:idPq/propuesta y POST …/confirmar' })
  adjudicar(): never {
    throw new GoneException('La adjudicación directa se retiró: proponga al ganador del paquete y confírmelo (procura)');
  }
}
