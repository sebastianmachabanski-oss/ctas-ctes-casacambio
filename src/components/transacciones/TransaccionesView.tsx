'use client'
import { Fragment, useEffect, useMemo, useState, useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { PLANILLA_ACTIVA } from '@/lib/planilla'
import FiltroClientes from './FiltroClientes'
import { SIN_EXTERNA } from '@/lib/consultas/transacciones'
import { referenciaVisible } from '@/lib/referencia'
import {
  describirArqueo, horaArgentina, marcasDeArqueo, TAG_ARQUEO,
  type ArqueoEnGrilla, type EstadoArqueo,
} from '@/lib/arqueo'

type Mov = {
  id: string; fecha: string; cliente: string | null; operacion: string; monto: number
  tipo: string; debe: string | null; cot: number | null; notas: string | null
  /** Columna F de la planilla: 'C' = operación común, 'T' = transferencia. */
  op: string | null
  /** Monedas de la operación. `externo` va vacío cuando no hay cambio de una por otra. */
  propio: string | null; externo: string | null
  creado_por: string | null; creado_at: string | null
  editado_por: string | null; editado_at: string | null
  pesos: number; cheques: number; dolares: number; euros: number; reales: number; usdt: number; libras: number; banco: number
  cc_pesos: number; cc_dolares: number; cc_euros: number; cc_reales: number; cc_usdt: number; cc_libras: number
}

// Columnas de impacto por moneda (solo se muestran las presentes en el resultado).
const IMPACTOS: { key: keyof Mov; sym: string }[] = [
  { key: 'pesos', sym: '$' }, { key: 'cheques', sym: 'CH$' }, { key: 'dolares', sym: 'U$S' },
  { key: 'euros', sym: '€' }, { key: 'reales', sym: 'R$' }, { key: 'usdt', sym: 'USDT' },
  { key: 'libras', sym: '£' }, { key: 'banco', sym: 'BCO' },
  { key: 'cc_pesos', sym: 'CC $' }, { key: 'cc_dolares', sym: 'CC U$S' },
  { key: 'cc_euros', sym: 'CC €' }, { key: 'cc_reales', sym: 'CC R$' },
  { key: 'cc_usdt', sym: 'CC USDT' },
]
// Las monedas que pueden aparecer en una operación. Mismo orden que en el alta.
const MONEDAS = ['PESOS', 'CHEQUES', 'DOLARES', 'EUROS', 'REALES', 'USDT', 'LIBRAS']
const OPERACIONES = ['COMPRA', 'VENTA', 'INGRESAN', 'EGRESAN', 'GASTOS', 'SWITCH', 'ENTRA TT', 'SALE TT', 'SOBRANTE', 'FALTANTE', 'GANANCIA', 'SALDO INICIAL']

const nf = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 2 })
const nfCot = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 4 })
const money = (v: number) => v < 0 ? `(${nf.format(-v)})` : nf.format(v)
const nf0 = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 0 })
// Totales de la cabecera: sin decimales, con el signo entre paréntesis como el resto.
const ars = (v: number) => `$ ${v < 0 ? `(${nf0.format(-v)})` : nf0.format(v)}`
const usdTot = (v: number) => `U$S ${v < 0 ? `(${nf0.format(-v)})` : nf0.format(v)}`
const fmtFecha = (f: string) => new Date(f + 'T12:00:00').toLocaleDateString('es-AR')
const num = (v: any): number => Number(v) || 0
// Filas que no cargó ningún usuario (importación inicial de datos): se muestran en gris
// y sin nombre propio. El prefijo tolera el valor histórico ya guardado en base.
const esCargaInicial = (autor: string | null) => !autor || autor.startsWith('Carga inicial')
const fmtSello = (ts: string | null) =>
  ts ? new Date(ts).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' }) : ''
// "Monto" del movimiento = magnitud del impacto principal (el número grande que se ve en
// las columnas de moneda), no el campo `monto` de la operación. Es lo que muestra el mockup
// y sobre lo que operan las comparaciones (>, <) del filtro de monto.
const montoPrincipal = (m: Mov): number => Math.max(0, ...IMPACTOS.map(c => Math.abs(num(m[c.key]))))
// Número en formato argentino: "1.000.000" → 1000000; "2.000,50" → 2000.5
function parseNumAr(s: string): number | null {
  const limpio = s.replace(/[^\d.,]/g, '')
  if (!limpio) return null
  const norm = limpio.includes(',') ? limpio.replace(/\./g, '').replace(',', '.') : limpio.replace(/\./g, '')
  const n = Number(norm)
  return isFinite(n) ? n : null
}
// Color de cada operación.
//
// COMPRA y VENTA salieron del par verde/rojo el 10/9/2026 y pasaron a naranja y azul. El
// verde y el rojo quedan para el dinero que entra y sale de la cuenta del cliente
// (INGRESAN / EGRESAN) y para los ajustes de caja. Así el color dice de qué TIPO de
// operación se trata, en vez de repetir el signo que ya se lee en las columnas de importe.
//
// El naranja de COMPRA es ámbar, no naranja rojizo: al lado del rojo de EGRESAN un
// naranja rojizo se confunde en una etiqueta de 11px (ver .tag-orange en globals.css).
function badge(op: string) {
  const o = (op || '').toUpperCase()
  if (o === 'COMPRA') return 'tag-orange'
  if (o === 'VENTA') return 'tag-blue'
  if (['INGRESAN', 'SOBRANTE', 'GANANCIA'].includes(o)) return 'tag-green'
  if (['EGRESAN', 'GASTOS', 'FALTANTE'].includes(o)) return 'tag-red'
  return 'tag-gray'
}

