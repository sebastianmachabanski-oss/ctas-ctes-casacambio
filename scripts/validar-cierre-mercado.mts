/**
 * Valida la cotización de cierre que usa Ganancias para valuar el stock.
 *
 *   npx tsx scripts/validar-cierre-mercado.mts
 *
 * No toca la base: le pasa lecturas armadas a mano a `cierreDeMercado` y comprueba las
 * cuatro decisiones que se tomaron el 11/12/2026 —blue, comprador, promedio de fuentes,
 * último día del período— más los bordes que en producción aparecen solos: el sábado sin
 * cotización, la fuente que publica un valor único, el par que nadie cotiza.
 */
import {
  cierreDeMercado, textoDeCierre, diaArgentino,
  CLAVE_DE_PAR, DIAS_HACIA_ATRAS, DISPERSION_TOLERABLE,
  type FilaCierre,
} from '../src/lib/cotizaciones/cierre'

let ok = 0, fail = 0
function assert(cond: boolean, msg: string, detalle?: string) {
  if (cond) { ok++; console.log(`   ✅ ${msg}`) }
  else { fail++; console.error(`   ❌ ${msg}${detalle ? ` — ${detalle}` : ''}`) }
}
const casi = (a: number, b: number) => Math.abs(a - b) < 0.005

/** Una lectura, con la hora en Argentina para que los casos se lean como se piensan. */
const lectura = (
  fuente: string, clave: string, dia: string, hora: string,
  compra: number | null, venta: number | null = null,
): FilaCierre => ({
  fuente, clave, compra, venta,
  tomada_en: new Date(`${dia}T${hora}:00-03:00`).toISOString(),
})

console.log('\n── El día argentino ───────────────────────────────────────')
{
  // 23:30 en Argentina es el día siguiente en UTC: si se tomara la fecha UTC, la última
  // lectura de la jornada caería en el día equivocado y el cierre saldría de otro día.
  assert(diaArgentino('2026-11-30T23:30:00-03:00') === '2026-11-30',
    'una lectura de las 23:30 pertenece al día argentino, no al UTC del día siguiente')
  assert(diaArgentino('2026-12-01T01:00:00-03:00') === '2026-12-01',
    'la madrugada pertenece a su propio día')
  assert(diaArgentino('cualquier cosa') === '', 'una fecha ilegible no inventa un día')
}

console.log('\n── Se toma la VENTA ───────────────────────────────────────')
{
  const filas = [lectura('dolarhoy', 'blue', '2026-11-30', '18:00', 1400, 1450)]
  const c = cierreDeMercado(filas, 'usd', '2026-11-30')!
  assert(casi(c.valor, 1450), 'se usa la venta y no la compra', `dio ${c.valor}`)
}

console.log('\n── Se promedian las fuentes del día ───────────────────────')
{
  const filas = [
    lectura('dolarhoy', 'blue', '2026-11-30', '18:00', 1400, 1450),
    lectura('dolarapi', 'blue', '2026-11-30', '18:05', 1410, 1460),
  ]
  const c = cierreDeMercado(filas, 'usd', '2026-11-30')!
  assert(casi(c.valor, 1455), 'el valor es el promedio de las dos ventas', `dio ${c.valor}`)
  assert(c.fuentes.join(',') === 'dolarapi,dolarhoy', 'se informan las dos fuentes')
  assert(c.aviso === null, 'con dos fuentes parejas no hay nada que avisar', String(c.aviso))
  assert(textoDeCierre(c).includes('promedio de'), 'el texto dice que es un promedio')
}

