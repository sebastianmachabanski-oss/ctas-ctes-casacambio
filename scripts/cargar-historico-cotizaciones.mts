/**
 * Carga el histórico de cotizaciones del blue en `cotizaciones_mercado`.
 *
 *   npm run base demo                                        ← elegir la base
 *   npx tsx scripts/cargar-historico-cotizaciones.mts --confirmo
 *   npx tsx scripts/cargar-historico-cotizaciones.mts --desde 2011-01-01 --confirmo
 *
 * PARA QUÉ
 * Empezamos a guardar cotizaciones el 19/11/2026. Para todo lo anterior, Ganancias no
 * tiene a qué valuar la tenencia y cae al valor por defecto del código —1.500 para el
 * dólar—, así que el tablero de trece meses muestra barras enormes y erráticas que no
 * son resultados sino la distancia entre 1.500 y la realidad de cada mes.
 *
 * monitorargy publica la serie diaria desde 2011. Con eso cada mes viejo se valúa a su
 * propia cotización y el tablero pasa a ser legible.
 *
 * ── EL MATIZ, QUE IMPORTA (11/12/2026) ─────────────────────────────────────
 * El criterio acordado con el cliente es el blue COMPRADOR: es a lo que podría realizar
 * el stock. Pero la serie histórica publica un valor único y declara que es la VENTA.
 *
 * Para los meses viejos la alternativa no es "comprador o vendedor": es "vendedor o un
 * precio inventado". Así que se carga la venta en la columna `venta` —nunca en `compra`,
 * que sería mentir sobre el dato— y `cierreDeMercado` la usa SOLO en los días que no
 * tienen ninguna compra, marcando el resultado con `esVenta` para que la pantalla diga
 * "Blue vendedor" en vez de "Blue comprador".
 *
 * Consecuencia práctica: desde el 19/11/2026 manda el comprador de dolarhoy y dolarapi,
 * y hacia atrás se ve el vendedor. El escalón está a la vista y es a propósito.
 *
 * ── SEGURIDAD ──────────────────────────────────────────────────────────────
 * Escribe en la base que esté seleccionada. Por eso exige `--confirmo`, muestra el
 * proyecto antes de tocar nada y espera cinco segundos.
 *
 * Es IDEMPOTENTE: consulta qué días ya tiene cargados de esta fuente y solo inserta los
 * que faltan. Correrlo dos veces no duplica nada.
 */
import { createClient } from '@supabase/supabase-js'
import { credenciales } from './env-local'
import { leerHistoria, SERIES } from '../src/lib/cotizaciones/monitorargy'
import { diaArgentino } from '../src/lib/cotizaciones/cierre'

const FUENTE = 'monitorargy'
/** Por defecto, dos años. Alcanza para el tablero (trece meses) con margen. */
const DESDE_POR_DEFECTO = '2024-01-01'
const LOTE = 500

function salir(msg: string): never { console.error(`\n❌ ${msg}\n`); process.exit(1) }

const args = process.argv.slice(2)
const CONFIRMADO = process.argv.includes('--confirmo')
const iDesde = args.indexOf('--desde')
const DESDE = iDesde >= 0 ? args[iDesde + 1] ?? '' : DESDE_POR_DEFECTO

if (!/^\d{4}-\d{2}-\d{2}$/.test(DESDE)) salir(`--desde tiene que ser una fecha AAAA-MM-DD, no "${DESDE}"`)
if (!CONFIRMADO) salir(
  'Falta la bandera --confirmo\n'
  + '   Esto inserta filas en la base que esté seleccionada.')

const cred = credenciales()
if ('problema' in cred) salir(cred.problema)
const supabase = createClient(cred.url, cred.key, { auth: { persistSession: false, autoRefreshToken: false } })

/**
 * El mediodía argentino del día, en UTC.
 *
 * `tomada_en` es "cuándo la leímos nosotros" y acá no la leímos nunca: la fecha de la
 * serie es un día, sin hora. El mediodía deja el día bien plantado sea cual sea la zona
 * con la que se lo lea después —ni la medianoche local ni la de UTC corren el riesgo de
 * caer en el día anterior o el siguiente—, que es justo lo que `diaArgentino` necesita.
 */
function mediodiaArgentino(fecha: string): string { return `${fecha}T15:00:00.000Z` }

async function main() {
  console.log(`\n📅 Histórico de cotizaciones — fuente "${FUENTE}"`)
  console.log(`   Proyecto: ${cred.proyecto}`)
  console.log(`   Desde:    ${DESDE}`)
  console.log(`   Series:   ${SERIES.map(s => s.clave).join(', ')}`)
  console.log('\n   Cinco segundos para cortar con Ctrl+C si el proyecto no es el que corresponde.')
  await new Promise(r => setTimeout(r, 5_000))

  let insertadas = 0, salteadas = 0

  for (const { clave } of SERIES) {
    console.log(`\n── ${clave} ──────────────────────────────────`)

    const historia = (await leerHistoria(clave)).filter(p => p.fecha >= DESDE)
    if (!historia.length) {
      console.log('   ⚠️  la serie no devolvió ningún punto en el rango')
      continue
    }
    console.log(`   ${historia.length} días publicados, del ${historia[0].fecha} al ${historia[historia.length - 1].fecha}`)

    // Qué días ya están. Se compara por DÍA ARGENTINO y no por `tomada_en`, porque una
    // corrida vieja pudo haberlos guardado con otra hora.
    const { data: previas, error } = await supabase
      .from('cotizaciones_mercado')
      .select('tomada_en')
      .eq('fuente', FUENTE)
      .eq('clave', clave)
      .gte('tomada_en', mediodiaArgentino(DESDE))
    if (error) salir(`no se pudo leer lo ya cargado: ${error.message}`)

    const yaEstan = new Set((previas ?? []).map((p: any) => diaArgentino(p.tomada_en)))
    const faltan = historia.filter(p => !yaEstan.has(p.fecha))
    salteadas += historia.length - faltan.length

    if (!faltan.length) { console.log('   ✅ ya estaban todos: no hay nada que insertar'); continue }
    console.log(`   ${faltan.length} por insertar (${historia.length - faltan.length} ya estaban)`)

    const filas = faltan.map(p => ({
      tomada_en: mediodiaArgentino(p.fecha),
      fuente: FUENTE,
      clave,
      // La compra va NULA a propósito: la fuente no la publica. Ver el matiz arriba.
      compra: null,
      venta: p.venta,
      actualizado: mediodiaArgentino(p.fecha),
      actualizado_texto: `serie histórica ${p.fecha}`,
    }))

    for (let i = 0; i < filas.length; i += LOTE) {
      const lote = filas.slice(i, i + LOTE)
      const { error: e } = await supabase.from('cotizaciones_mercado').insert(lote)
      if (e) salir(`falló el lote que arranca en ${lote[0].tomada_en}: ${e.message}`)
      insertadas += lote.length
      console.log(`   … ${Math.min(i + LOTE, filas.length)}/${filas.length}`)
    }
  }

  console.log(`\n✅ Listo: ${insertadas} filas insertadas, ${salteadas} que ya estaban.\n`)
}

main().catch(e => salir(e?.message ?? String(e)))
