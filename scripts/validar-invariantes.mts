/**
 * Invariantes del CÓDIGO, no de la aritmética.
 *
 *   npx tsx scripts/validar-invariantes.mts
 *
 * ── POR QUÉ EXISTE ─────────────────────────────────────────────────────────
 * Los otros validadores comprueban que las cuentas den bien. Este comprueba reglas
 * estructurales que ya se rompieron alguna vez y que ningún cálculo detecta: un control
 * duplicado en dos pantallas, un endpoint que se olvidó de mirar la sesión, un módulo de
 * Node importado desde el navegador.
 *
 * CADA REGLA DE ACÁ CORRESPONDE A UN ERROR QUE PASÓ. No se agregan reglas por las dudas:
 * una que nunca atrapó nada es ruido que alguien va a terminar apagando, y cuando se
 * apaga una se apagan todas.
 *
 * Es análisis de texto sobre los fuentes, no ejecución. Eso lo hace tosco y también
 * imposible de evitar sin darse cuenta: si alguien cambia el nombre de lo que se busca,
 * la regla deja de encontrar su objetivo y hay que venir a actualizarla.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

let ok = 0, fail = 0
function assert(cond: boolean, msg: string, detalle?: string) {
  if (cond) { ok++; console.log(`   ✅ ${msg}`) }
  else { fail++; console.error(`   ❌ ${msg}${detalle ? `\n      ${detalle}` : ''}`) }
}

/** Todos los archivos de un directorio, recursivo. */
function archivos(dir: string, ext: string[]): string[] {
  const out: string[] = []
  for (const e of readdirSync(dir)) {
    const p = join(dir, e)
    if (statSync(p).isDirectory()) out.push(...archivos(p, ext))
    else if (ext.some(x => e.endsWith(x))) out.push(p)
  }
  return out
}
const leer = (p: string) => readFileSync(p, 'utf8')

console.log('\n── Todo endpoint mira la sesión ───────────────────────────')
{
  // El artefacto de seguridad que se le muestra al cliente afirma que TODOS los
  // endpoints verifican sesión y rol. El día que se agregue uno que no lo haga, esa
  // afirmación pasa a ser falsa sin que nada avise.
  const rutas = archivos('src/app/api', ['route.ts'])
  const sinSesion = rutas.filter(p => !leer(p).includes('getUser()'))
  assert(sinSesion.length === 0,
    `los ${rutas.length} endpoints verifican la sesión`,
    sinSesion.join('\n      '))
}

console.log('\n── Nada de Node en el navegador ───────────────────────────')
{
  // El 30/11/2026: una constante usada por una ficha vivía en un módulo que importaba
  // `node:crypto`, y el import viajó al bundle del cliente. El build falló con un error
  // que no nombraba ni al componente ni a la constante.
  const NODE = ['node:crypto', 'node:fs', 'node:path', 'node:child_process']
  const cliente = archivos('src/components', ['.tsx', '.ts'])
    .filter(p => leer(p).startsWith("'use client'"))
  const malos: string[] = []
  for (const p of cliente) {
    const t = leer(p)
    for (const m of NODE) if (t.includes(`from '${m}'`)) malos.push(`${p} → ${m}`)
  }
  assert(malos.length === 0,
    `los ${cliente.length} componentes de cliente no importan módulos de Node`,
    malos.join('\n      '))
}

console.log('\n── El criterio de valuación se edita en un solo lugar ─────')
{
  // El 11/12/2026, dos veces el mismo día: los tres criterios quedaron a la vez en el
  // panel de Configuración de Ganancias y en su propia pantalla. Con dos lugares para lo
  // mismo nadie sabe cuál manda, y el segundo se edita creyendo que surte efecto.
  //
  // Lo que se busca es un CONTROL para elegirlo —un radio, un select, un botón con
  // `aria-checked`— y no cualquier mención a `resid`: la pantalla de Ganancias asigna el
  // criterio que ya rige cada vez que se cambia de moneda, y eso no es editarlo.
  const editan = archivos('src/components', ['.tsx']).filter(p => {
    const t = leer(p)
    if (!t.includes('resid')) return false
    // El control tiene que estar ATADO a `resid`: su `checked` o su `value` lo
    // mencionan. Con solo buscar un radio o un select cerca, el selector de moneda de
    // la pantalla de Ganancias daba positivo.
    return /(checked|value)=\{[^}]*resid/.test(t)
  })
  assert(editan.length <= 1,
    'solo un componente deja elegir el criterio de valuación',
    editan.join('\n      '))
  assert(editan.some(p => p.endsWith('CriterioView.tsx')) || editan.length === 0,
    'y es la pantalla del criterio, no un panel de otra cosa',
    editan.join('\n      '))
}

console.log('\n── Qué entra en el resultado, en un solo lugar ────────────')
{
  // El 17/12/2026: los interruptores de cuenta corriente, gastos y transferencias
  // existían en Ganancias y en Origen por separado, y habían quedado distintos sin que
  // nadie lo decidiera — tres bloques con interruptores en una, un bloque con chips
  // llamado "Qué entra en la cuenta" en la otra. Mismo efecto sobre el número, dos
  // presentaciones, y nada que avisara.
  //
  // Se busca el CONTROL atado al estado, igual que con el criterio: un `checked` que
  // mencione la variable. Una pantalla que solo lea `gastos` para calcular no cuenta.
  const editan = archivos('src/components', ['.tsx']).filter(p => {
    const t = leer(p)
    return /checked=\{[^}]*\b(gastos|transferencias)\b/.test(t)
  })
  assert(editan.length <= 1,
    'solo un componente deja elegir qué entra en el resultado',
    editan.join('\n      '))
  assert(editan.length === 0 || editan.some(p => p.endsWith('QueEntra.tsx')),
    'y es el componente compartido, no una pantalla suelta',
    editan.join('\n      '))
}

