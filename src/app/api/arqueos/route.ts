import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { esStaff } from '@/lib/roles'
import { registrarAuditoria } from '@/lib/auditoria'
import {
  MONEDAS_ARQUEO, SIMBOLO_ARQUEO, estadoDeArqueo, diferenciaDe, describirArqueo,
  conteoCoherente, sumaDelConteo,
  type MonedaArqueo, type MonedaContada, type RestoDelArqueo,
} from '@/lib/arqueo'

/**
 * Registrar un arqueo de caja.
 *
 * ── LO QUE NO SE CONTÓ NO SE DA POR BUENO SOLO ─────────────────────────────
 * El cuerpo trae `resto`: qué hacer con las monedas que quedaron sin conteo. Sin ese
 * dato, quedan como NO verificadas y el arqueo sale `parcial`. Darlas por buenas es una
 * afirmación del operador —"las revisé, están bien"— y acá no se supone.
 *
 * ── QUIÉN PUEDE ────────────────────────────────────────────────────────────
 * Cualquiera del staff. Contar la caja es trabajo del mostrador, y exigir un
 * administrador haría que el arqueo se registre al día siguiente o nunca.
 *
 * ── NO SE PUEDE BORRAR NI EDITAR ───────────────────────────────────────────
 * Hay POST y nada más, y la base no tiene policy de update ni de delete. Un arqueo es el
 * registro de lo que alguien vio: si se pudiera borrar, el faltante del viernes se
 * arregla borrando el arqueo del jueves. Un arqueo equivocado se corrige haciendo otro.
 *
 * ── EL SALDO DEL SISTEMA LO CALCULA EL SERVIDOR ────────────────────────────
 * Llega el conteo, no el saldo contra el que se compara. Si el navegador mandara los dos,
 * un arqueo podría guardarse diciendo que cuadra contra un saldo que nunca existió —por
 * un error, o a propósito—. Acá se vuelve a pedir a la base, igual que hace la pantalla
 * de Inicio: el total de cada moneda menos lo que está en la calle.
 */
/** Las columnas de `movimientos_caja` donde vive cada moneda. */
const COL: Record<MonedaArqueo, string> = {
  PESOS: 'pesos', DOLARES: 'dolares', EUROS: 'euros',
  REALES: 'reales', USDT: 'usdt', LIBRAS: 'libras',
}

/**
 * El saldo EN CAJA de cada moneda: todo lo que pasó, menos lo que está en la calle.
 *
 * SIN período, a propósito. Las tarjetas de Inicio responden al que esté elegido arriba
 * —si está en "Día", muestran lo que se movió hoy—, y contra eso un arqueo daría
 * diferencia siempre. Lo que se cuenta en el cajón es el acumulado de toda la historia.
 */
async function saldosEnCaja(supabase: any): Promise<Record<string, number> | { error: string }> {
  const { data: totalesData, error } = await supabase
    .rpc('caja_totales', { p_desde: null, p_hasta: null })
  if (error) return { error: error.message }
  const t = (totalesData ?? {}) as Record<string, number>

  const calle: Record<string, number> = {}
  for (let from = 0; ; from += 1000) {
    const { data } = await supabase.from('movimientos_caja')
      .select('pesos,dolares,euros,reales,usdt,libras')
      .not('debe', 'is', null)
      .neq('operacion', 'OPERACION?')
      .range(from, from + 999)
    const filas = (data ?? []) as any[]
    for (const f of filas) {
      for (const col of Object.values(COL)) {
        calle[col] = (calle[col] ?? 0) + Math.max(0, Number(f[col]) || 0)
      }
    }
    if (filas.length < 1000) break
  }

  const out: Record<string, number> = {}
  for (const m of MONEDAS_ARQUEO) {
    const col = COL[m]
    out[m] = Math.round(((Number(t[col]) || 0) - (calle[col] ?? 0)) * 100) / 100
  }
  return out
}

/** Los saldos contra los que se va a arquear. Los pide el panel al abrirse. */
export async function GET() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  const { data: profile } = await supabase
    .from('profiles').select('rol').eq('id', user.id).single()
  if (!esStaff((profile as any)?.rol)) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 403 })
  }
  const saldos = await saldosEnCaja(supabase)
  if ('error' in saldos) {
    return NextResponse.json({ error: `No se pudo leer el saldo: ${saldos.error}` }, { status: 500 })
  }
  return NextResponse.json({ saldos })
}

