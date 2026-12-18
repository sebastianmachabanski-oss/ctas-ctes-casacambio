'use client'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import PanelArqueo from '@/components/arqueo/PanelArqueo'
import {
  describirArqueo, horaArgentina, TAG_ARQUEO,
  type ArqueoEnGrilla, type EstadoArqueo,
} from '@/lib/arqueo'

type KPI = { cur: string; col: string; caja: number; calle: number | null; enCaja: number | null; cc: number | null }

const fmt = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 0 })
const money = (n: number) => n < 0 ? `(${fmt.format(-Math.round(n))})` : fmt.format(Math.round(n))

const hoyArg = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date())

// Filtros de período. Navegan por URL: el servidor re-consulta los totales de caja con
// ese rango. Los reportes que también respondían a este filtro (saldos por cliente y
// gráficos de dólares) se mudaron a Ganancias el 10/9/2026; el listado de transacciones
// que ocupó su lugar tiene su propio filtro de fechas y NO depende de estos chips.

/** "hoy", "ayer" o la fecha, que es como lo diría alguien del mostrador. */
function cuando(fecha: string, hoy: string): string {
  if (fecha === hoy) return 'hoy'
  const d = new Date(hoy + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - 1)
  if (fecha === d.toISOString().slice(0, 10)) return 'ayer'
  const [a, m, dd] = fecha.split('-')
  return `el ${dd}/${m}/${a.slice(2)}`
}

const PERIODOS: [string, string][] = [['dia', 'Día'], ['semana', 'Semana'], ['mes', 'Mes'], ['anio', 'Año'], ['', 'Todo']]

