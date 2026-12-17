'use client'
import { useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  ESTADO_LABEL, puedeIr, textoVencimiento, vencidoSinDepositar,
  pesos, porcentaje, fechaCorta,
  type Cheque, type Concentracion, type Resumen,
} from '@/lib/cheques'
import { tasaTexto, type TasaCartera } from '@/lib/cheques-tasa'

// Cartera de cheques. El cálculo vive en `src/lib/cheques.ts` para poder validarlo sin
// navegador; acá solo se dibuja y se maneja la selección.

const SOLAPAS: [string, string][] = [
  ['cartera', 'En cartera'],
  ['depositados', 'Depositados'],
  ['rechazados', 'Rechazados'],
  ['todos', 'Todos'],
]

/** El color del estado nunca va solo: siempre con su etiqueta. */
function Estado({ c, hoy }: { c: Cheque; hoy: string }) {
  if (vencidoSinDepositar(c, hoy)) return <span className="tag tag-red">Vencido</span>
  if (c.estado === 'rechazado') return <span className="tag tag-red">Rechazado</span>
  if (c.estado === 'incobrable') return <span className="tag tag-red">Incobrable</span>
  if (c.estado === 'depositado') return <span className="tag tag-blue">Depositado</span>
  if (c.estado === 'acreditado') return <span className="tag tag-green">Acreditado</span>
  return <span className="tag tag-gray">{ESTADO_LABEL[c.estado]}</span>
}

