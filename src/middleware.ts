import { createServerClient } from '@supabase/ssr'
import { createClient } from '@supabase/supabase-js'
import { NextResponse, type NextRequest } from 'next/server'
import { esAdmin } from '@/lib/roles'
import { rutaActiva } from '@/lib/configuracion'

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

  // ── CADA VEZ QUE ALGUIEN INGRESA ──────────────────────────────────────────
  //
  // Se registra el INGRESO, no el tecleo de la contraseña.
  //
  // La primera versión (24/12/2026) escribía la línea desde la pantalla de ingreso, o
  // sea solo cuando alguien completaba el formulario. Pero la sesión queda abierta en el
  // navegador: el usuario abre la app al otro día y entra directo, sin pasar por ahí.
  // Con ese diseño, de alguien que usa el sistema todos los días quedaba una línea cada
  // varias semanas —cuando se le vencía la sesión—, y la pantalla de Auditoría decía
  // justo lo contrario de lo que pasaba.
  //
  // Acá no hay forma de que se escape: el middleware corre en cada pedido.
  //
  // ── QUÉ CUENTA COMO UN INGRESO ────────────────────────────────────────────
  // Con la clave guardada en el navegador no existe un evento de "login": la persona
  // simplemente abre la aplicación. Entonces se cuenta un ingreso cada vez que vuelve
  // después de 30 minutos sin actividad.
  //
  // Es la misma definición que usa cualquier medidor de visitas, y da lo que uno
  // esperaría: quien trabaja toda la mañana deja UNA línea, no doscientas; quien vuelve
  // después del mediodía deja otra. Registrar cada pedido sería ilegible, y una por día
  // se perdía la vuelta de la tarde (25/12/2026, a pedido del usuario).
  //
  // La cookie es la que mide la inactividad: se renueva en cada pedido, así que mientras
  // la persona navegue nunca vence. La consulta a la base la respalda, para cuando la
  // cookie no está —navegación privada, cookies borradas, dos pedidos en paralelo al
  // abrir—, y es la que evita la línea duplicada.
  //
  // Va DESPUÉS de todas las guardas, sobre el camino que de verdad entra: si estuviera
  // antes, los redirects perderían la cookie y escribirían de más.
  const MINUTOS_DE_VISITA = 30

  if (!request.cookies.get('visita')) {
    try {
      const desde = new Date(Date.now() - MINUTOS_DE_VISITA * 60 * 1000).toISOString()
      const { data: ya } = await admin
        .from('auditoria')
        .select('id')
        .eq('usuario_id', user.id)
        .eq('accion', 'login')
        .gte('ts', desde)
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
          resumen: `${nombre} ingresó al sistema`,
        })
      }
    } catch { /* el sistema se usa igual: esto es un registro, no una barrera */ }
  }

  // Se renueva SIEMPRE, haya hecho falta escribir o no: es lo que hace que la ventana
  // corra con la actividad en lugar de vencer a los 30 minutos de haber entrado.
  supabaseResponse.cookies.set('visita', '1', {
    httpOnly: true, sameSite: 'lax', path: '/', maxAge: MINUTOS_DE_VISITA * 60,
  })

  return supabaseResponse
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|\\.netlify|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)'],
}
