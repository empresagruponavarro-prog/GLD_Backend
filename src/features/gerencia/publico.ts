/**
 * Única puerta de entrada al módulo Gerencial para el resto del sistema (plan 18, §9.1). Cualquier archivo de fuera de
 * `features/gerencia/` que necesite algo del módulo lo importa de aquí; `aislamiento.spec.ts` lo comprueba.
 *
 * `GerenciaPublico` ofrece lo que usa «Liquidar» (requisito `COSTOS`, foto económica) y el dosier (sección «Resultado económico»).
 */
export { GerenciaModule } from './gerencia.module.js';
export { GerenciaPublico, type SeccionDosierGerencia } from './gerencia.publico.js';
