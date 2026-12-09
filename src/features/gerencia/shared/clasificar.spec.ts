import { CODIGO_RUBRO_DIRECTO, construirClasificador, type ReglaClasificable, type RubroClasificable } from './clasificar.js';

const rubros: RubroClasificable[] = [
  { id: 1, codigo: 'ALQUILER_OFICINA', bloque: 'INDIRECTO' },
  { id: 2, codigo: 'SALARIO_ADMINISTRATIVO', bloque: 'INDIRECTO' },
  { id: 3, codigo: 'SINDICATO', bloque: 'GG_FIJO' },
  { id: 4, codigo: CODIGO_RUBRO_DIRECTO, bloque: 'DIRECTO' },
  { id: 5, codigo: 'CABLES', bloque: 'DIRECTO' },
];

const reglas: ReglaClasificable[] = [
  { tipo: 'PRODUCTO', valor: '10', idRubro: 5 },
  { tipo: 'CATEGORIA', valor: '7', idRubro: 1 },
  { tipo: 'PROVEEDOR', valor: '99', idRubro: 3 },
  { tipo: 'CENTRO_COSTO', valor: '55', idRubro: 2 },
  { tipo: 'CLASE_DOCUMENTO', valor: 'PLANILLA_PERSONAL', idRubro: 2 },
];

describe('construirClasificador (RN-03)', () => {
  const clasificar = construirClasificador(reglas, rubros);

  it('sin reclasificación ni regla: SIN_RUBRO', () => {
    expect(clasificar({ idCategoria: 8, claseDocumento: 'ORDEN_COMPRA' })).toEqual({ idRubro: null, origen: 'SIN_RUBRO', regla: null });
    expect(clasificar({})).toEqual({ idRubro: null, origen: 'SIN_RUBRO', regla: null });
  });

  it('la regla más específica gana: producto > categoría > proveedor > centro de costos > tipo de documento', () => {
    const todo = { idProducto: 10, idCategoria: 7, idProveedor: 99, idCentroCosto: 55, claseDocumento: 'PLANILLA_PERSONAL' };
    expect(clasificar(todo)).toEqual({ idRubro: 5, origen: 'REGLA', regla: 'PRODUCTO' });
    expect(clasificar({ ...todo, idProducto: 11 })).toEqual({ idRubro: 1, origen: 'REGLA', regla: 'CATEGORIA' });
    expect(clasificar({ ...todo, idProducto: 11, idCategoria: 8 })).toEqual({ idRubro: 3, origen: 'REGLA', regla: 'PROVEEDOR' });
    expect(clasificar({ ...todo, idProducto: 11, idCategoria: 8, idProveedor: 1 })).toEqual({ idRubro: 2, origen: 'REGLA', regla: 'CENTRO_COSTO' });
    expect(clasificar({ ...todo, idProducto: 11, idCategoria: 8, idProveedor: 1, idCentroCosto: 1 })).toEqual({
      idRubro: 2,
      origen: 'REGLA',
      regla: 'CLASE_DOCUMENTO',
    });
  });

  it('una reclasificación vigente manda sobre cualquier regla', () => {
    expect(clasificar({ idRubroReclasificado: 3, idCategoria: 7 })).toEqual({ idRubro: 3, origen: 'RECLASIFICACION', regla: null });
  });

  it('una reclasificación hacia un rubro que ya no existe se ignora', () => {
    expect(clasificar({ idRubroReclasificado: 404, idCategoria: 7 })).toEqual({ idRubro: 1, origen: 'REGLA', regla: 'CATEGORIA' });
  });

  it('las órdenes de Procura e internas son costo directo, salvo que su regla ya dé un rubro directo', () => {
    // sin regla → COSTO_DIRECTO
    expect(clasificar({ esDirecto: true, idCategoria: 8 })).toEqual({ idRubro: 4, origen: 'DIRECTO', regla: null });
    // la regla da un rubro indirecto (alquiler de oficina) → se lleva a COSTO_DIRECTO
    expect(clasificar({ esDirecto: true, idCategoria: 7 })).toEqual({ idRubro: 4, origen: 'DIRECTO', regla: null });
    // la regla da un rubro directo (cables) → se respeta
    expect(clasificar({ esDirecto: true, idProducto: 10, idCategoria: 7 })).toEqual({ idRubro: 5, origen: 'REGLA', regla: 'PRODUCTO' });
  });

  it('una reclasificación también manda sobre «directo»', () => {
    expect(clasificar({ esDirecto: true, idRubroReclasificado: 3 })).toEqual({ idRubro: 3, origen: 'RECLASIFICACION', regla: null });
  });

  it('sin el rubro COSTO_DIRECTO en el catálogo, una orden directa cae en su regla o en SIN_RUBRO', () => {
    const sinDirecto = construirClasificador(reglas, rubros.filter((r) => r.codigo !== CODIGO_RUBRO_DIRECTO));
    expect(sinDirecto({ esDirecto: true, idCategoria: 8 })).toEqual({ idRubro: null, origen: 'SIN_RUBRO', regla: null });
    expect(sinDirecto({ esDirecto: true, idCategoria: 7 })).toEqual({ idRubro: 1, origen: 'REGLA', regla: 'CATEGORIA' });
  });

  it('ignora las reglas de un rubro que no está en el catálogo y, con dos reglas iguales, gana la primera', () => {
    const c = construirClasificador(
      [
        { tipo: 'CATEGORIA', valor: '7', idRubro: 404 },
        { tipo: 'CATEGORIA', valor: '8', idRubro: 1 },
        { tipo: 'CATEGORIA', valor: '8', idRubro: 3 },
      ],
      rubros,
    );
    expect(c({ idCategoria: 7 }).origen).toBe('SIN_RUBRO');
    expect(c({ idCategoria: 8 }).idRubro).toBe(1);
  });

  it('la clase de documento se compara sin espacios sobrantes y una clase vacía no cuenta', () => {
    expect(clasificar({ claseDocumento: ' PLANILLA_PERSONAL ' }).idRubro).toBe(2);
    expect(clasificar({ claseDocumento: '  ' }).origen).toBe('SIN_RUBRO');
  });
});
