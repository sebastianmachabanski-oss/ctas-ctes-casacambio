import { randomUUID } from 'node:crypto'
import { NextResponse } from 'next/server'
import { createClient, createAdminClient } from '@/lib/supabase/server'
import { calcularMovimiento, validarOperacion } from '@/lib/motor-calculo'
import { registrarAuditoria, calcularHuella, describirMovimiento } from '@/lib/auditoria'
import { esStaff } from '@/lib/roles'
import { pareceCuentaCorriente, avisoCajaVsCtaCte } from '@/lib/caja-vs-ctacte'
import { hayColumnaVinculo } from '@/lib/diario'
import {
  validarChequesDelAlta, validarChequesEntregados, type ChequeNuevo,
} from '@/lib/cheques'
import { insertarCheques } from '@/lib/cheques-movimiento'

export const maxDuration = 30

function mapMoneda(val: string): string {
  const m = val.trim().toUpperCase()
  if (m === 'USDT' || m === 'USDT (TETHER)') return 'USDT'
  if (m.includes('DOLAR') || m === 'USD') return 'DOLARES'
  if (m.includes('PESO') || m === 'ARS') return 'PESOS'
  if (m.includes('EURO') || m === 'EUR') return 'EUROS'
  if (m.includes('REAL') || m === 'BRL') return 'REALES'
  if (m.includes('LIBRA') || m === 'GBP') return 'LIBRAS'
  return m
}