console.log('\n── De cada fuente, la ÚLTIMA lectura del día ──────────────')
{
  // El cierre es con lo que terminó la jornada, no el promedio del día: si se promediaran
  // todas las lecturas intradiarias, un día volátil daría un valor que no existió nunca.
  const filas = [
    lectura('dolarhoy', 'blue', '2026-11-30', '09:00', 1300, 1350),
    lectura('dolarhoy', 'blue', '2026-11-30', '13:00', 1350, 1400),
    lectura('dolarhoy', 'blue', '2026-11-30', '18:00', 1400, 1450),
  ]
  const c = cierreDeMercado(filas, 'usd', '2026-11-30')!
  assert(casi(c.valor, 1450), 'queda la lectura de las 18, no el promedio del día', `dio ${c.valor}`)
}

console.log('\n── El último día del PERÍODO, no el de hoy ────────────────')
{
  // Mirando noviembre desde diciembre, el cierre es el del 30/11. Si se tomara la última
  // lectura disponible, el resultado de noviembre cambiaría todos los días.
  const filas = [
    lectura('dolarhoy', 'blue', '2026-11-30', '18:00', 1400, 1450),
    lectura('dolarhoy', 'blue', '2026-12-10', '18:00', 1800, 1850),
  ]
  const c = cierreDeMercado(filas, 'usd', '2026-11-30')!
  assert(casi(c.valor, 1450), 'se ignora lo posterior al cierre del período', `dio ${c.valor}`)
  assert(c.fecha === '2026-11-30', 'la fecha informada es la del cierre')
}

console.log('\n── Un sábado toma el viernes, y lo dice ───────────────────')
{
  const filas = [lectura('dolarhoy', 'blue', '2026-11-27', '18:00', 1400, 1450)]
  const c = cierreDeMercado(filas, 'usd', '2026-11-29')!
  assert(c.fecha === '2026-11-27', 'retrocede al último día con cotización')
  assert(!!c.aviso && c.aviso.includes('27/11'), 'avisa de qué día es el valor', String(c.aviso))
}

console.log('\n── Pero no retrocede sin límite ───────────────────────────')
{
  const filas = [lectura('dolarhoy', 'blue', '2026-11-01', '18:00', 1400, 1450)]
  const lejos = cierreDeMercado(filas, 'usd', '2026-11-30')
  assert(lejos === null,
    `un dato de ${DIAS_HACIA_ATRAS} días antes o más no se hace pasar por cierre`)
  const cerca = cierreDeMercado(filas, 'usd', '2026-11-04')
  assert(cerca !== null, 'dentro de la ventana sí se usa')
}

console.log('\n── La fuente que solo publica venta cuenta igual ──────────')
{
  // monitorargy publica un solo valor, declarado como venta. Como la vara es la venta,
  // entra al promedio como cualquier otra: ya no hay un dato que no se pueda comparar.
  const filas = [
    lectura('dolarhoy', 'blue', '2026-11-30', '18:00', 1400, 1450),
    lectura('monitorargy', 'blue', '2026-11-30', '10:00', null, 1480),
  ]
  const c = cierreDeMercado(filas, 'usd', '2026-11-30')!
  assert(casi(c.valor, 1465), 'entra al promedio de ventas', `dio ${c.valor}`)
  assert(c.fuentes.length === 2, 'y se informa como fuente')
  assert(!(c.aviso ?? '').includes('Una sola fuente'), 'ya no queda una sola fuente')
}

console.log('\n── Fuentes que no coinciden ───────────────────────────────')
{
  const filas = [
    lectura('dolarhoy', 'blue', '2026-11-30', '18:00', 1400, 1450),
    lectura('dolarapi', 'blue', '2026-11-30', '18:00', 1500, 1550),
  ]
  const c = cierreDeMercado(filas, 'usd', '2026-11-30')!
  assert(c.dispersion > DISPERSION_TOLERABLE, 'la dispersión supera lo tolerable')
  assert(!!c.aviso && c.aviso.includes('se separan'), 'se avisa en vez de elegir callado')
  assert(casi(c.valor, 1500), 'igual devuelve el promedio: avisar no es bloquear', `dio ${c.valor}`)
}

