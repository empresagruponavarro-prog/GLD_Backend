import { Controller, Get, Param, ParseIntPipe, Patch, Query } from '@nestjs/common';
import { ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../../platform/auth/decorators/current-user.decorator.js';
import { Modulo, TambienDesde } from '../../../platform/auth/decorators/permisos.decorator.js';
import type { AuthUser } from '../../../platform/auth/jwt/auth-user.js';
import { ListReversionesQueryDto, ReversionProcuraDto } from './reversiones-procura.dto.js';
import { ReversionesProcuraHandler } from './reversiones-procura.handler.js';

@ApiTags('documentos / órdenes anuladas por Procura')
@Controller('administracion/reversiones-procura')
@Modulo('documentos.administracion')
export class ReversionesProcuraController {
  constructor(private readonly handler: ReversionesProcuraHandler) {}

  @Get()
  @TambienDesde('tesoreria.programacion')
  @ApiOperation({ summary: 'Órdenes que Procura anuló al revertir una adjudicación; por defecto, las que faltan revisar' })
  @ApiOkResponse({ type: ReversionProcuraDto, isArray: true })
  list(@Query() query: ListReversionesQueryDto) {
    return this.handler.list(query.pendientes !== 'false');
  }

  @Patch(':id/revisado')
  @TambienDesde('tesoreria.programacion')
  @ApiOperation({ summary: 'Marca el aviso como revisado (para todos)' })
  @ApiOkResponse({ type: ReversionProcuraDto })
  @ApiNotFoundResponse({ description: 'No existe el aviso' })
  revisar(@Param('id', ParseIntPipe) id: number, @CurrentUser() user?: AuthUser) {
    return this.handler.revisar(id, user);
  }
}
