'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { PARES, NOMBRE_PAR, SIMBOLO, type ParKey } from '@/lib/ganancias-composicion'
import {
  NOMBRE_RESID, esElPorDefecto, type CriterioCasa, type CriterioMoneda,
} from '@/lib/ganancias-criterio'
import type { Cierre } from '@/lib/cotizaciones/cierre'
import { textoDeCierre } from '@/lib/cotizaciones/cierre'

/**
 * El criterio con el que la casa valúa lo que compró y todavía no vendió.
 *
 * Es una pantalla aparte y no un control dentro de Ganancias a propósito: el drawer de
 * esa pantalla explora ("¿cuánto daría si…?") y esto decide. Mezclarlos haría que probar
 * un supuesto le cambiara el número a todo el mundo.
 */
export default function CriterioView({ inicial, cierres, nav }: {
  inicial: CriterioCasa
  /** Las cotizaciones de cierre de hoy, solo para mostrar qué valor se usaría. */
  cierres: Record<ParKey, Cierre | null>
  nav?: React.ReactNode
}) {
  const router = useRouter()
  const [criterio, setCriterio] = useState<CriterioCasa>(inicial)
  const [guardando, setGuardando] = useState(false)
  const [aviso, setAviso] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  // Los cheques no se configuran: la cartera va a valor nominal y esa decisión no es
  // negociable desde acá. Ver src/lib/ganancias-criterio.ts.
  const configurables = PARES.filter(p => p !== 'chq')

  const set = (par: ParKey, patch: Partial<CriterioMoneda>) =>
    setCriterio(c => ({ ...c, [par]: { ...c[par], ...patch } }))

  /**
   * El mismo criterio para todas las monedas.
   *
   * En la práctica es lo normal: el criterio contable de una casa es uno solo. La
   * separación por moneda existe por disponibilidad de datos —las libras no las publica
   * ninguna fuente, así que ahí "a cotización de cierre" no tiene con qué— y no porque
   * se espere que cada moneda lleve el suyo.
   *
   * Los cheques quedan afuera, como siempre: van a valor nominal por decisión, no por
   * configuración.
   */
  const aplicarATodas = (m: CriterioMoneda) =>
    setCriterio(c => {
      const out = { ...c }
      for (const par of configurables) out[par] = { ...m }
      return out
    })

  /** ¿Todas las monedas configurables tienen el mismo criterio? */
  const uniforme = configurables.every(par =>
    criterio[par].resid === criterio[configurables[0]].resid
    && Math.abs(criterio[par].margen - criterio[configurables[0]].margen) < 1e-9)

  const sinCambios = JSON.stringify(criterio) === JSON.stringify(inicial)

  async function guardar() {
    if (guardando) return
    setGuardando(true); setError(null); setAviso(null)
    try {
      const r = await fetch('/api/config/criterio-valuacion', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ criterio }),
      })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) { setError(j.error || 'No se pudo guardar el criterio'); return }
      setAviso(j.cambiadas?.length
        ? 'Guardado. Las tres pantallas de Ganancias ya lo usan.'
        : 'No había nada que cambiar.')
      router.refresh()
    } catch {
      setError('No se pudo conectar. Probá de nuevo.')
    } finally {
      setGuardando(false)
    }
  }

  return (
    <div className="p-4 md:p-6 space-y-4 max-w-4xl">
      {nav}

      <div className="card">
        <div className="card-h">
          <div className="card-t">Criterio de valuación del stock</div>
          <div style={{ fontSize: 12.5, color: 'var(--muted)', marginTop: 4, maxWidth: '70ch' }}>
            Cómo se valúa lo que se compró y todavía no se vendió. Lo usan las tres
            pantallas de Ganancias: el resultado, su composición y el tablero.
          </div>
        </div>

        {/* LA ADVERTENCIA VA ARRIBA, antes de los controles. Después de cambiarlo ya no
            sirve: el cliente llamaría preguntando por qué un mes cerrado muestra otro
            número, que es exactamente lo que esto evita. */}
        <div className="banner banner-warn" style={{ margin: '0 16px 14px' }}>
          <b>Cambiar esto mueve el resultado de todos los períodos hacia atrás.</b>{' '}
          Un mes que ya se dio por cerrado va a mostrar otro número. El cambio queda
          registrado en Auditoría con quién lo hizo.
        </div>

        {/* PRIMERO LO DE TODAS, DESPUÉS LAS EXCEPCIONES. Es el orden en que se decide:
            la casa tiene un criterio, y una moneda puede apartarse si hace falta. */}
        <div className="card param" style={{ margin: '0 16px 14px', padding: '14px 16px' }}>
          <p className="param-name">Para todas las monedas</p>
          <div className="radio-row">
            {(['costo', 'fijo', 'mtm'] as const).map(r => (
              <button key={r} type="button"
                className={uniforme && criterio[configurables[0]].resid === r ? 'chip on' : 'chip'}
                onClick={() => aplicarATodas({
                  resid: r,
                  margen: r === 'fijo' ? criterio[configurables[0]].margen : 0.05,
                })}>
                {NOMBRE_RESID[r]}{r === 'costo' ? ' · recomendado' : ''}
              </button>
            ))}
          </div>
          <div className="param-what" style={{ marginTop: 8 }}>
            <b>Al costo</b> es el criterio prudente: no reconoce ganancia que todavía no
            se realizó, es el que un contador defiende sin discusión, y el único que no
            depende de ninguna cotización. Los otros dos valúan lo que está en stock, y
            para eso hace falta un precio.
            {!uniforme && <><br />Ahora mismo hay monedas con criterios distintos.</>}
          </div>
        </div>

        <div style={{ padding: '0 16px 16px', display: 'grid', gap: 12 }}>
          {configurables.map(par => {
            const m = criterio[par]
            const cierre = cierres[par]
            return (
              <div key={par} className="card param" style={{ padding: '14px 16px' }}>
                <p className="param-name">{NOMBRE_PAR[par]}</p>
                <div className="radio-row">
                  <label>
                    <input type="radio" name={`cr-${par}`} checked={m.resid === 'fijo'}
                      onChange={() => set(par, { resid: 'fijo' })} />
                    {NOMBRE_RESID.fijo} de {SIMBOLO[par]}
                    <input className="inline-num num" type="number" step={0.005} min={0}
                      value={m.margen}
                      onChange={e => set(par, { margen: Number(e.target.value) || 0 })} />
                  </label>
                  <label>
                    <input type="radio" name={`cr-${par}`} checked={m.resid === 'costo'}
                      onChange={() => set(par, { resid: 'costo' })} />
                    {NOMBRE_RESID.costo}
                  </label>
                  <label>
                    <input type="radio" name={`cr-${par}`} checked={m.resid === 'mtm'}
                      onChange={() => set(par, { resid: 'mtm' })} />
                    {NOMBRE_RESID.mtm}
                  </label>
                </div>

                {/* Con "a cotización de cierre" el valor no se tipea: sale del mercado.
                    Se muestra cuál sería hoy para que la elección no sea a ciegas. */}
                {m.resid === 'mtm' && (
                  <div className="param-what" style={{ marginTop: 6 }}>
                    {cierre
                      ? <>Hoy valuaría a <b>{cierre.valor.toLocaleString('es-AR')}</b> — {textoDeCierre(cierre)}</>
                      : <>Ninguna fuente publica {NOMBRE_PAR[par].toLowerCase()}: cada período
                         habría que cargar el valor a mano en la pantalla de Ganancias.</>}
                  </div>
                )}
              </div>
            )
          })}

          <div className="card param" style={{ padding: '14px 16px', opacity: .75 }}>
            <p className="param-name">Cheques</p>
            <div className="param-what">
              La cartera se valúa siempre <b>a valor nominal</b>, y no se puede cambiar
              desde acá. Es lo que hace que la ganancia del descuento se reconozca el día
              en que se toma el documento. Con una cotización de divisas en su lugar, un
              millón de pesos en cartera mostraría mil cuatrocientos noventa y nueve
              millones de ganancia que no existe.
            </div>
          </div>
        </div>

        {error && <div className="banner banner-warn" style={{ margin: '0 16px 12px' }}>{error}</div>}
        {aviso && <div className="banner" style={{ margin: '0 16px 12px' }}>{aviso}</div>}

        <div style={{
          borderTop: '1px solid var(--ring)', padding: '12px 16px',
          display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap',
        }}>
          <button className="btn-primary" disabled={sinCambios || guardando} onClick={guardar}>
            {guardando ? 'Guardando…' : 'Guardar el criterio de la casa'}
          </button>
          {!sinCambios && (
            <button className="chip" disabled={guardando} onClick={() => setCriterio(inicial)}>
              Descartar
            </button>
          )}
          <span style={{ fontSize: 12, color: 'var(--muted)', marginLeft: 'auto' }}>
            {esElPorDefecto(criterio)
              ? 'Es el criterio estándar.'
              : 'Distinto del criterio estándar.'}
          </span>
        </div>
      </div>
    </div>
  )
}
