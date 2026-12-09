import { Body, Controller, Get, Param, ParseIntPipe, Put } from '@nestjs/common';
import { ApiBadRequestResponse, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../../platform/auth/decorators/current-user.decorator.js';
import { Modulo } from '../../../platform/auth/decorators/permisos.decorator.js';
import type { AuthUser } from '../../../platform/auth/jwt/auth-user.js';
import { ComentarioPaqueteDto, RegistrarComercialDto } from './obras.dto.js';
import { ObrasHandler } from './obras.handler.js';
import { FotoService } from '../liquidacion/foto.service.js';
import { OperativoHandler } from './operativo.handler.js';

/** Resultado económico por obra (plan 18, F1): ver = `gerencia · ver`; el Comercial se escribe con `gerencia · editar`. */
@ApiTags('gerencia / obras')
@Controller('gerencia/obras')
@Modulo('gerencia')
export class ObrasController {
  constructor(
    private readonly obras: ObrasHandler,
    private readonly operativo: OperativoHandler,
    private readonly fotos: FotoService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Obras con presupuesto aprobado: Meta, Comercial, costo y utilidad' })
  @ApiOkResponse({ description: 'Una fila por obra' })
  listar() {
    return this.obras.listar();
  }

  @Get(':idCc/resultado')
  @ApiOperation({ summary: 'Resultado de una obra: Comercial − costo directo − indirectos − GG fijos − GG variables, con el detalle por rubro' })
  @ApiNotFoundResponse({ description: 'La obra no existe o no tiene un presupuesto aprobado' })
  resultado(@Param('idCc', ParseIntPipe) idCc: number) {
    return this.obras.resultado(idCc);
  }

  @Get(':idCc/foto')
  @ApiOperation({ summary: 'Foto económica de la obra liquidada (lo que se guardó al liquidar) y lo que llegó después; null si no está liquidada' })
  async foto(@Param('idCc', ParseIntPipe) idCc: number) {
    const foto = await this.fotos.leer(idCc);
    if (!foto) return { foto: null, posterior: null };
    const { datos: _datos, ...resumen } = foto;
    return { foto: resumen, posterior: await this.fotos.posterior(foto) };
  }

  @Put(':idCc/comercial')
  @ApiOperation({ summary: 'Registrar el Comercial (lo pactado con el cliente, sin IGV); el anterior queda en el historial' })
  @ApiBadRequestResponse({ description: 'Cambiar un Comercial ya registrado exige motivo' })
  @ApiNotFoundResponse({ description: 'La obra no existe o no tiene un presupuesto aprobado' })
  registrarComercial(@Param('idCc', ParseIntPipe) idCc: number, @Body() dto: RegistrarComercialDto, @CurrentUser() user?: AuthUser) {
    return this.obras.registrarComercial(idCc, dto, user?.usuario);
  }

  @Get(':idCc/operativo')
  @ApiOperation({ summary: 'Resultado operativo: Meta frente a adjudicado por paquete, con adicionales, semáforo, avance y comentarios' })
  @ApiNotFoundResponse({ description: 'La obra no existe o no tiene un presupuesto aprobado' })
  obtenerOperativo(@Param('idCc', ParseIntPipe) idCc: number) {
    return this.operativo.operativo(idCc);
  }

  @Put(':idCc/paquetes/:idPq/comentario')
  @ApiOperation({ summary: 'Escribir el comentario de Gerencia sobre un paquete (vacío lo borra)' })
  @ApiBadRequestResponse({ description: 'El paquete no pertenece a un presupuesto aprobado de la obra' })
  comentarPaquete(
    @Param('idCc', ParseIntPipe) idCc: number,
    @Param('idPq', ParseIntPipe) idPq: number,
    @Body() dto: ComentarioPaqueteDto,
    @CurrentUser() user?: AuthUser,
  ) {
    return this.operativo.comentar(idCc, idPq, dto.comentario, user?.usuario);
  }
}
