/**
 * El backup cubre TODAS las tablas del esquema.
 *
 *   npx tsx scripts/validar-backup.mts
 *
 * No toca ninguna base: lee `migrations/BOOTSTRAP.sql` y los dos scripts de backup.
 *
 * POR QUÉ EXISTE
 * `cheques`, `cheques_eventos` y `cotizaciones_mercado` nacieron en noviembre de 2026 y
 * nadie las agregó a `backup-datos.mjs`. Durante un mes el backup corrió en verde —baja
 * lo que le pidieron y verifica los conteos de esas tablas, así que no tenía motivo para
 * quejarse— y dejó afuera la cartera de cheques entera.
 *
 * Un backup incompleto es peor que no tener backup: nadie desconfía de él hasta el día
 * que hace falta, y ese día ya no hay a dónde ir.
 *
 * Esto no se puede dejar a la memoria de quien agrega una tabla. Acá se compara la lista
 * contra el esquema y falla antes del push.
 */
import { readFileSync } from 'node:fs'

let ok = 0, fallidas = 0
function assert(cond: boolean, que: string, detalle = '') {
  if (cond) { ok++; console.log(`   ✅ ${que}`) }
  else { fallidas++; console.log(`   ❌ ${que}${detalle ? `\n      ${detalle}` : ''}`) }
}

const leer = (p: string) => readFileSync(p, 'utf-8')

/** Las tablas de `public` que crea el esquema. */
const delEsquema = new Set(
  [...leer('migrations/BOOTSTRAP.sql')
    .matchAll(/create table if not exists public\.([a-z_]+)/g)].map(m => m[1]),
)

/** La lista que respalda cada script. */
function listaDe(archivo: string, nombre: string): Set<string> {
  const t = leer(archivo)
  const bloque = t.match(new RegExp(`const ${nombre} = \\[([^\\]]+)\\]`))
  if (!bloque) return new Set()
  return new Set([...bloque[1].matchAll(/'([a-z_]+)'/g)].map(m => m[1]))
}

const respalda = listaDe('scripts/backup-datos.mjs', 'TABLAS')
const restaura = listaDe('scripts/restaurar-datos.mjs', 'ORDEN')

console.log('\n── El backup cubre todo el esquema ───────────────────────')
{
  assert(delEsquema.size > 0, `se leyeron las tablas del esquema (${delEsquema.size})`)
  assert(respalda.size > 0, `se leyó la lista del backup (${respalda.size})`)

  const faltan = [...delEsquema].filter(t => !respalda.has(t)).sort()
  assert(faltan.length === 0,
    'ninguna tabla del esquema queda fuera del backup',
    faltan.length ? `faltan en scripts/backup-datos.mjs: ${faltan.join(', ')}` : '')

  // Al revés también: una tabla en la lista que ya no existe hace fallar el backup
  // entero con un error de Postgrest, justo cuando se lo está corriendo de apuro.
  const sobran = [...respalda].filter(t => !delEsquema.has(t)).sort()
  assert(sobran.length === 0,
    'el backup no pide tablas que no existen',
    sobran.length ? `sobran en scripts/backup-datos.mjs: ${sobran.join(', ')}` : '')
}

console.log('\n── Y se puede volver desde él ─────────────────────────────')
{
  const sinVuelta = [...respalda].filter(t => !restaura.has(t)).sort()
  assert(sinVuelta.length === 0,
    'todo lo que se respalda se puede restaurar',
    sinVuelta.length ? `falta en scripts/restaurar-datos.mjs: ${sinVuelta.join(', ')}` : '')

  // El orden de restauración NO es decorativo: `cheques` apunta a `movimientos_caja` y
  // `cheques_eventos` a `cheques`. Cargarlas antes las rechaza la base.
  const orden = [...restaura]
  const pos = (t: string) => orden.indexOf(t)
  assert(pos('movimientos_caja') < pos('cheques'),
    'los movimientos se restauran antes que los cheques que cuelgan de ellos',
    `movimientos_caja va ${pos('movimientos_caja')}, cheques va ${pos('cheques')}`)
  assert(pos('cheques') < pos('cheques_eventos'),
    'y los cheques antes que su historial',
    `cheques va ${pos('cheques')}, cheques_eventos va ${pos('cheques_eventos')}`)
  assert(pos('cuentas_corrientes') < pos('diario'),
    'y las cuentas antes que el diario')
  assert(pos('arqueos') < pos('arqueos_moneda'),
    'y los arqueos antes que su detalle por moneda',
    `arqueos va ${pos('arqueos')}, arqueos_moneda va ${pos('arqueos_moneda')}`)
}

console.log(`\n${ok} OK, ${fallidas} fallidas\n`)
if (fallidas) process.exit(1)
