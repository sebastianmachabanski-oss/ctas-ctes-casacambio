/**
 * ¿El saldo que muestra la app sigue dando lo mismo después del cambio del 20/12/2026?
 *
 *   npx tsx scripts/verificar-calle.mts <carpeta del backup>
 *
 * NO ESCRIBE NADA. Lee el backup de un archivo y la base de solo lectura.
 *
 * ── QUÉ COMPARA Y POR QUÉ ESTO ES UNA PRUEBA DE VERDAD ────────────────────
 * Hasta el 20/12/2026 el "dinero en la calle" se sumaba en el servidor: se traían las
 * filas de `movimientos_caja` de a 1.000 y se sumaban en JavaScript. Ahora lo suma
 * Postgres con `caja_en_calle()`. La regla es la misma, pero "es la misma" es una
 * afirmación y conviene medirla.
 *
 * Entonces: este script vuelve a correr LA LÓGICA VIEJA, tal cual era, sobre las filas
 * del backup —que es una foto anterior al cambio— y la compara contra lo que devuelve la
 * base hoy. Si en el medio no hubo movimientos, los dos números tienen que ser idénticos.
 * Dos caminos independientes, dos orígenes independientes.
 *
 * Compararlo contra una consulta SQL escrita ahora no probaría nada: sería comparar el
 * cambio contra sí mismo.
 *
 * ── CUÁNDO SIRVE ──────────────────────────────────────────────────────────
 * Solo si entre el backup y ahora NO se cargaron ni editaron movimientos. El script
 * compara también la cantidad de filas y el total por moneda: si cambiaron, avisa, y la
 * diferencia que muestre ya no significa nada.
 */
import { createClient } from '@supabase/supabase-js'
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { credenciales } from './env-local'

function salir(msg: string): never { console.error(`\n❌ ${msg}\n`); process.exit(1) }

const nf = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 2 })

/** Las columnas de moneda que la pantalla de Inicio muestra. */
const COLS = ['pesos', 'cheques', 'dolares', 'euros', 'reales', 'usdt', 'libras'] as const

// ── Dónde está el backup ───────────────────────────────────────────────────
//
// Se acepta tanto la carpeta `backup-2026-12-20_04-17` como la que la contiene: después
// de descomprimir el zip de GitHub, cuál de las dos queda a mano depende de cómo se
// descomprimió, y hacer que el script busque es más barato que explicarlo.
const arg = process.argv[2]
if (!arg) salir(
  'Falta la carpeta del backup.\n'
  + '   Uso: npx tsx scripts/verificar-calle.mts "C:\\\\Users\\\\vos\\\\Downloads\\\\backup-del-dia"\n'
  + '   Es la carpeta donde quedó `movimientos_caja.ndjson` al descomprimir el zip.')

function buscarBackup(desde: string): string | null {
  const base = resolve(desde)
  if (!existsSync(base)) return null
  if (existsSync(join(base, 'movimientos_caja.ndjson'))) return base
  for (const e of readdirSync(base)) {
    const p = join(base, e)
    try { if (!statSync(p).isDirectory()) continue } catch { continue }
    if (existsSync(join(p, 'movimientos_caja.ndjson'))) return p
  }
  return null
}

const carpeta = buscarBackup(arg)
if (!carpeta) salir(
  `No encontré \`movimientos_caja.ndjson\` en ${resolve(arg)} ni en sus subcarpetas.\n`
  + '   Descomprimí el zip del backup y pasá la carpeta que quedó.')

// El manifiesto dice de qué base salió el backup. Si no coincide con la base a la que
// apunta el .env.local, se estaría comparando producción contra demo.
let origenBackup = '(sin manifiesto)'
let generado = '(sin fecha)'
try {
  const mf = JSON.parse(readFileSync(join(carpeta, 'manifiesto.json'), 'utf8'))
  origenBackup = String(mf.origen ?? origenBackup)
  generado = String(mf.generado ?? generado)
} catch { /* un backup sin manifiesto se puede usar igual, solo que sin este control */ }

// ── La lógica VIEJA, copiada tal cual era ──────────────────────────────────
//
// `.not('debe','is',null)` y `.neq('operacion','OPERACION?')`, y después
// `Math.max(0, valor ?? 0)` columna por columna. Se deja escrito así, feo y literal, a
// propósito: el valor de esta prueba es que sea el código anterior y no una versión
// mejorada de él.
const lineas = readFileSync(join(carpeta, 'movimientos_caja.ndjson'), 'utf8').split('\n')
const filas: any[] = []
for (const l of lineas) { if (l.trim()) filas.push(JSON.parse(l)) }

