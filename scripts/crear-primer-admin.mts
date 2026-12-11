/**
 * Crea el PRIMER superadministrador de una base recién instalada.
 *
 *   SUPABASE_URL=https://xxx.supabase.co \
 *   SERVICE_ROLE_KEY=eyJ... \
 *   npx tsx scripts/crear-primer-admin.mts <email> "<nombre>"
 *
 * POR QUÉ HACE FALTA
 * Después de correr BOOTSTRAP.sql la base está completa pero VACÍA: no hay ningún
 * usuario, así que nadie puede entrar. Y la pantalla de Usuarios no sirve para salir del
 * paso, porque para crear un usuario hay que estar adentro.
 *
 * POR QUÉ NO SE USA `crear_usuario_admin()` DE schema.sql
 * Esa función exige `es_admin()`, que en una base vacía no lo cumple nadie. Además está
 * sin uso: la app crea usuarios con la Admin API de Supabase
 * (`auth.admin.createUser`, ver src/app/api/admin/usuarios/route.ts), no con ella. Este
 * script usa EXACTAMENTE el mismo camino que la app, que es el que está probado.
 *
 * SE CIERRA SOLO
 * Si ya existe algún usuario de staff, aborta. No es un script de administración: es el
 * primer arranque y una sola vez. Para todo lo demás está la pantalla de Usuarios.
 *
 * LA CLAVE NO ES FIJA. La app usa una clave inicial conocida para los usuarios que crea
 * un administrador —tiene sentido, es para dictarla por teléfono—, pero la del PRIMER
 * superadmin viaja por donde sea que se instale el sistema. Acá se genera al azar y se
 * imprime una sola vez. Igual queda marcada para cambio obligatorio en el primer ingreso.
 */
import { createClient } from '@supabase/supabase-js'
import { credenciales } from './env-local'
import { randomBytes } from 'node:crypto'

/**
 * La barra del final se saca a propósito. Copiando la dirección del panel de Supabase se
 * cuela fácil, y la biblioteca arma `https://x.supabase.co//rest/v1/...` con doble barra:
 * el portón de Supabase contesta "Invalid path specified in request URL", que no se parece
 * en nada a la causa y manda a buscar el problema al lado equivocado.
 */
const [email, nombre] = process.argv.slice(2).filter(a => !a.startsWith('--'))
const CONFIRMADO = process.argv.includes('--confirmo')

function salir(msg: string): never {
  console.error(`❌ ${msg}`)
  process.exit(1)
}

// Credenciales del `.env.local` —el que deja `npm run base`— o del ambiente; ver
// scripts/env-local.ts. Antes se leían a mano de dos variables, y por eso este script
// era el único que no podía decir a qué proyecto estaba por escribir.
const cred = credenciales()
if ('problema' in cred) salir(cred.problema)

if (!CONFIRMADO) salir(
  'Falta la bandera --confirmo\n'
  + '   Este script CREA un superadmin en la base seleccionada, que es la cuenta con\n'
  + '   acceso total. Correlo a propósito.')

if (!email || !nombre) salir(
  'Uso: npx tsx scripts/crear-primer-admin.mts <email> "<nombre y apellido>"')

if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) salir(`"${email}" no parece un email`)

/** Clave al azar, legible para dictarla pero no adivinable. */
function claveAlAzar(): string {
  // Sin caracteres que se confundan al leerlos en voz alta (l/I/1, O/0).
  const abc = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const bytes = randomBytes(16)
  const cuerpo = Array.from(bytes, b => abc[b % abc.length]).join('')
  // El símbolo y el dígito van fijos al final para cumplir cualquier política de complejidad.
  return `${cuerpo}7!`
}

// La referencia del proyecto no es secreta y es la última oportunidad de frenar si el
// `.env.local` quedó apuntando a otra base.
console.log(`\n🎯 proyecto ${cred.proyecto}\n`)

const admin = createClient(cred.url, cred.key, {
  auth: { persistSession: false, autoRefreshToken: false },
})

// ── 1. ¿La base ya tiene dueño? ─────────────────────────────────────────────
// Si ya hay staff, este script no corresponde: crear otro superadmin por fuera de la
// pantalla de Usuarios saltea las reglas de contención (nadie asigna un rol al que no
// llega, un administrador no toca la cuenta de un superadmin).
const { data: staff, error: errStaff } = await admin
  .from('profiles')
  .select('email, rol')
  .in('rol', ['superadmin', 'administrador', 'operador'])
  .limit(5)

if (errStaff) salir(
  `No se pudo consultar \`profiles\`: ${errStaff.message}\n`
  + '   ¿Corriste migrations/BOOTSTRAP.sql en esta base?')

if (staff && staff.length) {
  console.error('❌ Esta base ya tiene usuarios de staff:')
  for (const u of staff) console.error(`     · ${u.email} (${u.rol})`)
  console.error('\n   Este script es solo para el primer arranque. Para crear más usuarios,')
  console.error('   entrá a la app y usá la pantalla de Usuarios.')
  process.exit(1)
}

// ── 2. Crear el usuario ─────────────────────────────────────────────────────
const password = claveAlAzar()
console.log(`→ Creando superadministrador ${email} …`)

const { data: creado, error: errCrear } = await admin.auth.admin.createUser({
  email,
  password,
  // Sin esto queda esperando que confirme el mail y no puede entrar.
  email_confirm: true,
  user_metadata: { nombre, rol: 'superadmin' },
})
if (errCrear) salir(`No se pudo crear el usuario: ${errCrear.message}`)

// ── 3. El perfil ────────────────────────────────────────────────────────────
// Un trigger (`handle_new_user`) ya crea la fila, pero no necesariamente con el rol que
// queremos: se deja explícito, igual que hace la app.
const { error: errPerfil } = await admin.from('profiles').upsert({
  id: creado.user.id,
  email,
  nombre,
  rol: 'superadmin',
  cuenta_cte: null,
  debe_cambiar_clave: true,
  activo: true,
}, { onConflict: 'id' })

if (errPerfil) {
  console.error(`⚠️  El usuario se creó pero su perfil quedó mal: ${errPerfil.message}`)
  console.error(`   Borralo desde Supabase → Authentication → Users y volvé a correr esto.`)
  process.exit(1)
}

console.log(`
✅ Superadministrador creado.

   Usuario: ${email}
   Clave:   ${password}

   Esta clave se muestra UNA SOLA VEZ y no queda guardada en ningún lado.
   Anotala ahora. En el primer ingreso la app va a pedir cambiarla.
`)
