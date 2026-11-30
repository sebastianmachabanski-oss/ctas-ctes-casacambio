import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { esStaff } from '@/lib/roles'
import type { Cheque } from '@/lib/cheques'
import {
  registrarSalidaDeCheques, borrarSalidaDeCheques, registrarEgresoCuenta, registrarGasto,
} from '@/lib/cheques-movimiento'

// Endosar un cheque (30/11/2026).
//
// QUÉ ES
// Transferirle la propiedad del cheque a un tercero firmándolo al dorso. No es cobrarlo
// ni venderlo: es usarlo como MEDIO DE PAGO. En vez de darle plata al proveedor se le da
// un documento que alguien más le va a pagar.
//
// POR QUÉ NO ALCANZA CON CAMBIAR EL ESTADO
// Hasta hoy endosar solo movía el estado: el cheque salía de la cartera y del calendario
// y la caja no se enteraba. No quedaba registro de a quién, contra qué ni por cuánto.
//
// LOS TRES CASOS, Y POR QUÉ ESTE ENDPOINT CUBRE UNO
// En la acreditación y el rechazo la contrapartida siempre era pesos; acá depende de qué
// se pagó:
//   1. Cancelar saldo de un proveedor con cuenta corriente  ← este endpoint
//   2. Pagar un gasto                                        ← este endpoint
//   3. Entregarlo como pago de una compra de moneda          ← ya funciona por Nueva
//      operación, con CHEQUES como moneda externa; lo único que falta ahí es poder decir
//      CUÁLES cheques se entregaron.
//
// EL IMPORTE NO ES EL NOMINAL
// Si el proveedor lo toma "al 95", se entrega un cheque de 100.000 para cancelar 95.000
// de deuda. La cotización es 0,95 y la ganancia son 7.000 sobre los 88.000 que se
// pusieron. Por eso se pregunta cuánto reconocieron.
//
// LA GARANTÍA
// El endosante responde solidariamente salvo endoso sin garantía, así que el cheque puede
// seguir siendo exposición de la casa después de entregarlo. Se guarda en
// `cheques.endoso_con_garantia` y lo usa `siguenSiendoRiesgo`.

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
  // A quién se le entrega: una cuenta corriente (caso 1) o el concepto del gasto que se
  // está pagando (caso 2). Los dos viajan en `cuenta` porque los dos son "a nombre de
  // quién sale el cheque"; lo que cambia es contra qué se registra.
  const cuenta = typeof body.cuenta === 'string' ? body.cuenta.trim() : ''
  const destino: 'cuenta' | 'gasto' = body.destino === 'gasto' ? 'gasto' : 'cuenta'
  const importe = Number(body.importe)
  const conGarantia = body.conGarantia !== false

  const hoy = new Date().toISOString().slice(0, 10)
  const fecha = typeof body.fecha === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.fecha)
    ? body.fecha
    : hoy

  if (!id) return NextResponse.json({ error: 'Falta el cheque' }, { status: 400 })
  if (!cuenta) return NextResponse.json({
    error: destino === 'gasto'
      ? 'Escribí el concepto del gasto que estás pagando'
      : 'Elegí a quién se lo endosás',
  }, { status: 400 })
  if (fecha > hoy)
    return NextResponse.json({ error: 'La fecha no puede ser futura' }, { status: 400 })
  if (!(importe > 0))
    return NextResponse.json({ error: 'El importe reconocido tiene que ser mayor a cero' }, { status: 400 })

  const { data: filaCheque, error: errorLectura } = await supabase
    .from('cheques').select('id,numero,importe,estado').eq('id', id).maybeSingle()
  if (errorLectura) return NextResponse.json({ error: errorLectura.message }, { status: 500 })
  if (!filaCheque) return NextResponse.json({ error: 'El cheque ya no existe' }, { status: 409 })

  const cheque = filaCheque as unknown as Pick<Cheque, 'id' | 'numero' | 'importe' | 'estado'>
  if (cheque.estado !== 'en_cartera')
    return NextResponse.json({
      error: `Solo se endosa un cheque en cartera, y este está ${cheque.estado}. `
        + 'Actualizá la pantalla.',
    }, { status: 409 })

  const nominal = Number(cheque.importe) || 0
  if (!(nominal > 0))
    return NextResponse.json({ error: 'El cheque no tiene importe' }, { status: 400 })

  // Reconocer MÁS que el nominal no existe: nadie toma un cheque de 100.000 como si
  // valiera 110.000. Casi siempre es un tipeo, y se corta antes de mover plata.
  if (importe > nominal * 1.0000001)
    return NextResponse.json({
      error: 'No te pueden reconocer más que el nominal del cheque.',
    }, { status: 400 })

  const autor = (profile as any)?.nombre ?? user.email ?? 'app'
  const referencia = `Endoso del cheque ${cheque.numero} a ${cuenta} · ${cheque.id}`
  const esGasto = destino === 'gasto'

  // ── 1. El cheque sale de la cartera ─────────────────────────────────────
  const salida = await registrarSalidaDeCheques(supabase, {
    fecha, cliente: cuenta, nominal, cotizacion: importe / nominal, referencia, autor,
  })
  if ('error' in salida) return NextResponse.json({ error: salida.error }, { status: 500 })

  // ── 2. La contrapartida ─────────────────────────────────────────────────
  //
  // Los dos casos entran los mismos pesos por la salida del cheque y los sacan enseguida,
  // así que la caja de pesos no se mueve. Lo que cambia es contra qué:
  //
  //   · cuenta → EGRESAN en la cuenta del proveedor, que le baja la deuda. No es INGRESAN:
  //     en la planilla un EGRESAN deja la cuenta en positivo, que es la casa pagando. El
  //     signo lo pone el motor, nunca se arma a mano.
  //   · gasto  → GASTOS en pesos por el mismo importe, con el concepto que se escribió.
  const contrapartida = esGasto
    ? await registrarGasto(supabase, {
      fecha, concepto: cuenta, monto: importe, referencia, autor,
    })
    : await registrarEgresoCuenta(supabase, {
      fecha, cuenta, monto: importe, referencia, autor,
    })
  if ('error' in contrapartida) {
    await borrarSalidaDeCheques(supabase, salida.id)
    return NextResponse.json({
      error: `${contrapartida.error}. La salida del cheque se deshizo; no quedó nada a medias.`,
    }, { status: 500 })
  }

  // ── 3. Recién ahora el estado ───────────────────────────────────────────
  const { error: errorEstado } = await (supabase as any)
    .from('cheques')
    .update({ estado: 'endosado', endoso_con_garantia: conGarantia })
    .eq('id', cheque.id)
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
    estado: 'endosado',
    movimiento_id: salida.id,
    notas: (esGasto ? `Endosado para pagar ${cuenta}` : `Endosado a ${cuenta}`)
      + ` por $ ${monto}`
      + (conGarantia ? ' · con garantía' : ' · sin garantía'),
    creado_por: user.id,
  })
  if (errorEvento)
    return NextResponse.json({
      error: 'El endoso se registró pero no se pudo guardar el historial: ' + errorEvento.message,
    }, { status: 500 })

  return NextResponse.json({ ok: true, importe, conGarantia })
}
