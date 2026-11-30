'use client'
import { useEffect, useMemo, useRef, useState } from 'react'
import AltaCheques from '@/components/cheques/AltaCheques'
import SeleccionarCheques from '@/components/cheques/SeleccionarCheques'
import { validarChequesDelAlta, sumaDeCheques, type ChequeNuevo } from '@/lib/cheques'
import { plazoPromedio, mensualDesdeCotizacion, cotizacionDesdeMensual } from '@/lib/cheques-tasa'
import { useRouter } from 'next/navigation'
import SelectBuscable from '@/components/SelectBuscable'
import { useAvisoSinGuardar } from '@/lib/useAvisoSinGuardar'
import { PLANILLA_ACTIVA } from '@/lib/planilla'
import { calcularMovimiento, validarOperacion } from '@/lib/motor-calculo'
import { pareceCuentaCorriente, avisoCajaVsCtaCte } from '@/lib/caja-vs-ctacte'

// CHEQUES opera igual que el resto, en CAJA y en cuenta corriente: el cheque entra en la
// columna CHEQUES y la contrapartida en CC PESOS / CC DOLARES (así lo hace la planilla).
// USDT también opera en las dos desde el 25/8/2026 (antes era solo-CAJA), así que la
// lista de monedas ya no depende del Tipo.
const MONEDAS = ['PESOS', 'CHEQUES', 'DOLARES', 'EUROS', 'REALES', 'USDT', 'LIBRAS']
const SIMBOLOS: Record<string, string> = {
  pesos: '$', cheques: 'CH$', dolares: 'U$S', euros: '€', reales: 'R$', usdt: 'USDT',
  banco: 'BCO', cc_pesos: 'CC $', cc_dolares: 'CC U$S', cc_euros: 'CC €', cc_reales: 'CC R$',
  cc_usdt: 'CC USDT',
}
const nfPreview = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 2 })


// Monto con separador de miles en vivo (como el mockup): puntos de miles, coma decimal.
function fmtMonto(s: string): string {
  const limpio = s.replace(/[^\d,]/g, '')
  const i = limpio.indexOf(',')
  const ent = (i >= 0 ? limpio.slice(0, i) : limpio).replace(/^0+(?=\d)/, '')
  const dec = i >= 0 ? ',' + limpio.slice(i + 1).replace(/,/g, '').slice(0, 2) : ''
  const conMiles = ent ? new Intl.NumberFormat('es-AR').format(Number(ent)) : ''
  return conMiles + dec
}
function montoNumero(s: string): number {
  if (!s) return NaN
  const n = Number(s.replace(/\./g, '').replace(',', '.'))
  return isFinite(n) ? n : NaN
}
const TIPOS = ['CTA CTE', 'CAJA']
// La Operación disponible depende del Tipo de transacción elegido.
const OPERACIONES_POR_TIPO: Record<string, string[]> = {
  'CTA CTE': ['INGRESAN', 'EGRESAN'],
  'CAJA': ['COMPRA', 'VENTA', 'INGRESAN', 'EGRESAN', 'GASTOS'],
}
// Cotización obligatoria solo para operaciones de compra/venta de moneda.
const OPERACIONES_REQUIEREN_COTIZACION = ['COMPRA', 'VENTA']
/**
 * La cotización NO aplica a las transacciones de cuenta corriente (17/9/2026).
 *
 * Una cuenta corriente solo INGRESA o EGRESA una moneda contra el saldo del cliente en
 * esa misma moneda: no hay cambio de una moneda por otra y, por lo tanto, no hay tasa que
 * anotar. Dejar el campo escribible invitaba a cargar un número que después aparece en el
 * listado como si significara algo.
 */
const cotizacionAplicaA = (tipo: string) => tipo !== 'CTA CTE'

function today() {
  // OJO: toISOString() da la fecha en UTC, no en horario local — de noche en Argentina
  // (UTC-3) ya es "mañana" en UTC y proponía el día siguiente. Se arma con componentes
  // locales para que siempre sea el día de hoy en el huso horario del usuario.
  const d = new Date()
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function formatoDDMMYYYY(iso: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return ''
  const [y, m, d] = iso.split('-')
  return `${d}/${m}/${y}`
}

function Required() {
  return <span className="text-red-500 ml-0.5">*</span>
}

const fmtUsd = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 0 })

/**
 * Valores con los que arranca el formulario. Es una función y no un objeto suelto por dos
 * motivos: la fecha tiene que ser la de HOY cada vez que se llama, y el estado inicial y
 * el reinicio salen del MISMO lugar —con dos listas separadas, una se actualiza y la otra
 * queda vieja sin que nadie lo note—.
 */
function formPorDefecto() {
  return {
    fecha: today(),
    tipo: 'CTA CTE',
    // SIEMPRE 'C'. El selector de Op se quitó el 13/10/2026: las transferencias se
    // cargan enteras en su propia pantalla, así que acá no hay nada que elegir. En todo
    // el histórico hubo UNA sola transferencia de cuenta corriente —agosto de 2026,
    // traída de la planilla, nunca cargada desde la app—, así que el campo solo sumaba
    // ruido y una forma de equivocarse. Se sigue mandando al servidor para no cambiar el
    // contrato de la API, que sigue validando 'C' o 'T'.
    col_f: 'C',
    cuenta_cte: '',
    operacion: 'INGRESAN',
    propio: 'DOLARES',
    externo: 'DOLARES',
    monto: '',
    cotizacion: '',
    costo_porcentaje: '',
    debe: '',
    notas: '',
  }
}

