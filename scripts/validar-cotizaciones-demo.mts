/**
 * El cotizador de la demo: que use la serie real cuando la hay y el respaldo cuando no.
 *
 *   npx tsx scripts/validar-cotizaciones-demo.mts
 *
 * No toca ninguna base: arma series a mano y comprueba qué devuelve.
 *
 * POR QUÉ IMPORTA
 * Si las operaciones de la demo se generan con una curva y su stock se valúa con otra, la
 * diferencia entre las dos —por 350.000 dólares de stock— se muestra como resultado del
 * mes. Era eso lo que ponía meses en rojo en un negocio que gana todos los meses.
 */
import { hacerCotizador, describirSerie, PROPORCION, type SerieReal } from './cotizaciones-demo'

let ok = 0, fallidas = 0
function assert(cond: boolean, que: string, detalle = '') {
  if (cond) { ok++; console.log(`   ✅ ${que}`) }
  else { fallidas++; console.log(`   ❌ ${que}${detalle ? ` — ${detalle}` : ''}`) }
}

const serie = (pares: [string, number][]): SerieReal => ({
  porDia: new Map(pares),
  dias: pares.map(([d]) => d).sort(),
})

const RESPALDO = (_m: string, indice: number) => 1000 + indice

console.log('\n── Con serie real, manda la serie ─────────────────────────')
{
  const s = serie([['2026-12-10', 1680], ['2026-12-11', 1690], ['2026-12-15', 1700]])
  const c = hacerCotizador(s, RESPALDO)
  assert(c('DOLARES', '2026-12-11', 99) === 1690,
    'el dólar de un día con dato sale de la serie, no del respaldo',
    String(c('DOLARES', '2026-12-11', 99)))
  assert(c('EUROS', '2026-12-11', 99) === Math.round(1690 * PROPORCION.EUROS),
    'las demás monedas se derivan del dólar de ese día')
  assert(c('REALES', '2026-12-11', 99) < c('DOLARES', '2026-12-11', 99),
    'el real vale menos que el dólar, como en la realidad')
}

console.log('\n── Un día sin dato toma el anterior ───────────────────────')
{
  const s = serie([['2026-12-10', 1680], ['2026-12-11', 1690], ['2026-12-15', 1700]])
  const c = hacerCotizador(s, RESPALDO)
  // El 12 y el 13 son fin de semana: ninguna fuente publica.
  assert(c('DOLARES', '2026-12-13', 99) === 1690,
    'un sábado toma el viernes y no inventa un valor')
  assert(c('DOLARES', '2026-12-15', 99) === 1700, 'y el lunes vuelve a tener el suyo')
}

console.log('\n── Antes de donde arranca la serie, el respaldo ───────────')
{
  const s = serie([['2026-12-10', 1680]])
  const c = hacerCotizador(s, RESPALDO)
  assert(c('DOLARES', '2025-03-01', 7) === RESPALDO('DOLARES', 7),
    'una fecha anterior a la serie cae al respaldo en vez de usar un valor del futuro')
  assert(c('DOLARES', '2026-12-10', 7) === 1680, 'y la que sí tiene dato lo usa')
}

console.log('\n── Sin serie, todo al respaldo ────────────────────────────')
{
  const c = hacerCotizador(null, RESPALDO)
  assert(c('DOLARES', '2026-12-11', 3) === RESPALDO('DOLARES', 3),
    'sin cotizaciones en la base la demo igual se puede sembrar')
  assert(describirSerie(null).includes('inventadas'),
    'y el informe avisa que son inventadas')
}

console.log('\n── Las dos curvas son LA MISMA ────────────────────────────')
{
  // El punto de todo esto: el valor con el que se opera un día tiene que ser el mismo
  // con el que después se valúa el stock de ese día.
  const dias: [string, number][] = [
    ['2026-11-28', 1650], ['2026-11-30', 1685], ['2026-12-11', 1690],
  ]
  const c = hacerCotizador(serie(dias), RESPALDO)
  const desvios = dias.map(([d, v]) => Math.abs(c('DOLARES', d, 0) - v))
  assert(Math.max(...desvios) === 0,
    'el dólar con el que opera la demo es, exactamente, el del cierre de mercado de ese día',
    `desvío máximo ${Math.max(...desvios)}`)
}

console.log(`\n${ok} OK, ${fallidas} fallidas\n`)
if (fallidas) process.exit(1)
