import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { esStaff } from '@/lib/roles'
import { costoDeCheque, type Origen } from '@/lib/cheques-tasa'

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
    .select('id,numero,importe,fecha_pago,fecha_emision,tipo,librador,banco,movimiento_id')
    .eq('estado', 'en_cartera')
    .order('fecha_pago', { ascending: true })
    .range(0, 999)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  const cheques = ((data ?? []) as any[]).map(c => ({ ...c, importe: Number(c.importe) || 0 }))

  // ── CUÁNTO COSTÓ CADA UNO ───────────────────────────────────────────────
  //
  // Sin esto, vender un cheque sería apretar un botón a ciegas: la pantalla diría cuánto
  // te pagan pero no cuánto te costó, que es la mitad de la decisión. Para una oficina
  // que vive del redescuento, el resultado de la venta ES la operación.
  //
  // El costo no está en el cheque: está en la operación que lo trajo. Una operación trae
  // N cheques y una sola cifra de lo pagado, así que se PRORRATEA por importe (decisión
  // del 30/11/2026). Es aproximado cuando los cheques de una misma tanda vencen en
  // fechas distintas, y por eso viaja `prorrateado` para que la pantalla lo pueda decir.
  const idsOrigen = Array.from(new Set(cheques.map(c => c.movimiento_id).filter(Boolean)))
  const origenes = new Map<string, Origen>()
  for (let i = 0; i < idsOrigen.length; i += 500) {
    const { data: movs } = await supabase
      .from('movimientos_caja').select('id,fecha,cheques,pesos')
      .in('id', idsOrigen.slice(i, i + 500))
    for (const m of ((movs ?? []) as unknown) as Origen[]) origenes.set(m.id, m)
  }

  return NextResponse.json({
    cheques: cheques.map(c => {
      const costo = costoDeCheque(c as any, origenes.get(c.movimiento_id) ?? null)
      return {
        ...c,
        pagado: costo ? costo.tasa.pagado : null,
        prorrateado: costo ? costo.prorrateado : false,
      }
    }),
  })
}
