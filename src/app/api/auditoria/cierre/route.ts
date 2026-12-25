import { NextResponse } from 'next/server'
import { createClient, createAdminClient } from '@/lib/supabase/server'

/**
 * Deja constancia de que alguien cerró sesión.
 *
 * ── POR QUÉ NO LO PUEDE HACER EL MIDDLEWARE ────────────────────────────────
 * La apertura de sesión sí la detecta el middleware, porque hay pedidos después. El
 * cierre es lo contrario: después no hay ninguno. Hay que anotarlo ANTES de cerrar,
 * mientras la sesión todavía vale, y eso solo puede dispararlo el botón.
 *
 * ── QUIÉN CERRÓ LO DICE EL SERVIDOR ────────────────────────────────────────
 * Leyendo la sesión de la cookie, igual que en todo el resto. Del navegador no se acepta
 * ningún dato: un registro de auditoría que se puede falsificar es peor que no tenerlo,
 * porque da confianza sin fundamento.
 *
 * ── LO QUE ESTO NO CUBRE, Y HAY QUE SABERLO ────────────────────────────────
 * Solo registra el cierre POR EL BOTÓN. Quien cierra el navegador, apaga la máquina o
 * deja la sesión abierta hasta que caduca no deja línea de cierre: no hay nada que la
 * dispare. Entonces un `login` sin su `logout` NO significa que la persona siga adentro
 * — significa que no usó el botón, que es lo más común.
 */
export async function POST() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })

  const { data: perfil } = await supabase
    .from('profiles').select('rol, nombre').eq('id', user.id).single()

  const nombre = (perfil as any)?.nombre || user.email || 'sin nombre'

  // La policy de INSERT de `auditoria` pide `es_staff()`, y un usuario con rol cliente
  // no puede insertar su propia línea. La identidad ya quedó verificada arriba contra la
  // sesión real, así que la clave de servicio solo saltea la policy, no decide nada.
  const { error } = await createAdminClient().from('auditoria').insert({
    usuario_id: user.id,
    usuario_nombre: nombre,
    usuario_rol: (perfil as any)?.rol ?? null,
    actor: 'usuario',
    accion: 'logout',
    entidad: 'profiles',
    resumen: `${nombre} cerró sesión`,
  })
  if (error) {
    return NextResponse.json(
      { error: `No se pudo registrar el cierre: ${error.message}` },
      { status: 500 },
    )
  }

  return NextResponse.json({ ok: true })
}
