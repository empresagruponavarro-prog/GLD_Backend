import { evaluarLiquidacion, type EntradaLiquidacion } from './liquidacion.js';

const completa = { total: 2, obligatorios: 2, entregados_obligatorios: 2, faltantes: [], completo: true };
const entrada = (extra: Partial<EntradaLiquidacion> = {}): EntradaLiquidacion => ({
  estadoCc: 'POR LIQUIDAR',
  fechaFinReal: '2026-11-01',
  avance: { configurada: true, real: 100 },
  planos: completa,
  ...extra,
});

describe('evaluarLiquidacion (S-11, DG6)', () => {
  it('con todo cumplido se puede liquidar', () => {
    const r = evaluarLiquidacion(entrada());
    expect(r).toMatchObject({ liquidada: false, puedeLiquidar: true });
    expect(r.requisitos.every((x) => x.cumplido)).toBe(true);
  });

  it('el centro de costo debe estar POR LIQUIDAR', () => {
    const r = evaluarLiquidacion(entrada({ estadoCc: 'ABIERTO' }));
    expect(r.puedeLiquidar).toBe(false);
    expect(r.requisitos.find((x) => x.codigo === 'ESTADO')).toMatchObject({ cumplido: false, mensaje: expect.stringContaining('POR LIQUIDAR') });
  });

  it('la ejecución debe llegar al 100 %; el 99,6 % cuenta como 99', () => {
    const r = evaluarLiquidacion(entrada({ avance: { configurada: true, real: 99.6 } }));
    expect(r.puedeLiquidar).toBe(false);
    expect(r.requisitos.find((x) => x.codigo === 'AVANCE')?.mensaje).toContain('99 %');
  });

  it('una obra fuera del control de avance no tiene avance que exigir', () => {
    const r = evaluarLiquidacion(entrada({ avance: { configurada: false, real: 0 } }));
    expect(r.requisitos.find((x) => x.codigo === 'AVANCE')).toMatchObject({ cumplido: true });
    expect(r.puedeLiquidar).toBe(true);
  });

  it('hace falta la fecha de fin real', () => {
    const r = evaluarLiquidacion(entrada({ fechaFinReal: null }));
    expect(r.puedeLiquidar).toBe(false);
    expect(r.requisitos.find((x) => x.codigo === 'FIN_REAL')?.mensaje).toBe('Registre la fecha de fin real');
  });

  it('faltan planos obligatorios: se bloquea y se dice cuáles', () => {
    const r = evaluarLiquidacion(
      entrada({ planos: { total: 2, obligatorios: 2, entregados_obligatorios: 1, completo: false, faltantes: [{ id_tipo_plano: 2, codigo: 'EST', nombre: 'ESTRUCTURAS' }] } }),
    );
    expect(r.puedeLiquidar).toBe(false);
    expect(r.requisitos.find((x) => x.codigo === 'PLANOS')?.mensaje).toBe('Faltan 1 plano(s) obligatorio(s): EST ESTRUCTURAS');
  });

  it('una obra ya cerrada está liquidada y no se liquida de nuevo', () => {
    const r = evaluarLiquidacion(entrada({ estadoCc: 'CERRADO' }));
    expect(r).toMatchObject({ liquidada: true, puedeLiquidar: false });
  });
});

describe('evaluarLiquidacion: contratos de valorización (plan 12)', () => {
  it('sin el dato, el requisito no se evalúa (la obra no usa valorizaciones)', () => {
    expect(evaluarLiquidacion(entrada()).requisitos.map((r) => r.codigo)).not.toContain('VALORIZACIONES');
  });

  it('sin contratos abiertos el requisito está cumplido', () => {
    const r = evaluarLiquidacion(entrada({ contratosAbiertos: [] }));
    expect(r.requisitos.find((x) => x.codigo === 'VALORIZACIONES')).toMatchObject({ cumplido: true });
    expect(r.puedeLiquidar).toBe(true);
  });

  it('un contrato sin liquidar bloquea la liquidación y dice cuál', () => {
    const r = evaluarLiquidacion(entrada({ contratosAbiertos: ['OS-000012', 'OS-000015'] }));
    expect(r.puedeLiquidar).toBe(false);
    expect(r.requisitos.find((x) => x.codigo === 'VALORIZACIONES')).toMatchObject({
      cumplido: false,
      mensaje: expect.stringContaining('OS-000012, OS-000015'),
    });
  });
});