export default function TableroInicio({ kpis, periodo, rDesde, rHasta, ultimoArqueo = null }: {
  kpis: KPI[]; periodo: string; rDesde: string; rHasta: string
  /** El arqueo más reciente, o `null` si nunca se cerró la caja desde la app. */
  ultimoArqueo?: ArqueoEnGrilla | null
}) {
  const router = useRouter()
  const [arqueoAbierto, setArqueoAbierto] = useState(false)
  const esRango = !!(rDesde || rHasta)
  const [rangoOpen, setRangoOpen] = useState(esRango)
  const [r1, setR1] = useState(rDesde)
  const [r2, setR2] = useState(rHasta)

  const esTodo = !periodo && !esRango

  function elegirPeriodo(id: string) {
    setRangoOpen(false)
    router.replace('/dashboard/inicio' + (id ? `?p=${id}` : ''))
  }
  function aplicarRango(a: string, b: string) {
    setR1(a); setR2(b)
    if (a && b) router.replace(`/dashboard/inicio?desde=${a}&hasta=${b}`)
  }

  // Auto-ajuste del tamaño de letra de los KPIs de caja: si un número no entra en una
  // línea (ej. negativos de 9+ dígitos), baja la fuente hasta que quepa (mín. 14px).
  useEffect(() => {
    const fit = () => {
      document.querySelectorAll<HTMLElement>('.kpis-caja .val').forEach(el => {
        el.style.fontSize = ''
        let size = parseFloat(getComputedStyle(el).fontSize) || 20
        let guard = 0
        while (el.scrollWidth > el.clientWidth + 1 && size > 14 && guard++ < 12) {
          size -= 1
          el.style.fontSize = size + 'px'
        }
      })
    }
    fit()
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [kpis])

  return (
    <div className="px-4 md:px-6 pt-3 pb-1" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 8 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <div className="sec-lbl" style={{ margin: 0 }}>
          {esTodo ? 'Situación de caja — ahora' : 'Caja — movimiento del período'}{' '}
          {/* En el teléfono esta aclaración ocupa un renglón entero —a veces dos— y lo
              que se gana arriba es listado visible. Se oculta por CSS, no se borra: en la
              computadora sigue explicando qué está midiendo el número. */}
          <span className="sec-nota" style={{ textTransform: 'none', letterSpacing: 0, fontWeight: 400, color: 'var(--muted)' }}>
            {esTodo ? '· incluye todos los movimientos registrados' : '· los importes de esta sección responden al período elegido'}
          </span>
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          {PERIODOS.map(([id, lbl]) => (
            <button key={lbl} className={`chip ${!esRango && !rangoOpen && periodo === id ? 'on' : ''}`} onClick={() => elegirPeriodo(id)}>{lbl}</button>
          ))}
          <button className={`chip ${esRango || rangoOpen ? 'on' : ''}`} onClick={() => setRangoOpen(true)}>Rango…</button>
          {/* El arqueo. Va acá —pegado a los saldos y no en el menú— porque es lo que se
              hace mirando estos mismos números. El rótulo de abajo dice cuándo fue la
              última vez: sin eso, la pregunta "¿ya se hizo la caja hoy?" se contesta
              preguntando. */}
          <button className="chip" onClick={() => setArqueoAbierto(true)}
            title="Contar lo que hay en el cajón y dejarlo registrado">
            Realizar Arqueo de Caja
          </button>
          {rangoOpen && (
            <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
              <input className="srch" type="date" value={r1} onChange={e => aplicarRango(e.target.value, r2)} style={{ width: 140, minWidth: 0 }} />
              <span style={{ color: 'var(--muted)' }}>→</span>
              <input className="srch" type="date" value={r2} onChange={e => aplicarRango(r1, e.target.value)} style={{ width: 140, minWidth: 0 }} />
            </span>
          )}
        </div>
      </div>

      {/* Cuándo se cerró la caja por última vez y cómo cerró. */}
      {ultimoArqueo && (
        <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: -2 }}>
          Caja cerrada {cuando(ultimoArqueo.fecha, hoyArg())} {horaArgentina(ultimoArqueo.momento)} hs
          {' · '}<span className={`tag ${TAG_ARQUEO[ultimoArqueo.estado] ?? 'tag-gray'}`}>
            {describirArqueo(ultimoArqueo.estado as EstadoArqueo)}
          </span>
          {' · '}{ultimoArqueo.usuario_nombre}
        </div>
      )}

      <PanelArqueo abierto={arqueoAbierto} onCerrar={() => setArqueoAbierto(false)} />

      {/* KPIs por moneda. `densa` aprieta el interlineado para que el listado de
          transacciones arranque más arriba (10/9/2026). */}
      <div className="kpis-caja densa">
        {kpis.map(k => (
          <div className="kpi" key={k.cur}>
            <div className="top"><span className="dot" style={{ background: k.col }} /><span className="cur">{k.cur}</span></div>
            {/* El número grande es el SALDO EN CAJA: el arqueo físico, que es el dato con
                el que se hace la caja todos los días. Antes arriba iba el total de la
                moneda y el arqueo quedaba abajo en letra chica; se invirtieron el
                26/8/2026. Banco no tiene arqueo (no hay efectivo que contar), así que
                ahí sigue mandando su propio total. */}
            <div className="val num">{money(k.enCaja ?? k.caja)}</div>
            <div className="val-lbl">{k.enCaja !== null ? 'saldo en caja' : 'saldo'}</div>
            <div className="sub">
              {k.calle === null && k.cc === null ? (
                <div className="kr"><span>Cta bancaria</span><b>—</b></div>
              ) : (
                <>
                  {k.enCaja !== null && (
                    <div className="kr"><span>Total {k.cur.toLowerCase()}</span><b className={k.caja < 0 ? 'neg' : ''}>{money(k.caja)}</b></div>
                  )}
                  {k.calle !== null && <div className="kr"><span>Calle</span><b className={k.calle < 0 ? 'neg' : ''}>{money(k.calle)}</b></div>}
                  {k.cc !== null && <div className="kr"><span>Cta cte</span><b className={k.cc < 0 ? 'neg' : ''}>{money(k.cc)}</b></div>}
                </>
              )}
            </div>
          </div>
        ))}
      </div>

    </div>
  )
}
