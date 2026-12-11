/**
 * La serie de resultados mes a mes, para el tablero.
 *
 * POR QUÉ UNA SOLA CARGA Y NO TRECE
 * La tentación es llamar trece veces a `cargarGanancias()`, una por mes. Sería trece
 * veces el costo y, peor, trece repartos de transferencias distintos: `repartirTT` decide
 * qué pares están realizados mirando la historia completa hasta el fin del período, y
 * recortar la ventana cambia ese reparto.
 *
 * Acá se trae UNA vez la ventana entera y se parte por mes. Los días que devuelve
 * `cargarGanancias` ya vienen con su `tt` imputado a la fecha en que la transferencia se
 * realizó, así que partirlos por mes reparte las transferencias solas, al mes correcto.
 *
 * POR QUÉ ESTÁ EN `lib`
 * Mismo criterio que el resto del módulo: para poder correrlo sin montar un navegador.
 * Ver `scripts/validar-ganancias-series.mts`.
 */
import { componer, type Composicion, type DiaAgg, type OpcionesComposicion } from '@/lib/ganancias-composicion'

/** Cuántos meses mira el tablero hacia atrás, contando el actual. */
export const MESES_TABLERO = 13

export type MesSerie = {
  /** 'AAAA-MM'. */
  mes: string
  /** 'nov 26' — para el eje. El año solo en enero y en el primero, que es donde informa. */
  etiqueta: string
  /** La composición del mes, con las mismas reglas que la pantalla de composición. */
  c: Composicion
  /** Ganancia por calce, sumando todas las monedas. */
  porSpread: number
  /** Valuación del stock, sumando todas las monedas. */
  porTenencia: number
  /** El resultado del mes: `c.neto`. Se repite acá para no tener que entrar en `c`. */
  neto: number
  /** ¿Hubo alguna operación? Un mes sin nada se dibuja vacío, no en cero. */
  conDatos: boolean
}

const MES_CORTO = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']

/** 'AAAA-MM' del día de una fecha ISO. Sin `Date`: es texto, y así no hay husos de por medio. */
export const mesDe = (iso: string): string => iso.slice(0, 7)

/** Los `MESES_TABLERO` meses que terminan en el mes de `hasta`, del más viejo al más nuevo. */
export function mesesHasta(hasta: string, cuantos = MESES_TABLERO): string[] {
  const [a, m] = hasta.slice(0, 7).split('-').map(Number)
  const salida: string[] = []
  for (let i = cuantos - 1; i >= 0; i--) {
    // Aritmética sobre el índice absoluto de mes: evita el clásico 31 de marzo menos un
    // mes dando el 3 de marzo, que es lo que hace `setMonth` sobre un Date.
    const abs = a * 12 + (m - 1) - i
    salida.push(`${Math.floor(abs / 12)}-${String((abs % 12) + 1).padStart(2, '0')}`)
  }
  return salida
}

/** El primer día del mes que abre la ventana: con eso se pide la carga. */
export const inicioDeVentana = (hasta: string, cuantos = MESES_TABLERO): string =>
  `${mesesHasta(hasta, cuantos)[0]}-01`

/**
 * Parte los días en meses y compone cada uno.
 *
 * `dias` tiene que cubrir la ventana entera, traída de una sola vez con
 * `cargarGanancias(supabase, inicioDeVentana(hasta), fin)`. Los días que caigan fuera de
 * la ventana se ignoran, así que pasar de más no rompe nada.
 */
