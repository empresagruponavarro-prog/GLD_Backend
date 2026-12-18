import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module.js';
import { ActividadController } from './actividad/actividad.controller.js';
import { ActividadHandler } from './actividad/actividad.handler.js';
import { PeriodoFiscalController } from './periodo-fiscal/periodo-fiscal.controller.js';
import { PeriodoFiscalHandler } from './periodo-fiscal/periodo-fiscal.handler.js';
import { TipoObraController } from './tipo-obra/tipo-obra.controller.js';
import { TipoObraHandler } from './tipo-obra/tipo-obra.handler.js';
import { TipoPlanoController } from './tipo-plano/tipo-plano.controller.js';
import { TipoPlanoHandler } from './tipo-plano/tipo-plano.handler.js';
import { TipoProyectoController } from './tipo-proyecto/tipo-proyecto.controller.js';
import { TipoProyectoHandler } from './tipo-proyecto/tipo-proyecto.handler.js';

/** Catálogos de proyecto (GRP): tipos de proyecto, tipos de obra, tipos de plano, años fiscales y actividades de Operaciones. */
@Module({
  imports: [PrismaModule],
  controllers: [TipoProyectoController, TipoObraController, TipoPlanoController, PeriodoFiscalController, ActividadController],
  providers: [TipoProyectoHandler, TipoObraHandler, TipoPlanoHandler, PeriodoFiscalHandler, ActividadHandler],
  exports: [TipoProyectoHandler, PeriodoFiscalHandler],
})
export class ProyectosCatalogosModule {}
