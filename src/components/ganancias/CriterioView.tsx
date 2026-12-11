'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { PARES, NOMBRE_PAR, type ParKey } from '@/lib/ganancias-composicion'
import {
  NOMBRE_RESID, type CriterioCasa, type CriterioMoneda,
} from '@/lib/ganancias-criterio'
import { textoDeCierre, type Cierre } from '@/lib/cotizaciones/cierre'

type Resid = CriterioMoneda['resid']
const OPCIONES: Resid[] = ['costo', 'fijo', 'mtm']

/**
 * QUÉ HACE CADA CRITERIO, en el lenguaje en que se discute con un contador.
 *
 * Va antes de elegir y no después: la decisión mueve el resultado informado de todos los
 * períodos hacia atrás, y quien la toma tiene que poder anticipar qué va a ver. No se
 * marca ninguno como recomendado — el criterio depende de cada casa, y lo que para una
 * es prudencia para otra es ocultar la posición.
 */
const EXPLICACION: Record<Resid, { que: string; requiere: string; efecto: string }> = {
  costo: {
    que: 'Las existencias se mantienen a su valor de incorporación. El resultado se '
      + 'reconoce únicamente al vender, por diferencia entre el precio de venta y el '
      + 'costo de adquisición.',
    requiere: 'No requiere cotización de referencia. Es el único criterio que no depende '
      + 'de una fuente externa de precios.',
    efecto: 'El resultado del período refleja solo operaciones concretadas. La variación '
      + 'de precio de lo que permanece en existencia no se reconoce hasta su realización.',
  },
  fijo: {
    que: 'Las existencias se valúan agregando un margen estimado por cada unidad '
      + 'incorporada en el período. Supone que esas unidades se realizarán con ese '
      + 'diferencial.',
    requiere: 'Requiere definir el margen. Es un parámetro de la casa: no surge del '
      + 'mercado ni se verifica contra ninguna fuente.',
    efecto: 'Reconoce un resultado anticipado sobre lo incorporado, proporcional al '
      + 'margen definido. Al vender menos de lo comprado el ajuste es positivo; al '
      + 'revés, se revierte.',
  },
  mtm: {
    que: 'Las existencias se valúan al precio de mercado del último día del período. El '
      + 'resultado comprende el diferencial de las operaciones más la variación de valor '
      + 'de la posición mantenida.',
    requiere: 'Requiere una cotización de cierre. Se toma el dólar blue comprador, '
      + 'promediando las fuentes que lo publicaron ese día. En los períodos anteriores '
      + 'a noviembre de 2026, cubiertos solo por la serie histórica, se toma el precio '
      + 'de venta y la pantalla lo aclara.',
    efecto: 'El resultado incorpora la revalorización de la posición aunque no se haya '
      + 'vendido. Un período sin operaciones puede arrojar resultado, y la suma de los '
      + 'meses coincide con el año.',
  },
}

