/**
 * Hoja de metrados de un ítem del presupuesto (plan 21, RN-01 a RN-10). Cálculo **puro**: sin Nest ni base de datos.
 *
 * Trabaja con enteros escalados (`bigint`) y no con `number`, porque en coma flotante algunos productos quedan justo por debajo
 * de la mitad y el redondeo a 2 decimales baja un céntimo. Los parciales se suman sin redondear; solo se redondea el total (RN-09).
 */

export const TIPOS_CALCULO_METRADO = ['LONGITUD', 'AREA', 'VOLUMEN', 'CONTEO'] as const;
export type TipoCalculoMetrado = (typeof TIPOS_CALCULO_METRADO)[number];

export const CLASES_LINEA_METRADO = ['GRUPO', 'MEDIDA', 'DIRECTO'] as const;
export type ClaseLineaMetrado = (typeof CLASES_LINEA_METRADO)[number];

/** Decimales que admite cada medida y el parcial directo. */
export const DECIMALES_MEDIDA = 4;
/** Factor que no altera el cálculo (RN-07). */
export const FACTOR_NEUTRO = 100;

type Numero = number | string | null | undefined;

export interface LineaMetrado {
  clase: ClaseLineaMetrado;
  descripcion?: string | null;
  veces?: Numero;
  largo?: Numero;
  ancho?: Numero;
  alto?: Numero;
  parcial_directo?: Numero;
  es_descuento?: boolean;
}

export interface HojaMetrado<L extends LineaMetrado = LineaMetrado> {
  tipo_calculo: TipoCalculoMetrado;
  /** En porcentaje: 110 = × 1.10. Vacío vale 100. */
  factor_porcentaje?: Numero;
  lineas: readonly L[];
}

export interface LineaCalculada {
  /** Parcial con su signo (un descuento es negativo), a 4 decimales para mostrar. En un GRUPO es su subtotal. */
  parcial: number;
  /** Le falta una medida: vale 0 y no impide guardar (RN-04). */
  incompleta: boolean;
}

export interface ResultadoMetrado {
  lineas: LineaCalculada[];
  /** Suma de los parciales antes del factor, a 4 decimales para mostrar. */
  subtotal: number;
  /** Cantidad del ítem: subtotal × factor, redondeado a 2 decimales. */
  total: number;
  /** Los descuentos superan a lo medido: no se puede guardar (RN-08). */
  negativo: boolean;
  incompletas: number;
}

type Medida = 'veces' | 'largo' | 'ancho' | 'alto';

/** Medidas que multiplica cada tipo de cálculo, además de «N.º de veces» (RN-03). */
const MEDIDAS: Record<TipoCalculoMetrado, readonly Exclude<Medida, 'veces'>[]> = {
  LONGITUD: ['largo'],
  AREA: ['largo', 'alto'],
  VOLUMEN: ['largo', 'ancho', 'alto'],
  CONTEO: [],
};

const vacio = (v: Numero): v is null | undefined | '' => v === null || v === undefined || v === '';

/** Número decimal como entero escalado, sin pasar por coma flotante. */
function aEntero(valor: number | string, decimales: number): bigint {
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(valor).trim());
  if (!m) throw new RangeError(`Número no válido: ${valor}`);
  const fraccion = (m[3] ?? '').replace(/0+$/, '');
  if (fraccion.length > decimales) throw new RangeError(`${valor} tiene más de ${decimales} decimales`);
  const n = BigInt(m[2] + fraccion.padEnd(decimales, '0'));
  return m[1] ? -n : n;
}

/** Pasa de `escala` a `decimales` decimales (la mitad se aleja de cero) y lo devuelve como número. */
function aNumero(n: bigint, escala: number, decimales: number): number {
  const div = 10n ** BigInt(escala - decimales);
  const abs = n < 0n ? -n : n;
  const r = (abs + div / 2n) / div;
  return Number(n < 0n ? -r : r) / 10 ** decimales;
}

/** Todo parcial se lleva a esta escala: cuatro medidas de 4 decimales. */
const ESCALA = DECIMALES_MEDIDA * 4;