console.log('\n── Cada par busca SU cotización ───────────────────────────')
{
  const filas = [
    lectura('dolarhoy', 'blue', '2026-11-30', '18:00', 1400, 1450),
    lectura('dolarhoy', 'eur', '2026-11-30', '18:00', 1600, 1650),
    lectura('dolarhoy', 'brl', '2026-11-30', '18:00', 260, 275),
    lectura('dolarapi', 'usdt', '2026-11-30', '18:00', 1395, 1420),
  ]
  assert(casi(cierreDeMercado(filas, 'usd', '2026-11-30')!.valor, 1450), 'dólares toma el blue')
  assert(casi(cierreDeMercado(filas, 'eur', '2026-11-30')!.valor, 1650), 'euros toma el euro')
  assert(casi(cierreDeMercado(filas, 'brl', '2026-11-30')!.valor, 275), 'reales toma el real')
  assert(casi(cierreDeMercado(filas, 'usdt', '2026-11-30')!.valor, 1420), 'USDT toma el USDT')
  assert(cierreDeMercado(filas, 'gbp', '2026-11-30') === null,
    'libras no tiene fuente: devuelve null en vez de un valor de otra moneda')
  assert(CLAVE_DE_PAR.chq === null, 'cheques no se valúa a mercado sino a nominal')
}

console.log('\n── Sin datos, no se inventa ───────────────────────────────')
{
  assert(cierreDeMercado([], 'usd', '2026-11-30') === null, 'sin lecturas devuelve null')
  const nada = [lectura('dolarhoy', 'blue', '2026-11-30', '18:00', null, null)]
  assert(cierreDeMercado(nada, 'usd', '2026-11-30') === null,
    'una lectura sin compra ni venta no es un dato')
  const cero = [lectura('dolarhoy', 'blue', '2026-11-30', '18:00', 0, 0)]
  assert(cierreDeMercado(cero, 'usd', '2026-11-30') === null, 'los ceros no son un dato')
}

// UNA SOLA VARA, SIEMPRE LA VENTA (11/12/2026).
//
// La valuación mide `tenencia × (cierre − apertura)`. Si un extremo sale de la venta y
// el otro de la compra, la resta mide el spread entre puntas y aparece una pérdida que
// nunca ocurrió: en diciembre de 2026 eso arrastró el mes a treinta millones negativos.
// La venta la publican todas las fuentes y toda la historia, así que manda siempre.
console.log('\n── Una sola vara: la venta ───────────────────────────────')
{
  const soloVenta = [lectura('monitorargy', 'blue', '2026-11-30', '18:00', null, 1450)]
  const c = cierreDeMercado(soloVenta, 'usd', '2026-11-30')!
  assert(casi(c.valor, 1450), 'una fuente que solo publica venta sirve para valuar')
  assert(!(c.aviso ?? '').includes('VENTA'), 'y no hace falta avisar nada: es la regla')
  assert(!/comprador|vendedor/.test(textoDeCierre(c)),
    'el texto de origen no habla de puntas: es la cotización del blue y punto')

  // LO QUE ROMPÍA DICIEMBRE: dos fuentes el mismo día, una con las dos puntas. El cierre
  // promedia VENTAS entre sí, nunca una venta contra una compra.
  const mixto = [
    lectura('monitorargy', 'blue', '2026-11-30', '18:00', null, 1450),
    lectura('dolarhoy', 'blue', '2026-11-30', '18:00', 1400, 1440),
  ]
  const m = cierreDeMercado(mixto, 'usd', '2026-11-30')!
  assert(casi(m.valor, 1445), 'promedia las dos ventas (1.450 y 1.440), no la compra')
  assert(m.fuentes.length === 2, 'y las dos fuentes cuentan')

  // DOS MESES SEGUIDOS CON LA MISMA VARA: es el punto de todo esto. La apertura de
  // diciembre es el cierre de noviembre, y los dos tienen que salir del mismo lado.
  const serie = [
    lectura('monitorargy', 'blue', '2026-11-30', '18:00', null, 1680),
    lectura('dolarhoy', 'blue', '2026-12-11', '18:00', 1650, 1680),
  ]
  const nov = cierreDeMercado(serie, 'usd', '2026-11-30')!
  const dic = cierreDeMercado(serie, 'usd', '2026-12-11')!
  assert(casi(dic.valor - nov.valor, 0),
    'un mes sin movimiento real da variación cero, no el spread entre puntas')

  // Y si una fuente publicara compra sin venta, se usa igual: respaldo, no regla.
  const soloCompra = [lectura('dolarapi', 'blue', '2026-11-30', '18:00', 1400, null)]
  assert(casi(cierreDeMercado(soloCompra, 'usd', '2026-11-30')!.valor, 1400),
    'con compra y sin venta se usa la compra en vez de no valuar')
}

