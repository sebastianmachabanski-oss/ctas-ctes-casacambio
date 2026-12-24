import { NextResponse } from 'next/server'
import { createClient, createAdminClient } from '@/lib/supabase/server'
import { registrarAuditoria } from '@/lib/auditoria'

/**
 * Deja constancia de que alguien entró al sistema.
 *
 * ── POR QUÉ NO EXISTÍA ─────────────────────────────────────────────────────
 * La pantalla de Auditoría ofrece desde siempre el filtro "Ingreso al sistema", y
 * `AccionAuditoria` incluye `login`, pero NADIE escribía esa línea: el filtro no podía
 * devolver nada. Se descubrió el 24/12/2026 buscando cómo saber si un interesado había
 * entrado a la demostración.
 *
 * ── QUIÉN DICE QUIÉN ENTRÓ ─────────────────────────────────────────────────
 * El servidor, leyendo la sesión de la cookie. Del navegador NO se acepta ningún dato:
 * si el nombre viniera en el cuerpo del pedido, cualquiera podría dejar escrito que entró
 * otra persona, y un registro de auditoría que se puede falsificar es peor que no tenerlo
 * —da confianza sin fundamento—.
 *
 * ── POR QUÉ ESCRIBE CON LA CLAVE DE SERVICIO ───────────────────────────────
 * La policy de INSERT de `auditoria` pide `es_staff()`. Un usuario con rol cliente no
 * puede insertar su propia línea, y es justamente de los que más interesa saber cuándo
 * entran. La identidad ya quedó verificada arriba contra la sesión real, así que acá la
 * clave de servicio solo saltea la policy, no decide nada.
 */
export async function POST() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })

  const { data: perfil } = await supabase
    .from('profiles').select('rol, nombre').eq('id', user.id).single()

  const admin = createAdminClient()

  /**
   * Un ingreso cada cinco minutos como mucho.
   *
   * La pantalla llama acá al entrar, pero el pedido podría repetirse —doble clic, una
   * pestaña que se recarga, alguien llamando al endpoint a mano— y cien líneas iguales
   * en un minuto no agregan información: tapan la que importa. Cinco minutos es más que
   * suficiente para distinguir dos visitas de verdad.
   */
  const hace5min = new Date(Date.now() - 5 * 60 * 1000).toISOString()
  const { data: reciente } = await admin
    .from('auditoria')
    .select('id')
    .eq('usuario_id', user.id)
    .eq('accion', 'login')
    .gte('ts', hace5min)
    .limit(1)
  if (reciente && reciente.length > 0) return NextResponse.json({ ok: true, repetido: true })

  const nombre = (perfil as any)?.nombre || user.email || 'sin nombre'
  await registrarAuditoria(admin, {
    accion: 'login',
    entidad: 'profiles',
    usuarioId: user.id,
    usuarioNombre: nombre,
    usuarioRol: (perfil as any)?.rol ?? null,
    resumen: `${nombre} entró al sistema`,
  })

  return NextResponse.json({ ok: true })
}