export default function NuevaTransaccionForm({ cuentas, clientes, umbralUsd, dolaresPorLibra, puedeEditarUmbral }: {
  cuentas: string[]; clientes: string[]; umbralUsd: number; dolaresPorLibra: number; puedeEditarUmbral: boolean
}) {
  const router = useRouter()
  const [loading, setLoading] = useState(false)
  const [step, setStep] = useState<'idle' | 'supabase' | 'done'>('idle')
  const [cajaDirecta, setCajaDirecta] = useState(false)
  const [excelOk, setExcelOk] = useState<boolean | null>(null)
  // USDT no existe en la planilla: la transacción vive solo en la app (no se escribe al Sheet).
  const [soloApp, setSoloApp] = useState(false)
  const [warning, setWarning] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const [form, setForm] = useState(formPorDefecto)
  // Los cheques de un descuento (23/11/2026). Una operación trae N: el cliente llega
  // con cinco y se lleva un solo pago.
  const [cheques, setCheques] = useState<ChequeNuevo[]>([])

  // Selector de cliente según el Tipo:
  //  - CTA CTE: buscador sobre las cuentas reales. Si el nombre no existe, se ofrece
  //    crearla PREVIA CONFIRMACIÓN (25/8/2026): el nombre es la clave con la que se
  //    agrupan los saldos, y un alta por error de tipeo parte el saldo en dos cuentas.
  //  - CAJA: sugerencias de los clientes conocidos, pero el campo SIGUE siendo libre.
  //    La regla del 5/7/2026 no cambia: son clientes eventuales y no se normalizan.
  const [clienteQuery, setClienteQuery] = useState('')
  const [clienteOpen, setClienteOpen] = useState(false)
  // Opción resaltada dentro de la lista de sugerencias, para moverse con las flechas.
  const [marcada, setMarcada] = useState(0)
  // Mantiene a la vista la opción marcada cuando se recorre la lista con las flechas.
  const refMarcada = useRef<HTMLButtonElement | null>(null)
  useEffect(() => {
    refMarcada.current?.scrollIntoView({ block: 'nearest' })
  }, [marcada, clienteOpen])
  const [cuentasLocales, setCuentasLocales] = useState<string[]>(cuentas)
  const [creandoCuenta, setCreandoCuenta] = useState(false)

  const cuentasFiltradas = cuentasLocales
    .filter(c => c.toUpperCase().includes(clienteQuery.trim().toUpperCase()))
    .sort((a, b) => a.localeCompare(b, 'es'))

  // Sugerencias para CAJA: se filtran igual, pero no obligan a elegir.
  const clientesFiltrados = clientes
    .filter(c => c.toUpperCase().includes(form.cuenta_cte.trim().toUpperCase()))
    .sort((a, b) => a.localeCompare(b, 'es'))
    // Tope alto: la lista scrollea sola. Con 30 se veía una porción arbitraria del
    // padrón cuando el campo estaba vacío.
    .slice(0, 200)

  const nombreTipeado = clienteQuery.trim()
  const cuentaNoExiste = nombreTipeado.length > 1 &&
    !cuentasLocales.some(c => c.toUpperCase() === nombreTipeado.toUpperCase())

  async function crearCuenta(nombre: string) {
    if (!confirm(
      `La cuenta corriente "${nombre}" no existe.\n\n` +
      `¿Crearla ahora?\n\nRevisá que no sea un error de tipeo: si ya existe con otro ` +
      `nombre parecido, el saldo va a quedar partido entre las dos.`
    )) return
    setCreandoCuenta(true)
    try {
      const res = await fetch('/api/cuentas-corrientes', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nombre }),
      })
      const data = await res.json()
      if (!res.ok) { setError(data.error ?? 'No se pudo crear la cuenta corriente'); return }
      setCuentasLocales(prev => prev.includes(data.nombre) ? prev : [...prev, data.nombre])
      elegirCuenta(data.nombre)
    } catch {
      setError('Error de conexión al crear la cuenta corriente')
    } finally {
      setCreandoCuenta(false)
    }
  }

  function elegirCuenta(nombre: string) {
    set('cuenta_cte', nombre)
    setClienteQuery(nombre)
    setClienteOpen(false)
  }

  // Enter en el buscador: selecciona el match exacto (o el único resultado); nunca
  // dispara el submit ni da de alta nada.
  // Navegación con flechas en la lista de sugerencias (25/8/2026). `total` incluye, en
  // cuenta corriente, la opción final de crear la cuenta que no existe.
  function moverMarcada(e: React.KeyboardEvent<HTMLInputElement>, total: number): boolean {
    if (e.key === 'ArrowDown') {
      e.preventDefault(); setClienteOpen(true)
      setMarcada(i => (total ? Math.min(i + 1, total - 1) : 0))
      return true
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault(); setMarcada(i => Math.max(i - 1, 0))
      return true
    }
    if (e.key === 'Escape') { e.preventDefault(); setClienteOpen(false); return true }
    return false
  }

  function handleCuentaKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    const total = cuentasFiltradas.length + (cuentaNoExiste ? 1 : 0)
    if (moverMarcada(e, total)) return
    if (e.key !== 'Enter') return
    e.preventDefault()
    // Un nombre escrito completo gana sobre la marca: es lo que el usuario tipeó.
    const query = clienteQuery.trim().toUpperCase()
    const exacta = cuentas.find(c => c.toUpperCase() === query)
    if (exacta) { elegirCuenta(exacta); return }
    if (marcada < cuentasFiltradas.length) { elegirCuenta(cuentasFiltradas[marcada]); return }
    if (cuentaNoExiste) crearCuenta(nombreTipeado)
  }

  function handleClienteKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (moverMarcada(e, clientesFiltrados.length)) return
    if (e.key !== 'Enter' || !clienteOpen || !clientesFiltrados.length) return
    // El campo es libre: Enter solo toma la sugerencia si hay una marcada.
    e.preventDefault()
    set('cuenta_cte', clientesFiltrados[marcada])
    setClienteOpen(false)
  }

  // Aviso al salir con una carga a medio hacer. Solo cuenta lo que el usuario tipeó:
  // fecha, tipo y monedas vienen con valor por defecto desde que se abre la pantalla.
  const hayCambios = step !== 'done' && Boolean(
    form.monto || form.cuenta_cte || form.cotizacion || form.debe || form.notas || form.costo_porcentaje
  )
  useAvisoSinGuardar(hayCambios)

  const operacionesDisponibles = OPERACIONES_POR_TIPO[form.tipo] ?? []
  const cotizacionHabilitada = cotizacionAplicaA(form.tipo)
  const cotizacionRequerida = cotizacionHabilitada && OPERACIONES_REQUIEREN_COTIZACION.includes(form.operacion)

  // ── Alerta de monto grande (decisión 11/7/2026): umbral CONFIGURABLE y expresado en
  // DÓLARES; siempre se evalúa el valor en USD de la operación, venga en la moneda que
  // venga. Si la operación no mueve dólares, se convierte con la cotización de
  // referencia online (misma fuente que el tablero). ──
  const [confirmoGrande, setConfirmoGrande] = useState(false)
  /** Confirmación de que un movimiento de CAJA con nombre de cuenta corriente va a caja. */
  const [confirmoCaja, setConfirmoCaja] = useState(false)
  const [umbral, setUmbral] = useState(umbralUsd)
  const [paridadLibra, setParidadLibra] = useState(dolaresPorLibra)
  const [rates, setRates] = useState<{ usd: number; eur: number; brl: number } | null>(null)

  useEffect(() => {
    let cancel = false
    ;(async () => {
      try {
        const signal = AbortSignal.timeout(5000)
        const [blue, cots] = await Promise.all([
          fetch('https://dolarapi.com/v1/dolares/blue', { signal }).then(r => r.json()),
          fetch('https://dolarapi.com/v1/cotizaciones', { signal }).then(r => r.json()),
        ])
        const eur = Array.isArray(cots) ? cots.find((c: any) => c.moneda === 'EUR') : null
        const brl = Array.isArray(cots) ? cots.find((c: any) => c.moneda === 'BRL') : null
        if (!cancel && blue?.venta) {
          setRates({ usd: +blue.venta, eur: eur ? +eur.venta : 0, brl: brl ? +brl.venta : 0 })
        }
      } catch { /* sin cotización de referencia: la alerta evalúa solo la pata en dólares */ }
    })()
    return () => { cancel = true }
  }, [])

  // Previsualización en vivo con el MISMO motor que usa el servidor (validado 100%
  // contra la planilla): el usuario ve el impacto en caja antes de guardar.
  const preview = useMemo(() => {
    const monto = montoNumero(form.monto)
    if (!form.operacion || !form.propio || !form.monto || isNaN(monto)) return { tipo: 'vacio' as const }
    const errorNegocio = validarOperacion({ operacion: form.operacion, propio: form.propio })
    if (errorNegocio) return { tipo: 'error' as const, mensaje: errorNegocio }
    try {
      const r = calcularMovimiento({
        tipo: form.tipo as 'CAJA' | 'CTA CTE',
        operacion: form.operacion, propio: form.propio, externo: form.externo,
        monto, cotizacion: form.cotizacion ? Number(form.cotizacion) : null,
        costoPorcentaje: form.costo_porcentaje ? Number(form.costo_porcentaje) : null,
      })
      const chips = Object.entries(r.valores).filter(([, v]) => v !== 0)
      return { tipo: 'ok' as const, cuenta: r.cuenta, chips, valores: r.valores as Record<string, number> }
    } catch (e: any) {
      return { tipo: 'error' as const, mensaje: e.message as string }
    }
  }, [form])

  // ── CHEQUES QUE SALEN (30/11/2026) ──────────────────────────────────────
  //
  // Una casa de cambio puede pagar una compra de moneda entregando cheques: COMPRA
  // DOLARES contra CHEQUES. Esa operación ya funcionaba, pero no había forma de decir
  // CUÁLES cheques se entregaban, así que seguían en la cartera y en el calendario de
  // vencimientos para siempre.
  //
  // La condición la da el MOTOR y no una lista de operaciones escrita a mano: si la pata
  // de CHEQUES del movimiento es negativa, salen cheques. Así cualquier combinación
  // nueva que los haga salir queda cubierta sola.
  const entregaCheques = preview.tipo === 'ok' ? -(preview.valores['CHEQUES'] ?? 0) : 0
  const esEntregaCheques = entregaCheques > 0

  // Pesos que ENTRAN por la operación. Con esto el selector puede mostrar el resultado
  // de un redescuento —lo que pagan menos lo que costó el paquete— antes de confirmarlo.
  // En una compra de moneda pagada con cheques no hay pata en pesos y vale cero.
  const recibePesos = preview.tipo === 'ok' ? Math.max(0, preview.valores['PESOS'] ?? 0) : 0

  const [chequesEntregados, setChequesEntregados] = useState<string[]>([])
  const [garantiaEntrega, setGarantiaEntrega] = useState(true)

  // Al dejar de entregar cheques la selección se vacía, por el mismo motivo que la lista
  // del alta: si no, quedaría colgada e iría en el envío de una operación que no los lleva.
  useEffect(() => {
    if (!esEntregaCheques && chequesEntregados.length) setChequesEntregados([])
  }, [esEntregaCheques, chequesEntregados.length])

  // Valor en USD de la operación: pata en dólares directa, o la pata mayor convertida
  // con las cotizaciones de referencia (pesos / euros / reales) o la paridad de la libra.
  const usdOperado = useMemo(() => {
    if (preview.tipo !== 'ok') return 0
    const v = preview.valores
    // USDT cuenta como dólar (paridad ~1:1) para el umbral de alerta.
    const usd = Math.abs((v['DOLARES'] ?? 0) + (v['CC DOLARES'] ?? 0)) + Math.abs(v['USDT'] ?? 0)
    if (usd > 0) return usd

    // LIBRAS va ANTES del corte por `rates` (16/10/2026): su conversión no depende de la
    // cotización online —se hace con una paridad fija contra el dólar— así que tiene que
    // poder medirse aunque la API de cotizaciones no responda.
    //
    // Sin esto, un INGRESAN o un EGRESAN en libras daba CERO y la alerta nunca saltaba:
    // son las únicas operaciones sin pata contraria, y por lo tanto sin ninguna moneda
    // conocida que convertir. Una compra o una venta de libras ya se medía bien, porque
    // deja su contrapartida en pesos o en dólares.
    const libras = Math.abs((v['LIBRAS'] ?? 0) + (v['CC LIBRAS'] ?? 0))
    const porLibras = libras * (paridadLibra > 0 ? paridadLibra : 0)

    if (!rates?.usd) return porLibras
    const pesos = Math.abs((v['PESOS'] ?? 0) + (v['CC PESOS'] ?? 0))
    const eur = Math.abs((v['EUROS'] ?? 0) + (v['CC EUROS'] ?? 0))
    const brl = Math.abs((v['REALES'] ?? 0) + (v['CC REALES'] ?? 0))
    return Math.max(
      porLibras,
      pesos / rates.usd,
      rates.eur ? (eur * rates.eur) / rates.usd : 0,
      rates.brl ? (brl * rates.brl) / rates.usd : 0,
    )
  }, [preview, rates, paridadLibra])

  const montoGrande = usdOperado > umbral


  // ¿Este movimiento de CAJA parece ser en realidad de cuenta corriente? (13/10/2026)
  // La regla vive en `lib` y la aplica también el servidor: ver src/lib/caja-vs-ctacte.ts.
  const sospechaCtaCte = pareceCuentaCorriente(
    { tipo: form.tipo, operacion: form.operacion, op: form.col_f, cliente: form.cuenta_cte },
    cuentasLocales,
  )
  // La confirmación se reinicia sola si cambia cualquiera de los campos que la provocaron.
  // Sin esto quedaría tildada de una operación anterior y dejaría pasar la siguiente sin
  // que nadie la mire — es el mismo agujero que tuvo `confirmoGrande`.
  useEffect(() => {
    setConfirmoCaja(false)
  }, [form.tipo, form.operacion, form.col_f, form.cuenta_cte])

  /** Una COMPRA de CHEQUES trae instrumentos; el resto de las operaciones, no. */
  const esAltaCheques = form.operacion === 'COMPRA' && form.propio === 'CHEQUES'

  // ── LA TASA, SEGUNDA ENTRADA DE LA COTIZACIÓN (27/11/2026) ──────────────
  //
  // La app guarda COTIZACIÓN: pesos por peso de nominal. 0,88 son 88 por cada 100. Eso no
  // cambia — es lo que viaja al servidor y lo que usa el motor.
  //
  // Pero nadie negocia así. El cliente dice "te lo tomo al tres y medio mensual" y el
  // operador convierte de cabeza metiendo el plazo en el medio, que es donde se pierde
  // plata. Entonces las dos casillas están atadas: se escribe una y se ve la otra.
  //
  // El plazo sale de las fechas de pago de los cheques, así que la casilla recién sirve
  // con cheques cargados. Antes de eso queda apagada y lo dice.
  const plazoCheques = esAltaCheques ? plazoPromedio(cheques, form.fecha) : null
  const puedeConvertir = plazoCheques !== null && plazoCheques > 0

  /** Lo que el operador tipeó en Tasa. Vacío = la tasa se deriva de la cotización. */
  const [tasaTipeada, setTasaTipeada] = useState('')

  // Si cambian los cheques después de tipear la tasa, la cotización tiene que seguirla:
  // agregar un cheque que vence más lejos, a la misma tasa, hace pagar menos. Al revés
  // sería peor que no tener el campo, porque la pantalla mostraría una tasa que no es la
  // de la cotización que se va a guardar.
  useEffect(() => {
    if (!tasaTipeada || !puedeConvertir) return
    const mensual = Number(tasaTipeada.replace(',', '.')) / 100
    if (isNaN(mensual)) return
    const cot = cotizacionDesdeMensual(mensual, plazoCheques!)
    setForm(f => ({ ...f, cotizacion: cot === null ? '' : cot.toFixed(4) }))
  }, [tasaTipeada, plazoCheques, puedeConvertir])

  /** Lo que muestra la casilla de Tasa: lo tipeado, o lo que sale de la cotización. */
  const tasaMostrada = (() => {
    if (tasaTipeada) return tasaTipeada
    if (!puedeConvertir || !form.cotizacion) return ''
    const m = mensualDesdeCotizacion(Number(form.cotizacion), plazoCheques!)
    return m === null ? '' : (m * 100).toFixed(2)
  })()

  // El nominal NO se tipea cuando hay cheques: lo da la suma. Un importe escrito
  // aparte es el descuadre que `cheques_descuadrados()` existe para encontrar.
  useEffect(() => {
    if (!esAltaCheques) return
    const suma = sumaDeCheques(cheques)
    const texto = suma > 0 ? fmtMonto(suma.toFixed(2).replace('.', ',')) : ''
    setForm(f => (f.monto === texto ? f : { ...f, monto: texto }))
  }, [cheques, esAltaCheques])

  // Al dejar de ser una compra de cheques, la lista se vacía: si no, quedaría
  // colgada e iría en el envío de una operación que no los lleva.
  // La tasa tipeada se va con ella: si queda, al volver a una compra de cheques
  // recalcularía la cotización con un número de otra operación.
  useEffect(() => {
    if (esAltaCheques) return
    if (cheques.length) setCheques([])
    setTasaTipeada('')
  }, [esAltaCheques, cheques.length])

  function set(field: string, value: string) {
    // UN CHEQUE SE DESCUENTA CONTRA PESOS (23/11/2026).
    //
    // Al elegir CHEQUES como moneda propia, la externa quedaba en el default (DOLARES) y
    // eso arrastraba dos cosas mal sin decir nada: el motor clasificaba la operación como
    // CAMBIO DIVISAS en vez de CAMBIO CHEQUES, y la alerta de monto grande leía el
    // nominal como si fueran dólares (un millón de pesos en cheques "equivalía a
    // US$ 1.000.000").
    //
    // Es un DEFAULT, no una regla: se puede cambiar a mano si alguna vez se cambian
    // cheques por otra cosa.
    if (field === 'propio' && value === 'CHEQUES') {
      setForm(f => ({ ...f, propio: value, externo: 'PESOS' }))
      return
    }
    setForm(f => ({ ...f, [field]: value }))
  }

  function setTipo(tipo: string) {
    // Al cambiar el Tipo, la Operación puede dejar de ser válida (se resetea a la primera
    // opción) y el cliente elegido tampoco aplica (cuenta corriente ↔ cliente eventual).
    const opciones = OPERACIONES_POR_TIPO[tipo] ?? []
    // Las monedas ya no dependen del Tipo, así que las elegidas se conservan tal cual.
    // La cotización SÍ se limpia al pasar a cuenta corriente: si no, un valor tipeado
    // para una operación de caja viajaba igual y quedaba guardado en un movimiento donde
    // no significa nada.
    setForm(f => ({
      ...f, tipo, operacion: opciones[0] ?? '', cuenta_cte: '',
      cotizacion: cotizacionAplicaA(tipo) ? f.cotizacion : '',
    }))
    setClienteQuery('')
    setClienteOpen(false)
  }

  function validate(): string | null {
    if (!form.fecha)       return 'La fecha es obligatoria'
    if (!form.tipo)        return 'El tipo de transacción es obligatorio'
    if (!form.col_f)       return 'Op es obligatorio'
    if (!form.cuenta_cte.trim())
      return form.tipo === 'CTA CTE'
        ? 'Seleccioná una cuenta corriente de la lista'
        : 'Ingresá el nombre del cliente'
    if (!form.operacion)   return 'La operación es obligatoria'
    if (!form.propio)      return 'El campo Propio es obligatorio'
    if (!form.externo)     return 'El campo Externo es obligatorio'
    if (!form.monto || isNaN(montoNumero(form.monto)) || montoNumero(form.monto) <= 0)
      return 'El monto debe ser un número mayor a 0'
    if (esAltaCheques) {
      const problema = validarChequesDelAlta(cheques, montoNumero(form.monto))
      if (problema) return problema
    }
    if (cotizacionRequerida && (!form.cotizacion || isNaN(Number(form.cotizacion)) || Number(form.cotizacion) <= 0))
      return 'La cotización es obligatoria para operaciones de Compra/Venta'
    // La suma de los cheques elegidos tiene que dar la pata de CHEQUES del movimiento.
    // Es la regla espejo del alta y el servidor la vuelve a verificar.
    if (esEntregaCheques && !chequesEntregados.length)
      return 'Elegí los cheques que entregás en esta operación'
    return null
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)

    const validationError = validate()
    if (validationError) return setError(validationError)

    // Operación grande (en USD): exige tildar la confirmación del banner (sin popup).
    if (montoGrande && !confirmoGrande)
      return setError(`La operación equivale a más de US$ ${fmtUsd.format(umbral)}: tildá la confirmación para poder guardar.`)

    // Posible movimiento de cuenta corriente cargado como CAJA: misma mecánica.
    if (sospechaCtaCte && !confirmoCaja)
      return setError(avisoCajaVsCtaCte(form.cuenta_cte))

    const payload = {
      ...form,
      cuenta_cte: form.cuenta_cte.trim(),
      monto: montoNumero(form.monto),
      cotizacion: form.cotizacion ? Number(form.cotizacion) : null,
      costo_porcentaje: form.costo_porcentaje ? Number(form.costo_porcentaje) : null,
      // El servidor vuelve a detectar la sospecha por su cuenta y exige esta confirmación
      // explícita. El navegador no es donde se defiende una regla.
      confirmo_caja_cta_cte: confirmoCaja,
      ...(esAltaCheques ? { cheques } : {}),
      ...(esEntregaCheques
        ? { cheques_entregados: chequesEntregados, cheques_con_garantia: garantiaEntrega }
        : {}),
    }

    setStep('supabase')
    setLoading(true)
    try {
      const res = await fetch('/api/transacciones', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const data = await res.json()
      if (!res.ok) {
        setError(data.error ?? 'Error al guardar')
        setStep('idle')
        setLoading(false)
        return
      }

      // Supabase ya quedó guardado: mostramos la confirmación de una. La escritura en la
      // planilla sigue en segundo plano y actualiza su propio estado sin bloquear al usuario.
      setCajaDirecta(data.caja_directa === true)
      setStep('done')
      // Next guarda en memoria la última versión de cada pantalla ya visitada. Sin esto,
      // ir a Transacciones mostraba la lista anterior y el movimiento recién cargado no
      // aparecía hasta refrescar a mano (25/8/2026).
      router.refresh()
      setLoading(false)

      // USDT no va a la planilla (no existe allá): se omite la escritura al Sheet para no
      // duplicar la pata en pesos/dólares vía el próximo sync.
      const esUsdt = payload.propio === 'USDT' || payload.externo === 'USDT'
      setSoloApp(esUsdt)
      if (esUsdt) return

      setExcelOk(null) // null = todavía sincronizando con la planilla
      fetch('/api/excel-write', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
        .then(r => r.json())
        .then((excelData: { excel: boolean; warning?: string }) => {
          setExcelOk(excelData.excel ?? false)
          setWarning(excelData.warning ?? null)
        })
        .catch(() => {
          setExcelOk(false)
          setWarning('Error de conexión al replicar en el origen externo')
        })
    } catch {
      setError('Error de conexión. Verificá tu conexión e intentá de nuevo.')
      setStep('idle')
      setLoading(false)
    }
  }

  /**
   * Deja la pantalla como recién entrada (17/9/2026).
   *
   * Antes conservaba tipo, fecha, cliente, operación y monedas de la transacción anterior
   * —solo limpiaba los importes—, así que la siguiente carga arrancaba con datos de la
   * carga previa y el operador tenía que acordarse de revisarlos uno por uno.
   *
   * Y algo peor, que no se veía: `confirmoGrande` tampoco se reiniciaba. Es la tilde que
   * habilita guardar un monto por encima del umbral; quedando marcada, la transacción
   * grande SIGUIENTE se podía guardar sin volver a confirmarla. La protección existía
   * pero valía una sola vez por visita a la pantalla.
   *
   * La fecha vuelve a HOY, no a la de la transacción anterior: es el valor por defecto y,
   * además, así una pantalla abierta desde ayer no sigue cargando con la fecha de ayer.
   */
  function resetForm() {
    setStep('idle')
    setExcelOk(null)
    setSoloApp(false)
    setWarning(null)
    setError(null)
    setForm(formPorDefecto())
    setCheques([])
    setTasaTipeada('')
    setChequesEntregados([])
    setGarantiaEntrega(true)
    // El buscador de cliente guarda su texto aparte: sin esto el campo seguía mostrando
    // el nombre anterior con la cuenta ya vacía.
    setClienteQuery('')
    setClienteOpen(false)
    setMarcada(0)
    setConfirmoGrande(false)
    setConfirmoCaja(false)
  }

  // La transacción ya quedó guardada en el sistema (Supabase). La réplica al origen
  // externo viaja en segundo plano: este estado se refresca solo cuando responde.
  //
  // Con las menciones a la planilla apagadas, esa réplica deja de narrarse: la pantalla
  // confirma que la transacción se guardó y listo. No se está ocultando una falla —el
  // dato está en el sistema, que es la fuente de verdad—, sino un detalle interno que al
  // operador no le dice nada y que además nombra un sistema que para él ya no existe.
  if (step === 'done') {
    const avisaPlanilla = PLANILLA_ACTIVA && !soloApp
    return (
      <div className="card p-6 text-center space-y-4">
        <div className="text-4xl">{excelOk === false && avisaPlanilla ? '⚠️' : '✅'}</div>
        <p className="text-gray-800 font-semibold">Transacción guardada</p>
        <div className={`rounded-lg p-3 text-sm text-left ${
          excelOk === false && avisaPlanilla
            ? 'bg-amber-50 border border-amber-200 text-amber-800'
            : 'bg-green-50 border border-green-200 text-green-800'
        }`}>
          {soloApp && (
            <>
              ✓ Registrado en el sistema
              <p className="mt-1 text-xs opacity-80">
                {PLANILLA_ACTIVA ? 'USDT existe únicamente en el sistema, no en el origen externo de datos.' : ''}
                {cajaDirecta ? ' ✓ Visible al instante en Transacciones e Inicio.' : ''}
              </p>
            </>
          )}
          {!soloApp && !avisaPlanilla && '✓ Registrado correctamente'}
          {avisaPlanilla && excelOk === true && '✓ Registrado correctamente'}
          {avisaPlanilla && excelOk === false && `Registrado en el sistema · no se pudo replicar en el origen externo: ${warning}`}
          {!soloApp && (avisaPlanilla ? excelOk !== null : true) && (
            <p className="mt-1 text-xs opacity-80">
              {cajaDirecta
                ? '✓ Visible al instante en Transacciones e Inicio'
                : 'ℹ️ Puede tardar unos minutos en aparecer en Transacciones (falta la policy de escritura directa)'}
            </p>
          )}
          {avisaPlanilla && excelOk === null && (
            <span className="flex items-center gap-2">
              <svg className="animate-spin h-4 w-4" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
              </svg>
              ✓ Registrado en el sistema · sincronizando…
            </span>
          )}
        </div>
        <div className="flex gap-3 justify-center pt-2">
          <button className="btn-secondary" onClick={resetForm}>
            Nueva transacción
          </button>
          <button className="btn-primary" onClick={() => router.push('/dashboard/inicio')}>
            Ver movimientos
          </button>
        </div>
      </div>
    )
  }

  return (
    <form onSubmit={handleSubmit} className="card p-5 space-y-4">
      {error && (
        <div className="bg-red-50 border border-red-200 rounded-lg p-3 text-red-700 text-sm">
          {error}
        </div>
      )}

      {/* Campos en grilla fluida (estilo mockup): se acomodan al ancho de la pantalla */}
      <div className="form-grid">
        <div>
          <label className="label">Tipo<Required /></label>
          {/* El foco arranca acá: la carga se hace entera con el teclado y este es el
              primer campo del recorrido. */}
          <select className="input" autoFocus value={form.tipo} onChange={e => setTipo(e.target.value)}>
            {TIPOS.map(t => <option key={t} value={t}>{t}</option>)}
          </select>
        </div>
        <div>
          <label className="label">Fecha<Required /></label>
          <input type="date" className="input" value={form.fecha}
            onChange={e => set('fecha', e.target.value)} required />
          {/* El formato visual del selector nativo lo define el navegador; esta línea
              confirma la fecha elegida siempre en DD/MM/AAAA, sin depender de eso. */}
          {form.fecha && <p className="text-xs text-gray-400 mt-1">{formatoDDMMYYYY(form.fecha)}</p>}
        </div>
        {form.tipo === 'CTA CTE' ? (
          <div className="relative">
            <label className="label">Cuenta corriente<Required /></label>
            <input
              type="text"
              className="input"
              value={clienteQuery}
              onChange={e => {
                setClienteQuery(e.target.value)
                set('cuenta_cte', '') // obliga a elegir una cuenta real de la lista
                setClienteOpen(true); setMarcada(0)
              }}
              onFocus={() => { setClienteOpen(true); setMarcada(0) }}
              onBlur={() => setTimeout(() => setClienteOpen(false), 150)}
              onKeyDown={handleCuentaKeyDown}
              placeholder="Buscar cuenta corriente…"
              autoComplete="off"
              required
            />
            {clienteOpen && (
              <ul className="absolute z-10 mt-1 w-full max-h-56 overflow-auto bg-white border border-gray-200 rounded-lg shadow-lg">
                {cuentasFiltradas.length > 0 ? cuentasFiltradas.map((c, i) => (
                  <li key={c}>
                    <button
                      type="button"
                      ref={i === marcada ? refMarcada : undefined}
                      className={`w-full text-left px-3 py-2 text-sm ${i === marcada ? 'bg-brand-50' : 'hover:bg-gray-50'}`}
                      onMouseDown={e => e.preventDefault()}
                      onMouseEnter={() => setMarcada(i)}
                      onClick={() => elegirCuenta(c)}
                    >
                      {c}
                    </button>
                  </li>
                )) : null}
                {cuentaNoExiste && (
                  <li className="border-t border-gray-100">
                    <button
                      type="button"
                      disabled={creandoCuenta}
                      ref={marcada === cuentasFiltradas.length ? refMarcada : undefined}
                      className={`w-full text-left px-3 py-2 text-sm text-brand-700 disabled:opacity-50 ${marcada === cuentasFiltradas.length ? 'bg-brand-50' : 'hover:bg-brand-50'}`}
                      onMouseDown={e => e.preventDefault()}
                      onMouseEnter={() => setMarcada(cuentasFiltradas.length)}
                      onClick={() => crearCuenta(nombreTipeado)}
                    >
                      {creandoCuenta ? 'Creando…' : <>➕ Crear la cuenta corriente «<b>{nombreTipeado}</b>»</>}
                    </button>
                  </li>
                )}
                {cuentasFiltradas.length === 0 && !cuentaNoExiste && (
                  <li className="px-3 py-2 text-sm text-gray-400">Escribí el nombre de la cuenta</li>
                )}
              </ul>
            )}
          </div>
        ) : (
          <div className="relative">
            <label className="label">Cliente<Required /></label>
            <input
              type="text"
              className="input"
              value={form.cuenta_cte}
              onChange={e => { set('cuenta_cte', e.target.value); setClienteOpen(true); setMarcada(0) }}
              onFocus={() => { setClienteOpen(true); setMarcada(0) }}
              onKeyDown={handleClienteKeyDown}
              onBlur={() => setTimeout(() => setClienteOpen(false), 150)}
              placeholder="Nombre del cliente"
              autoComplete="off"
              required
            />
            {clienteOpen && clientesFiltrados.length > 0 && (
              <ul className="absolute z-10 mt-1 w-full max-h-56 overflow-auto bg-white border border-gray-200 rounded-lg shadow-lg">
                {clientesFiltrados.map((c, i) => (
                  <li key={c}>
                    <button
                      type="button"
                      ref={i === marcada ? refMarcada : undefined}
                      className={`w-full text-left px-3 py-2 text-sm ${i === marcada ? 'bg-brand-50' : 'hover:bg-gray-50'}`}
                      onMouseDown={e => e.preventDefault()}
                      onMouseEnter={() => setMarcada(i)}
                      onClick={() => { set('cuenta_cte', c); setClienteOpen(false) }}
                    >
                      {c}
                      {/* Los clientes con cuenta corriente se MARCAN, no se ocultan: operan
                          en efectivo todo el tiempo —más de cien compras y ventas por mes—
                          y sacarlos de la lista obligaría a tipearlos a mano, ensuciando un
                          padrón que no se normaliza (regla del 5/7/2026). */}
                      {cuentasLocales.some(q => q.trim().toUpperCase() === c.trim().toUpperCase()) && (
                        <span className="tag tag-blue" style={{ marginLeft: 8, fontSize: 10 }}>cta cte</span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <p className="text-xs text-gray-400 mt-1">
              Sugerencias de clientes ya usados. Podés escribir uno nuevo: el campo es libre.
            </p>
          </div>
        )}
        <div>
          <label className="label">Operación<Required /></label>
          <SelectBuscable id="operacion" value={form.operacion} opciones={operacionesDisponibles}
            onChange={v => set('operacion', v)} required />
        </div>
        <div>
          <label className="label">Moneda propia<Required /></label>
          <SelectBuscable id="propio" value={form.propio} opciones={MONEDAS}
            onChange={v => set('propio', v)} required />
        </div>
        <div>
          <label className="label">Moneda externa<Required /></label>
          <SelectBuscable id="externo" value={form.externo} opciones={MONEDAS}
            onChange={v => set('externo', v)} required />
        </div>
        <div>
          <label className="label">Monto<Required /></label>
          <input
            type="text"
            inputMode="decimal"
            className="input num"
            value={form.monto}
            onChange={e => set('monto', fmtMonto(e.target.value))}
            placeholder="0"
            required
            // Con cheques cargados el nominal es la SUMA de la lista, no un número
            // aparte: se muestra pero no se escribe.
            readOnly={esAltaCheques}
            title={esAltaCheques ? 'Lo calcula la lista de cheques de abajo' : undefined}
            style={esAltaCheques ? { background: 'var(--bg-2, #f8fafc)', cursor: 'not-allowed' } : undefined}
          />
        </div>
        <div>
          <label className="label" htmlFor="cotizacion">Cotización{cotizacionRequerida && <Required />}</label>
          <input
            id="cotizacion"
            type="number"
            step="0.0001"
            min="0"
            className="input"
            value={form.cotizacion}
            onChange={e => { setTasaTipeada(''); set('cotizacion', e.target.value) }}
            disabled={!cotizacionHabilitada}
            title={cotizacionHabilitada ? undefined
              : 'Las transacciones de cuenta corriente no llevan cotización: no hay cambio de una moneda por otra.'}
            placeholder={cotizacionHabilitada ? '0.00' : 'No aplica en cuenta corriente'}
          />
          {esAltaCheques && puedeConvertir && (
            <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 3 }}>
              {Math.round(plazoCheques!).toLocaleString('es-AR')} días de plazo promedio
            </div>
          )}
        </div>

        {/* La tasa. Solo en una COMPRA de CHEQUES: en el resto de las operaciones la
            cotización es un precio de mercado, no un descuento, y una tasa no significa
            nada. No es obligatoria: la obligatoria sigue siendo la cotización. */}
        {esAltaCheques && (
          <div>
            <label className="label" htmlFor="tasa-mensual">Tasa mensual</label>
            <input
              id="tasa-mensual"
              type="number"
              step="0.01"
              min="0"
              className="input"
              value={tasaMostrada}
              onChange={e => setTasaTipeada(e.target.value)}
              disabled={!puedeConvertir}
              title={puedeConvertir
                ? 'Directa sobre el nominal. Escribí acá o en Cotización: se completan entre sí.'
                : 'Necesita el plazo, que sale de las fechas de pago de los cheques de abajo.'}
              placeholder={puedeConvertir ? '0.00' : 'Cargá los cheques primero'}
            />
            <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 3 }}>
              {puedeConvertir
                ? 'Directa sobre el nominal'
                : 'Se habilita al cargar los cheques'}
            </div>
          </div>
        )}
        <div>
          <label className="label">Costo %</label>
          <input
            type="number"
            step="0.01"
            className="input"
            value={form.costo_porcentaje}
            onChange={e => set('costo_porcentaje', e.target.value)}
            placeholder="0.00"
          />
        </div>
        <div>
          <label className="label">Debe · repartidor</label>
          <input
            type="text"
            className="input"
            value={form.debe}
            onChange={e => set('debe', e.target.value)}
            placeholder="Nombre del repartidor"
          />
          <p className="text-xs text-gray-400 mt-1">
            Cargá el nombre del repartidor que tiene el dinero en la calle. Dejalo vacío si ya está en la caja.
          </p>
        </div>
        <div>
          <label className="label">Notas</label>
          <input
            type="text"
            className="input"
            value={form.notas}
            onChange={e => set('notas', e.target.value)}
            placeholder="Referencia, observaciones…"
          />
        </div>
      </div>

      {/* Los cheques de un descuento: la operación que los TRAE. */}
      {esAltaCheques && (
        <AltaCheques
          cheques={cheques}
          onChange={setCheques}
          fechaOperacion={form.fecha}
          deshabilitado={loading}
        />
      )}

      {/* Los cheques que la operación ENTREGA. Aparece cuando el motor dice que la pata
          de CHEQUES es negativa — típicamente una COMPRA de moneda pagada con cheques.
          Endosarlos contra la cuenta de un proveedor o para pagar un gasto se hace desde
          la ficha del cheque, que es otro circuito. */}
      {esEntregaCheques && (
        <SeleccionarCheques
          monto={entregaCheques}
          recibido={recibePesos}
          hoy={form.fecha}
          elegidos={chequesEntregados}
          onChange={setChequesEntregados}
          conGarantia={garantiaEntrega}
          onGarantia={setGarantiaEntrega}
        />
      )}

      {/* Posible movimiento de cuenta corriente cargado como CAJA (13/10/2026).
          Lo primero que ofrece es ARREGLARLO —un botón que cambia el tipo y se lleva el
          nombre—, no confirmarlo: si el camino correcto cuesta un clic y el de seguir
          igual cuesta tildar una casilla, el error deja de ser el camino fácil.
          La casilla existe porque hay casos legítimos (un retiro puntual que el cliente
          no quiere que pase por su cuenta), así que esto pregunta, no bloquea. */}
      {sospechaCtaCte && (
        <div className="banner-warn">
          ⚠️ <b>¿Esto va a la cuenta corriente de {form.cuenta_cte.trim()}?</b>{' '}
          {avisoCajaVsCtaCte(form.cuenta_cte)}
          <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', marginTop: 8 }}>
            <button
              type="button"
              className="chip on"
              onClick={() => {
                // El nombre ya es una cuenta corriente activa, así que pasa tal cual: el
                // selector de CTA CTE lo busca por nombre exacto y lo encuentra.
                const nombre = form.cuenta_cte.trim()
                setForm(f => ({ ...f, tipo: 'CTA CTE', cuenta_cte: nombre, cotizacion: '' }))
                setClienteQuery(nombre)
                setClienteOpen(false)
              }}>
              Pasarlo a cuenta corriente
            </button>
            <label style={{ display: 'inline-flex', gap: 6, alignItems: 'center', cursor: 'pointer' }}>
              <input type="checkbox" checked={confirmoCaja} onChange={e => setConfirmoCaja(e.target.checked)} />
              No, va a la caja: confirmo
            </label>
          </div>
        </div>
      )}

      {/* Banner de operación grande: evalúa SIEMPRE el valor en dólares (umbral configurable) */}
      {montoGrande && (
        <div className="banner-warn">
          ⚠️ <b>Operación grande.</b> Equivale a <b>US$ {fmtUsd.format(Math.round(usdOperado))}</b> y supera el umbral de US$ {fmtUsd.format(umbral)}.
          <label style={{ display: 'inline-flex', gap: 6, alignItems: 'center', marginLeft: 8, cursor: 'pointer' }}>
            <input type="checkbox" checked={confirmoGrande} onChange={e => setConfirmoGrande(e.target.checked)} />
            Confirmo que el monto es correcto
          </label>
        </div>
      )}

      {/* Previsualización · impacto en caja (motor de cálculo, igual que el mockup) */}
      <div style={{ padding: '13px 15px', border: '1px solid var(--ring)', borderRadius: 10, background: 'var(--wash)' }}>
        <div style={{ fontSize: 11, fontWeight: 650, textTransform: 'uppercase', letterSpacing: '.06em', color: 'var(--ink-2)', marginBottom: 8 }}>
          Previsualización · impacto en caja
        </div>
        {preview.tipo === 'vacio' && <p className="text-sm text-gray-400">Completá operación, moneda y monto.</p>}
        {preview.tipo === 'error' && <p className="text-sm text-red-600">{preview.mensaje}</p>}
        {preview.tipo === 'ok' && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
            {preview.chips.length === 0 && <span className="text-sm text-gray-400">Sin impacto</span>}
            {preview.chips.map(([col, v]) => (
              <span key={col} className={`imp ${(v as number) > 0 ? 'p' : 'n'}`}>
                {SIMBOLOS[col] ?? col} {(v as number) < 0 ? `(${nfPreview.format(-(v as number))})` : nfPreview.format(v as number)}
              </span>
            ))}
            {preview.cuenta && (
              <span className="text-xs" style={{ color: 'var(--muted)', alignSelf: 'center' }}>· Cuenta: <b style={{ color: 'var(--ink-2)' }}>{preview.cuenta}</b></span>
            )}
          </div>
        )}
      </div>

      {/* Umbral de alerta (en dólares, configurable por un administrador sin deploy) */}
      <AjusteNumerico valor={umbral} onCambio={setUmbral} puedeEditar={puedeEditarUmbral}
        endpoint="/api/config/umbral-alerta" campo="usd" prefijo="US$"
        invalido="El umbral debe ser un número mayor a 0 (en dólares)">
        Alerta de monto: se pide confirmación cuando la operación equivale a más de{' '}
        <b style={{ color: 'var(--ink-2)' }}>US$ {fmtUsd.format(umbral)}</b>
        {' '}(evaluado siempre en dólares).
      </AjusteNumerico>
      {/* La paridad de la libra solo se muestra cuando hace falta: la fuente de
          cotizaciones no la publica, así que es el único número que hay que mantener a
          mano. Aparece con la moneda elegida para no agregar una línea permanente. */}
      {(form.propio === 'LIBRAS' || form.externo === 'LIBRAS') && (
        <AjusteNumerico valor={paridadLibra} onCambio={setParidadLibra} puedeEditar={puedeEditarUmbral}
          endpoint="/api/config/paridad-libra" campo="dolares" prefijo="US$"
          invalido="Cuántos dólares vale una libra: un número mayor a 0">
          Para medir el monto, una libra se toma como{' '}
          <b style={{ color: 'var(--ink-2)' }}>US$ {paridadLibra}</b>
          {' '}— la cotización online no publica la libra, así que este valor se ajusta a mano.
        </AjusteNumerico>
      )}

      <div className="flex items-center gap-4 pt-1">
        <button type="submit" className="btn-primary"
          disabled={loading || (montoGrande && !confirmoGrande) || (sospechaCtaCte && !confirmoCaja)}>
          {loading ? 'Guardando…' : 'Guardar transacción'}
        </button>
        <p className="text-xs text-gray-400 shrink-0"><Required /> Obligatorio</p>
      </div>
    </form>
  )
}

// Línea informativa de un ajuste + editor inline (solo administradores).
// El valor vive en app_config y se cambia sin deploy.
//
// Sirve para los dos ajustes de esta pantalla —el umbral de alerta y la paridad de la
// libra— porque la mecánica es idéntica: mostrar, editar, guardar por PATCH. Tenerlos
// como dos componentes casi iguales era garantía de que uno se arreglara y el otro no.
function AjusteNumerico({ valor: actual, onCambio, puedeEditar, endpoint, campo, prefijo, invalido, children }: {
  valor: number
  onCambio: (v: number) => void
  puedeEditar: boolean
  /** Ruta del PATCH que lo persiste. */
  endpoint: string
  /** Nombre del campo que espera ese endpoint en el cuerpo. */
  campo: string
  /** Lo que va a la izquierda del input (ej. "US$"). */
  prefijo: string
  /** Mensaje cuando lo tipeado no sirve. */
  invalido: string
  /** La frase que describe el ajuste. */
  children: React.ReactNode
}) {
  const [editando, setEditando] = useState(false)
  const [valor, setValor] = useState(String(actual))
  const [guardando, setGuardando] = useState(false)

  async function guardar() {
    const n = Number(valor.replace(/\./g, '').replace(',', '.'))
    if (!isFinite(n) || n <= 0) { alert(invalido); return }
    setGuardando(true)
    try {
      const res = await fetch(endpoint, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ [campo]: n }),
      })
      const data = await res.json()
      if (!res.ok) { alert('No se pudo guardar: ' + (data.error ?? 'error desconocido')); return }
      onCambio(n)
      setEditando(false)
    } catch {
      alert('Error de conexión al guardar')
    } finally {
      setGuardando(false)
    }
  }

  return (
    <div style={{ fontSize: 12, color: 'var(--muted)', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
      <span>{children}</span>
      {puedeEditar && !editando && (
        <button type="button" className="chip" style={{ padding: '3px 10px', fontSize: 11.5 }}
          onClick={() => { setValor(String(actual)); setEditando(true) }}>
          ⚙ cambiar
        </button>
      )}
      {puedeEditar && editando && (
        <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
          {prefijo}
          <input className="input num" inputMode="decimal" value={valor} onChange={e => setValor(e.target.value)}
            style={{ width: 110, padding: '3px 8px', display: 'inline-block' }} autoFocus />
          <button type="button" className="btn-primary" style={{ fontSize: 11.5, padding: '4px 10px' }}
            disabled={guardando} onClick={guardar}>{guardando ? '…' : 'Guardar'}</button>
          <button type="button" className="chip" style={{ padding: '3px 10px', fontSize: 11.5 }}
            onClick={() => setEditando(false)}>Cancelar</button>
        </span>
      )}
    </div>
  )
}
