/**
 * Valida el criterio de valuación de la casa.
 *
 *   npx tsx scripts/validar-criterio-valuacion.mts
 *
 * Dos cosas, y la segunda es la razón de ser de este archivo:
 *
 *   1. Que lo guardado se lea bien, y que lo guardado MAL no rompa nada.
 *   2. QUE LAS TRES PANTALLAS MUESTREN LO MISMO. Ganancias, composición y tablero
 *      calculan por caminos distintos —`calcPar` una, `componer` las otras dos—, y antes
 *      del 11/12/2026 se podía elegir un criterio en la primera y ver otro en las demás.
 *      Acá se comprueba que, con el mismo criterio y los mismos días, den el mismo número.
 */
import {
  leerCriterio, supuestosDe, esElPorDefecto, describirCriterio, paraGuardar,
  CRITERIO_POR_DEFECTO,
} from '../src/lib/ganancias-criterio'
import {
  calcPar, componer, cotizacionPar, PARES, SUPUESTOS_PAR,
  type DiaAgg, type ParKey,
} from '../src/lib/ganancias-composicion'
import { serieMensual } from '../src/lib/ganancias-series'

let ok = 0, fail = 0
function assert(cond: boolean, msg: string, detalle?: string) {
  if (cond) { ok++; console.log(`   ✅ ${msg}`) }
  else { fail++; console.error(`   ❌ ${msg}${detalle ? ` — ${detalle}` : ''}`) }
}
const casi = (a: number, b: number, tol = 0.005) => Math.abs(a - b) < tol

/** Un par sin movimiento, para armar días a mano. */
const vacio = () => ({ vC: 0, aC: 0, vV: 0, aV: 0, vCcc: 0, aCcc: 0, vVcc: 0, aVcc: 0 })
const ttVacio = () => ({ usd: 0, eur: 0, brl: 0, usdt: 0, gbp: 0, chq: 0, pesos: 0 })

/** Un día con una compra y una venta de dólares. */
function dia(f: string, vC: number, aC: number, vV: number, aV: number): DiaAgg {
  const d: any = { f, g: 0, gcc: 0, tt: ttVacio() }
  for (const p of PARES) d[p] = vacio()
  d.usd = { ...vacio(), vC, aC, vV, aV }
  return d as DiaAgg
}

console.log('\n── Lo guardado se lee ─────────────────────────────────────')
{
  const c = leerCriterio({ usd: { resid: 'mtm', margen: 0.1 }, eur: { resid: 'costo', margen: 0 } })
  assert(c.usd.resid === 'mtm', 'el criterio de dólares sale de lo guardado')
  assert(c.eur.resid === 'costo', 'el de euros también')
  assert(c.brl.resid === 'fijo', 'lo que no está guardado cae al estándar')
  assert(casi(c.brl.margen, 0.05), 'con su margen estándar')
}

console.log('\n── Lo guardado MAL no rompe nada ──────────────────────────')
{
  assert(leerCriterio(null).usd.resid === 'fijo', 'sin nada guardado, el estándar')
  assert(leerCriterio('cualquier cosa').usd.resid === 'fijo', 'un texto en vez de un objeto')
  assert(leerCriterio({ usd: 5 }).usd.resid === 'fijo', 'un número donde iba un objeto')
  assert(leerCriterio({ usd: { resid: 'inventado' } }).usd.resid === 'fijo',
    'un criterio que no existe cae al estándar en vez de propagarse')
  assert(casi(leerCriterio({ usd: { resid: 'fijo', margen: 'ocho' } }).usd.margen, 0.05),
    'un margen ilegible cae al estándar, no a NaN')
  assert(casi(leerCriterio({ usd: { resid: 'fijo', margen: -3 } }).usd.margen, 0.05),
    'un margen negativo tampoco se acepta')
}

console.log('\n── Los cheques no heredan nunca ───────────────────────────')
{
  // Con cierre 1.500, un millón en cartera mostraría 1.499 millones de ganancia
  // inexistente. Por eso la regla se aplica venga de donde venga lo guardado.
  const c = leerCriterio({ chq: { resid: 'fijo', margen: 99 } })
  assert(c.chq.resid === 'mtm', 'los cheques siguen a valor nominal aunque se guarde otra cosa')
  assert(casi(c.chq.margen, SUPUESTOS_PAR.chq.margen), 'y con su margen, no el guardado')
  const s = supuestosDe(c, { chq: { valor: 1500 } } as any)
  assert(casi(s.chq.cierre, 1), 'su cierre es 1 peso por peso, aunque se le pase una cotización')
  assert(!('chq' in paraGuardar(c)), 'y no se guardan, para que nadie los edite creyendo que sirve')
}

