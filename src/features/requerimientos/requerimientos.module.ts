import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module.js';
import { AlmacenModule } from '../almacen/almacen.module.js';
import { ArchivosCotizacionController } from './cotizaciones/archivos-cotizacion.controller.js';
import { ArchivosCotizacionHandler } from './cotizaciones/archivos-cotizacion.handler.js';
import { CotizacionController } from './cotizaciones/cotizacion.controller.js';
import { CotizacionHandler } from './cotizaciones/cotizacion.handler.js';
import { FlujoAprobacionController } from './flujo/flujo-aprobacion.controller.js';
import { FlujoController } from './flujo/flujo.controller.js';
import { FlujoHandler } from './flujo/flujo.handler.js';
import { PlantillaController } from './plantillas/plantilla.controller.js';
import { PlantillaHandler } from './plantillas/plantilla.handler.js';
import { PlantillaPreciosController } from './plantillas/plantilla-precios.controller.js';
import { RequerimientoController } from './requerimiento/requerimiento.controller.js';
import { RequerimientoHandler } from './requerimiento/requerimiento.handler.js';

@Module({
  imports: [PrismaModule, AlmacenModule],
  // PlantillaController va primero: `GET requerimientos/plantillas` no debe caer en `GET requerimientos/:id` (ParseIntPipe)
  controllers: [PlantillaController, PlantillaPreciosController, RequerimientoController, FlujoController, FlujoAprobacionController, CotizacionController, ArchivosCotizacionController],
  providers: [RequerimientoHandler, FlujoHandler, CotizacionHandler, ArchivosCotizacionHandler, PlantillaHandler],
  exports: [RequerimientoHandler, CotizacionHandler, PlantillaHandler],
})
export class RequerimientosModule {}
