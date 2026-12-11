/**
 * TODO lo que tiene que estar bien antes de que alguien pruebe un cambio.
 *
 *   npm run verificar          tipos, invariantes y los validadores
 *   npm run verificar -- todo  además el build de producción, que tarda
 *
 * ── POR QUÉ EXISTE ─────────────────────────────────────────────────────────
 * Había veintitantos validadores y cada uno se corría a mano. Eso funciona mientras
 * quien los corre se acuerde de todos, que es exactamente la parte que falla: el
 * 11/12/2026 llegaron a producción dos cambios con errores que un validador ya existente
 * habría encontrado, porque no se corrió.
 *
 * Los validadores se DESCUBREN leyendo el directorio, no de una lista escrita acá. Una
 * lista se desactualiza en silencio: alguien agrega un validador nuevo, nadie lo agrega
 * acá, y la verificación sigue diciendo que está todo bien.
 *
 * ── LO QUE ESTO NO CUBRE ───────────────────────────────────────────────────
 * Que la pantalla se vea bien, que el texto se entienda, que el control esté donde se lo
 * busca. Eso se mira. Lo de acá es lo que una máquina puede decidir sola.
 */
import { readdirSync } from 'node:fs'
import { spawnSync } from 'node:child_process'

const TODO = process.argv.includes('todo')

type Paso = { nombre: string; cmd: string; args: string[] }

const pasos: Paso[] = [
  { nombre: 'Tipos', cmd: 'npx', args: ['tsc', '--noEmit'] },
]

/**
 * Los que NO corren solos: esperan un archivo como argumento.
 *
 * `motor-vs-planilla` y `sync-caja` comparan contra un volcado de la planilla que hay
 * que exportar a mano. Son validadores de verdad, pero no de los que se corren en cada
 * cambio, y acá darían un rojo permanente que enseña a ignorar el rojo.
 */
const PIDEN_ARCHIVO = ['validar-motor-vs-planilla.mts', 'validar-sync-caja.mts']

// Los validadores, en orden alfabético. `validar-invariantes` va primero porque sus
// fallas son estructurales y suelen explicar las demás.
//
// Se descubren leyendo el directorio: una lista escrita acá se desactualiza en silencio
// —alguien agrega un validador, nadie lo suma, y la verificación sigue diciendo que está
// todo bien—. Lo único escrito a mano es lo que se excluye, y con el motivo.
const validadores = readdirSync('scripts')
  .filter(f => f.startsWith('validar-') && f.endsWith('.mts'))
  .filter(f => !PIDEN_ARCHIVO.includes(f))
  .sort((a, b) => (a.includes('invariantes') ? -1 : b.includes('invariantes') ? 1 : a.localeCompare(b)))

for (const v of validadores) {
  pasos.push({
    nombre: v.replace('validar-', '').replace('.mts', ''),
    cmd: 'npx', args: ['tsx', `scripts/${v}`],
  })
}

if (TODO) pasos.push({ nombre: 'Build', cmd: 'npx', args: ['next', 'build'] })

console.log(`\n🔍 ${pasos.length} verificaciones${TODO ? ' (con build)' : ''}\n`)

const fallaron: { paso: string; salida: string }[] = []
const inicio = Date.now()

for (const p of pasos) {
  const t0 = Date.now()
  const r = spawnSync(p.cmd, p.args, { encoding: 'utf8', shell: process.platform === 'win32' })
  const seg = ((Date.now() - t0) / 1000).toFixed(1)
  const salida = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim()

  if (r.status === 0) {
    // De un validador que pasó alcanza con su última línea: el recuento.
    const resumen = salida.split('\n').filter(Boolean).pop() ?? ''
    const corto = resumen.replace(/^[✅\s]+/, '').slice(0, 44)
    console.log(`   ✅ ${p.nombre.padEnd(24)} ${corto.padEnd(46)} ${seg}s`)
  } else {
    console.log(`   ❌ ${p.nombre.padEnd(24)} ${''.padEnd(46)} ${seg}s`)
    fallaron.push({ paso: p.nombre, salida })
  }
}

const total = ((Date.now() - inicio) / 1000).toFixed(1)

if (!fallaron.length) {
  console.log(`\n✅ Todo bien, en ${total}s.`)
  if (!TODO) console.log('   El build no se corrió. Para incluirlo: npm run verificar -- todo\n')
  else console.log('')
  process.exit(0)
}

console.log(`\n❌ ${fallaron.length} de ${pasos.length} fallaron, en ${total}s:\n`)
for (const f of fallaron) {
  console.log(`── ${f.paso} ${'─'.repeat(Math.max(0, 56 - f.paso.length))}`)
  // Las últimas líneas: en un validador están las fallas, en tsc los errores.
  console.log(f.salida.split('\n').slice(-25).join('\n'))
  console.log('')
}
process.exit(1)