export function serieMensual(
  dias: DiaAgg[], hasta: string, op: OpcionesComposicion, cuantos = MESES_TABLERO,
  hastaDiaDelMes?: number,
  /**
   * Los supuestos de valuación de CADA mes, dado su último día (11/12/2026).
   *
   * Hace falta porque el criterio "a cotización de cierre" valúa contra el precio del
   * cierre del período, y el cierre de octubre no es el de noviembre. Pasar un supuesto
   * único para los trece meses valuaría todo el tablero contra el mismo precio, y la
   * línea de tenencia mostraría un movimiento que nunca existió.
   *
   * Sin esta función, cada mes usa `op.supuestos`, que es el comportamiento de siempre y
   * el correcto cuando el criterio es el margen fijo: ahí el precio no interviene.
   */
  supuestosDelMes?: (finDeMes: string) => OpcionesComposicion['supuestos'],
  /**
   * La tenencia con la que abre cada mes (11/12/2026). Igual que los supuestos: la de
   * octubre no es la de noviembre, y con una sola para los trece la línea de tenencia
   * mostraría un movimiento que nunca existió.
   */
  tenenciaDelMes?: (finDeMes: string) => OpcionesComposicion['tenencia'],
): MesSerie[] {
  const porMes = new Map<string, DiaAgg[]>()
  for (const d of dias) {
    // Con `hastaDiaDelMes`, de CADA mes se toman solo los días hasta ese número. Es lo
    // que permite comparar el mes en curso contra el mismo tramo de los anteriores en
    // vez de contra meses completos: el día 24 de noviembre contra un octubre entero no
    // dice nada, y la variación que sale de ahí es la que asusta sin motivo.
    if (hastaDiaDelMes != null && Number(d.f.slice(8, 10)) > hastaDiaDelMes) continue
    const k = mesDe(d.f)
    const xs = porMes.get(k)
    if (xs) xs.push(d); else porMes.set(k, [d])
  }

  const meses = mesesHasta(hasta, cuantos)
  return meses.map((mes, i) => {
    const delMes = porMes.get(mes) ?? []
    const [a, m] = mes.split('-').map(Number)
    // El último día del mes: el 0 del mes siguiente, que JavaScript resuelve solo.
    const finDeMes = new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10)
    const c = componer(delMes, (supuestosDelMes || tenenciaDelMes)
      ? {
        ...op,
        ...(supuestosDelMes ? { supuestos: supuestosDelMes(finDeMes) } : {}),
        ...(tenenciaDelMes ? { tenencia: tenenciaDelMes(finDeMes) } : {}),
      }
      : op)
    // El año solo donde informa: en enero, que marca el corte, y en el primero de la
    // serie. Repetirlo en los trece es ruido que no se lee.
    const conAnio = m === 1 || i === 0
    return {
      mes,
      etiqueta: conAnio ? `${MES_CORTO[m - 1]} ${String(a).slice(2)}` : MES_CORTO[m - 1],
      c,
      porSpread: c.monedas.reduce((acc, x) => acc + x.porSpread, 0),
      porTenencia: c.monedas.reduce((acc, x) => acc + x.valuacionStock, 0),
      neto: c.neto,
      conDatos: delMes.length > 0,
    }
  })
}

export type Comparacion = {
  /**
   * Día del mes hasta el que se recortaron los meses de base, o `null` si se compararon
   * enteros. La pantalla lo necesita para rotular: "vs. el mismo tramo de octubre" no es
   * lo mismo que "vs. octubre".
   */
  tramo?: number | null
  /** El mes que se está mirando. */
  actual: MesSerie
  /** El mes anterior, si está en la ventana y tiene datos. */
  anterior: MesSerie | null
  /** El mismo mes del año pasado, si está en la ventana y tiene datos. */
  anioPasado: MesSerie | null
  /** Variación contra el mes anterior, en tanto por uno. `null` si no se puede calcular. */
  vsAnterior: number | null
  /** Variación contra el mismo mes del año pasado. */
  vsAnioPasado: number | null
}

/**
 * Variación relativa entre dos resultados.
 *
 * Devuelve `null` cuando la base es cero o negativa, en vez de un porcentaje. Un mes que
 * pasó de perder 100.000 a ganar 50.000 no "mejoró un 150 %": el porcentaje sobre una
 * base negativa no significa nada y en pantalla se lee al revés. Para eso está el
 * importe, que sí se puede comparar siempre.
 */
export function variacion(actual: number, base: number): number | null {
  if (base <= 0) return null
  return (actual - base) / base
}

/**
 * Arma la comparación del último mes de la serie contra el anterior y contra el año pasado.
 *
 * `tramo` no cambia la cuenta: la serie que entra ya viene recortada si hacía falta. Solo
 * viaja hasta la pantalla para que el rótulo diga la verdad.
 */
export function compararUltimo(serie: MesSerie[], tramo: number | null = null): Comparacion | null {
  if (serie.length === 0) return null
  const actual = serie[serie.length - 1]
  const buscar = (mes: string) => serie.find(s => s.mes === mes && s.conDatos) ?? null

  const [a, m] = actual.mes.split('-').map(Number)
  const absAnterior = a * 12 + (m - 1) - 1
  const mesAnterior = `${Math.floor(absAnterior / 12)}-${String((absAnterior % 12) + 1).padStart(2, '0')}`
  const mesAnioPasado = `${a - 1}-${String(m).padStart(2, '0')}`

  const anterior = buscar(mesAnterior)
  const anioPasado = buscar(mesAnioPasado)

  return {
    tramo,
    actual, anterior, anioPasado,
    vsAnterior: anterior ? variacion(actual.neto, anterior.neto) : null,
    vsAnioPasado: anioPasado ? variacion(actual.neto, anioPasado.neto) : null,
  }
}

/**
 * ¿Hasta qué día hay que recortar para comparar de igual a igual?
 *
 * Devuelve el día del mes de `hoy` cuando el mes que se mira es el mes en curso, y `null`
 * cuando es un mes cerrado, que se compara entero.
 */
export function tramoDeComparacion(mes: string, hoy: string): number | null {
  return mes === hoy.slice(0, 7) ? Number(hoy.slice(8, 10)) : null
}