// EL HISTÓRICO SE GUARDA AL MEDIODÍA ARGENTINO (11/12/2026).
//
// La serie histórica da un día sin hora, y `cargar-historico-cotizaciones.mts` lo guarda
// como las 15:00 UTC. Si ese `tomada_en` se leyera como otro día, cada cotización
// quedaría corrida y nadie lo notaría: el cierre seguiría dando un número.
console.log('\n── El mediodía argentino no corre el día ──────────────────')
{
  const mediodia = (f: string) => `${f}T15:00:00.000Z`
  const casos = [
    '2024-01-01', '2024-02-29', '2024-03-10', '2024-07-01',
    '2024-10-06', '2024-12-31', '2026-11-19', '2026-12-11',
  ]
  const corridos = casos.filter(f => diaArgentino(mediodia(f)) !== f)
  assert(corridos.length === 0,
    `las ${casos.length} fechas del histórico se leen el mismo día${corridos.length ? `: fallan ${corridos.join(', ')}` : ''}`)

  // Y sirve para valuar: una serie que solo tiene venta da el cierre del último día.
  const serie = casos.map(f => lectura('monitorargy', 'blue', f, '12:00', null, 1000))
  const c = cierreDeMercado(serie, 'usd', '2024-12-31')!
  assert(c.fecha === '2024-12-31',
    'el histórico cargado así se puede valuar: el cierre cae en el día que corresponde')
}

console.log('\n── Y rápido, que es parte de que funcione ─────────────────')
{
  // El tablero resuelve el cierre de trece meses por seis monedas sobre TODAS las
  // lecturas. Con un `Intl.DateTimeFormat` creado por llamada eso tardaba veinticinco
  // segundos y la pantalla se caía en producción con un error que no decía nada
  // (11/12/2026). Esto no mide una optimización: mide que la pantalla cargue.
  const claves = ['blue', 'oficial', 'usdt', 'eur', 'brl']
  const fuentes = ['dolarhoy', 'dolarapi', 'monitorargy']
  const muchas: FilaCierre[] = []
  for (let d = 0; d < 8; d++) {
    for (let q = 0; q < 96; q++) {
      for (const f of fuentes) for (const c of claves) {
        muchas.push({
          fuente: f, clave: c, compra: 1400, venta: 1450,
          tomada_en: new Date(Date.UTC(2026, 11, 3 + d, 0, q * 15)).toISOString(),
        })
      }
    }
  }
  const pares = ['usd', 'eur', 'brl', 'usdt', 'gbp', 'chq']
  const t0 = Date.now()
  for (let mes = 0; mes < 13; mes++) {
    for (const par of pares) cierreDeMercado(muchas, par, '2026-12-11')
  }
  const seg = (Date.now() - t0) / 1000
  assert(seg < 2,
    `${muchas.length.toLocaleString('es-AR')} lecturas × 13 meses × 6 monedas en menos de 2 s`,
    `tardó ${seg.toFixed(1)} s`)
}

console.log(`\n${ok} OK, ${fail} fallidas\n`)
process.exit(fail ? 1 : 0)
