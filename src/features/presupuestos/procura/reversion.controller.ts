import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseIntPipe, Post } from '@nestjs/common';
import { ApiBadRequestResponse, ApiConflictResponse, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../../platform/auth/decorators/current-user.decorator.js';
import { Accion, Modulo } from '../../../platform/auth/decorators/permisos.decorator.js';
import type { AuthUser } from '../../../platform/auth/jwt/auth-user.js';
import { ResumenProcuraDto } from './paquetes.dto.js';
import { ReversionPreviaDto, RevertirDto } from './reversion.dto.js';
import { ReversionHandler } from './reversion.handler.js';

const BLOQUEADA = 'PRESUPUESTO_NO_APROBADO, NADA_QUE_REVERTIR o REVERSION_BLOQUEADA (con `bloqueos`: qué deshacer antes)';

@ApiTags('procura / reversión')
@Controller('presupuestos/:id')
@Modulo('procura')
@ApiParam({ name: 'id', type: Number, description: 'ID del presupuesto (`ppto_Principal.id`)' })
@ApiNotFoundResponse({ description: 'El presupuesto o el paquete no existe' })
export class ReversionController {
  constructor(private readonly handler: ReversionHandler) {}

  @Get('paquetes/:idPq/reversion')
  @ApiOperation({ summary: 'Vista previa de revertir un paquete: qué se anula, qué se borra y qué lo impide' })
  @ApiOkResponse({ type: ReversionPreviaDto })
  previaPaquete(@Param('id', ParseIntPipe) id: number, @Param('idPq', ParseIntPipe) idPq: number) {
    return this.handler.vistaPrevia(id, idPq);
  }

  @Post('paquetes/:idPq/revertir')
  @Accion('editar')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Revierte la adjudicación del paquete: queda «Sin cotizar»',
    description: 'Anula sus órdenes y FUR (con las guardas de «Anular documento»), quita los ganadores y borra sus cotizaciones. Todo o nada.',
  })
  @ApiOkResponse({ type: ResumenProcuraDto })
  @ApiBadRequestResponse({ description: 'Sin motivo' })
  @ApiConflictResponse({ description: BLOQUEADA })
  revertirPaquete(@Param('id', ParseIntPipe) id: number, @Param('idPq', ParseIntPipe) idPq: number, @Body() dto: RevertirDto, @CurrentUser() user?: AuthUser) {
    return this.handler.revertir(id, idPq, dto, user);
  }

  @Get('procura/reversion')
  @ApiOperation({ summary: 'Vista previa de revertir todos los paquetes del presupuesto' })
  @ApiOkResponse({ type: ReversionPreviaDto })
  previaTodo(@Param('id', ParseIntPipe) id: number) {
    return this.handler.vistaPrevia(id, null);
  }

  @Post('procura/revertir')
  @Accion('editar')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Revierte todos los paquetes con cotizaciones del presupuesto, en una transacción (todo o nada)' })
  @ApiOkResponse({ type: ResumenProcuraDto })
  @ApiBadRequestResponse({ description: 'Sin motivo' })
  @ApiConflictResponse({ description: BLOQUEADA })
  revertirTodo(@Param('id', ParseIntPipe) id: number, @Body() dto: RevertirDto, @CurrentUser() user?: AuthUser) {
    return this.handler.revertir(id, null, dto, user);
  }
}
