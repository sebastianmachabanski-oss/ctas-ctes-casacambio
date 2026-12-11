/**
 * Valida la apertura de cada mes que usa el tablero.
 *
 *   npx tsx scripts/validar-posicion-mensual.mts
 *
 * El tablero valúa trece meses y cada uno abre con la tenencia que dejó el anterior. Esa
 * cadena se arma acumulando los movimientos sobre una posición inicial, y si se corre un
 * mes el número sigue pareciendo razonable: nadie lo nota en pantalla.
 *
 * La primera versión pedía la posición de cada mes por separado, con una consulta que
 * suma la tabla entera: trece recorridas completas tiraban abajo la pantalla en
 * producción (11/12/2026). Esto prueba el reemplazo.
 */
import { aperturasPorMes, type Tenencia } from '../src/lib/ganancias-datos'
import { PARES, type ParKey } from '../src/lib/ganancias-composicion'

let ok = 0, fail = 0
function assert(cond: boolean, msg: string, detalle?: string) {
  if (cond) { ok++; console.log(`   ✅ ${msg}`) }
  else { fail++; console.error(`   ❌ ${msg}${detalle ? ` — ${detalle}` : ''}`) }
}
const casi = (a: number, b: number) => Math.abs(a - b) < 0.005

/** Una posición con el mismo valor en todas las monedas, para armar casos. */
function pos(dolares: number, ccDolares = 0): Record<ParKey, Tenencia> {
  const out = {} as Record<ParKey, Tenencia>
  for (const par of PARES) out[par] = { caja: 0, cc: 0 }
  out.usd = { caja: dolares, cc: ccDolares }
  return out
}
const mov = (fecha: string, dolares: number, cc = 0) =>
  ({ fecha, dolares, cc_dolares: cc })

console.log('\n── La cadena de meses ─────────────────────────────────────')
{
  // Se abre con 100. En enero entran 50, en febrero salen 30, en marzo nada.
  const r = aperturasPorMes(pos(100), [
    mov('2026-01-10', 50),
    mov('2026-02-15', -30),
  ], '2026-01-01', '2026-03-31')

  assert(casi(r['2026-01'].usd.caja, 100), 'enero abre con lo de antes de la ventana')
  assert(casi(r['2026-02'].usd.caja, 150), 'febrero abre con enero más lo que entró')
  assert(casi(r['2026-03'].usd.caja, 120), 'marzo, con lo de febrero menos lo que salió')
  assert(Object.keys(r).length === 3, 'hay una apertura por mes de la ventana')
}

console.log('\n── Un mes sin movimientos no corta la cadena ──────────────')
{
  const r = aperturasPorMes(pos(100), [mov('2026-03-10', 40)], '2026-01-01', '2026-04-30')
  assert(casi(r['2026-02'].usd.caja, 100), 'febrero, vacío, hereda')
  assert(casi(r['2026-03'].usd.caja, 100), 'marzo abre igual')
  assert(casi(r['2026-04'].usd.caja, 140), 'y abril recoge lo de marzo')
}

console.log('\n── La pata de cuenta corriente va aparte ──────────────────')
{
  const r = aperturasPorMes(pos(100, 500), [mov('2026-01-10', 20, 70)], '2026-01-01', '2026-02-28')
  assert(casi(r['2026-02'].usd.caja, 120), 'la caja acumula lo suyo')
  assert(casi(r['2026-02'].usd.cc, 570), 'y la cuenta corriente lo suyo, sin mezclarse')
}

console.log('\n── Cada moneda por su lado ────────────────────────────────')
{
  const base = pos(100)
  base.eur = { caja: 7, cc: 0 }
  const r = aperturasPorMes(base, [
    { fecha: '2026-01-10', dolares: 50, euros: 3 },
  ], '2026-01-01', '2026-02-28')
  assert(casi(r['2026-02'].usd.caja, 150), 'los dólares suman los suyos')
  assert(casi(r['2026-02'].eur.caja, 10), 'y los euros los suyos')
  assert(casi(r['2026-02'].brl.caja, 0), 'una moneda sin movimientos queda en cero')
}

console.log('\n── Trece meses, que es lo que mira el tablero ─────────────')
{
  // Un movimiento por mes, de uno, para que la apertura de cada mes sea su número.
  const filas = Array.from({ length: 13 }, (_, i) => {
    const m = String((i % 12) + 1).padStart(2, '0')
    const anio = 2026 + Math.floor(i / 12)
    return mov(`${anio}-${m}-15`, 1)
  })
  const r = aperturasPorMes(pos(0), filas, '2026-01-01', '2027-01-31')
  assert(Object.keys(r).length === 13, 'devuelve los trece meses', String(Object.keys(r).length))
  assert(casi(r['2026-01'].usd.caja, 0), 'el primero abre en cero')
  assert(casi(r['2026-12'].usd.caja, 11), 'el doceavo acumuló once')
  assert(casi(r['2027-01'].usd.caja, 12), 'y cruza el año sin perder la cuenta')
}

console.log('\n── Un mes que cruza diciembre ─────────────────────────────')
{
  const r = aperturasPorMes(pos(10), [mov('2026-12-20', 5)], '2026-11-01', '2027-02-28')
  assert(casi(r['2026-12'].usd.caja, 10), 'diciembre abre con lo de noviembre')
  assert(casi(r['2027-01'].usd.caja, 15), 'enero del año siguiente recoge lo de diciembre')
  assert(casi(r['2027-02'].usd.caja, 15), 'y febrero lo mantiene')
}

console.log('\n── Lo que no es un número no rompe la cuenta ──────────────')
{
  const r = aperturasPorMes(pos(100), [
    { fecha: '2026-01-10', dolares: null },
    { fecha: '2026-01-11', dolares: '25' },
  ] as any, '2026-01-01', '2026-02-28')
  assert(casi(r['2026-02'].usd.caja, 125), 'un nulo suma cero y un texto numérico se lee')
}

console.log(`\n${ok} OK, ${fail} fallidas\n`)
process.exit(fail ? 1 : 0)
