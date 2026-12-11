/**
 * Valida el cálculo de Ganancias contra la TENENCIA, no contra el desbalance del período.
 *
 *   npx tsx scripts/validar-posicion-acumulada.mts
 *
 * LA PROPIEDAD QUE SE PERSIGUE ES LA ADITIVIDAD: la suma de los meses tiene que dar el
 * año. El cálculo viejo no la cumplía, y esa es toda la historia — medido sobre la base
 * real del cliente, los desbalances mensuales sumaban 36,5 veces el anual, porque se
 * compensaban entre sí. Un resultado que cambia según con qué lupa se lo mire no es un
 * resultado.
 *
 * El resto de las comprobaciones son los casos donde la fórmula tiene que dar un número
 * que se puede verificar a mano.
 */
import { calcPar, PARES, type DiaAgg, type Cfg } from '../src/lib/ganancias-composicion'

let ok = 0, fail = 0
function assert(cond: boolean, msg: string, detalle?: string) {
  if (cond) { ok++; console.log(`   ✅ ${msg}`) }
  else { fail++; console.error(`   ❌ ${msg}${detalle ? ` — ${detalle}` : ''}`) }
}
const casi = (a: number, b: number, tol = 0.01) => Math.abs(a - b) < tol

const parVacio = () => ({ vC: 0, aC: 0, vV: 0, aV: 0, vCcc: 0, aCcc: 0, vVcc: 0, aVcc: 0 })
const ttVacio = () => ({ usd: 0, eur: 0, brl: 0, usdt: 0, gbp: 0, chq: 0, pesos: 0 })

/** Un día con compras y ventas de dólares. Cantidades y pesos, como los guarda el motor. */
function dia(f: string, qC: number, pC: number, qV: number, pV: number): DiaAgg {
  const d: any = { f, g: 0, gcc: 0, tt: ttVacio() }
  for (const p of PARES) d[p] = parVacio()
  d.usd = { ...parVacio(), vC: qC, aC: qC * pC, vV: qV, aV: qV * pV }
  return d as DiaAgg
}

const base = (extra: Partial<Cfg> = {}): Cfg => ({
  ops: new Set(['COMPRA', 'VENTA']), par: 'usd', cc: true,
  resid: 'mtm', margen: 0.05, cierre: 1000, gastos: false, transferencias: false,
  ...extra,
})

console.log('\n── La fórmula, término por término ────────────────────────')
{
  // Tenía 100 a 1.000. Compró 50 a 1.010 y vendió 30 a 1.040. Cierra a 1.100.
  //   tenencia:  100 × (1100 − 1000) = 10.000
  //   compras:    50 × (1100 − 1010) =  4.500
  //   ventas:     30 × (1040 − 1100) = −1.800
  //                                   ────────
  //                                     12.700
  const d = [dia('2026-11-10', 50, 1010, 30, 1040)]
  const r = calcPar(d, base({ cierre: 1100, pos0: 100, cot0: 1000 }), null)
  assert(r.conTenencia, 'el cálculo usó la tenencia')
  assert(casi(r.gResid, 10_000), 'la tenencia aporta 10.000', String(r.gResid))
  assert(casi(r.porCalce, 2_700), 'las operaciones aportan 2.700', String(r.porCalce))
  assert(casi(r.neto, 12_700), 'el neto es 12.700', String(r.neto))
}

console.log('\n── Sin tenencia previa, es el spread de siempre ───────────')
{
  // Compró 100 a 1.000 y vendió 100 a 1.100: comprado y vendido lo mismo. La fórmula
  // tiene que dar exactamente el spread, sin importar dónde cierre el precio.
  const d = [dia('2026-11-10', 100, 1000, 100, 1100)]
  for (const cierre of [900, 1000, 1050, 1100, 1300]) {
    const r = calcPar(d, base({ cierre, pos0: 0, cot0: 1000 }), null)
    assert(casi(r.neto, 10_000),
      `con cierre ${cierre}, el neto sigue siendo el spread de 10.000`, String(r.neto))
  }
}

console.log('\n── Sin operar, la tenencia igual cambia de valor ──────────')
{
  // No se compró ni se vendió nada, pero el dólar subió 50 pesos sobre 200 que había.
  const d = [dia('2026-11-10', 0, 0, 0, 0)]
  const r = calcPar(d, base({ cierre: 1050, pos0: 200, cot0: 1000 }), null)
  assert(casi(r.neto, 10_000), 'un mes sin operaciones puede tener resultado', String(r.neto))
  assert(casi(r.porCalce, 0), 'y no viene de las operaciones')
}