type Filtros = { cli: string; tipo: string; op: string; notas: string; autor: string; monto: string; propio: string; externo: string }
// Sin "monto": sumaba la columna MONTO de todas las filas SIN MIRAR LA MONEDA, así que
// juntaba pesos con dólares, euros y reales como si fueran la misma unidad. Con el período
// en "Todo" daba 72.169.274.373, un número que no se puede usar para nada (18/11/2026).
type Totales = { pesos: number; dolares: number }

/** Los parámetros que este listado maneja en la URL. Lo demás no se toca al navegar. */
const MIOS = ['desde', 'hasta', 'pagina', 'cli', 'tipo', 'op', 'notas', 'autor', 'monto', 'propio', 'externo', 'saldo'] as const

export default function TransaccionesView({ movimientos, saldos = {}, verSaldo = false, arqueos = [], puedeEditar, desde, hasta, total, pagina, totalPaginas, filtros, totales, hayFiltro, clientes, clientesSel, ruta = '/dashboard/inicio', pref = 't' }: {
  movimientos: Mov[]; puedeEditar: boolean; desde: string; hasta: string
  /**
   * Saldo de CAJA después de cada movimiento, por id (17/12/2026).
   *
   * SOLO la pata de caja: la cuenta corriente va aparte, como en las tarjetas de Inicio
   * y como en toda la app. La primera versión sumaba las dos y el número no coincidía
   * con ninguna tarjeta; con el período en "Todo", la última fila ahora da exactamente
   * "Total pesos" y "Total dólares" (18/12/2026).
   *
   * Lo calcula `saldos_acumulados` sobre toda la historia, no sobre las filas visibles:
   * filtrando un cliente, un acumulado de sus operaciones sería un número que no existe
   * en ningún lado. Por eso puede "saltar" entre dos filas consecutivas de la pantalla
   * —en el medio hubo movimientos que el filtro esconde— y por eso la columna avisa.
   */
  saldos?: Record<string, { pesos: number; dolares: number }>
  /** Si la grilla está en modo saldo: ordenada por fecha y con las dos columnas. */
  verSaldo?: boolean
  /**
   * Los arqueos recientes, para marcar en la grilla hasta dónde está la caja cerrada
   * (pedido del 18/12/2026: "revisar movimientos para atrás desde un lugar de éxito").
   */
  arqueos?: ArqueoEnGrilla[]
  total: number; pagina: number; totalPaginas: number; filtros: Filtros; totales: Totales
  /**
   * Si hay algún filtro POR COLUMNA aplicado (lo calcula el servidor, en
   * src/lib/consultas/transacciones.ts). El rango de fechas no cuenta: siempre hay uno.
   * Lo manda el servidor y no se recalcula acá para que describa lo que está EN PANTALLA
   * y no lo que se acaba de tipear, que viaja 400ms después.
   */
  hayFiltro: boolean
  clientes: string[]; clientesSel: string[]
  /** Pantalla que contiene el listado. Desde el 10/9/2026 es Inicio. */
  ruta?: string
  /**
   * Prefijo de los parámetros en la URL. Inicio ya usa `desde`, `hasta` y `p` para el
   * período de los saldos: sin prefijo, filtrar el listado por fecha movería también los
   * totales de caja de arriba, y elegir un período reiniciaría la paginación del listado.
   * Con `t` los dos controles conviven sin pisarse.
   */
  pref?: string
}) {
  const router = useRouter()
  /**
   * Si el servidor está buscando.
   *
   * Los filtros consultan al servidor, y entre el clic y la respuesta pasan segundos en
   * los que la pantalla sigue mostrando el resultado ANTERIOR, sin ninguna señal. Es la
   * peor forma de esperar: uno no sabe si el filtro no anduvo, si no apretó bien, o si
   * simplemente tarda — y vuelve a tocar, encadenando consultas.
   */
  const [buscando, empezarBusqueda] = useTransition()
  const [d1, setD1] = useState(desde)
  const [d2, setD2] = useState(hasta)
  // Los filtros se aplican EN EL SERVIDOR y viajan en la URL: si se filtrara la página ya
  // traída, buscar un cliente mostraría solo sus movimientos entre las 100 filas de esta
  // página y seguiría ofreciendo el resto paginado (25/8/2026).
  //
  // El estado local es solo para que el campo responda mientras se tipea; el pedido al
  // servidor sale después de una pausa, para no consultar en cada tecla.
  // El cliente ya no se filtra por texto: se eligen uno o varios de la lista.
  const [cliSel, setCliSel] = useState<string[]>(clientesSel)
  const [fOp, setFOp] = useState(filtros.op)
  const [fMin, setFMin] = useState(filtros.monto)
  const [fAutor, setFAutor] = useState(filtros.autor)
  const [fNotas, setFNotas] = useState(filtros.notas)
  const [fTipo, setFTipo] = useState(filtros.tipo)
  const [fPropio, setFPropio] = useState(filtros.propio)
  const [fExterno, setFExterno] = useState(filtros.externo)
  const [borrando, setBorrando] = useState<string | null>(null)
  const [errorBorrar, setErrorBorrar] = useState('')
  const [avisoPlanilla, setAvisoPlanilla] = useState('')

  // Borrar (solo administrador/superadmin): borrado ESPEJADO — elimina del sistema y del origen externo
  // de datos (solo si se identifica sin ambigüedad; si no, avisa para hacerlo a mano).
  async function borrar(m: Mov) {
    const desc = `${m.cliente ?? '—'} · ${m.operacion} · ${nf.format(montoPrincipal(m))}`
    const extra = PLANILLA_ACTIVA
      ? '\n\nSe elimina del sistema y también del origen externo de datos. Si el registro no se puede identificar con certeza allá, te avisamos para borrarlo a mano.'
      : ''
    if (!confirm(`¿Eliminar el movimiento?\n\n${desc}${extra}`)) return
    setBorrando(m.id); setErrorBorrar(''); setAvisoPlanilla('')
    // Si el pedido no llega a contestar, la promesa se rechaza y la fila se queda en "…"
    // para siempre, sin mensaje (pasó en el arqueo el 20/12/2026). Acá es peor que en un
    // guardado: el borrado pudo haberse hecho igual, y quien no sabe si se borró vuelve a
    // intentarlo. Por eso el `finally` y el aviso que manda a refrescar antes de repetir.
    try {
      const res = await fetch(`/api/movimientos-caja/${m.id}`, { method: 'DELETE' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setErrorBorrar(data.error ?? `Error ${res.status}`)
        return
      }
      // Resultado de la limpieza espejada en el origen externo de datos.
      const AVISOS: Record<string, string> = {
        no_encontrada: 'Se borró del sistema, pero el registro no se encontró en el origen externo (¿ya lo habías borrado allá?). Verificalo para que la próxima sincronización no lo traiga de vuelta.',
        multiple: `Se borró del sistema, pero hay ${data.candidatas ?? 'varios'} registros iguales en el origen externo y no se puede elegir solo: borrá el correcto a mano.`,
        error: `Se borró del sistema, pero falló la limpieza en el origen externo: ${data.warning ?? 'error desconocido'}. Borralo a mano.`,
        deshabilitado: 'Se borró del sistema. La limpieza automática en el origen externo está deshabilitada en este entorno.',
      }
      // Sin menciones a la planilla el aviso NO se calla del todo: mientras la
      // sincronización siga corriendo, una limpieza fallida hace que el movimiento
      // reaparezca solo, y el operador tiene que poder anticiparlo. Se le dice qué esperar,
      // sin nombrar el sistema externo. 'deshabilitado' sí se omite: ahí no hay riesgo de
      // que vuelva, simplemente no se tocó nada afuera.
      const NEUTRO = 'Se borró del sistema. Verificá en unos minutos que no reaparezca en la lista; si vuelve, avisale al administrador.'
      const avisos: string[] = []
      if (data.planilla && data.planilla !== 'ok') {
        avisos.push(
          PLANILLA_ACTIVA ? (AVISOS[data.planilla] ?? '')
            : (data.planilla === 'deshabilitado' ? '' : NEUTRO)
        )
      }
      // Si la pata de cuenta corriente no se pudo borrar, el saldo del cliente queda mal.
      // Es lo más grave que puede pasar acá, así que se avisa siempre.
      if (data.aviso_cta_cte) avisos.push(data.aviso_cta_cte)
      setAvisoPlanilla(avisos.filter(Boolean).join(' '))
      router.refresh()
    } catch {
      setErrorBorrar('Se cortó la conexión al borrar. Actualizá la lista para ver si el movimiento se borró antes de volver a intentarlo.')
    } finally {
      setBorrando(null)
    }
  }

  // Columnas de impacto presentes en la página cargada.
  const cols = useMemo(() => IMPACTOS.filter(c => movimientos.some(m => num(m[c.key]) !== 0)), [movimientos])

  // El servidor ya devuelve exactamente las filas pedidas: acá no se vuelve a filtrar.
  const filtrados = movimientos

  // Navegación: rango de fechas, filtros por columna y paginación, todo en la URL.
  function navegar(p: number, d1v = d1, d2v = d2, f: Partial<Filtros> = {}, verSaldoAhora = verSaldo) {
    const actuales: Filtros = {
      cli: cliSel.join('|'), tipo: fTipo, op: fOp, notas: fNotas, autor: fAutor, monto: fMin,
      propio: fPropio, externo: fExterno, ...f,
    }
    // Se parte de la URL actual y se reemplazan SOLO los parámetros del listado. Los que
    // no son suyos —el período de los saldos de Inicio— quedan intactos: sin esto,
    // filtrar el listado devolvía los KPIs de arriba a "Todo".
    const params = new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search)
    for (const k of MIOS) params.delete(pref + k)
    if (d1v) params.set(pref + 'desde', d1v)
    if (d2v) params.set(pref + 'hasta', d2v)
    for (const [k, v] of Object.entries(actuales)) if (v) params.set(pref + k, v)
    if (p > 1) params.set(pref + 'pagina', String(p))
    // El modo saldo no es un filtro —no achica el resultado, cambia el orden y agrega
    // dos columnas—, así que no viaja en `Filtros`. Pero sí tiene que sobrevivir a
    // cualquier navegación: perderlo al cambiar de página sería perder lo que se estaba
    // mirando justo cuando se está siguiendo un saldo hacia atrás.
    if (verSaldoAhora) params.set(pref + 'saldo', '1')
    const qs = params.toString()
    empezarBusqueda(() => router.replace(ruta + (qs ? '?' + qs : '')))
  }

  // Cambiar un filtro siempre vuelve a la página 1: la anterior puede no existir ya.
  const aplicarFiltro = (f: Partial<Filtros>) => navegar(1, d1, d2, f)

  // Los campos de texto esperan a que se deje de tipear antes de consultar.
  useEffect(() => {
    const cambio = fNotas !== filtros.notas || fAutor !== filtros.autor || fMin !== filtros.monto
    if (!cambio) return
    const t = setTimeout(() => aplicarFiltro({ notas: fNotas, autor: fAutor, monto: fMin }), 400)
    return () => clearTimeout(t)
  }, [fNotas, fAutor, fMin])
  const buscar = () => navegar(1)  // cambiar el rango vuelve a la página 1

  /**
   * Prende y apaga la columna de saldo. Vuelve a la página 1 a propósito: el modo saldo
   * ordena por FECHA y el normal por el orden de la planilla, así que la página 7 de uno
   * no tiene nada que ver con la página 7 del otro.
   */
  const alternarSaldo = () => navegar(1, d1, d2, {}, !verSaldo)

  // Quita solo el rango de fechas y conserva los filtros por columna: casi siempre lo que
  // se quiere es ampliar la búsqueda del cliente ya elegido a todo el historial.
  function limpiarFechas() {
    setD1(''); setD2('')
    navegar(1, '', '')
  }

  // Fecha, Op, Tipo, Cliente, Operación, Cot., Monto, (2 fijas más) y Notas, más una
  // columna de importe por moneda con saldo y la de acciones si puede editar.
  // Las dos del saldo cuentan: con el número viejo, la fila de "sin movimientos" dejaba
  // dos celdas sueltas a la derecha. Es el mismo descuido que ya apareció en la tabla de
  // Origen el 17/12/2026 — al sumar columnas hay que buscar los colSpan.
  const ncols = 11 + cols.length + (puedeEditar ? 1 : 0) + (verSaldo ? 2 : 0)

  // Dónde cae cada marca de caja cerrada dentro de las filas a la vista. Se recalcula
  // cuando cambian las filas: con otro filtro, otra página u otro orden, las posiciones
  // son otras.
  const marcas = useMemo(() => marcasDeArqueo(filtrados, arqueos), [filtrados, arqueos])

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 10 }}>
      {/* EL SALDO IGNORA LOS FILTROS, Y HAY QUE DECIRLO.
          Es el saldo de la CAJA: suma todos los movimientos, también los que el filtro
          esconde. Entonces dos filas seguidas pueden mostrar saldos que no se llevan por
          lo que mueve la de arriba — en el medio hubo movimientos que no se ven. Sin este
          aviso, eso se lee como un error del sistema. */}
      {verSaldo && hayFiltro && (
        <div className="card" style={{ padding: '10px 14px', fontSize: 12.5, lineHeight: 1.5, borderLeft: '3px solid var(--warn-ink)' }}>
          El saldo es el de la <b>caja entera</b>, no el de las filas filtradas: entre dos
          renglones puede haber movimientos que el filtro esconde, y por eso el saldo
          salta. Para seguirlo de corrido, quitá los filtros por columna.
        </div>
      )}

      {/* Rango de fechas (compacto) + totales del resultado filtrado */}
      <div className="card" style={{ padding: '7px 12px' }}>
        <div className="tx-bar">
          <div className="tx-fechas">
            <label className="tx-campo">
              <span className="label" style={{ margin: 0, fontSize: 11, whiteSpace: 'nowrap' }}>Desde</span>
              <input className="input" type="date" value={d1} onChange={e => setD1(e.target.value)}
                aria-label="Desde" style={{ fontSize: 12, padding: '4px 8px' }} />
            </label>
            {/* Solo se ve cuando las etiquetas se ocultan, en el teléfono: sin ellas los
                dos campos sueltos no se leen como un rango. */}
            <span aria-hidden className="tx-flecha">→</span>
            <label className="tx-campo">
              <span className="label" style={{ margin: 0, fontSize: 11, whiteSpace: 'nowrap' }}>Hasta</span>
              <input className="input" type="date" value={d2} onChange={e => setD2(e.target.value)}
                aria-label="Hasta" style={{ fontSize: 12, padding: '4px 8px' }} />
            </label>
            {/* Los dos botones van juntos en un envoltorio para que la fila sea siempre de
                CUATRO columnas —campo, flecha, campo, acciones— aparezca o no el de
                limpiar. Con cinco columnas y una vacía quedaba un hueco a la derecha. */}
            <span className="tx-acciones">
            {/* Un solo botón: en la computadora dice "Buscar" y en el teléfono muestra una
                lupa. Duplicarlo y ocultar uno por CSS dejaría dos controles de buscar para
                el lector de pantalla. */}
            <button className="btn-primary btn-buscar" onClick={buscar} aria-label="Buscar"
              style={{ fontSize: 12, padding: '5px 14px' }}>
              <span className="txt">Buscar</span>
              <svg className="lupa" width="16" height="16" viewBox="0 0 24 24" fill="none"
                stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden>
                <circle cx="11" cy="11" r="7" /><path d="M20 20l-4.2-4.2" />
              </svg>
            </button>
            {/* Icono y no texto: "Limpiar fechas" ocupaba en el teléfono el ancho de un
                campo de fecha entero, y aparece justo cuando los campos están llenos y
                más se necesita leerlos. */}
            {(d1 || d2) && (
              <button className="btn-icono" onClick={limpiarFechas}
                aria-label="Quitar el rango de fechas"
                title="Quitar el rango de fechas y ver todo el historial">✕</button>
            )}
            {/* EL SALDO DE CAJA (17/12/2026). No es un filtro y por eso no va en la fila
                de filtros: cambia el ORDEN de la grilla y agrega dos columnas. */}
            <button
              className={`chip ${verSaldo ? 'on' : ''}`}
              onClick={alternarSaldo}
              aria-pressed={verSaldo}
              style={{ fontSize: 12, whiteSpace: 'nowrap' }}
              title={verSaldo
                ? 'Volver al orden de siempre y ocultar las columnas de saldo'
                : 'Ver cuánto quedó en la caja después de cada movimiento. Ordena por fecha.'}>
              {verSaldo ? '✓ Saldo' : 'Ver saldo'}
            </button>
            </span>
          </div>

          {/* Totales de TODO lo que coincide con el filtro, no solo de esta página.
              SOLO CUANDO HAY FILTRO (18/11/2026): sin filtrar repetían lo que ya dicen las
              tarjetas de Situación de caja, y costaban recorrer la tabla entera para eso. */}
          {hayFiltro && (
          <div
            title={`Totales de los ${total.toLocaleString('es-AR')} movimientos que coinciden con el filtro, no solo de esta página.`}
            className="tx-totales">
            {/* La palabra "Total" va aparte porque en el teléfono se oculta: repetida
                son los píxeles que faltan para que entren en un renglón. El rótulo de la
                tarjeta ya dice que son totales. */}
            {([
              ['imp. $', ars(Math.round(totales.pesos)), totales.pesos >= 0 ? 'var(--pos-ink)' : 'var(--neg-ink)'],
              ['imp. U$S', usdTot(Math.round(totales.dolares)), totales.dolares >= 0 ? 'var(--pos-ink)' : 'var(--neg-ink)'],
            ] as [string, string, string][]).map(([lbl, val, col]) => (
              <div key={lbl} style={{ textAlign: 'right' }}>
                <div style={{ fontSize: 9.5, textTransform: 'uppercase', letterSpacing: '.05em', color: 'var(--muted)', fontWeight: 650, whiteSpace: 'nowrap' }}>
                  <span className="tx-tot-pre">Total </span>{lbl}
                </div>
                <div className="num" style={{ fontSize: 14, fontWeight: 700, color: col }}>{val}</div>
              </div>
            ))}
          </div>
          )}
        </div>
      </div>

      {/* Loader del borrado: la limpieza espejada en la planilla tarda unos segundos */}
      {borrando && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(255,255,255,.65)', backdropFilter: 'blur(2px)', zIndex: 90, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <div className="card" style={{ padding: '22px 30px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
            <svg className="animate-spin" style={{ width: 30, height: 30, color: 'var(--brand)' }} viewBox="0 0 24 24" fill="none">
              <circle style={{ opacity: 0.2 }} cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
              <path style={{ opacity: 0.8 }} fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
            </svg>
            <p style={{ fontSize: 13, color: 'var(--ink-2)', margin: 0 }}>Eliminando…{PLANILLA_ACTIVA ? ' también se limpia en el origen externo' : ''}</p>
          </div>
        </div>
      )}

      {errorBorrar && (
        <div className="banner" style={{ background: 'var(--neg-bg)', border: '1px solid rgba(220,38,38,.3)', color: 'var(--neg-ink)' }}>
          No se pudo eliminar: {errorBorrar}
        </div>
      )}
      {avisoPlanilla && (
        <div className="banner-warn">⚠️ {avisoPlanilla}</div>
      )}

      {/* Tabla con filtros por columna */}
      <div className="card">
        {/* Aviso de que el servidor está buscando. Flota sobre la tabla en vez de
            empujarla: insertando un renglón, la tabla salta cada vez que se filtra. */}
        <div style={{ position: 'relative' }}>
          {buscando && (
            <div style={{
              position: 'absolute', top: 8, left: '50%', transform: 'translateX(-50%)',
              zIndex: 5, background: 'var(--ink-2)', color: '#fff',
              padding: '5px 14px', borderRadius: 999, fontSize: 12, fontWeight: 600,
              boxShadow: '0 2px 10px rgba(0,0,0,.18)', pointerEvents: 'none',
            }}>
              Buscando…
            </div>
          )}
        <div className="tbl-wrap tbl-scroll" style={{
          // Atenuada mientras llega el resultado: lo que se ve abajo todavía es el
          // resultado anterior, y conviene que se note que no es el definitivo.
          opacity: buscando ? 0.45 : 1,
          transition: 'opacity .15s ease',
        }}>
          <table className="cc-tbl densa">
            <thead>
              <tr>
                <th>Fecha</th>
                <th title="C = operación común · T = transferencia">Op</th>
                <th style={{ textAlign: 'left' }}>Tipo</th>
                <th style={{ textAlign: 'left' }}>Cliente</th>
                <th style={{ textAlign: 'left' }}>Operación</th>
                <th>Cot.</th>
                <th>Monto</th>
                {/* Las monedas de la operación, enseguida del monto: el monto solo no dice
                    de qué es. `Externa` queda vacía en las operaciones que no cambian una
                    moneda por otra (INGRESAN, EGRESAN, GASTOS). */}
                <th style={{ textAlign: 'left' }}>Moneda</th>
                <th style={{ textAlign: 'left' }} title="Moneda que se entrega a cambio. Vacía en las operaciones que no cambian una moneda por otra.">Mon. externa</th>
                {/* Notas va en el mismo lugar que en la planilla: después de los datos de
                    carga y antes de las columnas calculadas. Ancho acotado y con recorte
                    para no empujar la tabla a scroll horizontal. */}
                <th style={{ textAlign: 'left' }}>Notas</th>
                {cols.map(c => <th key={c.key as string}>Imp. {c.sym}</th>)}
                {/* EL SALDO DE CAJA DESPUÉS DE CADA MOVIMIENTO (17/12/2026).
                    Va al final de los importes y antes de "Registró": se lee de corrido
                    con lo que mueve la fila, que es la comparación que importa. */}
                {verSaldo && <th title="Cuánto pasó por la caja de pesos hasta este movimiento, contando toda la historia anterior. Solo la caja: la cuenta corriente va aparte, como en las tarjetas de arriba. No depende de los filtros.">Saldo $</th>}
                {verSaldo && <th title="Cuánto pasó por la caja de dólares hasta este movimiento, contando toda la historia anterior. Solo la caja: la cuenta corriente va aparte, como en las tarjetas de arriba. No depende de los filtros.">Saldo US$</th>}
                <th style={{ textAlign: 'left' }} title="Quién cargó la transacción. Las operaciones anteriores a la puesta en marcha del sistema figuran como carga inicial.">Registró</th>
                {puedeEditar && <th></th>}
              </tr>
              <tr className="tx-filtros">
                <th></th>
                {/* Celda vacía de la columna Op: la fila de filtros tiene que tener tantas
                    celdas como la de títulos o se corren todas las columnas. */}
                <th></th>
                <th style={{ textAlign: 'left' }}>
                  <select className="srch" value={fTipo} onChange={e => { setFTipo(e.target.value); aplicarFiltro({ tipo: e.target.value }) }}
                    style={{ width: 100, minWidth: 0 }}>
                    <option value="">todo</option>
                    <option value="CAJA">CAJA</option>
                    <option value="CTA CTE">CTA CTE</option>
                  </select>
                </th>
                <th style={{ textAlign: 'left' }}>
                  <FiltroClientes
                    clientes={clientes}
                    seleccionados={cliSel}
                    onChange={sel => { setCliSel(sel); aplicarFiltro({ cli: sel.join('|') }) }}
                  />
                </th>
                <th style={{ textAlign: 'left' }}>
                  <select className="srch" value={fOp} onChange={e => { setFOp(e.target.value); aplicarFiltro({ op: e.target.value }) }} style={{ width: '100%', minWidth: 0 }}>
                    <option value="">todas</option>
                    {OPERACIONES.map(o => <option key={o} value={o}>{o}</option>)}
                  </select>
                </th>
                <th></th>
                <th><input className="srch" placeholder="monto · &gt; &lt;" title="Un número busca ese monto exacto. Con > o < filtra por rango (ej. >1000000)" value={fMin} onChange={e => setFMin(e.target.value)} style={{ width: 110, minWidth: 0 }} /></th>
                <th style={{ textAlign: 'left' }}>
                  <select className="srch" value={fPropio}
                    onChange={e => { setFPropio(e.target.value); aplicarFiltro({ propio: e.target.value }) }}
                    style={{ width: 96, minWidth: 0 }}>
                    <option value="">todas</option>
                    {MONEDAS.map(m => <option key={m} value={m}>{m}</option>)}
                  </select>
                </th>
                <th style={{ textAlign: 'left' }}>
                  <select className="srch" value={fExterno}
                    onChange={e => { setFExterno(e.target.value); aplicarFiltro({ externo: e.target.value }) }}
                    style={{ width: 96, minWidth: 0 }}>
                    <option value="">todas</option>
                    {MONEDAS.map(m => <option key={m} value={m}>{m}</option>)}
                    {/* Las operaciones que no cambian de moneda son muchas y de otro modo
                        no habría forma de pedirlas. */}
                    <option value={SIN_EXTERNA}>sin externa</option>
                  </select>
                </th>
                <th style={{ textAlign: 'left' }}>
                  <input className="srch" placeholder="filtrar…" value={fNotas}
                    onChange={e => setFNotas(e.target.value)} style={{ width: 120, minWidth: 0 }} />
                </th>
                {cols.map(c => <th key={c.key as string}></th>)}
                {verSaldo && <th></th>}
                {verSaldo && <th></th>}
                <th style={{ textAlign: 'left' }}>
                  <input className="srch" placeholder="usuario" value={fAutor}
                    onChange={e => setFAutor(e.target.value)} style={{ width: 110, minWidth: 0 }} />
                </th>
                {puedeEditar && <th></th>}
              </tr>
            </thead>
            <tbody>
              {filtrados.map((m, i) => (
                <Fragment key={m.id}>
                {/* La marca de caja cerrada. Lo que queda POR DEBAJO de esta línea ya
                    estaba arqueado: es el punto desde el cual conviene revisar para
                    atrás cuando algo no cuadra (pedido del 18/12/2026). */}
                {(marcas.get(i) ?? []).map(a => (
                  <tr key={`arq-${a.id}`} className="tx-arqueo">
                    <td colSpan={ncols}>
                      <span className="tx-arqueo-lbl">
                        🔒 Caja cerrada — {fmtFecha(a.fecha)} {horaArgentina(a.momento)} hs
                        {' · '}<span className={`tag ${TAG_ARQUEO[a.estado] ?? 'tag-gray'}`}>
                          {describirArqueo(a.estado as EstadoArqueo)}
                        </span>
                        {' · '}{a.usuario_nombre}
                        <span className="tx-arqueo-nota">todo lo de abajo ya estaba arqueado</span>
                      </span>
                    </td>
                  </tr>
                ))}
                <tr>
                  <td style={{ color: 'var(--muted)' }}>{fmtFecha(m.fecha)}</td>
                  {/* Op: C = operación común, T = transferencia. La T va marcada y la C en
                      gris claro — las transferencias se cuentan con otra regla en Ganancias
                      (la ganancia se computa al realizarse el par) y conviene distinguirlas
                      de un vistazo; las C son la enorme mayoría y no necesitan destacarse. */}
                  <td>
                    {m.op === 'T'
                      ? <span className="tag tag-orange" style={{ fontWeight: 700 }} title="Transferencia">T</span>
                      : <span style={{ color: 'var(--muted)' }} title="Operación común">{m.op || '—'}</span>}
                  </td>
                  <td style={{ textAlign: 'left' }}>
                    <span className={`tag ${m.tipo === 'CTA CTE' ? 'tag-blue' : 'tag-gray'}`}
                      style={{ whiteSpace: 'nowrap' }}>{m.tipo}</span>
                  </td>
                  <td style={{ textAlign: 'left' }}>
                    {/* El nombre lleva a la cuenta corriente del cliente, ya filtrada.
                        SOLO en las filas de CTA CTE: en las de CAJA el cliente es texto
                        libre —son clientes eventuales, regla del 5/7/2026— y no existe
                        como cuenta, así que el enlace abriría una pantalla vacía. */}
                    {m.tipo === 'CTA CTE' && m.cliente ? (
                      <Link href={`/dashboard/cuenta-corriente?cuenta=${encodeURIComponent(m.cliente)}`}
                        className="drill" title={`Ver la cuenta corriente de ${m.cliente}`}>
                        {m.cliente}
                      </Link>
                    ) : (m.cliente ?? '—')}
                    {m.debe && <span className="tag tag-gray" style={{ marginLeft: 6, fontWeight: 600 }}>🚚 {m.debe}</span>}
                  </td>
                  <td style={{ textAlign: 'left' }}><span className={`tag ${badge(m.operacion)}`}>{m.operacion}</span></td>
                  <td className="num" style={{ color: 'var(--muted)', fontWeight: 400 }}>{m.cot ? nfCot.format(Number(m.cot)) : <span className="zero">—</span>}</td>
                  <td className="num">{nf.format(montoPrincipal(m))}</td>
                  <td style={{ textAlign: 'left', fontSize: 12 }}>{m.propio || <span className="zero">—</span>}</td>
                  <td style={{ textAlign: 'left', fontSize: 12 }}>{m.externo || <span className="zero">—</span>}</td>
                  <td style={{ textAlign: 'left', fontSize: 12, color: 'var(--muted)' }}>
                    {/* Recortada: los movimientos del circuito de cheques llevan el id
                        del cheque al final de la nota para poder encontrarlos después, y
                        ese dato es ruido acá. Se guarda entero, se muestra sin la cola. */}
                    {referenciaVisible(m.notas)
                      ? <div title={referenciaVisible(m.notas) ?? ''} style={{ maxWidth: 180, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{referenciaVisible(m.notas)}</div>
                      : <span className="zero">—</span>}
                  </td>
                  {cols.map(c => {
                    const v = num(m[c.key])
                    return <td key={c.key as string}>{v ? <span className={`imp ${v > 0 ? 'p' : 'n'}`}>{money(v)}</span> : <span className="zero">—</span>}</td>
                  })}
                  {verSaldo && (() => {
                    const sal = saldos[String(m.id)]
                    // Sin dato es un guion y no un cero: cero es un saldo posible, y
                    // mostrarlo cuando en realidad no se pudo calcular sería inventar.
                    return (
                      <>
                        <td className="num" style={{ whiteSpace: 'nowrap', fontWeight: 650 }}>
                          {sal ? money(sal.pesos) : <span className="zero">—</span>}
                        </td>
                        <td className="num" style={{ whiteSpace: 'nowrap', fontWeight: 650 }}>
                          {sal ? money(sal.dolares) : <span className="zero">—</span>}
                        </td>
                      </>
                    )
                  })()}
                  <td style={{ textAlign: 'left', whiteSpace: 'nowrap', fontSize: 12 }}>
                    {esCargaInicial(m.creado_por) ? (
                      <span style={{ color: 'var(--muted)', fontStyle: 'italic' }} title="Operación anterior a la puesta en marcha del sistema: no la cargó ningún usuario.">carga inicial</span>
                    ) : (
                      <span title={`Cargó ${m.creado_por}${m.creado_at ? ` el ${fmtSello(m.creado_at)}` : ''}`}>{m.creado_por}</span>
                    )}
                    {m.editado_por && (
                      <span style={{ marginLeft: 5, cursor: 'help' }}
                        title={`Editado por ${m.editado_por}${m.editado_at ? ` el ${fmtSello(m.editado_at)}` : ''}`}>✏️</span>
                    )}
                  </td>
                  {puedeEditar && (
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <Link href={`/dashboard/transacciones/${m.id}/editar`} style={{ fontSize: 12, fontWeight: 600, color: 'var(--brand-ink)' }}>✏️ Editar</Link>
                      <button onClick={() => borrar(m)} disabled={borrando === m.id}
                        title="Eliminar movimiento"
                        style={{ marginLeft: 10, background: 'none', border: 'none', cursor: 'pointer', fontSize: 12, fontWeight: 600, color: 'var(--neg-ink)', opacity: borrando === m.id ? 0.5 : 1 }}>
                        🗑️ {borrando === m.id ? '…' : 'Borrar'}
                      </button>
                    </td>
                  )}
                </tr>
                </Fragment>
              ))}
              {filtrados.length === 0 && (
                <tr><td colSpan={ncols} style={{ textAlign: 'center', padding: 20, color: 'var(--muted)' }}>Sin movimientos que coincidan con el filtro.</td></tr>
              )}
            </tbody>
          </table>
        </div>
        </div>
        <div style={{ padding: '11px 16px', color: 'var(--muted)', fontSize: 12.5, display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <span>
            {filtrados.length.toLocaleString('es-AR')} en esta página
            {' · '}{total.toLocaleString('es-AR')}
            {hayFiltro ? ' que coinciden con el filtro' : ' movimientos en total'}
          </span>
          <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}>
            <button className="chip" disabled={pagina <= 1} onClick={() => navegar(pagina - 1)}
              style={{ opacity: pagina <= 1 ? 0.4 : 1, cursor: pagina <= 1 ? 'default' : 'pointer' }}>◄ Anterior</button>
            <span>página {pagina} de {totalPaginas}</span>
            <button className="chip" disabled={pagina >= totalPaginas} onClick={() => navegar(pagina + 1)}
              style={{ opacity: pagina >= totalPaginas ? 0.4 : 1, cursor: pagina >= totalPaginas ? 'default' : 'pointer' }}>Siguiente ►</button>
          </span>
        </div>
      </div>
    </div>
  )
}