export async function POST(request: Request) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })

  const { data: profile } = await supabase
    .from('profiles').select('rol,nombre').eq('id', user.id).single()
  const rol = (profile as any)?.rol
  if (!esStaff(rol)) return NextResponse.json({ error: 'No autorizado' }, { status: 403 })

  const body = await request.json().catch(() => ({})) as any
  const notas = typeof body?.notas === 'string' ? body.notas.trim().slice(0, 500) : null
  const fecha = typeof body?.fecha === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.fecha)
    ? body.fecha
    : new Date().toISOString().slice(0, 10)

  /**
   * Qué se hizo con las monedas que quedaron sin contar. Lo pregunta el panel al guardar.
   *
   * El default es el conservador: sin una respuesta explícita, lo que no se contó queda
   * como NO verificado. Dar por buena una moneda es una afirmación del operador, y una
   * afirmación que nadie hizo no se inventa acá.
   */
  const resto: RestoDelArqueo = body?.resto === 'conformes' ? 'conformes' : 'sin_contar'

  const saldos = await saldosEnCaja(supabase)
  if ('error' in saldos) {
    return NextResponse.json({
      error: `No se pudo leer el saldo de la caja: ${saldos.error}`,
    }, { status: 500 })
  }

  // ── Lo que llegó del navegador ───────────────────────────────────────────
  const entrada = (body?.monedas ?? {}) as Record<string, { contado?: unknown; detalle?: unknown }>
  const monedas: MonedaContada[] = []
  for (const m of MONEDAS_ARQUEO) {
    const saldoSistema = saldos[m] ?? 0
    const e = entrada[m] ?? {}

    const detalle = e.detalle && typeof e.detalle === 'object'
      ? Object.fromEntries(
          Object.entries(e.detalle as Record<string, unknown>)
            .map(([k, v]) => [k, Number(v) || 0])
            .filter(([, v]) => (v as number) > 0),
        ) as Record<string, number>
      : null
    const tieneDetalle = detalle && Object.keys(detalle).length > 0

    // Con detalle, el contado ES la suma de los billetes: no se acepta otro número.
    // Sin detalle, vale lo que hayan escrito, y si no escribieron nada la moneda queda
    // sin contar — que no es lo mismo que contar cero.
    const contadoCrudo = Number(e.contado)
    const saldoContado = tieneDetalle
      ? sumaDelConteo(detalle)
      : (e.contado === null || e.contado === undefined || e.contado === '' || !isFinite(contadoCrudo)
          ? null
          : Math.round(contadoCrudo * 100) / 100)

    monedas.push({ moneda: m, saldoSistema, saldoContado, detalle: tieneDetalle ? detalle : null })
  }

  const incoherente = monedas.find(m => !conteoCoherente(m))
  if (incoherente) {
    return NextResponse.json({
      error: `El conteo de ${incoherente.moneda} no coincide con su total. Revisalo.`,
    }, { status: 400 })
  }

  const estado = estadoDeArqueo(monedas, resto)

  // ── Se guarda ────────────────────────────────────────────────────────────
  const { data: arq, error: errArq } = await (supabase as any)
    .from('arqueos')
    .insert({
      fecha,
      usuario_id: user.id,
      usuario_nombre: (profile as any)?.nombre ?? user.email ?? 'sin nombre',
      estado,
      notas,
    })
    .select('id, momento')
    .single()
  if (errArq) {
    return NextResponse.json({ error: `No se pudo guardar el arqueo: ${errArq.message}` }, { status: 500 })
  }

  const { error: errDet } = await (supabase as any).from('arqueos_moneda').insert(
    monedas.map(m => ({
      arqueo_id: arq.id,
      moneda: m.moneda,
      saldo_sistema: m.saldoSistema,
      saldo_contado: m.saldoContado,
      detalle: m.detalle,
    })),
  )
  if (errDet) {
    return NextResponse.json({
      error: `El arqueo se guardó pero sin el detalle por moneda: ${errDet.message}`,
    }, { status: 500 })
  }

  // ── Y deja su línea en Auditoría (pedido del 18/12/2026) ─────────────────
  //
  // Auditoría ya es donde se mira "qué pasó acá". Tener los arqueos solo en su propia
  // tabla obligaría a cruzar dos listas a mano justo cuando se está buscando qué salió
  // mal. El resumen dice lo que hay que poder leer de un vistazo: cómo cerró y, si hubo
  // diferencia, de cuánto y en qué moneda.
  const conDiferencia = monedas
    .filter(m => (diferenciaDe(m) ?? 0) !== 0)
    .map(m => {
      const d = diferenciaDe(m)!
      return `${SIMBOLO_ARQUEO[m.moneda]} ${d > 0 ? '+' : ''}${d.toLocaleString('es-AR')}`
    })
  const contadas = monedas.filter(m => m.saldoContado !== null).length
  const sinVerificar = resto === 'sin_contar'
    ? monedas.filter(m => m.saldoContado === null).map(m => m.moneda.toLowerCase())
    : []

  await registrarAuditoria(supabase, {
    accion: 'arqueo',
    entidad: 'arqueos',
    usuarioId: user.id,
    usuarioNombre: (profile as any)?.nombre ?? user.email ?? 'sin nombre',
    usuarioRol: rol,
    resumen: `${describirArqueo(estado)} · caja del ${fecha}`
      + (contadas ? ` · ${contadas} moneda${contadas > 1 ? 's' : ''} contada${contadas > 1 ? 's' : ''}` : '')
      + (conDiferencia.length ? ` · diferencia ${conDiferencia.join(', ')}` : '')
      + (sinVerificar.length ? ` · sin verificar: ${sinVerificar.join(', ')}` : '')
      + (notas ? ` · ${notas}` : ''),
    datosDespues: {
      arqueo_id: arq.id,
      fecha,
      estado,
      resto,
      monedas: monedas.map(m => ({
        moneda: m.moneda,
        sistema: m.saldoSistema,
        contado: m.saldoContado,
        diferencia: diferenciaDe(m),
      })),
    },
  })

  return NextResponse.json({
    ok: true,
    id: arq.id,
    estado,
    momento: arq.momento,
    monedas: monedas.map(m => ({ ...m, diferencia: diferenciaDe(m) })),
  })
}