function parcialDeLinea(tipo: TipoCalculoMetrado, l: LineaMetrado): { valor: bigint; incompleta: boolean } {
  if (l.clase === 'DIRECTO') {
    if (vacio(l.parcial_directo)) return { valor: 0n, incompleta: true };
    return { valor: aEntero(l.parcial_directo, DECIMALES_MEDIDA) * 10n ** BigInt(ESCALA - DECIMALES_MEDIDA), incompleta: false };
  }
  const factores: Array<number | string> = [];
  const requeridas: readonly Medida[] = tipo === 'CONTEO' ? ['veces'] : MEDIDAS[tipo];
  for (const medida of requeridas) {
    const v = l[medida];
    if (vacio(v)) return { valor: 0n, incompleta: true };
    factores.push(v);
  }
  if (tipo !== 'CONTEO' && !vacio(l.veces)) factores.push(l.veces);
  const producto = factores.reduce<bigint>((acc, f) => acc * aEntero(f, DECIMALES_MEDIDA), 1n);
  return { valor: producto * 10n ** BigInt(ESCALA - DECIMALES_MEDIDA * factores.length), incompleta: false };
}

/** Parciales, subtotales por grupo (RN-06) y total de la hoja. */
export function calcularMetrado(hoja: HojaMetrado): ResultadoMetrado {
  const lineas: LineaCalculada[] = [];
  const sumaDeGrupo = new Map<number, bigint>();
  let grupo = -1;
  let suma = 0n;
  let incompletas = 0;

  for (const l of hoja.lineas) {
    if (l.clase === 'GRUPO') {
      grupo = lineas.length;
      sumaDeGrupo.set(grupo, 0n);
      lineas.push({ parcial: 0, incompleta: false });
      continue;
    }
    const { valor, incompleta } = parcialDeLinea(hoja.tipo_calculo, l);
    const conSigno = l.es_descuento ? -valor : valor;
    suma += conSigno;
    if (grupo >= 0) sumaDeGrupo.set(grupo, (sumaDeGrupo.get(grupo) ?? 0n) + conSigno);
    if (incompleta) incompletas++;
    lineas.push({ parcial: aNumero(conSigno, ESCALA, 4), incompleta });
  }
  for (const [indice, s] of sumaDeGrupo) lineas[indice].parcial = aNumero(s, ESCALA, 4);

  const factor = aEntero(vacio(hoja.factor_porcentaje) ? FACTOR_NEUTRO : hoja.factor_porcentaje, 2);
  // El factor trae 2 decimales y además es un porcentaje: suma 4 a la escala.
  return { lineas, subtotal: aNumero(suma, ESCALA, 4), total: aNumero(suma * factor, ESCALA + 4, 2), negativo: suma < 0n, incompletas };
}

/** Deja en cada línea solo lo que su clase y el tipo de cálculo usan, para no guardar medidas que no cuentan. */
export function normalizarLinea(tipo: TipoCalculoMetrado, l: LineaMetrado) {
  const medida = (m: Medida): string | null => {
    const v = l[m];
    return l.clase === 'MEDIDA' && (m === 'veces' || MEDIDAS[tipo].includes(m)) && !vacio(v) ? String(v) : null;
  };
  return {
    clase: l.clase,
    descripcion: l.descripcion?.trim() ?? '',
    veces: medida('veces'),
    largo: medida('largo'),
    ancho: medida('ancho'),
    alto: medida('alto'),
    parcial_directo: l.clase === 'DIRECTO' && !vacio(l.parcial_directo) ? String(l.parcial_directo) : null,
    es_descuento: l.clase !== 'GRUPO' && l.es_descuento === true,
  };
}

const UNIDADES: ReadonlyArray<readonly [TipoCalculoMetrado, readonly string[]]> = [
  ['VOLUMEN', ['M3', 'MT3', 'MTS3', 'METRO CUBICO', 'METROS CUBICOS']],
  ['AREA', ['M2', 'MT2', 'MTS2', 'METRO CUADRADO', 'METROS CUADRADOS']],
  ['LONGITUD', ['M', 'ML', 'MT', 'MTS', 'MTR', 'METRO', 'METROS', 'METRO LINEAL', 'METROS LINEALES']],
];

/** Tipo de cálculo que se propone por la unidad del ítem (RN-03); lo que no es una medida se cuenta. */
export function tipoSugerido(...unidad: ReadonlyArray<string | null | undefined>): TipoCalculoMetrado {
  const textos = unidad
    .filter((u): u is string => !!u)
    // NFKD separa las tildes y convierte «²» y «³» en cifras.
    .map((u) => u.normalize('NFKD').replace(/[\u0300-\u036f.]/g, '').trim().toUpperCase().replace(/\s+/g, ' '));
  return UNIDADES.find(([, nombres]) => textos.some((t) => nombres.includes(t)))?.[0] ?? 'CONTEO';
}
