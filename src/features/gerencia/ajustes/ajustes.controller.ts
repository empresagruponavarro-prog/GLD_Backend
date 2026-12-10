import { Body, Controller, Get, Param, ParseIntPipe, Post, Query } from '@nestjs/common';
import { ApiBadRequestResponse, ApiConflictResponse, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Accion, Modulo } from '../../../platform/auth/decorators/permisos.decorator.js';
import { CurrentUser } from '../../../platform/auth/decorators/current-user.decorator.js';
import type { AuthUser } from '../../../platform/auth/jwt/auth-user.js';
import { AnularAjusteDto, CrearAjusteDto } from './ajustes.dto.js';
import { AjustesHandler } from './ajustes.handler.js';

/** Ajustes gerenciales (plan 18): ver = `gerencia · ver`; crear y anular = `gerencia · editar`. */
@ApiTags('gerencia / ajustes')
@Controller('gerencia/ajustes')
@Modulo('gerencia')
export class AjustesController {
  constructor(private readonly ajustes: AjustesHandler) {}

  @Get()
  @ApiOperation({ summary: 'Ajustes gerenciales, del más reciente al más antiguo' })
  @ApiQuery({ name: 'mes', required: false, example: '2026-11' })
  @ApiQuery({ name: 'tipo', required: false, enum: ['CARGO', 'RECLASIFICACION'] })
  @ApiQuery({ name: 'estado', required: false, enum: ['VIGENTE', 'ANULADO'] })
  @ApiQuery({ name: 'id_centro_costo', required: false })
  @ApiOkResponse({ description: 'Lista de ajustes' })
  listar(@Query('mes') mes?: string, @Query('tipo') tipo?: string, @Query('estado') estado?: string, @Query('id_centro_costo') cc?: string) {
    return this.ajustes.listar({ mes, tipo, estado, id_centro_costo: cc ? Number(cc) || undefined : undefined });
  }

  @Accion('editar')
  @Post()
  @ApiOperation({ summary: 'Registrar un cargo (costo sin documento) o reclasificar un gasto a otro rubro' })
  @ApiBadRequestResponse({ description: 'Datos incompletos o contradictorios para el tipo' })
  @ApiConflictResponse({ description: 'MES_CERRADO: reabra el mes para ajustarlo' })
  crear(@Body() dto: CrearAjusteDto, @CurrentUser() user?: AuthUser) {
    return this.ajustes.crear(dto, user?.usuario);
  }

  @Accion('editar')
  @Post(':id/anular')
  @ApiOperation({ summary: 'Anular un ajuste vigente (con motivo)' })
  @ApiConflictResponse({ description: 'AJUSTE_ANULADO o MES_CERRADO' })
  anular(@Param('id', ParseIntPipe) id: number, @Body() dto: AnularAjusteDto) {
    return this.ajustes.anular(id, dto);
  }
}
