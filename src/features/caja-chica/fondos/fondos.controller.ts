import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseIntPipe, Post } from '@nestjs/common';
import { ApiConflictResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Accion, Modulo } from '../../../platform/auth/decorators/permisos.decorator.js';
import { CurrentUser } from '../../../platform/auth/decorators/current-user.decorator.js';
import type { AuthUser } from '../../../platform/auth/jwt/auth-user.js';
import { AjustarFondoDto, CreateFondoDto, DepositoSobranteDto, ReembolsoDto } from './fondos.dto.js';
import { FondosHandler } from './fondos.handler.js';

/** Fondos de caja chica. Constituir, ajustar y cerrar los hace quien tiene «aprobar» (Administración). */
@ApiTags('caja chica / fondos')
@Controller('caja-chica/fondos')
@Modulo('caja-chica')
export class FondosController {
  constructor(private readonly handler: FondosHandler) {}

  @Get()
  @ApiOperation({ summary: 'Fondos con su saldo y el historial de ajustes' })
  listar(@CurrentUser() user?: AuthUser) {
    return this.handler.listar(user);
  }

  @Get('responsables')
  @ApiOperation({ summary: 'Trabajadores activos que pueden quedar a cargo de un fondo' })
  responsables() {
    return this.handler.responsables();
  }

  @Get('empresas')
  @ApiOperation({ summary: 'Empresas del grupo, para indicar a cuál pertenece el fondo' })
  empresas() {
    return this.handler.empresas();
  }

  @Accion('aprobar')
  @Post()
  @ApiOperation({ summary: 'Constituir un fondo: responsable, monto entregado y fecha' })
  @ApiConflictResponse({ description: 'El responsable ya tiene un fondo abierto' })
  crear(@Body() dto: CreateFondoDto, @CurrentUser() user?: AuthUser) {
    return this.handler.crear(dto, user);
  }

  @Post('reembolso')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Fondo de reembolso del trabajador, para registrar gastos pagados con su dinero' })
  reembolso(@Body() dto: ReembolsoDto, @CurrentUser() user?: AuthUser) {
    return this.handler.reembolso(dto.id_trabajador, user);
  }

  @Post(':id/deposito')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Modelo nuevo: el trabajador registra el depósito del sobrante de su caja' })
  @ApiConflictResponse({ description: 'Aún hay gastos sin rendir, no hay sobrante o el monto no es el sobrante' })
  depositar(@Param('id', ParseIntPipe) id: number, @Body() dto: DepositoSobranteDto, @CurrentUser() user?: AuthUser) {
    return this.handler.depositarSobrante(id, dto, user);
  }

  @Accion('aprobar')
  @Post(':id/ajustar')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cambiar el monto del fondo (queda registrado con su motivo)' })
  @ApiConflictResponse({ description: 'Hay una rendición sin aprobar, el monto es menor a lo gastado o el fondo está cerrado' })
  ajustar(@Param('id', ParseIntPipe) id: number, @Body() dto: AjustarFondoDto, @CurrentUser() user?: AuthUser) {
    return this.handler.ajustar(id, dto, user);
  }

  @Accion('aprobar')
  @Post(':id/cerrar')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cerrar un fondo sin gastos pendientes de reponer' })
  @ApiConflictResponse({ description: 'Quedan gastos sin reponer o rendiciones sin terminar' })
  cerrar(@Param('id', ParseIntPipe) id: number) {
    return this.handler.cerrar(id);
  }
}