function Tarjeta({ rotulo, importe, cuenta, alerta }: {
  rotulo: string; importe: number; cuenta: number; alerta?: boolean
}) {
  const color = alerta ? '#dc2626' : '#8a94a6'
  return (
    <div className="saldo-card" style={{ borderLeft: `3px solid ${color}` }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span className="dot" style={{ background: color }} />
        <span className="cur">{rotulo}</span>
      </div>
      <div className="val num" style={alerta ? { color: '#b91c1c' } : undefined}>{pesos(importe)}</div>
      <div className="nota">{cuenta === 1 ? '1 cheque' : `${cuenta.toLocaleString('es-AR')} cheques`}</div>
    </div>
  )
}

/**
 * A qué tasa está colocada la cartera.
 *
 * Va aparte de las cinco tarjetas de importes porque no es un importe: es la respuesta a
 * la pregunta con la que una oficina que descuenta documentos decide todo el día. Las dos
 * tasas se muestran juntas —la directa es la que se habla con el cliente, la TNA la que se
 * compara contra otra colocación— y el cálculo está en `cheques-tasa.ts`.
 */
function BandaTasa({ t }: { t: TasaCartera }) {
  return (
    <div className="card" style={{ padding: '13px 16px', display: 'grid', gap: 12,
      gridTemplateColumns: 'repeat(auto-fit, minmax(132px, 1fr))', alignItems: 'end' }}>
      <div style={{ minWidth: 0 }}>
        <div style={{
          fontSize: 10.5, fontWeight: 700, letterSpacing: '.05em',
          textTransform: 'uppercase', color: 'var(--muted)',
        }}>Colocada al</div>
        <div className="num" style={{ fontSize: 22, fontWeight: 700, marginTop: 1 }}>
          {tasaTexto(t.mensual)}
        </div>
        <div style={{ fontSize: 10.5, color: 'var(--muted)' }}>mensual, sobre el nominal</div>
      </div>
      <div style={{ minWidth: 0 }}>
        <div style={{
          fontSize: 10.5, fontWeight: 700, letterSpacing: '.05em',
          textTransform: 'uppercase', color: 'var(--muted)',
        }}>TNA</div>
        <div className="num" style={{ fontSize: 17, fontWeight: 600, marginTop: 2 }}>
          {tasaTexto(t.tna)}
        </div>
        <div style={{ fontSize: 10.5, color: 'var(--muted)' }}>sobre la plata puesta</div>
      </div>
      <div style={{ minWidth: 0 }}>
        <div style={{
          fontSize: 10.5, fontWeight: 700, letterSpacing: '.05em',
          textTransform: 'uppercase', color: 'var(--muted)',
        }}>Plazo promedio</div>
        <div className="num" style={{ fontSize: 17, fontWeight: 600, marginTop: 2 }}>
          {Math.round(t.dias).toLocaleString('es-AR')} días
        </div>
        <div style={{ fontSize: 10.5, color: 'var(--muted)' }}>ponderado por importe</div>
      </div>
      <div style={{ minWidth: 0 }}>
        <div style={{
          fontSize: 10.5, fontWeight: 700, letterSpacing: '.05em',
          textTransform: 'uppercase', color: 'var(--muted)',
        }}>Se pagó</div>
        <div className="num" style={{ fontSize: 17, fontWeight: 600, marginTop: 2 }}>
          {pesos(t.pagado)}
        </div>
        <div style={{ fontSize: 10.5, color: 'var(--muted)' }}>
          por {pesos(t.nominal)} de nominal
        </div>
      </div>
      {t.sinCosto > 0 && (
        <div style={{ gridColumn: '1 / -1', fontSize: 11.5, color: 'var(--muted)' }}>
          {t.sinCosto === 1
            ? 'Un cheque quedó afuera del cálculo: no se encontró la operación que lo trajo.'
            : `${t.sinCosto.toLocaleString('es-AR')} cheques quedaron afuera del cálculo: no se encontró la operación que los trajo.`}
        </div>
      )}
    </div>
  )
}

export default function CarteraView({
  cheques, tope, resumen, concentracion, tasa, hoy, filtro, sinTabla, error,
}: {
  /** TODOS los cheques de la solapa, sin cortar: los filtros buscan sobre estos. */
  cheques: Cheque[]
  /** Cuántas filas se dibujan DESPUÉS de filtrar. */
  tope: number
  resumen: Resumen | null
  concentracion: Concentracion[]
  /** A qué tasa está colocada la cartera activa. `null` si no hay de dónde sacarla. */
  tasa: TasaCartera | null
  hoy: string
  filtro: string
  sinTabla?: boolean
  error?: string
}) {
  const router = useRouter()
  const [elegidos, setElegidos] = useState<Set<string>>(new Set())
  const [enviando, setEnviando] = useState(false)
  const [aviso, setAviso] = useState<string | null>(null)

  // ── FILTROS ───────────────────────────────────────────────────────────────
  // Mismo patrón que Transacciones: una fila de campos debajo del encabezado, uno por
  // columna. Filtran en el navegador porque la pantalla ya tiene toda la cartera en la
  // mano —las cifras de arriba se calculan sobre ella— así que ir al servidor por cada
  // tecla sería pedir de nuevo lo que ya está acá.
  const [fNumero, setFNumero] = useState('')
  const [fLibrador, setFLibrador] = useState('')
  const [fBanco, setFBanco] = useState('')
  const [fImporte, setFImporte] = useState('')
  const [fEstado, setFEstado] = useState('')
  const [desde, setDesde] = useState('')
  const [hasta, setHasta] = useState('')

  const hayFiltro = !!(fNumero || fLibrador || fBanco || fImporte || fEstado || desde || hasta)
  const limpiarFiltros = () => {
    setFNumero(''); setFLibrador(''); setFBanco(''); setFImporte('')
    setFEstado(''); setDesde(''); setHasta('')
  }

  // Las opciones de los desplegables salen de lo que HAY en la solapa, no de una lista
  // fija: un banco con el que no se trabaja no tiene por qué figurar, y un estado que esta
  // solapa nunca muestra tampoco.
  const bancos = useMemo(() => Array.from(new Set(
    cheques.map(c => (c.banco ?? '').trim()).filter(Boolean))).sort((a, b) => a.localeCompare(b, 'es')),
    [cheques])
  const estadosPresentes = useMemo(() => Array.from(new Set(cheques.map(c => c.estado))),
    [cheques])

  const filtrados = useMemo(() => {
    const num = fNumero.trim().toLowerCase()
    const lib = fLibrador.trim().toLowerCase()
    // Misma gramática que el filtro de monto de Transacciones: un número busca el importe
    // exacto y `>` o `<` filtran por rango. Acá no hace falta el valor absoluto porque el
    // importe de un cheque nunca es negativo.
    const bruto = fImporte.trim()
    const op = bruto.match(/^(>=|<=|>|<|=)/)?.[1] ?? '='
    const crudo = bruto.replace(/^(>=|<=|>|<|=)\s*/, '').replace(/\./g, '').replace(',', '.')
    const val = Number(crudo)
    const comparaImporte = bruto !== '' && crudo !== '' && isFinite(val)

    return cheques.filter(c => {
      // Parcial y sin distinguir mayúsculas: tipear "100" tiene que traer del 1001 al 1007.
      if (num && !String(c.numero ?? '').toLowerCase().includes(num)) return false
      if (lib && !(c.librador ?? '').toLowerCase().includes(lib)) return false
      if (fBanco && (c.banco ?? '').trim() !== fBanco) return false
      if (fEstado && c.estado !== fEstado) return false
      if (desde && c.fecha_pago < desde) return false
      if (hasta && c.fecha_pago > hasta) return false
      if (comparaImporte) {
        if (op === '>' && !(c.importe > val)) return false
        if (op === '>=' && !(c.importe >= val)) return false
        if (op === '<' && !(c.importe < val)) return false
        if (op === '<=' && !(c.importe <= val)) return false
        if (op === '=' && c.importe !== val) return false
      }
      return true
    })
  }, [cheques, fNumero, fLibrador, fBanco, fEstado, fImporte, desde, hasta])

  /** Lo que se dibuja: los más cercanos de lo filtrado. */
  const visibles = useMemo(() => filtrados.slice(0, tope), [filtrados, tope])

  // Depositable es lo que la MÁQUINA DE ESTADOS permite, no una lista aparte: si mañana
  // cambia la tabla de transiciones, las casillas cambian solas.
  // Se puede elegir lo que admita ALGUNA de las dos acciones de tanda. Antes solo las
  // depositables, y por eso un cheque ya depositado no se podía ni marcar: acreditar de a
  // uno desde la ficha era el único camino, con veinte cheques que el banco pagó el mismo
  // día. (27/11/2026)
  //
  // Los ya acreditados quedan afuera aunque la máquina los deje volver: eso es DESHACER
  // un cobro, no una acción de tanda, y se hace desde la ficha. Acá el botón diría
  // "Depositar" y estaría borrando plata.
  //
  // Se mira sobre lo VISIBLE, no sobre la cartera entera: la casilla del encabezado marca
  // lo que se ve, y un filtro que esconde un cheque lo saca también de la selección. Si no,
  // el botón diría "Depositar 40" con siete filas en pantalla.
  const depositables = useMemo(
    () => visibles.filter(c => c.estado !== 'acreditado'
      && (puedeIr(c.estado, 'depositado') || puedeIr(c.estado, 'acreditado'))),
    [visibles])

  const seleccionados = visibles.filter(c => elegidos.has(c.id))
  const sumaElegida = seleccionados.reduce((a, c) => a + c.importe, 0)
  const todosMarcados = depositables.length > 0 && depositables.every(c => elegidos.has(c.id))

  // Cada acción se ofrece solo si TODOS los elegidos la admiten. Con una selección mixta
  // —algunos en cartera y otros depositados— ninguna de las dos está bien para todos, y
  // aplicar media tanda es peor que no aplicar ninguna.
  const puedenDepositarse = seleccionados.length > 0
    && seleccionados.every(c => puedeIr(c.estado, 'depositado'))
  const puedenAcreditarse = seleccionados.length > 0
    && seleccionados.every(c => puedeIr(c.estado, 'acreditado'))

  /** Fecha en que el banco pagó. No es necesariamente hoy. */
  const [fechaMov, setFechaMov] = useState(hoy)
  /** La acreditación mueve plata, así que se confirma. */
  const [confirmando, setConfirmando] = useState(false)

  function alternar(id: string) {
    setElegidos(prev => {
      const s = new Set(prev)
      if (s.has(id)) s.delete(id); else s.add(id)
      return s
    })
  }
  const marcarTodos = () =>
    setElegidos(todosMarcados ? new Set() : new Set(depositables.map(c => c.id)))

  async function mover(estado: 'depositado' | 'acreditado') {
    if (!seleccionados.length || enviando) return
    setEnviando(true); setAviso(null); setConfirmando(false)
    try {
      const r = await fetch('/api/cheques/estado', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: seleccionados.map(c => c.id), estado, fecha: fechaMov }),
      })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) {
        setAviso(j.error || `No se pudo registrar ${estado === 'depositado' ? 'el depósito' : 'la acreditación'}`)
        return
      }
      if (Array.isArray(j.avisos) && j.avisos.length) setAviso(j.avisos.join(' '))
      setElegidos(new Set())
      router.refresh()
    } catch {
      setAviso('No se pudo conectar. Probá de nuevo.')
    } finally {
      setEnviando(false)
    }
  }

  if (sinTabla) {
    return (
      <div className="p-4 md:p-6 space-y-4 max-w-3xl">
        <div className="card p-8 text-center space-y-3">
          <p className="font-semibold text-gray-900">La cartera de cheques todavía no está instalada</p>
          <p className="text-sm text-gray-500 max-w-md mx-auto">
            Falta correr <code>migrations/2026-11-22_cheques.sql</code> en esta base.
            Hasta entonces la pantalla no tiene de dónde leer.
          </p>
          {error && <p className="text-xs text-gray-400">{error}</p>}
        </div>
      </div>
    )
  }

  return (
    <div className="p-4 md:p-6 space-y-4">
      {/* Las cifras son SIEMPRE de la cartera entera: cambiar de solapa no puede cambiar
          cuánto hay en cartera. Por eso el total va acá arriba y no al pie de la tabla,
          donde se leía como el total de las filas visibles. */}
      {resumen && (
        // Son CINCO tarjetas: `.saldos-cheques` las pone en una sola fila hasta los
        // 820px y recién ahí las apila. Ver el comentario en globals.css.
        <div className="saldos saldos-cheques">
          <Tarjeta rotulo="Total en cartera" importe={resumen.enCartera.importe} cuenta={resumen.enCartera.cheques} />
          <Tarjeta rotulo="Vencen hoy" importe={resumen.vencenHoy.importe} cuenta={resumen.vencenHoy.cheques} />
          <Tarjeta rotulo="Esta semana" importe={resumen.vencenSemana.importe} cuenta={resumen.vencenSemana.cheques} />
          <Tarjeta rotulo="Vencidos sin depositar" importe={resumen.vencidosSinDepositar.importe}
            cuenta={resumen.vencidosSinDepositar.cheques} alerta={resumen.vencidosSinDepositar.cheques > 0} />
          <Tarjeta rotulo="Rechazados" importe={resumen.rechazados.importe}
            cuenta={resumen.rechazados.cheques} alerta={resumen.rechazados.cheques > 0} />
        </div>
      )}

      {tasa && <BandaTasa t={tasa} />}

      <div className="card">
        <div className="card-h" style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <div>
            <div className="card-t">Próximos vencimientos</div>
            <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 2 }}>
              {filtrados.length > visibles.length
                ? `Los ${visibles.length} más cercanos de ${filtrados.length.toLocaleString('es-AR')} · ordenados por fecha de pago`
                : 'Ordenados por fecha de pago'}
              {hayFiltro && ` · ${filtrados.length.toLocaleString('es-AR')} de ${cheques.length.toLocaleString('es-AR')} con los filtros puestos`}
            </div>
          </div>

          {/* ACREDITAR MUEVE PLATA, así que pide confirmación y fecha; depositar no, y
              por eso sigue siendo un solo clic. La confirmación dice el importe y a
              nombre de quién entra, que es lo que hay que leer antes de apretar. */}
          {confirmando ? (
            <div style={{
              marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap',
            }}>
              <span style={{ fontSize: 12.5, color: 'var(--ink-1)' }}>
                Entran <b>{pesos(sumaElegida)}</b> a la caja, a nombre del banco de cada cheque.
              </span>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5 }}>
                Fecha
                <input type="date" className="input" style={{ width: 150 }}
                  max={hoy} value={fechaMov} onChange={e => setFechaMov(e.target.value)} />
              </label>
              <button className="btn-primary" disabled={enviando} onClick={() => mover('acreditado')}>
                {enviando ? 'Registrando…' : 'Confirmar'}
              </button>
              <button className="chip" disabled={enviando} onClick={() => setConfirmando(false)}>
                Cancelar
              </button>
            </div>
          ) : (
            /* SOLO LO QUE SE PUEDE HACER AHORA (2/12/2026). Antes el botón "Depositar"
               estaba siempre, apagado cuando no correspondía, y en la solapa "Depositados"
               —donde nada se puede depositar— era el único botón destacado de la pantalla,
               apuntando a la acción equivocada. Ahora el azul es el que aplica a lo elegido
               y lo que no aplica no se dibuja. */
            <div style={{ marginLeft: 'auto', display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {/* Un cheque EN CARTERA admite las dos: lo normal es depositarlo, y cobrarlo
                  por ventanilla es la variante. Por eso una va llena y la otra delineada. */}
              {puedenDepositarse && (
                <button className="btn-primary" disabled={enviando} onClick={() => mover('depositado')}>
                  {enviando ? 'Registrando…' : `Depositar ${seleccionados.length} · ${pesos(sumaElegida)}`}
                </button>
              )}
              {puedenAcreditarse && (
                <button
                  className={puedenDepositarse ? 'chip chip-accion' : 'btn-primary'}
                  disabled={enviando} onClick={() => setConfirmando(true)}>
                  {puedenDepositarse
                    ? `Cobrar por ventanilla · ${pesos(sumaElegida)}`
                    : `Acreditar ${seleccionados.length} · ${pesos(sumaElegida)}`}
                </button>
              )}
              {/* Selección mixta: ninguna de las dos acciones vale para todos. Se dice
                  por qué, en vez de dejar un botón apagado sin explicación. */}
              {seleccionados.length > 0 && !puedenDepositarse && !puedenAcreditarse && (
                <span style={{ fontSize: 12, color: 'var(--muted)', alignSelf: 'center' }}>
                  Hay cheques en estados distintos: elegí de a un estado por vez.
                </span>
              )}
              {seleccionados.length === 0 && depositables.length > 0 && (
                <span style={{ fontSize: 12, color: 'var(--muted)', alignSelf: 'center' }}>
                  Elegí cheques para operar sobre ellos.
                </span>
              )}
            </div>
          )}
        </div>

        {/* EL RANGO DE FECHAS, EN SU PROPIA BARRA (3/12/2026). Estaba dentro del
            encabezado, al lado del título, y ahí los dos campos se apilaban contra él: el
            encabezado ya carga el título, el subtítulo y los botones de acción. Acá entra
            en un renglón y queda a la altura de la fila de filtros, que es con lo que se
            usa. El rango no va en la columna "Vence" porque son dos campos y en el ancho
            de una celda no se leen. */}
        <div style={{
          display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap',
          padding: '10px 16px', borderTop: '1px solid var(--ring)',
        }}>
          <span style={{
            fontSize: 11, fontWeight: 700, letterSpacing: '.05em',
            textTransform: 'uppercase', color: 'var(--muted)',
          }}>Vence entre</span>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5 }}>
            <input className="input" type="date" value={desde} onChange={e => setDesde(e.target.value)}
              aria-label="Vence desde" style={{ fontSize: 12, padding: '4px 8px', width: 150 }} />
          </label>
          <span style={{ fontSize: 12.5, color: 'var(--muted)' }}>y</span>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5 }}>
            <input className="input" type="date" value={hasta} onChange={e => setHasta(e.target.value)}
              aria-label="Vence hasta" style={{ fontSize: 12, padding: '4px 8px', width: 150 }} />
          </label>
          {hayFiltro && (
            <button className="chip" style={{ marginLeft: 'auto' }} onClick={limpiarFiltros}>
              Limpiar filtros
            </button>
          )}
        </div>

        {/* LAS SOLAPAS, PEGADAS A LA TABLA (17/12/2026).
            Estaban arriba de todo, separadas de lo que filtran por las cinco tarjetas.
            Y como las cifras NO cambian al tocarlas —son siempre de la cartera entera—,
            desde allá arriba parecía que el botón movía todo lo de abajo, cuando lo único
            que cambia es este listado. Acá al lado, eso se ve sin tener que explicarlo. */}
        <div style={{
          display: 'flex', gap: 8, flexWrap: 'wrap',
          padding: '10px 16px 12px', borderBottom: '1px solid var(--grid)', marginBottom: 12,
        }}>
          {SOLAPAS.map(([clave, rotulo]) => (
            <Link key={clave} href={`/dashboard/cheques?filtro=${clave}`}
              className="chip" aria-current={filtro === clave ? 'page' : undefined}
              style={filtro === clave
                ? { background: 'var(--ink-1, #0f172a)', color: '#fff', borderColor: 'transparent' }
                : undefined}>
              {rotulo}
            </Link>
          ))}
        </div>

        {aviso && <div className="banner banner-warn" style={{ margin: '0 16px 12px' }}>{aviso}</div>}

        {visibles.length === 0 ? (
          <div className="px-5 py-12 text-center text-gray-400 text-sm">
            {hayFiltro
              ? 'Ningún cheque coincide con los filtros'
              : 'No hay cheques en esta solapa'}
          </div>
        ) : (
          <div className="tbl-scroll">
            <table className="cc-tbl densa">
              <thead>
                <tr>
                  <th style={{ width: 34 }}>
                    <input type="checkbox" checked={todosMarcados} onChange={marcarTodos}
                      disabled={!depositables.length}
                      aria-label="Seleccionar todos los cheques que se pueden depositar" />
                  </th>
                  {/* EL NÚMERO VA SEGUNDO Y ES EL LINK (2/12/2026). Es lo que identifica
                      al cheque: el librador firma muchos y se repite en media tabla. */}
                  <th style={{ textAlign: 'left' }}>Número</th>
                  <th style={{ textAlign: 'left' }}>Vence</th>
                  <th style={{ textAlign: 'left' }}>Librador</th>
                  <th style={{ textAlign: 'left' }}>Banco</th>
                  <th>Importe</th>
                  <th style={{ textAlign: 'left' }}>Estado</th>
                </tr>
                <tr className="tx-filtros">
                  <th />
                  <th>
                    <input className="srch" placeholder="número…" value={fNumero}
                      aria-label="Filtrar por número de cheque"
                      title="Busca una parte del número: 100 trae del 1001 al 1007"
                      onChange={e => setFNumero(e.target.value)}
                      style={{ width: '100%', minWidth: 0 }} />
                  </th>
                  <th />
                  <th>
                    <input className="srch" placeholder="librador…" value={fLibrador}
                      aria-label="Filtrar por librador"
                      onChange={e => setFLibrador(e.target.value)}
                      style={{ width: '100%', minWidth: 0 }} />
                  </th>
                  <th>
                    <select className="srch" value={fBanco} aria-label="Filtrar por banco"
                      onChange={e => setFBanco(e.target.value)}
                      style={{ width: '100%', minWidth: 0 }}>
                      <option value="">Banco</option>
                      {bancos.map(b => <option key={b} value={b}>{b}</option>)}
                    </select>
                  </th>
                  <th>
                    <input className="srch" placeholder="importe · &gt; &lt;" value={fImporte}
                      aria-label="Filtrar por importe"
                      title="Un número busca ese importe exacto. Con > o < filtra por rango (ej. >50000)"
                      onChange={e => setFImporte(e.target.value)}
                      style={{ width: 110, minWidth: 0 }} />
                  </th>
                  <th>
                    <select className="srch" value={fEstado} aria-label="Filtrar por estado"
                      onChange={e => setFEstado(e.target.value)}
                      style={{ width: '100%', minWidth: 0 }}>
                      <option value="">Estado</option>
                      {estadosPresentes.map(e => (
                        <option key={e} value={e}>{ESTADO_LABEL[e]}</option>
                      ))}
                    </select>
                  </th>
                </tr>
              </thead>
              <tbody>
                {visibles.map(c => {
                  // Seleccionable es lo que admite ALGUNA acción de tanda, no solo el
                  // depósito: un cheque ya depositado se puede acreditar, y antes no se
                  // podía ni marcar.
                  const puede = depositables.some(d => d.id === c.id)
                  const marcado = elegidos.has(c.id)
                  return (
                    <tr key={c.id} style={marcado ? { background: '#f1f6fd' } : undefined}>
                      <td>
                        <input type="checkbox" checked={marcado} disabled={!puede}
                          onChange={() => alternar(c.id)}
                          aria-label={puede
                            ? `Seleccionar cheque ${c.numero}`
                            : `El cheque ${c.numero} no admite acciones en tanda: está ${ESTADO_LABEL[c.estado].toLowerCase()}`} />
                      </td>
                      <td className="num" style={{ textAlign: 'left', whiteSpace: 'nowrap' }}>
                        <Link href={`/dashboard/cheques/${c.id}`} style={{ fontWeight: 600 }}>
                          {c.numero}
                        </Link>{' '}
                        <span style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '.04em', color: 'var(--muted)' }}>{c.tipo}</span>
                      </td>
                      <td style={{ textAlign: 'left', whiteSpace: 'nowrap', fontWeight: 400 }}>
                        <span className="num">{fechaCorta(c.fecha_pago)}</span>{' '}
                        <span style={{ color: 'var(--muted)', fontSize: 11 }}>
                          {textoVencimiento(c.fecha_pago, hoy)}
                        </span>
                      </td>
                      <td style={{ textAlign: 'left' }}>{c.librador || '—'}</td>
                      <td style={{ textAlign: 'left', color: 'var(--muted)', fontWeight: 400 }}>{c.banco || '—'}</td>
                      <td className="num">{pesos(c.importe)}</td>
                      <td style={{ textAlign: 'left' }}><Estado c={c} hoy={hoy} /></td>
                    </tr>
                  )
                })}
              </tbody>
              {/* El pie suma LO SELECCIONADO: es el único total que tiene sentido al lado
                  de un botón que actúa sobre la selección. El de la cartera está arriba. */}
              <tfoot>
                <tr>
                  <td colSpan={5} style={{ textAlign: 'left', fontWeight: 700 }}>
                    {seleccionados.length
                      ? `${seleccionados.length} ${seleccionados.length === 1 ? 'cheque seleccionado' : 'cheques seleccionados'}`
                      : 'Ninguno seleccionado'}
                  </td>
                  <td className="num" style={{ fontWeight: 700 }}>{seleccionados.length ? pesos(sumaElegida) : '—'}</td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>

      {/* Concentración: diez cheques del mismo librador son UN riesgo, no diez. */}
      {concentracion.length > 0 && (
        <div className="card">
          <div className="card-h">
            <div className="card-t">Concentración por librador</div>
          </div>
          <div style={{ padding: '4px 16px 16px' }}>
            {concentracion.slice(0, 6).map(g => (
              <div key={(g.cuit ?? g.librador)} style={{
                display: 'grid', gridTemplateColumns: 'minmax(0, 300px) 1fr',
                alignItems: 'center', columnGap: 12, padding: '5px 0',
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                  <span style={{ fontSize: 12.5, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {g.librador}
                  </span>
                  {g.excede && <span className="tag tag-red" style={{ flex: 'none' }}>supera el 20 %</span>}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                  <div style={{
                    height: 18, borderRadius: '0 4px 4px 0', background: '#2a78d6',
                    width: `${Math.max(2, g.parte * 100)}%`, maxWidth: 260, flex: 'none',
                  }} />
                  <span className="num" style={{ fontSize: 12.5, fontWeight: 600, whiteSpace: 'nowrap' }}>{pesos(g.importe)}</span>
                  <span className="num" style={{ fontSize: 11.5, color: 'var(--muted)', whiteSpace: 'nowrap' }}>
                    {porcentaje(g.parte)} · {g.cheques} {g.cheques === 1 ? 'cheque' : 'cheques'}
                  </span>
                </div>
              </div>
            ))}
            {concentracion.length > 6 && (
              <div className="num" style={{ fontSize: 12, color: 'var(--muted)', marginTop: 8 }}>
                Los otros {concentracion.length - 6} libradores suman{' '}
                {pesos(concentracion.slice(6).reduce((a, g) => a + g.importe, 0))} en{' '}
                {concentracion.slice(6).reduce((a, g) => a + g.cheques, 0)} cheques.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