export async function POST(request: Request) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })

  const { data: profile } = await supabase.from('profiles').select('rol, nombre').eq('id', user.id).single()
  if (!profile) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  const rol = (profile as any).rol
  if (!esStaff(rol))
    return NextResponse.json({ error: 'Sin permisos' }, { status: 403 })

  const body = await request.json()
  const { fecha, tipo, col_f, cuenta_cte, operacion, propio, externo, monto, cotizacion, costo_porcentaje, debe, notas, confirmo_caja_cta_cte } = body

  // Cheques que vienen con el alta (23/11/2026). Solo en una COMPRA de CHEQUES: es la
  // operación que los trae. Vender cheques es endosarlos, y eso se hace desde la ficha.
  const cheques: ChequeNuevo[] = Array.isArray(body.cheques) ? body.cheques : []
  if (cheques.length) {
    if (operacion !== 'COMPRA' || mapMoneda(String(propio ?? '')) !== 'CHEQUES')
      return NextResponse.json(
        { error: 'Los cheques solo se cargan en una COMPRA de CHEQUES.' }, { status: 400 })
    // La MISMA validación que corrió el formulario. Va también acá porque el navegador
    // no es donde se defiende una regla: con la URL en la mano se manda cualquier cosa.
    const problema = validarChequesDelAlta(cheques, Number(monto))
    if (problema) return NextResponse.json({ error: problema }, { status: 400 })
  }

  // Cheques que la operación ENTREGA (30/11/2026): los ids de la cartera que salen. La
  // suma se valida más abajo, contra la pata de CHEQUES que calcula el motor.
  const chequesEntregados: string[] = Array.isArray(body.cheques_entregados)
    ? body.cheques_entregados.filter((x: unknown) => typeof x === 'string')
    : []
  const chequesConGarantia = body.cheques_con_garantia !== false
  if (cheques.length && chequesEntregados.length)
    return NextResponse.json({
      error: 'Una operación no puede traer y entregar cheques a la vez.',
    }, { status: 400 })

  if (!fecha || !tipo || !col_f || !cuenta_cte || !operacion || !propio || !externo || monto == null)
    return NextResponse.json({ error: 'Faltan campos requeridos' }, { status: 400 })

  if (!['CTA CTE', 'CAJA'].includes(tipo))
    return NextResponse.json({ error: 'Tipo inválido' }, { status: 400 })

  if (!['C', 'T'].includes(col_f))
    return NextResponse.json({ error: 'Op debe ser C o T' }, { status: 400 })

  // LA NOTA ES OBLIGATORIA EN LAS TRANSFERENCIAS (1/10/2026).
  // La nota nombra a los participantes y es lo ÚNICO que vincula las dos patas de una
  // transferencia. Sin ella la pata queda huérfana: no se puede parear, nunca se realiza
  // y por lo tanto nunca entra a Ganancias. Tres filas sin nota de septiembre de 2026
  // distorsionaron el resultado del mes entero antes de que se detectara.
  // Va en el SERVIDOR y no solo en el formulario: el navegador no es el lugar donde se
  // defiende una regla (ver docs/ROLES.md para el mismo criterio en permisos).
  if (col_f === 'T' && !String(notas ?? '').trim())
    return NextResponse.json(
      { error: 'Las transferencias necesitan una nota que identifique a los participantes (ej. "BOH - GRA"): es lo que vincula el ingreso con el egreso.' },
      { status: 400 },
    )

  // La Operación disponible depende del Tipo: CTA CTE solo mueve cuenta corriente
  // (INGRESAN/EGRESAN); CAJA admite además las operaciones de caja (compra/venta/gastos).
  const OPERACIONES_VALIDAS: Record<string, string[]> = {
    'CTA CTE': ['INGRESAN', 'EGRESAN'],
    'CAJA': ['COMPRA', 'VENTA', 'INGRESAN', 'EGRESAN', 'GASTOS'],
  }
  if (!OPERACIONES_VALIDAS[tipo]?.includes(operacion))
    return NextResponse.json({ error: 'Operación inválida para el tipo seleccionado' }, { status: 400 })

  // USDT opera en CAJA y en CUENTA CORRIENTE desde el 25/8/2026. Antes era solo-CAJA y
  // acá se rechazaba el alta; el formulario ya ofrecía USDT en cta cte, así que la
  // operación se completaba entera y recién al guardar rebotaba con un 400.
  // Lo que sigue sin contemplarse es TT/SWITCH.

  // CTA CTE exige una cuenta corriente REAL: un nombre que no exista rompe las fórmulas
  // de la planilla (decisión 11/7/2026). CAJA es texto libre (clientes eventuales).
  if (tipo === 'CTA CTE') {
    const { data: cta } = await supabase.from('cuentas_corrientes')
      .select('nombre').eq('nombre', String(cuenta_cte).trim()).eq('activo', true).maybeSingle()
    if (!cta)
      return NextResponse.json({ error: `"${cuenta_cte}" no es una cuenta corriente activa: elegila de la lista` }, { status: 400 })
  }

  // UN MOVIMIENTO DE CUENTA CORRIENTE CARGADO COMO CAJA (13/10/2026).
  // Cargar en CAJA lo que iba a una cuenta corriente mueve la plata en la oficina pero no
  // impacta en el saldo del cliente, y la diferencia es casi invisible. La regla está en
  // `src/lib/caja-vs-ctacte.ts` junto con el porqué de que mire la OPERACIÓN y no solo el
  // nombre. No bloquea: hay casos legítimos, así que pide una confirmación explícita — y
  // la pide ACÁ además de en el formulario, porque el navegador no defiende nada.
  if (!confirmo_caja_cta_cte) {
    const { data: activas } = await supabase
      .from('cuentas_corrientes').select('nombre').eq('activo', true)
    const nombres = ((activas ?? []) as { nombre: string }[]).map(c => c.nombre)
    if (pareceCuentaCorriente({ tipo, operacion, op: col_f, cliente: cuenta_cte }, nombres)) {
      return NextResponse.json(
        { error: avisoCajaVsCtaCte(String(cuenta_cte)), requiere: 'confirmo_caja_cta_cte' },
        { status: 409 },
      )
    }
  }

  // Impacto en caja con el MISMO motor validado contra la planilla. Si la combinación
  // es inválida (ej. GASTOS en otra moneda que PESOS), se rechaza ANTES de guardar nada.
  const errorNegocio = validarOperacion({ operacion, propio })
  if (errorNegocio) return NextResponse.json({ error: errorNegocio }, { status: 400 })
  let impacto: { cuenta: string | null; valores: Record<string, number> }
  try {
    impacto = calcularMovimiento({
      tipo: tipo as 'CAJA' | 'CTA CTE',
      operacion, propio, externo,
      monto: Number(monto),
      cotizacion: cotizacion ? Number(cotizacion) : null,
      costoPorcentaje: costo_porcentaje ? Number(costo_porcentaje) : null,
    })
  } catch (e: any) {
    return NextResponse.json({ error: e.message ?? 'Operación inválida' }, { status: 400 })
  }

  // Patas de CUENTA CORRIENTE para `diario`: las da el MOTOR, la misma fuente que llena
  // `movimientos_caja` unas líneas más abajo.
  //
  // Antes se calculaban acá a mano —`sign = INGRESAN ? +1 : -1` sobre la moneda PROPIA— y
  // eso tenía tres errores frente a la planilla (detectado el 1/9/2026):
  //   1. El signo salía INVERTIDO. En la planilla un INGRESAN deja la cuenta corriente en
  //      NEGATIVO (el cliente trajo plata: la casa se la debe) y un EGRESAN en positivo.
  //      Consecuencia visible: en Cuentas Corrientes los movimientos cargados desde la app
  //      se restaban donde los de la planilla sumaban, y el saldo no cerraba.
  //   2. Con las dos patas en monedas distintas el importe caía en la MONEDA equivocada y
  //      sin convertir: un EGRESAN DOLARES → PESOS iba a CC DOLARES por el monto en
  //      dólares, cuando corresponde CC PESOS por el monto convertido.
  //   3. Un INGRESAN/EGRESAN de tipo CAJA escribía patas de cuenta corriente, que no le
  //      tocan.
  // Es exactamente el mismo error que tenía el sync y que se corrigió el 14/8/2026: leer
  // las columnas de caja creyendo que eran las de cuenta corriente.
  //
  // El motor devuelve las claves con los nombres de la planilla ("CC PESOS") y ya resuelve
  // moneda, conversión y signo; para CAJA devuelve 0, que es lo correcto.
  const monedaNorm = mapMoneda(propio)
  const cc = (col: string) => Number(impacto.valores[col] ?? 0)
  const cc_pesos   = cc('CC PESOS')
  const cc_dolares = cc('CC DOLARES')
  const cc_euros   = cc('CC EUROS')
  const cc_reales  = cc('CC REALES')
  const cc_usdt    = cc('CC USDT')
  const cc_libras  = cc('CC LIBRAS')

  // USDT no existe en la planilla, así que una fila que lo toque solo puede venir de acá:
  // se marca 'app' para que el sync no la borre. En `diario` esa marca es la diferencia
  // entre conservar el saldo USDT de la cuenta corriente y perderlo en la próxima corrida.
  const involucraUsdt = monedaNorm === 'USDT' || mapMoneda(String(externo)) === 'USDT'

  // EL VÍNCULO ENTRE LAS DOS TABLAS (30/10/2026).
  //
  // El mismo uuid en la fila de `diario` y en la de `movimientos_caja`. No cambia nada de
  // lo que se ve: existe para que BORRAR y EDITAR después puedan encontrar la fila gemela
  // sin deducirla del contenido.
  //
  // La deducción fallaba justo cuando más importaba. En producción se cargaron dos ingresos
  // de U$S 19.300 el mismo día en la misma cuenta, los dos sin referencia; al borrar uno,
  // la búsqueda encontró dos filas idénticas, no eligió ninguna y el saldo del cliente
  // siguió contando el movimiento borrado. Con el vínculo no hay nada que elegir.
  //
  // Se pregunta si la base ya tiene la columna: cada cliente corre sus migraciones a mano,
  // así que este código va a llegar a alguna base donde todavía no se corrió. Mandando una
  // columna inexistente fallaría el alta ENTERA, y dejar al operador sin poder cargar una
  // transacción sería mucho peor que el problema que esto arregla. Sin la columna, se
  // comporta igual que la versión anterior.
  const vinculo = (await hayColumnaVinculo(supabase)) ? randomUUID() : null
  const conVinculo = vinculo ? { vinculo } : {}

  // Insert into Supabase
  const { error: insertError } = await supabase.from('diario').insert({
    ...conVinculo,
    fecha,
    tipo,
    cuenta_cte,
    operacion,
    concepto: `${propio.trim()} → ${externo.trim()}`,
    detalle: col_f,
    moneda: monedaNorm,
    monto,
    cotizacion: cotizacion || null,
    cc_pesos,
    cc_dolares,
    cc_euros,
    cc_reales,
    cc_usdt,
    cc_libras,
    origen: involucraUsdt ? 'app' : 'sheet',
    // La referencia va en `evento`, que es donde la deja el sync al traer la columna
    // NOTAS de la planilla, y es la que muestra Cuentas Corrientes en la columna "Ref.".
    // Hasta el 1/9/2026 el alta la escribía solo en `notas`: la pantalla la buscaba en
    // `evento` y los movimientos cargados desde la app aparecían sin referencia.
    // Se escriben las dos para que quede igual mire quien mire.
    evento: notas || null,
    notas: notas || null,
    creado_por: (profile as any).nombre ?? user.email,
    anulado: false,
  })
  if (insertError) return NextResponse.json({ error: insertError.message }, { status: 500 })

  // Escritura DIRECTA en movimientos_caja (el espejo que leen Transacciones, Inicio y
  // Ganancias): el movimiento se ve al instante, sin esperar al sync. Las columnas de
  // impacto las calcula el motor (validado 100% contra la planilla). Mientras dure la
  // convivencia, el próximo sync full reemplaza esta fila por la copia que venga de la
  // planilla (idéntica si la escritura al Sheet salió bien) — sin duplicados.
  const { data: filaCaja, error: cajaError } = await supabase.from('movimientos_caja').insert({
    ...conVinculo,
    fila_sheet: null,
    origen: involucraUsdt ? 'app' : 'sheet',
    // Marcador de transferencia: la pantalla lo pide como "Op" (C/T) y hasta ahora se
    // guardaba solo en `diario`. El listado de transferencias lo lee de acá.
    op: col_f,
    fecha,
    tipo,
    cliente: cuenta_cte,
    operacion,
    propio: propio ? String(propio).trim().toUpperCase() : null,
    externo: externo ? String(externo).trim().toUpperCase() : null,
    monto: Number(monto),
    cot: cotizacion ? Number(cotizacion) : null,
    // Réplica de COTEXT de la planilla: IF(COT=0;1;COT).
    cot_efectiva: cotizacion ? Number(cotizacion) : 1,
    costo_pct: costo_porcentaje ? Number(costo_porcentaje) : null,
    debe: debe && String(debe).trim() ? String(debe).trim() : null,
    notas: notas || null,
    cuenta: impacto.cuenta,
    // Autor visible en el listado. Ojo: mientras dure la convivencia, el sync full
    // reemplaza esta fila por la de la planilla; para que no se pierda el autor, el
    // sync lo restituye desde la auditoría por huella (ver sync-background.mts).
    creado_por: (profile as any).nombre ?? user.email,
    creado_at: new Date().toISOString(),
    // El motor devuelve las claves con los nombres de la PLANILLA ("PESOS", "CC PESOS");
    // acá se mapean a las columnas de la tabla (pesos, cc_pesos).
    ...Object.fromEntries(
      Object.entries(impacto.valores).map(([k, v]) => [k.toLowerCase().replace(/\s+/g, '_'), v])
    ),
  }).select('id').single()
  // Tolerante: diario ya quedó guardado y la planilla se escribe aparte; si esta pata
  // falla (p. ej. falta la policy de INSERT), el movimiento aparece con el próximo sync.
  if (cajaError) console.error('No se pudo escribir movimientos_caja directo:', cajaError.message)

  // ── Los cheques de la operación ─────────────────────────────────────────
  // ACÁ LA TOLERANCIA DE ARRIBA NO APLICA. Un cheque cuelga de su movimiento, así que si
  // la fila de `movimientos_caja` no se escribió no hay de dónde colgarlo, y esperar al
  // sync tampoco sirve: el sync trae la fila de la planilla con OTRO uuid. Se avisa.
  if (cheques.length) {
    if (cajaError || !filaCaja) {
      return NextResponse.json({
        error: 'La operación se guardó pero los cheques no: no se pudo escribir el '
          + 'movimiento del que cuelgan. Cargalos desde la ficha de la operación.',
      }, { status: 500 })
    }

    // Las filas de los cheques y su primer evento los escribe `insertarCheques`, que es
    // el mismo helper que usa el canje de un cheque rechazado. Está compartido y no
    // copiado porque son las filas de las que cuelga toda la cartera: dos versiones se
    // desincronizan y la primera corrección entra en una sola, sin que nada falle.
    const res = await insertarCheques(supabase, {
      movimientoId: (filaCaja as { id: string }).id,
      cheques,
      fecha,
      creadoPor: user.id,
      nota: 'Recibido al descontar',
    })
    if ('error' in res)
      return NextResponse.json({
        error: `La operación se guardó pero los cheques no: ${res.error}`,
      }, { status: 500 })
  }

  // ── Los cheques que la operación ENTREGA (30/11/2026) ───────────────────
  //
  // Pagar una compra de moneda con cheques ya funcionaba —es una operación común, con
  // CHEQUES como moneda externa— pero no había forma de decir CUÁLES, así que seguían en
  // la cartera y en el calendario para siempre.
  //
  // No genera movimientos propios: la operación YA tiene la pata de cheques. Lo único que
  // falta es sacarlos de la cartera, marcarlos endosados y dejar la referencia.
  if (chequesEntregados.length) {
    if (cajaError || !filaCaja) {
      return NextResponse.json({
        error: 'La operación se guardó pero los cheques entregados no se marcaron: no se '
          + 'pudo escribir el movimiento del que cuelgan. Marcalos desde la cartera.',
      }, { status: 500 })
    }

    const { data: enCartera } = await supabase
      .from('cheques').select('id,numero,importe,estado').in('id', chequesEntregados)
    const filas = ((enCartera ?? []) as unknown) as
      { id: string; numero: string; importe: number; estado: string }[]

    // Se valida contra la base y no contra lo que mandó la pantalla: entre que se dibujó
    // la lista y se apretó guardar, otro operador pudo mover alguno.
    const fuera = filas.filter(f => f.estado !== 'en_cartera')
    if (filas.length !== chequesEntregados.length || fuera.length)
      return NextResponse.json({
        error: 'La operación se guardó pero los cheques entregados no se marcaron: '
          + (fuera.length
            ? `${fuera.map(f => f.numero).join(', ')} ya no está${fuera.length > 1 ? 'n' : ''} en cartera.`
            : 'alguno ya no existe.')
          + ' Revisá la cartera.',
      }, { status: 409 })

    const montoCheques = Math.abs(Number(impacto.valores['CHEQUES'] ?? 0))
    const problema = validarChequesEntregados(filas.map(f => Number(f.importe) || 0), montoCheques)
    if (problema)
      return NextResponse.json({
        error: `La operación se guardó pero los cheques entregados no se marcaron: ${problema}.`,
      }, { status: 400 })

    // EL ESTADO SALE DE LA OPERACIÓN, no de una pregunta más en el formulario.
    //
    // Si lo que se vende son los CHEQUES, es un REDESCUENTO: la casa los volvió a
    // descontar en otra financiera y lo que recibe es liquidez. Si los cheques son la
    // pata externa —se pagó una compra de moneda con ellos— es un ENDOSO: se extinguió
    // una obligación. El acto jurídico es el mismo, la operación no, y con un solo
    // estado la pregunta "¿cuánto gano redescontando?" no se puede contestar.
    const estadoSalida =
      operacion === 'VENTA' && mapMoneda(String(propio ?? '')) === 'CHEQUES'
        ? 'vendido'
        : 'endosado'

    const movimientoId = (filaCaja as { id: string }).id
    const { error: errorMarca } = await (supabase as any)
      .from('cheques')
      .update({ estado: estadoSalida, endoso_con_garantia: chequesConGarantia })
      .in('id', chequesEntregados)
    if (errorMarca)
      return NextResponse.json({
        error: `La operación se guardó pero los cheques entregados no se marcaron: ${errorMarca.message}`,
      }, { status: 500 })

    const { error: errorEventos } = await (supabase as any).from('cheques_eventos').insert(
      filas.map(f => ({
        cheque_id: f.id, fecha, estado: estadoSalida, movimiento_id: movimientoId,
        notas: (estadoSalida === 'vendido'
          ? `Vendido en ${operacion} ${propio} → ${externo}`
          : `Entregado en ${operacion} ${propio} → ${externo}`)
          + (chequesConGarantia ? ' · con garantía' : ' · sin garantía'),
        creado_por: user.id,
      })))
    if (errorEventos)
      return NextResponse.json({
        error: 'Los cheques salieron de la cartera pero sin su evento: '
          + `${errorEventos.message}. La ficha va a mostrar el estado sin historia.`,
      }, { status: 500 })
  }

  // Auditoría del alta. Se ancla por huella (no por uuid): el sync full regenera los
  // uuid, y es esta huella la que después permite volver a asociar el evento a la fila.
  const fotoAlta = {
    fecha, tipo, cliente: cuenta_cte, operacion,
    propio: propio ? String(propio).trim().toUpperCase() : null,
    externo: externo ? String(externo).trim().toUpperCase() : null,
    monto: Number(monto),
    cot: cotizacion ? Number(cotizacion) : null,
    costo_pct: costo_porcentaje ? Number(costo_porcentaje) : null,
    debe: debe && String(debe).trim() ? String(debe).trim() : null,
    notas: notas || null,
    cuenta: impacto.cuenta,
  }
  // EL NOMBRE QUEDA EN EL PADRÓN DEL FILTRO (12/11/2026).
  //
  // `clientes` es de donde sale el desplegable con el que se filtra el listado, y hasta
  // ahora la llenaba SOLO la sincronización desde la planilla. Todo lo cargado desde la
  // app con un nombre que la planilla no tenía quedaba invisible para el filtro: el
  // movimiento se veía en el listado y el filtro no ofrecía ese nombre. Pasó en
  // producción con dos cuentas corrientes.
  //
  // Va con el service role porque escribir en `clientes` es de administradores y esta
  // pantalla la usa también el operador; el permiso ya se validó arriba. Y va envuelto:
  // el movimiento ya está guardado, así que un fallo acá no puede tumbar el alta — como
  // mucho deja ese nombre fuera del filtro hasta la próxima vez que se cargue.
  const nombrePadron = String(cuenta_cte ?? '').trim()
  if (nombrePadron) {
    try {
      const admin = createAdminClient()
      const { error } = await admin.from('clientes')
        .upsert({ nombre: nombrePadron, activo: true }, { onConflict: 'nombre', ignoreDuplicates: true })
      if (error) console.error('No se pudo anotar en el padrón de clientes:', error.message)
    } catch (e: any) {
      console.error('No se pudo anotar en el padrón de clientes:', e?.message ?? e)
    }
  }

  await registrarAuditoria(supabase, {
    accion: 'alta',
    usuarioId: user.id,
    usuarioNombre: (profile as any).nombre ?? user.email ?? 'app',
    usuarioRol: rol,
    huella: calcularHuella(fotoAlta),
    resumen: describirMovimiento(fotoAlta),
    datosDespues: fotoAlta,
  })

  return NextResponse.json({ success: true, caja_directa: !cajaError })
}
