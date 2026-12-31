import { Body, Controller, Get, Param, Put, Req } from '@nestjs/common';
import { ApiBadRequestResponse, ApiConflictResponse, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { Modulo } from '../../../platform/auth/decorators/permisos.decorator.js';
import type { AuthUser } from '../../../platform/auth/jwt/auth-user.js';
import { GuardarResumenCategoriasDto, ResumenCategoriasResponseDto } from './resumen-categorias.dto.js';
import { ResumenCategoriasHandler } from './resumen-categorias.handler.js';

@ApiTags('presupuestos / resumen-categorias')
@Controller('presupuestos')
@Modulo('presupuestos')
export class ResumenCategoriasController {
  constructor(private readonly handler: ResumenCategoriasHandler) {}

  @Get(':idOrCode/resumen-categorias')
  @ApiOperation({ summary: 'Lee el resumen editable por categorías (sin IGV y con IGV) del presupuesto' })
  @ApiParam({ name: 'idOrCode', description: 'ID numérico o código IdPresupuesto' })
  @ApiOkResponse({ type: ResumenCategoriasResponseDto })
  @ApiNotFoundResponse({ description: 'El presupuesto no existe' })
  obtener(@Param('idOrCode') idOrCode: string): Promise<ResumenCategoriasResponseDto> {
    return this.handler.obtener(idOrCode);
  }

  @Put(':idOrCode/resumen-categorias')
  @ApiOperation({
    summary: 'Guarda el resumen por categorías creando/actualizando 1 subfase y 1 ítem global (1 GLB) por fila',
    description:
      'Compatible con Meta, liquidación y Procura: al aprobar el presupuesto se generan los paquetes por categoría automáticamente.',
  })
  @ApiParam({ name: 'idOrCode', description: 'ID numérico o código IdPresupuesto' })
  @ApiOkResponse({ type: ResumenCategoriasResponseDto })
  @ApiBadRequestResponse({ description: 'Datos inválidos o categoría inexistente' })
  @ApiConflictResponse({ description: 'PRESUPUESTO_NO_EDITABLE, PRESUPUESTO_CON_PARTIDAS o RESUMEN_BLOQUEADO' })
  @ApiNotFoundResponse({ description: 'El presupuesto no existe' })
  guardar(
    @Param('idOrCode') idOrCode: string,
    @Body() dto: GuardarResumenCategoriasDto,
    @Req() req: Request & { user?: AuthUser },
  ): Promise<ResumenCategoriasResponseDto> {
    return this.handler.guardar(idOrCode, dto, req.user);
  }
}