describe('evaluarLiquidacion: costos de Gerencia (plan 18, RN-15)', () => {
  it('sin el dato, el requisito no se evalúa', () => {
    expect(evaluarLiquidacion(entrada()).requisitos.map((r) => r.codigo)).not.toContain('COSTOS');
  });

  it('con todos los meses cerrados el requisito está cumplido', () => {
    const r = evaluarLiquidacion(entrada({ costosPendientes: [] }));
    expect(r.requisitos.find((x) => x.codigo === 'COSTOS')).toMatchObject({ cumplido: true });
    expect(r.puedeLiquidar).toBe(true);
  });

  it('un mes sin cerrar bloquea la liquidación y dice cuál', () => {
    const r = evaluarLiquidacion(entrada({ costosPendientes: ['2026-11'] }));
    expect(r.puedeLiquidar).toBe(false);
    expect(r.requisitos.find((x) => x.codigo === 'COSTOS')).toMatchObject({ cumplido: false, mensaje: expect.stringContaining('el mes 2026-11') });
  });

  it('varios meses pendientes se listan en plural', () => {
    const r = evaluarLiquidacion(entrada({ costosPendientes: ['2026-10', '2026-11'] }));
    expect(r.requisitos.find((x) => x.codigo === 'COSTOS')?.mensaje).toContain('los meses 2026-10, 2026-11');
  });
});

describe('requisito del fondo fijo (plan 19, RN-29)', () => {
  it('sin el dato no se evalúa; con fondos abiertos no se puede liquidar', () => {
    expect(evaluarLiquidacion(entrada()).requisitos.map((r) => r.codigo)).not.toContain('FONDO_FIJO');
    expect(evaluarLiquidacion(entrada({ fondosFijosAbiertos: [] })).requisitos.find((r) => r.codigo === 'FONDO_FIJO')).toMatchObject({ cumplido: true });
    const r = evaluarLiquidacion(entrada({ fondosFijosAbiertos: ['ANA RESIDENTE'] }));
    expect(r.requisitos.find((x) => x.codigo === 'FONDO_FIJO')).toMatchObject({ cumplido: false });
    expect(r.puedeLiquidar).toBe(false);
  });
});

describe('requisitos de envíos y retornos (plan 20, RN-47 y RN-78)', () => {
  it('sin el dato no se evalúan; con envíos abiertos o equipos sin destino no se puede liquidar', () => {
    const codigos = evaluarLiquidacion(entrada()).requisitos.map((r) => r.codigo);
    expect(codigos).not.toContain('ENVIOS');
    expect(codigos).not.toContain('RETORNOS');
    const ok = evaluarLiquidacion(entrada({ enviosAbiertos: [], retornosPendientes: [] }));
    expect(ok.puedeLiquidar).toBe(true);
    const e = evaluarLiquidacion(entrada({ enviosAbiertos: ['3 ACTIVOS'], retornosPendientes: [] }));
    expect(e.requisitos.find((x) => x.codigo === 'ENVIOS')).toMatchObject({ cumplido: false, mensaje: expect.stringContaining('3 ACTIVOS') });
    expect(e.puedeLiquidar).toBe(false);
    const r = evaluarLiquidacion(entrada({ enviosAbiertos: [], retornosPendientes: ['PRE-000001 (2 por destinar)'] }));
    expect(r.requisitos.find((x) => x.codigo === 'RETORNOS')).toMatchObject({ cumplido: false });
    expect(r.puedeLiquidar).toBe(false);
  });
});

describe('aviso de documentos por obra (plan 20, RN-66)', () => {
  it('sin el dato o sin pendientes no hay aviso', () => {
    expect(evaluarLiquidacion(entrada()).avisos).toEqual([]);
    expect(evaluarLiquidacion(entrada({ documentosPendientes: [] })).avisos).toEqual([]);
  });

  it('con documentos pendientes avisa, pero no impide liquidar ni agrega un requisito', () => {
    const r = evaluarLiquidacion(entrada({ documentosPendientes: ['INDECI (pendiente)', 'DOSSIER DIGITAL (observado)'] }));
    expect(r.avisos).toHaveLength(1);
    expect(r.avisos[0]).toMatchObject({ codigo: 'DOCUMENTOS', mensaje: expect.stringContaining('INDECI (pendiente)') });
    expect(r.puedeLiquidar).toBe(true);
    expect(r.requisitos.map((x) => x.codigo)).not.toContain('DOCUMENTOS');
  });
});
