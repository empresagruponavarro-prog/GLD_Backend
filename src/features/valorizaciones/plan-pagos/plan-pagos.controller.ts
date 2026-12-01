import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { ApiBadRequestResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Accion, Modulo, TambienDesde } from '../../../platform/auth/decorators/permisos.decorator.js';
import { PlanPagosResponseDto, SimularPlanPagosDto } from './plan-pagos.dto.js';
import { PlanPagosHandler } from './plan-pagos.handler.js';

/** Vista previa del plan de pagos (plan 15). La usa sobre todo Procura al cotizar un paquete. No escribe nada. */
@ApiTags('valorizaciones / plan de pagos')
@Controller('valorizaciones/plan-pagos')
@Modulo('valorizaciones')
export class PlanPagosController {
  constructor(private readonly handler: PlanPagosHandler) {}

  @Accion('ver')
  @TambienDesde('procura')
  @Post('simular')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Plan de pagos que saldría de una oferta con esas condiciones: adelanto, valorizaciones y devolución de la garantía' })
  @ApiOkResponse({ type: PlanPagosResponseDto })
  @ApiBadRequestResponse({ description: 'Total en 0, condiciones fuera de rango o falta el tipo de cambio' })
  simular(@Body() dto: SimularPlanPagosDto): Promise<PlanPagosResponseDto> {
    return this.handler.simular(dto);
  }
}
