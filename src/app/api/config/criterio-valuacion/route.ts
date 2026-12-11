import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { veGanancias } from '@/lib/roles'
import { registrarAuditoria } from '@/lib/auditoria'
import { PARES, type ParKey } from '@/lib/ganancias-composicion'
import {
  CLAVE_CRITERIO, leerCriterio, paraGuardar, describirCriterio,
} from '@/lib/ganancias-criterio'

/**
 * Cómo valúa esta casa lo que compró y todavía no vendió. Solo superadmin.
 *
 * ── POR QUÉ SOLO SUPERADMIN ────────────────────────────────────────────────
 * Es una decisión contable que cambia el resultado informado, y el resultado lo ve
 * únicamente quien tiene Ganancias. Un administrador que no puede mirar el número tampoco
 * tiene por qué poder cambiar cómo se calcula.
 *
 * ── POR QUÉ SE AUDITA ──────────────────────────────────────────────────────
 * Cambiar el criterio mueve el resultado de TODOS los períodos hacia atrás: el mes que el
 * cliente dio por cerrado pasa a mostrar otro número, y sin registro nadie puede explicar
 * después por qué. Queda quién lo cambió, cuándo, y el antes y el después de cada moneda.
 */
export async function PATCH(request: Request) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })

  const { data: profile } = await supabase
    .from('profiles').select('rol,nombre').eq('id', user.id).single()
  const rol = (profile as any)?.rol
  if (!veGanancias(rol)) return NextResponse.json(
    { error: 'Solo un superadmin puede cambiar el criterio de valuación' }, { status: 403 })

  const body = await request.json().catch(() => ({}))

  // Se pasa por `leerCriterio` antes de guardar: valida, completa lo que falte y aplica
  // la regla de los cheques. Guardar el cuerpo tal como llegó dejaría entrar un criterio
  // inválido que recién se notaría al mostrar el número.
  const nuevo = leerCriterio(body?.criterio)

  // Lo anterior, para el registro. Se lee ANTES de escribir, que es la única forma de
  // tenerlo.
  const { data: previo } = await supabase
    .from('app_config').select('value').eq('key', CLAVE_CRITERIO).maybeSingle()
  const antes = leerCriterio((previo as { value: unknown } | null)?.value)

  const { error } = await (supabase as any).from('app_config').upsert(
    { key: CLAVE_CRITERIO, value: paraGuardar(nuevo), updated_at: new Date().toISOString() },
    { onConflict: 'key' },
  )
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  // Qué monedas cambiaron de verdad: auditar "se guardó" sin decir qué se movió no sirve
  // para contestar la pregunta que se le va a hacer al log, que es por qué cambió un mes.
  const cambiadas = PARES.filter((par: ParKey) =>
    antes[par].resid !== nuevo[par].resid
    || Math.abs(antes[par].margen - nuevo[par].margen) > 1e-9)

  if (cambiadas.length) {
    await registrarAuditoria(supabase, {
      accion: 'config',
      entidad: 'app_config',
      usuarioId: user.id,
      usuarioNombre: (profile as any)?.nombre ?? user.email ?? 'app',
      usuarioRol: rol,
      resumen: 'Criterio de valuación del stock · '
        + cambiadas.map(par => `${par}: ${describirCriterio(nuevo, par)}`).join(' · '),
      campos: cambiadas,
      datosAntes: paraGuardar(antes),
      datosDespues: paraGuardar(nuevo),
    })
  }

  return NextResponse.json({ ok: true, criterio: paraGuardar(nuevo), cambiadas })
}
