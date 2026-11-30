import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { esStaff } from '@/lib/roles'

// Los cheques que la casa tiene en cartera, para elegir cuáles entrega (30/11/2026).
//
// POR QUÉ UNA RUTA Y NO UN DATO DE LA PÁGINA
// La pantalla de Nueva operación es la más usada del sistema y en la enorme mayoría de
// las cargas no hay un cheque de por medio. Traer la cartera entera en cada visita le
// agregaría latencia a todas para servir a unas pocas, así que se pide recién cuando la
// operación entrega cheques.
//
// SOLO `en_cartera`: un cheque depositado está en el banco y no se puede entregar.

export const dynamic = 'force-dynamic'

export async function GET() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })

  const { data: profile } = await supabase
    .from('profiles').select('rol').eq('id', user.id).single()
  if (!esStaff((profile as any)?.rol))
    return NextResponse.json({ error: 'Sin permisos' }, { status: 403 })

  // La cartera activa de una casa de cambio son cientos de cheques, no cientos de miles:
  // traerla entera es barato y es la única forma de que el buscador del selector sirva.
  const { data, error } = await supabase
    .from('cheques')
    .select('id,numero,importe,fecha_pago,fecha_emision,tipo,librador,banco')
    .eq('estado', 'en_cartera')
    .order('fecha_pago', { ascending: true })
    .range(0, 999)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  return NextResponse.json({
    cheques: ((data ?? []) as any[]).map(c => ({ ...c, importe: Number(c.importe) || 0 })),
  })
}
