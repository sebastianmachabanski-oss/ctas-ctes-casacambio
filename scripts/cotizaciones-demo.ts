/**
 * Las cotizaciones con las que opera la demo: las REALES del mercado.
 *
 * ── POR QUÉ (17/12/2026) ───────────────────────────────────────────────────
 * La demo valúa su stock con el CIERRE DE MERCADO, que sale de `cotizaciones_mercado`
 * —dolarhoy, dolarapi, la serie histórica— y no de los precios con los que se generaron
 * sus operaciones. Mientras esos dos mundos no coincidían, la diferencia entre ambos,
 * multiplicada por los 350.000 dólares de stock, se mostraba como ganancia o pérdida del
 * mes. Con el dólar a 1.500 en la demo y a 1.690 afuera eran 66 millones por mes, y el
 * tablero mostraba meses en rojo con un negocio que gana todos los meses.
 *
 * Acercar las dos curvas a mano no alcanza: aunque arranquen y terminen igual, mes a mes
 * una sube cuando la otra baja, y sobre esa tenencia cada 50 pesos de diferencia son 17
 * millones. La única forma de que el ruido desaparezca es que sean LA MISMA curva.
 *
 * ── CÓMO ──────────────────────────────────────────────────────────────────
 * El dólar sale de la serie real del blue. Las demás monedas se derivan de él con la
 * proporción que tienen hoy: no hay serie histórica de euros, reales ni USDT —el sync las
 * guarda recién desde el 19/11/2026— y una curva propia inventada para cada una traería
 * de vuelta el mismo problema que esto resuelve.
 *
 * Si la base no tiene cotizaciones, o el script corre sin credenciales (la vista previa),
 * se usa el respaldo: la deriva de siempre. La demo se siembra igual y el llamador avisa.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

/** Día argentino de un `tomada_en`, que es como se agrupan las lecturas. */
const FORMATO_AR = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' })

/**
 * Cuánto vale cada moneda en relación al dólar, para derivar su curva de la de él.
 *
 * Salen de la banda de cotizaciones de un día de diciembre de 2026: euro 1.720, real 281,
 * USDT 1.740, libra 2.150, contra un dólar de 1.690. Son relaciones, no precios: cuando
 * el dólar real sube, todas suben con él.
 */
export const PROPORCION: Record<string, number> = {
  DOLARES: 1,
  EUROS: 1720 / 1690,
  REALES: 281 / 1690,
  USDT: 1740 / 1690,
  LIBRAS: 2150 / 1690,
}

export type SerieReal = {
  /** Día (AAAA-MM-DD) → cotización del dólar ese día. */
  porDia: Map<string, number>
  /** Los días que tiene, ordenados: para buscar el anterior más cercano. */
  dias: string[]
}

/**
 * La serie diaria del blue que haya en la base, de la más vieja a la más nueva.
 *
 * Toma la VENTA, que es la vara con la que valúa `cierreDeMercado` (ver
 * src/lib/cotizaciones/cierre.ts), y promedia las fuentes del día. Si una fuente publicó
 * varias veces, vale la última: el cierre es con lo que terminó la jornada.
 */
export async function leerSerieReal(supabase: SupabaseClient<any, any, any>): Promise<SerieReal | null> {
  const porFuenteYDia = new Map<string, { ts: string; valor: number }>()
  const PAGE = 1000
  for (let desde = 0; ; desde += PAGE) {
    const { data, error } = await supabase
      .from('cotizaciones_mercado')
      .select('fuente,clave,compra,venta,tomada_en')
      .eq('clave', 'blue')
      .order('tomada_en', { ascending: true })
      .range(desde, desde + PAGE - 1)
    if (error) return null
    const filas = (data ?? []) as any[]
    for (const f of filas) {
      const v = Number(f.venta) > 0 ? Number(f.venta)
        : Number(f.compra) > 0 ? Number(f.compra) : 0
      if (!v) continue
      const d = new Date(f.tomada_en)
      if (isNaN(d.getTime())) continue
      const dia = FORMATO_AR.format(d)
      const llave = `${f.fuente}|${dia}`
      const previa = porFuenteYDia.get(llave)
      if (!previa || f.tomada_en > previa.ts) porFuenteYDia.set(llave, { ts: f.tomada_en, valor: v })
    }
    if (filas.length < PAGE) break
  }
  if (!porFuenteYDia.size) return null

  // Promedio de las fuentes de cada día.
  const suma = new Map<string, { total: number; n: number }>()
  porFuenteYDia.forEach(({ valor }, llave) => {
    const dia = llave.slice(llave.indexOf('|') + 1)
    const a = suma.get(dia) ?? { total: 0, n: 0 }
    a.total += valor; a.n += 1
    suma.set(dia, a)
  })
  const porDia = new Map<string, number>()
  suma.forEach(({ total, n }, dia) => porDia.set(dia, Math.round((total / n) * 100) / 100))
  const dias: string[] = []
  porDia.forEach((_, dia) => dias.push(dia))
  return { porDia, dias: dias.sort() }
}

/**
 * La función de cotización que usa el generador.
 *
 * Para un día con cotización real, ese valor. Para un día sin ella —un feriado, o una
 * fecha anterior a donde arranca la serie— el último día con datos hacia atrás; si
 * tampoco hay, el respaldo.
 *
 * `respaldo` es la deriva de siempre, y recibe el índice del día en la corrida.
 */
export function hacerCotizador(
  serie: SerieReal | null,
  respaldo: (moneda: string, indice: number) => number,
): (moneda: string, fecha: string, indice: number) => number {
  // Un día sin dato se resuelve una sola vez: la demo pregunta por cada operación.
  const resueltos = new Map<string, number>()

  const delDia = (fecha: string): number | null => {
    if (!serie) return null
    const directo = serie.porDia.get(fecha)
    if (directo) return directo
    const guardado = resueltos.get(fecha)
    if (guardado !== undefined) return guardado || null
    // El último día con datos que no pase de `fecha`.
    let i = serie.dias.length - 1
    while (i >= 0 && serie.dias[i] > fecha) i--
    const v = i >= 0 ? serie.porDia.get(serie.dias[i]) ?? 0 : 0
    resueltos.set(fecha, v)
    return v || null
  }

  return (moneda, fecha, indice) => {
    const usd = delDia(fecha)
    if (usd === null) return respaldo(moneda, indice)
    const p = PROPORCION[moneda]
    if (!p) return respaldo(moneda, indice)
    return Math.round(usd * p)
  }
}

/** Qué decir en la vista previa sobre de dónde salen las cotizaciones. */
export function describirSerie(serie: SerieReal | null): string {
  if (!serie) return 'inventadas (la base no tiene cotizaciones, o no hay credenciales)'
  const { dias } = serie
  return `reales del blue · ${dias.length} días, del ${dias[0]} al ${dias[dias.length - 1]}`
}
