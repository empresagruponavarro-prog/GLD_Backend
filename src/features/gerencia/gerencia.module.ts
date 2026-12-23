import { Module } from '@nestjs/common';
import { PlatformAuthModule } from '../../platform/auth/platform-auth.module.js';
import { PrismaModule } from '../../prisma/prisma.module.js';
import { AlmacenModule } from '../almacen/almacen.module.js';
import { AjustesController } from './ajustes/ajustes.controller.js';
import { AjustesHandler } from './ajustes/ajustes.handler.js';
import { GerenciaPublico } from './gerencia.publico.js';
import { FotoService } from './liquidacion/foto.service.js';
import { CierreController } from './cierre/cierre.controller.js';
import { CierreHandler } from './cierre/cierre.handler.js';
import { CierreService } from './cierre/cierre.service.js';
import { ClasificacionService } from './configuracion/clasificacion.service.js';
import { ConfiguracionController } from './configuracion/configuracion.controller.js';
import { ConfiguracionHandler } from './configuracion/configuracion.handler.js';
import { CockpitController } from './obras/cockpit.controller.js';
import { CockpitHandler } from './obras/cockpit.handler.js';
import { ObrasController } from './obras/obras.controller.js';
import { ObrasHandler } from './obras/obras.handler.js';
import { OperativoHandler } from './obras/operativo.handler.js';
import { GastosTiendaController } from './gastos-tienda/gastos-tienda.controller.js';
import { GastosTiendaHandler } from './gastos-tienda/gastos-tienda.handler.js';
import { TableroController } from './tablero/tablero.controller.js';
import { TableroHandler } from './tablero/tablero.handler.js';

/**
 * Módulo Gerencial (plan 18): liquidación económica de la obra, cierre mensual de costos y tablero de resultados.
 *
 * Está aislado a propósito (ver `aislamiento.spec.ts`): el resto del sistema solo importa `gerencia/publico.ts`, y las lecturas de
 * tablas de otros módulos viven en `fuentes/`. `AlmacenSql` sale del módulo de almacén, como en valorizaciones.
 */
@Module({
  imports: [PrismaModule, PlatformAuthModule, AlmacenModule],
  controllers: [ConfiguracionController, ObrasController, CockpitController, CierreController, AjustesController, TableroController, GastosTiendaController],
  providers: [ConfiguracionHandler, ClasificacionService, ObrasHandler, OperativoHandler, CockpitHandler, CierreService, CierreHandler, AjustesHandler, FotoService, TableroHandler, GastosTiendaHandler, GerenciaPublico],
  exports: [GerenciaPublico],
})
export class GerenciaModule {}