console.log('\n── Las tres vistas de Ganancias usan el criterio ──────────')
{
  // Composición y tablero nacieron usando `SUPUESTOS_PAR` por defecto, así que se podía
  // elegir un criterio en Ganancias y ver otro en las demás: dos respuestas para el
  // mismo mes. El supuesto por defecto solo puede quedar en la librería que lo define.
  const usan = [...archivos('src/components/ganancias', ['.tsx']),
    ...archivos('src/app/dashboard/ganancias', ['.tsx'])]
    .filter(p => leer(p).includes('SUPUESTOS_PAR'))
  assert(usan.every(p => p.endsWith('GananciasView.tsx')),
    'ninguna pantalla cae al supuesto por defecto por su cuenta',
    usan.join('\n      '))
}

console.log('\n── Lo que escribe en la base pide confirmación ────────────')
{
  // Un script que escribe y se corre sin querer contra la base equivocada es el error
  // caro: pasó el 30/11/2026 con las migraciones y la base de prueba.
  const escriben = archivos('scripts', ['.mts'])
    .filter(p => !p.includes('validar-'))
    .filter(p => /\.(insert|upsert|update|delete)\(/.test(leer(p)))
  const sinBandera = escriben.filter(p => !leer(p).includes("process.argv.includes('--confirmo"))
  assert(sinBandera.length === 0,
    `los ${escriben.length} scripts que escriben exigen una bandera`,
    sinBandera.join('\n      '))
}

console.log('\n── Los scripts que escriben dicen a qué base ──────────────')
{
  // La otra mitad del mismo accidente: la bandera no alcanza si no se ve el proyecto
  // antes de que empiece a escribir.
  const escriben = archivos('scripts', ['.mts'])
    .filter(p => !p.includes('validar-'))
    .filter(p => /\.(insert|upsert|update|delete)\(/.test(leer(p)))
  const mudos = escriben.filter(p => !leer(p).includes('cred.proyecto'))
  assert(mudos.length === 0,
    'todos muestran el proyecto antes de escribir',
    mudos.join('\n      '))
}

console.log('\n── Lo que corre en Windows no arma rutas a mano ───────────')
{
  // El 2/12/2026: `new URL(...).pathname` devuelve "/C:/dev/..." en Windows y
  // `readFileSync` no encuentra nada. Lo mismo pegarle "file://" a una ruta de Windows.
  const conRutas = archivos('docs', ['.mjs']).concat(archivos('scripts', ['.mjs', '.mts']))
  const malos = conRutas.filter(p => {
    const t = leer(p)
    return /import\.meta\.url\s*\)\s*\.pathname/.test(t) || /`file:\/\/\$\{/.test(t)
  })
  assert(malos.length === 0,
    'nadie arma rutas de archivo concatenando texto',
    malos.join('\n      '))
}

console.log('\n── Un cajón que se dibuja se tiene que poder abrir ───────')
{
  // 18/12/2026: el panel de arqueo dibujaba el markup del cajón al abrirse, pero lo que
  // lo hace visible es la clase `cfg-open` en el `body` —el CSS lo tiene fuera de
  // pantalla con translateX(103%) hasta entonces—. Resultado: el botón no hacía nada y
  // no había ningún error en ningún lado.
  const culpables = archivos('src/components', ['.tsx'])
    .filter(f => leer(f).includes('cfg-drawer') && !leer(f).includes('cfg-open'))
  assert(culpables.length === 0,
    'todo componente que dibuja .cfg-drawer toca la clase cfg-open del body',
    culpables.length ? `sin cfg-open: ${culpables.join(', ')}` : '')
}

console.log('\n── Un botón que dice "Guardando…" tiene que volver ──────')
{
  // 20/12/2026: el arqueo hacía `await fetch(...)` sin try/catch. Cuando el pedido no
  // llegó a contestar, la promesa se rechazó, el setGuardando(false) nunca corrió y el
  // botón quedó en "Guardando…" para siempre, sin un solo mensaje. Pasó en la demo, en
  // un teléfono. Un fetch que prende un estado de "trabajando" tiene que apagarlo en un
  // finally: el camino que falla es justo el que nadie prueba.
  // `src/app` también: la pantalla de ingreso vive ahí y tenía el mismo agujero —el
  // botón quedaba en "Ingresando…" si la red se cortaba—, y por esa pantalla pasa todo
  // el mundo todos los días.
  const culpables = [...archivos('src/components', ['.tsx']), ...archivos('src/app', ['.tsx'])]
    .filter(f => {
      const t = leer(f)
      return /setGuardando\(true\)|setEnviando\(true\)|setBorrando\(|setLoading\(true\)/.test(t)
        && t.includes('await fetch(')
        && !t.includes('} finally {')
    })
  assert(culpables.length === 0,
    'todo componente que se pone en "guardando" y llama a fetch lo apaga en un finally',
    culpables.length ? `sin finally: ${culpables.join(', ')}` : '')
}

console.log(`\n${ok} OK, ${fail} fallidas\n`)
process.exit(fail ? 1 : 0)
