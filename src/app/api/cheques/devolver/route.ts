import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { esStaff } from '@/lib/roles'
import type { Cheque } from '@/lib/cheques'
import {
  registrarSalidaDeCheques, borrarSalidaDeCheques, registrarEgresoCuenta,
} from '@/lib/cheques-movimiento'

// Devolver un cheque de la cartera (30/11/2026).
//
// EL CLIENTE SE ARREPIENTE, O LA CASA NO LO QUIERE
// Se le devuelve el papel al cliente que lo descontó y él devuelve la plata que se le
// adelantó. No rebotó nada: la operación se deshace.
//
// ES DISTINTO DE LA DEVOLUCIÓN QUE SALE DE UN RECHAZO
// Ahí el cheque no se pagó y el cliente DEBE el nominal, porque endosó un documento y
// garantizó que se cobraba. Acá no pasó nada malo: lo que corresponde devolver es lo que
// se adelantó, ni más ni menos. Por eso el importe arranca en el COSTO y no en el
// nominal, al revés que en el rechazo.
//
// LA GANANCIA SALE SOLA
// El cheque sale a cotización = devuelto / nominal. Si devuelve exactamente lo que se le
// dio, esa cotización es la de compra, el spread es cero y la casa no gana ni pierde —que
// es lo correcto: deshizo la operación. Si devuelve algo más por los días que la casa
// estuvo sin la plata, la diferencia aparece como ganancia sin ninguna cuenta aparte.

export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })

  const { data: profile } = await supabase
    .from('profiles').select('rol,nombre').eq('id', user.id).single()
  if (!esStaff((profile as any)?.rol))
    return NextResponse.json({ error: 'Solo el personal puede operar la cartera de cheques' }, { status: 403 })

  const body = await request.json().catch(() => ({}))
  const id = typeof body.id === 'string' ? body.id : ''
  const destino: 'efectivo' | 'cuenta' = body.destino === 'cuenta' ? 'cuenta' : 'efectivo'
  const cuenta = typeof body.cuenta === 'string' ? body.cuenta.trim() : ''
  const importe = Number(body.importe)

  const hoy = new Date().toISOString().slice(0, 10)
  const fecha = typeof body.fecha === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.fecha)
    ? body.fecha
    : hoy

  if (!id) return NextResponse.json({ error: 'Falta el cheque' }, { status: 400 })
  if (fecha > hoy)
    return NextResponse.json({ error: 'La fecha no puede ser futura' }, { status: 400 })
  if (!(importe > 0))
    return NextResponse.json({ error: 'El importe devuelto tiene que ser mayor a cero' }, { status: 400 })
  if (destino === 'cuenta' && !cuenta)
    return NextResponse.json({ error: 'Elegí la cuenta corriente a debitar' }, { status: 400 })

  const { data: filaCheque, error: errorLectura } = await supabase
    .from('cheques').select('id,numero,importe,estado').eq('id', id).maybeSingle()
  if (errorLectura) return NextResponse.json({ error: errorLectura.message }, { status: 500 })
  if (!filaCheque) return NextResponse.json({ error: 'El cheque ya no existe' }, { status: 409 })

  const cheque = filaCheque as unknown as Pick<Cheque, 'id' | 'numero' | 'importe' | 'estado'>
  if (cheque.estado !== 'en_cartera')
    return NextResponse.json({
      error: `Solo se devuelve un cheque en cartera, y este está ${cheque.estado}. `
        + (cheque.estado === 'rechazado'
          ? 'Un rechazado se resuelve desde su propio panel.'
          : 'Actualizá la pantalla.'),
    }, { status: 409 })

  const nominal = Number(cheque.importe) || 0
  if (!(nominal > 0))
    return NextResponse.json({ error: 'El cheque no tiene importe' }, { status: 400 })

  // Recuperar más que el nominal al devolver un cheque sano no es una operación: el
  // cliente nunca va a pagar más de lo que el papel vale. Casi siempre es un tipeo.
  if (importe > nominal * 1.0000001)
    return NextResponse.json({
      error: 'No se puede recibir más que el nominal del cheque.',
    }, { status: 400 })

  const autor = (profile as any)?.nombre ?? user.email ?? 'app'
  const referencia = `Devolución del cheque ${cheque.numero} · ${cheque.id}`

  // ── 1. El cheque sale de la cartera ─────────────────────────────────────
  const salida = await registrarSalidaDeCheques(supabase, {
    fecha,
    cliente: destino === 'cuenta' ? cuenta : (body.cliente || 'DEVOLUCIÓN DE CHEQUE'),
    nominal,
    cotizacion: importe / nominal,
    referencia,
    autor,
  })
  if ('error' in salida) return NextResponse.json({ error: salida.error }, { status: 500 })

  // ── 2. De dónde vuelve la plata ─────────────────────────────────────────
  // En efectivo no hace falta nada más: la salida ya la hizo entrar a la caja. Contra
  // cuenta corriente, además un EGRESAN que lo deja debiendo, y los pesos se cancelan.
  if (destino === 'cuenta') {
    const egreso = await registrarEgresoCuenta(supabase, {
      fecha, cuenta, monto: importe, referencia, autor,
    })
    if ('error' in egreso) {
      await borrarSalidaDeCheques(supabase, salida.id)
      return NextResponse.json({
        error: `${egreso.error}. La salida del cheque se deshizo; no quedó nada a medias.`,
      }, { status: 500 })
    }
  }

  // ── 3. Recién ahora el estado ───────────────────────────────────────────
  const { error: errorEstado } = await (supabase as any)
    .from('cheques').update({ estado: 'devuelto' }).eq('id', cheque.id)
  if (errorEstado) {
    await borrarSalidaDeCheques(supabase, salida.id)
    return NextResponse.json({
      error: `${errorEstado.message} — los movimientos se deshicieron.`,
    }, { status: 500 })
  }

  const monto = importe.toLocaleString('es-AR', { minimumFractionDigits: 2 })
  const { error: errorEvento } = await (supabase as any).from('cheques_eventos').insert({
    cheque_id: cheque.id,
    fecha,
    estado: 'devuelto',
    movimiento_id: salida.id,
    notas: destino === 'cuenta'
      ? `Devuelto al cliente · $ ${monto} debitados en la cuenta de ${cuenta}`
      : `Devuelto al cliente · repuso $ ${monto} en efectivo`,
    creado_por: user.id,
  })
  if (errorEvento)
    return NextResponse.json({
      error: 'La devolución se registró pero no se pudo guardar el historial: ' + errorEvento.message,
    }, { status: 500 })

  return NextResponse.json({ ok: true, importe, destino })
}