export default function CriterioView({ inicial, cierres, nav }: {
  inicial: CriterioCasa
  /** Las cotizaciones de hoy, para mostrar contra qué valor se valuaría. */
  cierres: Record<ParKey, Cierre | null>
  nav?: React.ReactNode
}) {
  const router = useRouter()
  const [criterio, setCriterio] = useState<CriterioCasa>(inicial)
  const [porMoneda, setPorMoneda] = useState(false)
  const [guardando, setGuardando] = useState(false)
  const [aviso, setAviso] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  // Los cheques no se configuran: la cartera va a valor nominal por decisión del
  // 11/8/2026. Ver src/lib/ganancias-criterio.ts.
  const monedas = PARES.filter(p => p !== 'chq')
  const principal = criterio[monedas[0]]
  const uniforme = monedas.every(par =>
    criterio[par].resid === principal.resid
    && Math.abs(criterio[par].margen - principal.margen) < 1e-9)

  const set = (par: ParKey, patch: Partial<CriterioMoneda>) =>
    setCriterio(c => ({ ...c, [par]: { ...c[par], ...patch } }))

  const aplicarATodas = (patch: Partial<CriterioMoneda>) =>
    setCriterio(c => {
      const out = { ...c }
      for (const par of monedas) out[par] = { ...out[par], ...patch }
      return out
    })

  const sinCambios = JSON.stringify(criterio) === JSON.stringify(inicial)
  /** El criterio que se está describiendo: el de la primera moneda, que con el
   * selector general es el de todas. */
  const elegido: Resid = principal.resid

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
      if (!r.ok) { setError(j.error || 'No se pudo guardar'); return }
      setAviso('Criterio guardado.')
      router.refresh()
    } catch {
      setError('No se pudo conectar. Probá de nuevo.')
    } finally {
      setGuardando(false)
    }
  }

  const exp = EXPLICACION[elegido]

  return (
    <div className="p-4 md:p-6 space-y-4" style={{ maxWidth: 880 }}>
      {nav}

      <div className="card">
        <div className="card-h" style={{ display: 'block' }}>
          <div className="card-t">Criterio de valuación</div>
          <div style={{ fontSize: 12.5, color: 'var(--muted)', marginTop: 3 }}>
            Cómo se valúan las existencias al cierre del período, en las tres vistas de
            Ganancias.
          </div>
        </div>

        <div style={{ padding: '14px 16px 16px', display: 'grid', gap: 14 }}>

          {/* Las tres opciones, del mismo ancho y en una línea. Apiladas a lo ancho de
              la tarjeta parecían botones de acción, y son una elección entre tres. */}
          <div style={{
            display: 'grid', gap: 8,
            gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))',
          }} role="radiogroup" aria-label="Criterio de valuación">
            {OPCIONES.map(r => {
              const activo = uniforme && principal.resid === r
              return (
                <button key={r} type="button" role="radio" aria-checked={activo}
                  onClick={() => aplicarATodas({ resid: r })}
                  style={{
                    textAlign: 'left', padding: '12px 14px', borderRadius: 10,
                    cursor: 'pointer', fontFamily: 'inherit', minWidth: 0,
                    border: `1.5px solid ${activo ? 'var(--brand)' : 'var(--ring)'}`,
                    background: activo ? 'var(--wash)' : 'var(--card)',
                    color: 'var(--ink)',
                  }}>
                  <div style={{ fontSize: 13.5, fontWeight: 650 }}>{NOMBRE_RESID[r]}</div>
                  <div style={{ fontSize: 11.5, color: 'var(--muted)', marginTop: 2 }}>
                    {r === 'costo' ? 'Sin cotización'
                      : r === 'fijo' ? 'Parámetro de la casa'
                        : 'Precio de mercado'}
                  </div>
                </button>
              )
            })}
          </div>

          {/* El margen, solo donde se usa. */}
          {uniforme && principal.resid === 'fijo' && (
            <label style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13 }}>
              Margen por unidad
              <input className="input num" type="number" step={0.005} min={0}
                style={{ width: 110 }}
                value={principal.margen}
                onChange={e => aplicarATodas({ margen: Number(e.target.value) || 0 })} />
            </label>
          )}

          {/* QUÉ IMPLICA LO ELEGIDO. Antes de guardar, no después. */}
          <div style={{
            border: '1px solid var(--ring)', borderRadius: 10, padding: '14px 16px',
            display: 'grid', gap: 10, background: 'var(--page)',
          }}>
            {([
              ['Cómo se valúa', exp.que],
              ['Qué necesita', exp.requiere],
              ['Efecto en el resultado', exp.efecto],
            ] as const).map(([rotulo, texto]) => (
              <div key={rotulo}>
                <div style={{
                  fontSize: 10.5, fontWeight: 700, letterSpacing: '.07em',
                  textTransform: 'uppercase', color: 'var(--muted)', marginBottom: 2,
                }}>{rotulo}</div>
                <div style={{ fontSize: 13, lineHeight: 1.5, color: 'var(--ink-2)' }}>{texto}</div>
              </div>
            ))}

            {/* Con cotización de cierre, contra qué valor se estaría valuando hoy. */}
            {elegido === 'mtm' && (
              <div style={{ borderTop: '1px solid var(--ring)', paddingTop: 10, fontSize: 12.5 }}>
                {cierres.usd
                  ? <>Al día de hoy, dólares valuaría a <b>{cierres.usd.valor.toLocaleString('es-AR')}</b> — {textoDeCierre(cierres.usd)}</>
                  : <>Hoy no hay cotización disponible para valuar.</>}
                <div style={{ color: 'var(--muted)', marginTop: 3 }}>
                  Las libras no las publica ninguna fuente: esa moneda requiere ajuste
                  manual o un criterio propio.
                </div>
              </div>
            )}
          </div>

          {/* Las excepciones por moneda quedan plegadas: la casa tiene un criterio, y
              apartar una moneda es el caso raro — hoy solo lo pide que una fuente no
              publique esa cotización. */}
          <div>
            <button type="button" className="chip" onClick={() => setPorMoneda(v => !v)}>
              {porMoneda ? 'Ocultar el detalle por moneda' : 'Ajustar alguna moneda por separado'}
            </button>
            {!uniforme && !porMoneda && (
              <span style={{ fontSize: 12, color: 'var(--ambar, #b07615)', marginLeft: 10 }}>
                Hay monedas con criterios distintos.
              </span>
            )}
          </div>

          {porMoneda && (
            <div className="tbl-scroll">
              <table className="cc-tbl densa">
                <thead>
                  <tr>
                    <th style={{ textAlign: 'left' }}>Moneda</th>
                    <th style={{ textAlign: 'left' }}>Criterio</th>
                    <th style={{ textAlign: 'left' }}>Margen</th>
                  </tr>
                </thead>
                <tbody>
                  {monedas.map(par => (
                    <tr key={par}>
                      <td style={{ textAlign: 'left', fontWeight: 600 }}>{NOMBRE_PAR[par]}</td>
                      <td style={{ textAlign: 'left' }}>
                        <select className="srch" value={criterio[par].resid}
                          aria-label={`Criterio para ${NOMBRE_PAR[par]}`}
                          onChange={e => set(par, { resid: e.target.value as Resid })}>
                          {OPCIONES.map(r => (
                            <option key={r} value={r}>{NOMBRE_RESID[r]}</option>
                          ))}
                        </select>
                      </td>
                      <td style={{ textAlign: 'left' }}>
                        {criterio[par].resid === 'fijo' ? (
                          <input className="srch num" type="number" step={0.005} min={0}
                            style={{ width: 90 }}
                            aria-label={`Margen para ${NOMBRE_PAR[par]}`}
                            value={criterio[par].margen}
                            onChange={e => set(par, { margen: Number(e.target.value) || 0 })} />
                        ) : <span className="zero">—</span>}
                      </td>
                    </tr>
                  ))}
                  <tr>
                    <td style={{ textAlign: 'left', fontWeight: 600, color: 'var(--muted)' }}>
                      Cheques
                    </td>
                    <td colSpan={2} style={{ textAlign: 'left', color: 'var(--muted)' }}>
                      A valor nominal. No configurable: la ganancia del descuento se
                      reconoce al tomar el documento.
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}
        </div>

        {error && <div className="banner banner-warn" style={{ margin: '0 16px 12px' }}>{error}</div>}
        {aviso && <div className="banner" style={{ margin: '0 16px 12px' }}>{aviso}</div>}

        <div style={{
          borderTop: '1px solid var(--ring)', padding: '12px 16px',
          display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap',
        }}>
          <button className="btn-primary" disabled={sinCambios || guardando} onClick={guardar}>
            {guardando ? 'Guardando…' : 'Guardar'}
          </button>
          {!sinCambios && (
            <button className="chip" disabled={guardando} onClick={() => setCriterio(inicial)}>
              Descartar
            </button>
          )}
          {/* La advertencia va JUNTO AL BOTÓN y no arriba de todo: ahí es donde se
              decide, y un cartel al principio se lee antes de haber entendido qué se
              está por cambiar. */}
          <span style={{ fontSize: 12, color: 'var(--muted)', flex: '1 1 260px', minWidth: 0 }}>
            Modifica el resultado de todos los períodos, incluidos los cerrados. El cambio
            queda registrado en Auditoría.
          </span>
        </div>
      </div>
    </div>
  )
}
