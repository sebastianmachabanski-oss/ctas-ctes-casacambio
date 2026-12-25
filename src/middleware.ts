import { createServerClient } from '@supabase/ssr'
import { createClient } from '@supabase/supabase-js'
import { NextResponse, type NextRequest } from 'next/server'
import { esAdmin } from '@/lib/roles'
import { rutaActiva } from '@/lib/configuracion'

/**
 * El identificador de la sesión, sacado del token de acceso.
 *
 * El token es un JWT: tres partes separadas por punto, la del medio es el contenido en
 * base64url. Acá SOLO se lee —no se valida nada—, porque la validación ya la hizo
 * `getUser()` contra Supabase unas líneas más abajo. Si el formato no es el esperado
 * devuelve null y no se registra: es preferible perder una línea de auditoría a romper
 * la navegación de todo el sistema por un token raro.
 *
 * Se decodifica a mano con `atob` porque el middleware corre en el runtime Edge, donde
 * no existe `Buffer`.
 */
function idDeSesion(token: string | undefined): string | null {
  if (!token) return null
  try {
    const cuerpo = token.split('.')[1]
    if (!cuerpo) return null
    const json = atob(cuerpo.replace(/-/g, '+').replace(/_/g, '/'))
    const claims = JSON.parse(json)
    return typeof claims?.session_id === 'string' ? claims.session_id : null
  } catch { return null }
}

export async function middleware(request: NextRequest) {
  // Las funciones de Netlify (p.ej. sync-background) manejan su propia autenticación
  // —el cron valida SYNC_SECRET— y no deben pasar por el redirect a /login.
  if (request.nextUrl.pathname.startsWith('/.netlify/')) {
    return NextResponse.next()
  }

  let supabaseResponse = NextResponse.next({ request })

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() { return request.cookies.getAll() },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
          supabaseResponse = NextResponse.next({ request })
          cookiesToSet.forEach(({ name, value, options }) => supabaseResponse.cookies.set(name, value, options))
        },
      },
    }
  )

  const { data: { user } } = await supabase.auth.getUser()
  const { pathname } = request.nextUrl

  // Rutas públicas
  if (pathname === '/login') {
    if (user) return NextResponse.redirect(new URL('/dashboard', request.url))
    return supabaseResponse
  }

  // Requiere autenticación.
  //
  // Para /api la respuesta correcta es 401, NO un redirect a /login. Quien llama ahí es
  // código, no una persona: el 302 se sigue solo y devuelve el HTML del login con estado
  // 200, así que el que llamó cree que salió todo bien. Así falló en silencio el registro
  // de ingreso el 24/12/2026 — no había error en ningún lado, simplemente no se escribía.
  if (!user) {
    return pathname.startsWith('/api/')
      ? NextResponse.json({ error: 'No autorizado' }, { status: 401 })
      : NextResponse.redirect(new URL('/login', request.url))
  }

  // Usar service role para evitar problemas de RLS recursiva
  const admin = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  )
  const { data: profile } = await admin
    .from('profiles').select('rol, nombre, activo, debe_cambiar_clave').eq('id', user.id).single()

  // Cuenta inactiva
  if (!profile || !profile.activo) {
    await supabase.auth.signOut()
    return NextResponse.redirect(new URL('/login?error=cuenta_inactiva', request.url))
  }

  // Forzar cambio de clave — solo se puede ir a /dashboard/mi-cuenta
  if (profile.debe_cambiar_clave && !pathname.startsWith('/dashboard/mi-cuenta')) {
    return NextResponse.redirect(new URL('/dashboard/mi-cuenta?forzado=1', request.url))
  }

  // Solo administrador/superadmin pueden acceder a /admin
  if (pathname.startsWith('/dashboard/admin') && !esAdmin(profile.rol)) {
    return NextResponse.redirect(new URL('/dashboard', request.url))
  }

  // Módulos apagados en esta instalación (ver src/lib/configuracion.ts).
  //
  // Va ACÁ y no en cada pantalla por dos razones. Primero, es un solo lugar: una pantalla
  // nueva de un módulo apagado queda cubierta sola, sin que nadie se acuerde de agregarle
  // la guarda. Segundo, esconder la opción del menú NO apaga nada — con la URL en la mano
  // se entra igual, y el módulo seguiría existiendo para quien la tenga.
  //
  // No es una barrera de seguridad: el rol ya decidió qué puede ver esta persona. Es una
  // decisión de producto —qué contrató este cliente— y por eso manda al panel en lugar de
  // dar un error.
  if (!rutaActiva(pathname)) {
    return NextResponse.redirect(new URL('/dashboard', request.url))
  }

  // ── APERTURA DE SESIÓN ────────────────────────────────────────────────────
  //
  // Se registra cuándo se ABRE una sesión, no cuándo se abre la aplicación. Son cosas
  // distintas y la diferencia costó dos intentos:
  //
  //   24/12  la línea la escribía la pantalla de ingreso. Solo quedaba registrado quien
  //          completaba el formulario, y la sesión queda abierta en el navegador: de
  //          alguien que entra todos los días quedaba una línea cada varias semanas.
  //   25/12  se pasó a contar "visitas" por inactividad. Medía el uso, no la sesión, y
  //          no era lo pedido.
  //
  // Esto mira el IDENTIFICADOR DE SESIÓN que viaja adentro del token. Cambia cuando
  // Supabase crea una sesión nueva, o sea cuando alguien se autenticó de verdad — da lo
  // mismo si tipeó la clave o se la puso el navegador, que era el punto—. Mientras la
  // sesión siga viva, por más que se cierre y se abra la aplicación, es la misma y no
  // se registra de nuevo.
  //
  // La cookie guarda la última sesión registrada. Si falta —navegación privada, cookies
  // borradas— la consulta a la base lo resuelve: busca si esa misma sesión ya quedó
  // anotada. Por eso el identificador va en `datos_despues` y no solo en el texto.
  //
  // Va DESPUÉS de todas las guardas, sobre el camino que de verdad entra: si estuviera
  // antes, los redirects perderían la cookie y escribirían de más.
  const { data: { session } } = await supabase.auth.getSession()
  const sesionId = idDeSesion(session?.access_token)

  if (sesionId && request.cookies.get('sesion')?.value !== sesionId) {
    try {
      const { data: ya } = await admin
        .from('auditoria')
        .select('id')
        .eq('usuario_id', user.id)
        .eq('accion', 'login')
        .eq('datos_despues->>sesion', sesionId)
        .limit(1)

      if (!ya || ya.length === 0) {
        const nombre = (profile as any).nombre || user.email || 'sin nombre'
        await admin.from('auditoria').insert({
          usuario_id: user.id,
          usuario_nombre: nombre,
          usuario_rol: profile.rol,
          actor: 'usuario',
          accion: 'login',
          entidad: 'profiles',
          resumen: `${nombre} abrió sesión`,
          datos_despues: { sesion: sesionId },
        })
      }
      supabaseResponse.cookies.set('sesion', sesionId, {
        httpOnly: true, sameSite: 'lax', path: '/', maxAge: 60 * 60 * 24 * 30,
      })
    } catch { /* el sistema se usa igual: esto es un registro, no una barrera */ }
  }

  return supabaseResponse
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|\\.netlify|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)'],
}