console.log('\n── ADITIVIDAD: la suma de los meses da el año ─────────────')
{
  // Tres meses con precios que suben y bajan, y con desbalances de signo alternado —el
  // caso que rompía el cálculo viejo—.
  const meses = [
    { dias: [dia('2026-09-10', 100, 1000, 40, 1020)], c0: 980,  c1: 1010 },
    { dias: [dia('2026-10-10', 20, 1015, 90, 1040)],  c0: 1010, c1: 1005 },
    { dias: [dia('2026-11-10', 70, 1000, 30, 1030)],  c0: 1005, c1: 1080 },
  ]
  // La tenencia va encadenada: la de cada mes es la del anterior más lo que entró.
  let pos = 150
  let suma = 0
  const posiciones: number[] = []
  for (const m of meses) {
    posiciones.push(pos)
    const r = calcPar(m.dias, base({ cierre: m.c1, pos0: pos, cot0: m.c0 }), null)
    suma += r.neto
    pos += m.dias[0].usd.vC - m.dias[0].usd.vV
  }

  // El mismo tramo mirado de una sola vez: los tres meses juntos, de la apertura de
  // septiembre al cierre de noviembre.
  const todos = meses.flatMap(m => m.dias)
  const entero = calcPar(todos, base({ cierre: 1080, pos0: 150, cot0: 980 }), null)

  assert(casi(suma, entero.neto, 0.5),
    'los tres meses sumados dan lo mismo que el trimestre entero',
    `${Math.round(suma)} vs ${Math.round(entero.neto)}`)

  // Y la demostración de que el cálculo viejo NO lo cumplía, con los mismos datos.
  let sumaVieja = 0
  for (const m of meses) {
    sumaVieja += calcPar(m.dias, base({ cierre: m.c1 }), null).neto
  }
  const enteroViejo = calcPar(todos, base({ cierre: 1080 }), null).neto
  assert(!casi(sumaVieja, enteroViejo, 1),
    'el cálculo sin tenencia, en cambio, no es aditivo (por eso se cambió)',
    `${Math.round(sumaVieja)} vs ${Math.round(enteroViejo)}`)
}

console.log('\n── "Al costo" no reconoce nada de la tenencia ─────────────')
{
  const d = [dia('2026-11-10', 100, 1000, 40, 1050)]
  const r = calcPar(d, base({ resid: 'costo', cierre: 1200, pos0: 500, cot0: 1000 }), null)
  assert(casi(r.gResid, 0), 'la tenencia no aporta nada')
  assert(casi(r.neto, 40 * 50), 'solo el spread de lo que se compró Y se vendió', String(r.neto))
}

console.log('\n── "Margen fijo" se aplica a lo que ENTRÓ, con signo ──────')
{
  // Entraron 60 netos (compró 100, vendió 40): 60 × 0,05 = 3.
  const entra = calcPar([dia('2026-11-10', 100, 1000, 40, 1050)],
    base({ resid: 'fijo', margen: 0.05 }), null)
  assert(casi(entra.gResid, 3), 'comprando más de lo que se vende, suma', String(entra.gResid))

  // Salieron 60 netos: el margen no se reconoce de nuevo, se revierte.
  const sale = calcPar([dia('2026-11-10', 40, 1000, 100, 1050)],
    base({ resid: 'fijo', margen: 0.05 }), null)
  assert(casi(sale.gResid, -3),
    'vendiendo más de lo que se compra, resta: la tenencia bajó', String(sale.gResid))
}

console.log('\n── Sin tenencia a mano, el comportamiento viejo ───────────')
{
  // Una pantalla que todavía no pasa la tenencia tiene que seguir dando lo de siempre,
  // no cero ni un error.
  const d = [dia('2026-11-10', 100, 1000, 40, 1050)]
  const r = calcPar(d, base({ cierre: 1100 }), null)
  assert(!r.conTenencia, 'se nota que no se usó la tenencia')
  assert(casi(r.gResid, 60 * (1100 - 1000)), 'valúa el desbalance, como antes', String(r.gResid))
  assert(casi(r.porCalce, 40 * 50), 'y el calce se calcula como antes')
}

console.log(`\n${ok} OK, ${fail} fallidas\n`)
process.exit(fail ? 1 : 0)