console.log('\n── El cierre de mercado entra donde corresponde ───────────')
{
  const c = leerCriterio({ usd: { resid: 'mtm', margen: 0.05 } })
  const s = supuestosDe(c, { usd: { valor: 1750 } })
  assert(casi(s.usd.cierre, 1750), 'el valor de mercado llega al supuesto')
  const sinDato = supuestosDe(c, { usd: null })
  assert(casi(sinDato.usd.cierre, SUPUESTOS_PAR.usd.cierre),
    'sin cotización cae al supuesto de siempre en vez de a cero')
  assert(casi(supuestosDe(c).gbp.cierre, SUPUESTOS_PAR.gbp.cierre),
    'las libras, que nadie publica, usan el de siempre')
}

console.log('\n── El estándar se reconoce ────────────────────────────────')
{
  assert(esElPorDefecto(CRITERIO_POR_DEFECTO), 'el criterio por defecto es el estándar')
  assert(esElPorDefecto(leerCriterio(null)), 'y leer vacío da el estándar')
  assert(!esElPorDefecto(leerCriterio({ usd: { resid: 'mtm', margen: 0.05 } })),
    'cambiar una moneda ya no es el estándar')
  assert(describirCriterio(CRITERIO_POR_DEFECTO, 'usd').includes('0.050'),
    'la descripción dice el margen', describirCriterio(CRITERIO_POR_DEFECTO, 'usd'))
  assert(describirCriterio(CRITERIO_POR_DEFECTO, 'chq') === 'A valor nominal',
    'la de cheques habla de nominal, no de cotización')
}

console.log('\n── LAS TRES PANTALLAS DAN LO MISMO ────────────────────────')
{
  // Un mes con desbalance: se compran 10.000 a 1.000 y se venden 8.000 a 1.100. Quedan
  // 2.000 en stock, que es justo lo que el criterio valúa.
  const dias = [dia('2026-11-10', 10_000, 10_000_000, 8_000, 8_800_000)]
  const cierres = { usd: { valor: 1200 } }

  for (const resid of ['fijo', 'costo', 'mtm'] as const) {
    const criterio = leerCriterio({ usd: { resid, margen: 0.05 } })
    const sup = supuestosDe(criterio, cierres)

    // 1. Ganancias: calcPar con el criterio puesto.
    const g = calcPar(dias, {
      ops: new Set(['COMPRA', 'VENTA']), par: 'usd', cc: true,
      resid: sup.usd.resid, margen: sup.usd.margen, cierre: sup.usd.cierre,
      gastos: false, transferencias: false,
    }, cotizacionPar(dias, 'usd'))

    // 2. Composición: componer, que es otro camino.
    const comp = componer(dias, {
      cc: true, gastos: false, transferencias: false, supuestos: sup, pares: ['usd'],
    })
    const aporteUsd = comp.monedas.find(m => m.par === 'usd')!

    // 3. Tablero: la serie mensual, que llama a componer por mes.
    const serie = serieMensual(dias, '2026-11-01', {
      cc: true, gastos: false, transferencias: false, supuestos: sup, pares: ['usd'],
    }, 1)
    const delMes = serie[serie.length - 1]

    assert(casi(g.gResid, aporteUsd.valuacionStock),
      `con "${resid}", Ganancias y composición valúan igual el stock`,
      `${g.gResid} vs ${aporteUsd.valuacionStock}`)
    assert(casi(aporteUsd.aporta, delMes.c.monedas.find(m => m.par === 'usd')!.aporta),
      `con "${resid}", composición y tablero dan el mismo aporte`,
      `${aporteUsd.aporta} vs ${delMes.c.monedas.find(m => m.par === 'usd')?.aporta}`)
  }
}

console.log('\n── Y sin criterio, las tres siguen dando lo de antes ──────')
{
  // La garantía de que desplegar esto no mueve ningún número en una instalación que no
  // configuró nada.
  const dias = [dia('2026-11-10', 10_000, 10_000_000, 8_000, 8_800_000)]
  const sup = supuestosDe(leerCriterio(null))
  for (const par of PARES) {
    assert(sup[par].resid === SUPUESTOS_PAR[par].resid
      && casi(sup[par].margen, SUPUESTOS_PAR[par].margen)
      && casi(sup[par].cierre, SUPUESTOS_PAR[par].cierre),
      `${par}: sin configurar, el supuesto es idéntico al de antes`)
  }
  const conCriterio = componer(dias, { cc: true, gastos: false, transferencias: false, supuestos: sup, pares: ['usd'] })
  const sinNada = componer(dias, { cc: true, gastos: false, transferencias: false, pares: ['usd'] })
  assert(casi(conCriterio.neto, sinNada.neto), 'y el resultado compuesto es el mismo')
}

console.log(`\n${ok} OK, ${fail} fallidas\n`)
process.exit(fail ? 1 : 0)