const calleBackup: Record<string, number> = {}
const totalBackup: Record<string, number> = {}
for (const col of COLS) { calleBackup[col] = 0; totalBackup[col] = 0 }
for (const f of filas) {
  for (const col of COLS) totalBackup[col] += Number(f[col]) || 0
  if (f.debe === null || f.debe === undefined) continue
  if (f.operacion === 'OPERACION?') continue
  for (const col of COLS) calleBackup[col] += Math.max(0, Number(f[col]) || 0)
}

// Lo leído del backup se informa ANTES de pedir credenciales: si el .env.local no está,
// al menos queda claro que el backup se encontró y se pudo leer.
console.log(`\n  Backup   ${carpeta}`)
console.log(`           generado ${generado}`)
console.log(`           de       ${origenBackup}`)
console.log(`           ${nf.format(filas.length)} movimientos leídos`)

// ── Lo que dice la base hoy ────────────────────────────────────────────────
const cred = credenciales()
if ('problema' in cred) salir(cred.problema)

console.log(`  Base     ${cred.url}   (proyecto ${cred.proyecto})\n`)
if (origenBackup.startsWith('http') && !origenBackup.includes(cred.proyecto)) {
  console.log('  ⚠️  EL BACKUP NO ES DE ESTA BASE. Lo que siga no significa nada.\n')
}

const db = createClient(cred.url, cred.key, { auth: { persistSession: false, autoRefreshToken: false } })

const { count, error: errCount } = await db
  .from('movimientos_caja').select('*', { count: 'exact', head: true })
if (errCount) salir(`No se pudo contar \`movimientos_caja\`: ${errCount.message}`)

const { data: calleData, error: errCalle } = await (db as any).rpc('caja_en_calle')
if (errCalle) salir(
  `No se pudo llamar a \`caja_en_calle()\`: ${errCalle.message}\n`
  + '   ¿Corriste migrations/2026-12-20_caja_en_calle.sql en ESTA base?')
const calleBase = (calleData ?? {}) as Record<string, number>

const { data: totData, error: errTot } = await (db as any)
  .rpc('caja_totales', { p_desde: null, p_hasta: null })
if (errTot) salir(`No se pudo llamar a \`caja_totales()\`: ${errTot.message}`)
const totalBase = (totData ?? {}) as Record<string, number>

// ── Primero: ¿la base sigue siendo la misma foto? ──────────────────────────
let problemas = 0
if (count !== filas.length) {
  console.log(`  ⚠️  La base tiene ${nf.format(count ?? 0)} filas y el backup ${nf.format(filas.length)}.`)
  console.log('      Hubo movimientos en el medio, así que las diferencias de abajo pueden')
  console.log('      ser reales y no un error del cambio.\n')
  problemas++
}

// ── La comparación ─────────────────────────────────────────────────────────
const redondear = (n: number) => Math.round(n * 100) / 100
const fila = (a: string, b: string, c: string, d: string, e: string) =>
  `  ${a.padEnd(9)}${b.padStart(18)}${c.padStart(18)}${d.padStart(18)}  ${e}`

console.log(fila('MONEDA', 'EN CALLE backup', 'EN CALLE base', 'SALDO EN CAJA', ''))
console.log('  ' + '─'.repeat(74))

let distintas = 0
for (const col of COLS) {
  const a = redondear(calleBackup[col])
  const b = redondear(Number(calleBase[col]) || 0)
  const igual = Math.abs(a - b) < 0.005
  if (!igual) distintas++
  const enCaja = redondear((Number(totalBase[col]) || 0) - b)
  console.log(fila(col, nf.format(a), nf.format(b), nf.format(enCaja), igual ? '✅' : `❌ difieren en ${nf.format(redondear(b - a))}`))
}

// El total por moneda sale de `caja_totales`, que NO se tocó. Si cambió, no hubo
// movimientos y hay otra cosa pasando — o sí los hubo.
console.log('\n  Totales por moneda (no los tocó este cambio, sirven de control):')
let totDistintos = 0
for (const col of COLS) {
  const a = redondear(totalBackup[col])
  const b = redondear(Number(totalBase[col]) || 0)
  if (Math.abs(a - b) >= 0.005) {
    totDistintos++
    console.log(`    ❌ ${col}: backup ${nf.format(a)} · base ${nf.format(b)}`)
  }
}
if (totDistintos === 0) console.log('    ✅ los siete coinciden')

console.log()
if (distintas === 0 && totDistintos === 0 && problemas === 0) {
  console.log('  ✅ El dinero en la calle da EXACTAMENTE lo mismo con la lógica vieja sobre')
  console.log('     el backup y con la consulta nueva sobre la base. El saldo en caja de la')
  console.log('     columna de la derecha es el que tienen que mostrar las tarjetas de Inicio.\n')
  process.exit(0)
}
console.log('  ❌ Hay diferencias. Si no hubo movimientos entre el backup y ahora, no las')
console.log('     toques en la app: avisá y lo miramos.\n')
process.exit(1)
