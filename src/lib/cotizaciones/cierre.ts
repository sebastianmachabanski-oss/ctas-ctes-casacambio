/**
 * La cotización de CIERRE de un período, sacada de las fuentes de mercado.
 *
 * Para qué: la pantalla de Ganancias puede valuar el stock que quedó sin vender "a
 * cotización de cierre", y hasta ahora ese número se tipeaba a mano sobre un valor por
 * defecto inventado (1.500). Con `cotizaciones_mercado` —que guarda lecturas cada quince
 * minutos desde el 19/11/2026— el valor se puede calcular de verdad.
 *
 * ── LAS CUATRO DECISIONES (11/12/2026, con el cliente) ─────────────────────
 * 1. EL BLUE, no el oficial ni el mayorista: es a lo que opera la casa.
 * 2. EL COMPRADOR, no el vendedor: es a lo que la casa podría realizar su stock. Valuar
 *    al vendedor sería contar una ganancia que todavía no hizo, y el criterio prudente es
 *    justamente el que pide el contador.
 * 3. PROMEDIO DE LAS FUENTES que publicaron ese día, no una elegida. Si se separan más de
 *    lo tolerable se avisa, en vez de elegir callado.
 * 4. EL ÚLTIMO DÍA DEL PERÍODO, no el de ayer. Si en diciembre se mira noviembre, el
 *    cierre es el del 30/11. Tomar "ayer" haría que el resultado de noviembre cambiara
 *    todos los días.
 *
 * ── LO QUE NO TIENE COTIZACIÓN ─────────────────────────────────────────────
 * Las LIBRAS no las publica ninguna de las tres fuentes: ahí el valor se sigue tipeando.
 * Y los CHEQUES no se valúan a mercado sino a valor nominal, que es la decisión del
 * 11/8/2026 y no tiene nada que ver con esto.
 */
import type { Fuente, Clave } from './tipos'

/** Una fila de `cotizaciones_mercado`, con lo que hace falta para este cálculo. */
export type FilaCierre = {
  fuente: string
  clave: string
  compra: number | null
  venta: number | null
  /** Cuándo la leímos nosotros, en ISO con zona. */
  tomada_en: string
}

export type Cierre = {
  /** El valor a usar: promedio del comprador de las fuentes que lo publicaron. */
  valor: number
  /**
   * El día al que corresponde el valor. Puede ser ANTERIOR al pedido: un sábado no hay
   * cotización, y el cierre del período es entonces el del viernes. Se devuelve para
   * poder decirlo en pantalla en vez de hacer pasar un dato por otro.
   */
  fecha: string
  /** De qué fuentes salió, ordenadas. */
  fuentes: string[]
  /** Cuánto se separan entre sí, como fracción del promedio. Con una sola fuente, 0. */
  dispersion: number
  /** Lo que conviene saber antes de usarlo, o `null` si no hay nada que decir. */
  aviso: string | null
}

/**
 * Qué cotización de mercado le corresponde a cada par de la pantalla de Ganancias.
 *
 * `null` es "no hay fuente para esto", y es una respuesta legítima: las libras no las
 * publica nadie y los cheques no se valúan a mercado.
 */
export const CLAVE_DE_PAR: Record<string, Clave | null> = {
  usd: 'blue',
  eur: 'eur',
  brl: 'brl',
  usdt: 'usdt',
  gbp: null,
  chq: null,
}

/**
 * Hasta cuántos días hacia atrás se busca cuando el día pedido no tiene cotización.
 *
 * Cubre un fin de semana largo sin llegar a pasar por cierre un valor de la semana
 * anterior. Más allá de esto, es preferible no devolver nada: un dato viejo presentado
 * como cierre es peor que un campo vacío, porque nadie lo revisa.
 */
export const DIAS_HACIA_ATRAS = 5

/** Por encima de esto las fuentes no están diciendo lo mismo y hay que mirarlo. */
export const DISPERSION_TOLERABLE = 0.015

/**
 * El día argentino de una lectura. El servidor corre en UTC: de noche ya sería mañana.
 *
 * ── POR QUÉ EL FORMATEADOR ES UNO SOLO Y HAY MEMORIA (11/12/2026) ──────────
 * Construir un `Intl.DateTimeFormat` cuesta unos 60 microsegundos. Parece nada hasta que
 * se llama un millón de veces: el tablero mira trece meses por seis monedas sobre todas
 * las lecturas de cotizaciones, y creando uno por llamada tardaba VEINTICINCO SEGUNDOS.
 * En producción eso es un error de servidor, que durante la navegación el navegador
 * muestra como una excepción sin explicación.
 *
 * El formateador se crea una vez, y además se recuerda el día de cada marca de tiempo:
 * las lecturas de un mismo día comparten muchas, así que la memoria se paga sola.
 */
const FORMATO_AR = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Argentina/Buenos_Aires',
})
const diasVistos = new Map<string, string>()

export function diaArgentino(iso: string): string {
  const guardado = diasVistos.get(iso)
  if (guardado !== undefined) return guardado
  const d = new Date(iso)
  const dia = isNaN(d.getTime()) ? '' : FORMATO_AR.format(d)
  // Un tope por las dudas: esto vive en el proceso del servidor, que atiende muchas
  // pantallas, y una memoria que solo crece termina siendo una pérdida.
  if (diasVistos.size > 50_000) diasVistos.clear()
  diasVistos.set(iso, dia)
  return dia
}

