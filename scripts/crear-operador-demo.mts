/**
 * Crea el usuario con rol OPERADOR de la base de demostración.
 *
 *   npm run base demo                                   ← apuntar a la base de demo
 *   npx tsx scripts/crear-operador-demo.mts --confirmo-que-es-una-base-de-demo
 *
 * PARA QUÉ (anotado el 3/12/2026, hecho el 17/12/2026)
 * La base de demo tenía dos usuarios: el superadmin y el cliente. Faltaba el del medio, y
 * hace falta por dos razones distintas:
 *
 *   Para MOSTRAR. "¿Y qué ve mi empleado?" se contesta mucho mejor entrando como él que
 *   explicándolo: se ve que el menú no tiene Ganancias, ni Usuarios, ni Auditoría, y que
 *   no puede editar ni borrar transacciones. Es el mismo recurso que ya usa el video al
 *   entrar como cliente.
 *
 *   Para PROBAR. Es el último caso del circuito de cheques que quedó sin verificar: qué
 *   puede y qué no puede hacer un operador en la cartera. Conviene saberlo antes de que
 *   lo pregunten, no durante una demostración.
 *
 * NO PIDE CAMBIAR LA CLAVE EN EL PRIMER INGRESO
 * `debe_cambiar_clave` va en false a propósito, igual que en el usuario cliente: frenar
 * el primer ingreso con el formulario de cambio de contraseña, delante del interesado,
 * arruina el momento.
 *
 * SE PUEDE CORRER DE NUEVO. Si el usuario ya existe le repone la clave en vez de fallar,
 * que es lo que hace falta cada vez que se rehace la base de demostración.
 */
import { createClient } from '@supabase/supabase-js'
import { credenciales } from './env-local'
import { OPERADORES, pareceBaseDeDemo } from './elenco-demo'

const CONFIRMADO = process.argv.includes('--confirmo-que-es-una-base-de-demo')

/** El nombre sale del elenco: es uno de los que ya firman el registro de auditoría. */
const NOMBRE = process.env.DEMO_OPERADOR_NOMBRE?.trim()
  || OPERADORES.find(o => o.rol === 'operador')?.nombre
  || 'Operador Demo'
const EMAIL = process.env.DEMO_OPERADOR_USUARIO?.trim() || 'operador@ejemplo.com'
/** Fija y conocida a propósito: es una base de demostración, no hay nada que proteger. */
const CLAVE = process.env.DEMO_OPERADOR_CLAVE?.trim() || 'Demo1234!'

function salir(msg: string): never { console.error(`❌ ${msg}`); process.exit(1) }

const cred = credenciales()
if ('problema' in cred) salir(cred.problema)
if (!CONFIRMADO) salir(
  'Falta la bandera --confirmo-que-es-una-base-de-demo\n'
  + '   Este script crea un usuario que puede entrar al sistema. Escribila entera.')

const db = createClient(cred.url, cred.key, {
  auth: { persistSession: false, autoRefreshToken: false },
})

/**
 * Se anuncia a qué base se va a escribir, y se da tiempo a cortar.
 *
 * Las guardas automáticas cubren el caso peligroso —una base con datos reales adentro—
 * pero no pueden cubrir uno: una base RECIÉN CREADA para un cliente nuevo está vacía, y
 * una base vacía pasa todas las comprobaciones. Lo único que sabe la diferencia es la
 * persona que está mirando.
 */
async function avisarDestino() {
  console.log(`\n⚠️  Se va a ESCRIBIR en el proyecto: ${cred.proyecto}`)
  console.log('   Si no es la base de DEMOSTRACIÓN, cortá ahora con Ctrl+C.')
  if (process.argv.includes('--sin-espera')) return
  for (let i = 5; i > 0; i--) {
    process.stdout.write(`\r   Empezando en ${i}… `)
    await new Promise(r => setTimeout(r, 1000))
  }
  process.stdout.write('\r                        \r')
}

await avisarDestino()

// ── Guarda: ¿esta base es la de demostración? ───────────────────────────────
const { data: filas, error: errCuentas } = await db
  .from('movimientos_caja')
  .select('cliente')
  .eq('tipo', 'CTA CTE')
  .limit(2000)
if (errCuentas) salir(`No se pudo leer movimientos_caja: ${errCuentas.message}`)

const motivo = pareceBaseDeDemo((filas ?? []).map((f: any) => f.cliente))
if (motivo) salir(`${motivo}`)

// ── Crear el usuario ────────────────────────────────────────────────────────
const { data: existentes } = await db.from('profiles').select('id').eq('email', EMAIL).maybeSingle()

let id = (existentes as any)?.id as string | undefined

if (id) {
  const { error } = await db.auth.admin.updateUserById(id, { password: CLAVE })
  if (error) salir(`No se pudo reponer la clave: ${error.message}`)
  console.log('ℹ️  El usuario ya existía: se le repuso la clave.')
} else {
  const { data, error } = await db.auth.admin.createUser({
    email: EMAIL,
    password: CLAVE,
    email_confirm: true,
    user_metadata: { nombre: NOMBRE, rol: 'operador' },
  })
  if (error) salir(`No se pudo crear el usuario: ${error.message}`)
  id = data.user.id
}

// `cuenta_cte` va en null: un operador es de la casa, no es un cliente con cuenta. Si
// quedara cargada, el sistema lo trataría como titular de esa cuenta.
const { error: errPerfil } = await db.from('profiles').upsert({
  id,
  email: EMAIL,
  nombre: NOMBRE,
  rol: 'operador',
  cuenta_cte: null,
  activo: true,
  debe_cambiar_clave: false,
}, { onConflict: 'id' })
if (errPerfil) salir(`No se pudo guardar el perfil: ${errPerfil.message}`)

console.log(`
✅ Operador de demostración listo

   Usuario:  ${EMAIL}
   Clave:    ${CLAVE}
   Nombre:   ${NOMBRE}
   Rol:      operador

   Entrando con él, el menú NO tiene Ganancias, ni Usuarios, ni Auditoría, y las
   transacciones no se pueden editar ni borrar. Es la respuesta a "¿y qué ve mi empleado?".
`)
