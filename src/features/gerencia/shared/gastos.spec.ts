import { construirClasificador, type ReglaClasificable } from './clasificar.js';
import { claveReclasificacion, clasificarGastos, excesoDePecosa, type GastoCrudo, type RubroConNombre } from './gastos.js';

const rubros = new Map<number, RubroConNombre>(
  [
    { id: 1, codigo: 'COSTO_DIRECTO', nombre: 'COSTO DIRECTO', bloque: 'DIRECTO' },
    { id: 2, codigo: 'ALQUILER_OFICINA', nombre: 'ALQUILER DE OFICINA', bloque: 'INDIRECTO' },
    { id: 3, codigo: 'SCTR', nombre: 'SCTR', bloque: 'GG_FIJO' },
    { id: 4, codigo: 'CAJA_CHICA', nombre: 'CAJA CHICA', bloque: 'GG_VARIABLE' },
  ].map((r) => [r.id, r as RubroConNombre]),
);
const reglas: ReglaClasificable[] = [
  { tipo: 'CATEGORIA', valor: '10', idRubro: 3 }, // categoría SCTR
  { tipo: 'CLASE_DOCUMENTO', valor: 'CAJA_CHICA', idRubro: 4 },
];

const crudo = (extra: Partial<GastoCrudo>): GastoCrudo => ({
  origen: 'ORDEN',
  monto: 100,
  idDocumento: 1,
  idLinea: null,
  claseDocumento: 'ORDEN_COMPRA',
  idProducto: null,
  idCategoria: null,
  idProveedor: null,
  esDirecto: false,
  directoPorDefecto: true,
  ...extra,
});

const contexto = (reclasificaciones: [string, number][] = []) => ({
  clasificar: construirClasificador(reglas, [...rubros.values()]),
  rubros,
  reclasificaciones: new Map(reclasificaciones),
});

describe('clasificarGastos', () => {
  it('una orden sin regla es costo directo por defecto y no se avisa', () => {
    const r = clasificarGastos([crudo({})], contexto());
    expect(r.lineas).toEqual([{ idRubro: 1, codigo: 'COSTO_DIRECTO', nombre: 'COSTO DIRECTO', bloque: 'DIRECTO', monto: 100 }]);
    expect(r.sinRubro).toBe(0);
  });

  it('una regla por categoría lleva la orden a su rubro (aunque sea de un GG)', () => {
    const r = clasificarGastos([crudo({ idCategoria: 10 })], contexto());
    expect(r.lineas[0]).toMatchObject({ codigo: 'SCTR', bloque: 'GG_FIJO' });
  });

  it('una orden de un paquete de Procura o interna sigue siendo costo directo aunque su categoría tenga una regla de GG', () => {
    const r = clasificarGastos([crudo({ idCategoria: 10, esDirecto: true })], contexto());
    expect(r.lineas[0]).toMatchObject({ codigo: 'COSTO_DIRECTO', bloque: 'DIRECTO' });
  });

  it('otros documentos usan la regla de su tipo; sin regla se cuentan como directo y se avisan', () => {
    const r = clasificarGastos(
      [
        crudo({ origen: 'DOCUMENTO', claseDocumento: 'CAJA_CHICA', directoPorDefecto: false }),
        crudo({ origen: 'DOCUMENTO', claseDocumento: 'OTRO', directoPorDefecto: false, monto: 50 }),
      ],
      contexto(),
    );
    expect(r.lineas.map((l) => l.codigo)).toEqual(['CAJA_CHICA', 'COSTO_DIRECTO']);
    expect(r.sinRubro).toBe(1);
  });

  it('la reclasificación de la línea manda sobre la del documento y sobre las reglas', () => {
    const ctx = contexto([
      [claveReclasificacion.documento(1), 2],
      [claveReclasificacion.linea(7), 3],
    ]);
    const r = clasificarGastos([crudo({ idLinea: 7, idCategoria: 10 }), crudo({ idLinea: 8, idCategoria: 10 }), crudo({ idDocumento: 99 })], ctx);
    expect(r.lineas.map((l) => l.codigo)).toEqual(['SCTR', 'ALQUILER_OFICINA', 'COSTO_DIRECTO']);
  });

  it('un ajuste de cargo usa su rubro fijo y conserva el signo del monto', () => {
    const r = clasificarGastos([crudo({ origen: 'AJUSTE', idDocumento: null, idRubroFijo: 4, monto: -25, directoPorDefecto: false })], contexto());
    expect(r.lineas[0]).toMatchObject({ codigo: 'CAJA_CHICA', monto: -25 });
    expect(r.sinRubro).toBe(0);
  });

  it('sin el rubro COSTO_DIRECTO en el catálogo, el gasto queda en «SIN RUBRO» dentro del bloque directo', () => {
    const sinDirecto = new Map([...rubros].filter(([, r]) => r.codigo !== 'COSTO_DIRECTO'));
    const r = clasificarGastos([crudo({})], { clasificar: construirClasificador(reglas, [...sinDirecto.values()]), rubros: sinDirecto, reclasificaciones: new Map() });
    expect(r.lineas[0]).toMatchObject({ idRubro: null, codigo: 'SIN_RUBRO', bloque: 'DIRECTO', monto: 100 });
  });

  it('el total de las líneas es el total de los gastos (no se pierde ni se duplica nada)', () => {
    const crudos = [crudo({ monto: 10.1 }), crudo({ idCategoria: 10, monto: 20.2 }), crudo({ origen: 'DEDUCTIVO', esDirecto: true, monto: -5.05 })];
    const r = clasificarGastos(crudos, contexto());
    expect(r.lineas.reduce((a, l) => a + Math.round(l.monto * 100), 0)).toBe(Math.round(25.25 * 100));
  });
});

describe('excesoDePecosa', () => {
  it('solo suma lo que la PECOSA pasa de los bienes comprados con OC', () => {
    expect(excesoDePecosa(1000, 400)).toBe(0);
    expect(excesoDePecosa(1000, 1000)).toBe(0);
    expect(excesoDePecosa(1000, 1250.555)).toBe(250.56);
    expect(excesoDePecosa(0, 80)).toBe(80);
  });
});