const redondo = (v: number) => Math.round(v * 100) / 100

/**
 * El cierre de `par` al día `hasta`, o `null` si no hay de dónde sacarlo.
 *
 * `filas` son lecturas de `cotizaciones_mercado` sin filtrar: esta función elige la clave,
 * el día y la última lectura de cada fuente. Se le pasa todo y decide ella, para que el
 * criterio viva en un solo lugar y se pueda validar sin base ni navegador.
 */
export function cierreDeMercado(
  filas: readonly FilaCierre[],
  par: string,
  hasta: string,
): Cierre | null {
  const clave = CLAVE_DE_PAR[par]
  if (!clave) return null

  // UNA SOLA VARA, SIEMPRE LA MISMA: LA VENTA (11/12/2026).
  //
  // La valuación mide `tenencia × (cierre − apertura)`. Si un extremo sale del precio de
  // venta y el otro del de compra, esa resta no mide el movimiento del mercado: mide el
  // spread entre las dos puntas, y aparece una pérdida que nunca ocurrió. Pasó en
  // diciembre de 2026 y arrastró el resultado del mes a treinta millones negativos.
  //
  // Antes se prefería la compra, por prudencia: es a lo que la casa podría realizar el
  // stock. Pero la serie histórica publica un valor único declarado como venta, así que
  // la compra no existe antes de noviembre de 2026 y el empalme caía dentro de un mes.
  //
  // La venta, en cambio, la publican todas las fuentes y toda la historia. Una sola
  // regla, sin escalones y explicable en una frase: la última cotización publicada del
  // blue, promediando las fuentes de ese día. La compra queda solo de respaldo, para el
  // día improbable en que una fuente publique compra y no venta.
  //
  // El día de cada lectura se calcula UNA vez y viaja con ella: antes se resolvía tres
  // veces por fila —al filtrar, al juntar los días y al elegir la última de cada
  // fuente—, y sobre decenas de miles de lecturas eso se nota.
  const utiles: { f: FilaCierre; dia: string; valor: number }[] = []
  for (const f of filas) {
    if (f.clave !== clave) continue
    const dia = diaArgentino(f.tomada_en)
    if (dia === '' || dia > hasta) continue
    const v = usable(f.venta) ?? usable(f.compra)
    if (v === null) continue
    utiles.push({ f, dia, valor: v })
  }
  if (!utiles.length) return null

  // El día del cierre: el más reciente con datos, sin pasarse de la ventana.
  const dias = Array.from(new Set(utiles.map(u => u.dia))).sort()
  const dia = dias[dias.length - 1]
  const limite = new Date(`${hasta}T12:00:00Z`)
  limite.setUTCDate(limite.getUTCDate() - DIAS_HACIA_ATRAS)
  if (dia < limite.toISOString().slice(0, 10)) return null

  // La ÚLTIMA lectura de cada fuente ese día: el cierre es el valor con el que terminó la
  // jornada, no el promedio de todas las lecturas intradiarias.
  const ultimaPorFuente = new Map<string, { f: FilaCierre; valor: number }>()
  for (const u of utiles) {
    if (u.dia !== dia) continue
    const previa = ultimaPorFuente.get(u.f.fuente)
    if (!previa || u.f.tomada_en > previa.f.tomada_en) ultimaPorFuente.set(u.f.fuente, u)
  }

  const valores = Array.from(ultimaPorFuente.values()).map(u => u.valor)
  if (!valores.length) return null
  const fuentes = Array.from(ultimaPorFuente.keys()).sort()

  const valor = redondo(valores.reduce((a, v) => a + v, 0) / valores.length)
  const max = Math.max(...valores), min = Math.min(...valores)
  const dispersion = valor > 0 ? (max - min) / valor : 0

  const avisos: string[] = []
  if (dia < hasta) {
    avisos.push(`No hay cotización del ${fechaCorta(hasta)}; se usa la del ${fechaCorta(dia)}.`)
  }
  if (dispersion > DISPERSION_TOLERABLE) {
    avisos.push(
      `Las fuentes se separan ${(dispersion * 100).toFixed(1)} %`
      + ` (de ${Math.round(min).toLocaleString('es-AR')} a ${Math.round(max).toLocaleString('es-AR')}).`)
  }
  if (fuentes.length === 1) {
    avisos.push(`Una sola fuente ese día: ${fuentes[0]}.`)
  }
  return { valor, fecha: dia, fuentes, dispersion, aviso: avisos.join(' ') || null }
}

/** El número si sirve como cotización, o `null`. */
function usable(v: number | null | undefined): number | null {
  return typeof v === 'number' && isFinite(v) && v > 0 ? v : null
}

/** "2026-11-30" → "30/11". Para los avisos, que se leen de corrido. */
function fechaCorta(iso: string): string {
  const [, m, d] = iso.split('-')
  return d && m ? `${d}/${m}` : iso
}

/**
 * De dónde salió el valor, en una línea para mostrar debajo del campo.
 *
 * Se dice SIEMPRE, incluso cuando no hay nada raro: un número que aparece solo en un campo
 * editable y no explica de dónde viene es un número en el que nadie confía.
 */
export function textoDeCierre(c: Cierre): string {
  const cuales = c.fuentes.length === 1
    ? c.fuentes[0]
    : `promedio de ${c.fuentes.join(', ')}`
  return `Blue al ${fechaCorta(c.fecha)} · ${cuales}`
}

export type { Fuente }
