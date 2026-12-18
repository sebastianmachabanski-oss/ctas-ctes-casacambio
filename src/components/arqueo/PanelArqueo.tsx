'use client'
import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  DENOMINACIONES, MONEDAS_ARQUEO, SIMBOLO_ARQUEO, pistaDeDiferencia, sumaDelConteo,
  type Conteo, type MonedaArqueo,
} from '@/lib/arqueo'

const nf = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 2 })
const fmt = (n: number) => nf.format(Math.round(n * 100) / 100)

/**
 * Cerrar la caja: contar lo que hay y dejarlo registrado.
 *
 * ── LAS DOS FORMAS DE CERRAR, Y POR QUÉ LAS DOS ───────────────────────────
 * Con el detalle de billetes, que es lo único que permite encontrar un error de conteo:
 * si falta 10.000 y hay billetes de 10.000, se va derecho a esa pila.
 *
 * Y sin detalle — "la cuenta ya está hecha, la caja está bien"—. En muchas casas el
 * arqueo se hace en papel, y obligar a tipearlo de nuevo logra que no se registre
 * ninguno. El botón de abajo a la izquierda cierra así, y el arqueo igual deja lo que
 * más importa: cuándo, quién, y que estaba conforme.
 *
 * ── EL CONTEO MANDA SOBRE EL TOTAL ────────────────────────────────────────
 * Cuando se cargan billetes, el total de esa moneda es la suma y no se puede escribir a
 * mano: dos números que deberían ser el mismo, editables por separado, terminan
 * distintos y después nadie sabe cuál era el bueno. El servidor vuelve a comprobarlo.
 */
export default function PanelArqueo({ abierto, onCerrar }: {
  /**
   * Si el panel está a la vista.
   *
   * EL PANEL SIEMPRE ESTÁ MONTADO, igual que `DrawerConfig` (18/12/2026). No es un
   * capricho: lo que lo hace visible es la clase `cfg-open` en el `body`, y el CSS lo
   * tiene fuera de pantalla con `translateX(103%)` hasta que aparece. Montarlo recién al
   * abrir dibujaba el markup sin esa clase, así que el panel quedaba a la derecha de la
   * pantalla y el fondo con `pointer-events: none`: el botón no hacía nada.
   */
  abierto: boolean
  onCerrar: () => void
}) {
  const router = useRouter()

  // La clase del `body` es lo que abre y cierra el cajón. Al desmontar se saca sí o sí:
  // si la pantalla cambia con el panel abierto, la clase quedaría puesta y el próximo
  // drawer aparecería solo.
  useEffect(() => {
    document.body.classList.toggle('cfg-open', abierto)
    return () => { document.body.classList.remove('cfg-open') }
  }, [abierto])

  useEffect(() => {
    if (!abierto) return
    const onEsc = (e: KeyboardEvent) => { if (e.key === 'Escape') onCerrar() }
    window.addEventListener('keydown', onEsc)
    return () => window.removeEventListener('keydown', onEsc)
  }, [abierto, onCerrar])

  /**
   * LOS SALDOS LOS PIDE EL PANEL, NO LOS RECIBE DE LA PANTALLA (18/12/2026).
   *
   * Las tarjetas de Inicio responden al período elegido arriba: con "Día" puesto
   * muestran lo que se movió hoy, no lo que hay en el cajón. Pasarle esos números al
   * arqueo daría diferencia siempre y, peor, una diferencia que parece real.
   *
   * Acá se piden sin período, que es contra lo que de verdad se cuenta.
   */
  const [saldos, setSaldos] = useState<Record<string, number> | null>(null)
  const [errorSaldos, setErrorSaldos] = useState<string | null>(null)
  useEffect(() => {
    // Recién al abrirse: el panel está montado desde que carga Inicio, y pedir los saldos
    // ahí sería una consulta pesada en cada visita a la pantalla operativa.
    if (!abierto || saldos) return
    let vivo = true
    setErrorSaldos(null)
    fetch('/api/arqueos')
      .then(r => r.json())
      .then(j => { if (vivo) j?.saldos ? setSaldos(j.saldos) : setErrorSaldos(j?.error ?? 'No se pudo leer el saldo') })
      .catch(() => { if (vivo) setErrorSaldos('No se pudo leer el saldo de la caja') })
    return () => { vivo = false }
  }, [abierto, saldos])
  const [conteos, setConteos] = useState<Record<string, Conteo>>({})
  const [sueltos, setSueltos] = useState<Record<string, string>>({})
  const [abierta, setAbierta] = useState<MonedaArqueo | null>(null)
  const [notas, setNotas] = useState('')
  const [guardando, setGuardando] = useState(false)
  const [error, setError] = useState<string | null>(null)

  /** Lo contado de una moneda: la suma de los billetes, o lo escrito a mano. */
  const contadoDe = (m: MonedaArqueo): number | null => {
    const c = conteos[m]
    if (c && Object.keys(c).length) return sumaDelConteo(c)
    const s = sueltos[m]
    if (s === undefined || s.trim() === '') return null
    const n = Number(s.replace(/\./g, '').replace(',', '.'))
    return isFinite(n) ? n : null
  }

  const resumen = useMemo(() => {
    const filas = MONEDAS_ARQUEO.map(m => {
      const sistema = Number(saldos?.[m]) || 0
      const contado = contadoDe(m)
      return { moneda: m, sistema, contado, diferencia: contado === null ? null : contado - sistema }
    })
    return {
      filas,
      contadas: filas.filter(f => f.contado !== null).length,
      conDiferencia: filas.filter(f => (f.diferencia ?? 0) !== 0),
    }
  }, [conteos, sueltos, saldos])

  function setBillete(m: MonedaArqueo, valor: number, cantidad: string) {
    const n = Math.max(0, Math.floor(Number(cantidad) || 0))
    setConteos(c => {
      const prop = { ...(c[m] ?? {}) }
      if (n > 0) prop[String(valor)] = n
      else delete prop[String(valor)]
      return { ...c, [m]: prop }
    })
    // Cargar billetes manda: lo escrito a mano para esa moneda deja de valer.
    setSueltos(s => ({ ...s, [m]: '' }))
  }

  async function guardar(sinDetalle: boolean) {
    setGuardando(true); setError(null)
    const monedas: Record<string, { contado: number | null; detalle: Conteo | null }> = {}
    if (!sinDetalle) {
      for (const m of MONEDAS_ARQUEO) {
        const c = conteos[m]
        const tiene = c && Object.keys(c).length > 0
        monedas[m] = { contado: contadoDe(m), detalle: tiene ? c : null }
      }
    }
    const res = await fetch('/api/arqueos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ monedas, notas: notas.trim() || null }),
    })
    const json = await res.json().catch(() => ({}))
    setGuardando(false)
    if (!res.ok) { setError(json?.error ?? 'No se pudo guardar el arqueo'); return }
    onCerrar()
    router.refresh()
  }

  return (
    <>
      <div className="cfg-scrim" onClick={onCerrar} />
      <aside className="cfg-drawer" role="dialog" aria-modal="true" aria-label="Arqueo de caja">
        <div className="cfg-head">
          <b>Cerrar la caja</b>
          <button className="xbtn" onClick={onCerrar} aria-label="Cerrar">✕</button>
        </div>

        <div className="cfg-scroll">
          {/* Sin los saldos no se puede arquear: mostrar ceros haría que toda la caja
              figure como faltante y alguien podría guardarlo así. */}
          {errorSaldos && (
            <div className="card" style={{ padding: '12px 14px', fontSize: 12.5, borderLeft: '3px solid var(--warn-ink)' }}>
              {errorSaldos}. No se puede cerrar la caja hasta poder leer el saldo.
            </div>
          )}
          {!saldos && !errorSaldos && (
            <p style={{ fontSize: 12.5, color: 'var(--muted)' }}>Leyendo el saldo de la caja…</p>
          )}
          {saldos && (
          <>
          <p style={{ fontSize: 12.5, color: 'var(--muted)', margin: '0 0 12px', lineHeight: 1.5 }}>
            Contá lo que hay en el cajón y compará con lo que dice el sistema. Si la cuenta
            ya está hecha por fuera, el botón de abajo deja la caja cerrada sin cargar el
            detalle.
          </p>

          {resumen.filas.map(f => {
            const denoms = DENOMINACIONES[f.moneda]
            const sim = SIMBOLO_ARQUEO[f.moneda]
            const abierto = abierta === f.moneda
            const hayConteo = Object.keys(conteos[f.moneda] ?? {}).length > 0
            return (
              <div key={f.moneda} className="card param" style={{ marginBottom: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
                  <p className="param-name" style={{ margin: 0 }}>{f.moneda}</p>
                  <span style={{ fontSize: 12, color: 'var(--muted)' }}>
                    sistema <b className="num" style={{ color: 'var(--ink)' }}>{sim} {fmt(f.sistema)}</b>
                  </span>
                </div>

                <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 8 }}>
                  {denoms && (
                    <button className={`chip ${abierto ? 'on' : ''}`} onClick={() => setAbierta(abierto ? null : f.moneda)}>
                      {hayConteo ? `✓ ${Object.keys(conteos[f.moneda]).length} denominaciones` : 'Contar billetes'}
                    </button>
                  )}
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5 }}>
                    Contado
                    <input
                      className="input" style={{ width: 130, fontSize: 12.5, padding: '4px 8px' }}
                      inputMode="decimal"
                      placeholder={hayConteo ? fmt(sumaDelConteo(conteos[f.moneda])) : 'sin contar'}
                      disabled={hayConteo}
                      value={hayConteo ? fmt(sumaDelConteo(conteos[f.moneda])) : (sueltos[f.moneda] ?? '')}
                      onChange={e => setSueltos(s => ({ ...s, [f.moneda]: e.target.value }))}
                      title={hayConteo
                        ? 'Sale de la suma de los billetes: para cambiarlo, corregí el conteo.'
                        : 'Escribí el total contado, o cargá los billetes.'}
                    />
                  </label>
                  {f.diferencia !== null && (
                    <span className={`imp ${f.diferencia === 0 ? '' : f.diferencia > 0 ? 'p' : 'n'}`}
                      style={{ fontSize: 12.5, fontWeight: 700 }}>
                      {f.diferencia === 0 ? '✓ cuadra' : `${f.diferencia > 0 ? 'sobra' : 'falta'} ${sim} ${fmt(Math.abs(f.diferencia))}`}
                    </span>
                  )}
                </div>

                {/* QUÉ BILLETE EXPLICARÍA LA DIFERENCIA.
                    Con una diferencia de 10.000 y billetes de 10.000 contados, lo más
                    probable es que falte uno: decirlo ahorra el segundo conteo entero.
                    Solo aparece cuando hay conteo cargado — sugerir revisar una pila que
                    nadie contó no ayuda. */}
                {f.diferencia !== null && f.diferencia !== 0 && hayConteo && (() => {
                  const pistas = pistaDeDiferencia({
                    moneda: f.moneda, saldoSistema: f.sistema,
                    saldoContado: f.contado, detalle: conteos[f.moneda] ?? null,
                  })
                  if (!pistas.length) return null
                  return (
                    <div style={{ fontSize: 11.5, color: 'var(--muted)', marginTop: 6 }}>
                      Revisá {pistas.slice(0, 3).map(pt =>
                        `${pt.cantidad} de ${sim} ${nf.format(pt.billete)}`).join(' o ')}.
                    </div>
                  )
                })()}

                {abierto && denoms && (
                  <div style={{
                    display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(96px, 1fr))',
                    gap: 8, marginTop: 10, paddingTop: 10, borderTop: '1px solid var(--grid)',
                  }}>
                    {denoms.map(d => (
                      <label key={d} style={{ display: 'flex', flexDirection: 'column', gap: 2, fontSize: 11.5 }}>
                        <span style={{ color: 'var(--muted)' }}>{sim} {nf.format(d)}</span>
                        <input
                          className="input" type="number" min="0" step="1"
                          style={{ fontSize: 12.5, padding: '4px 8px' }}
                          value={conteos[f.moneda]?.[String(d)] ?? ''}
                          onChange={e => setBillete(f.moneda, d, e.target.value)}
                          placeholder="0"
                        />
                      </label>
                    ))}
                  </div>
                )}
              </div>
            )
          })}

          <div className="card param">
            <p className="param-name">Notas</p>
            <input className="input" value={notas} onChange={e => setNotas(e.target.value)}
              placeholder="Opcional: qué se revisó, qué quedó pendiente…" maxLength={500} />
          </div>

          {error && (
            <div className="card" style={{ padding: '10px 14px', fontSize: 12.5, borderLeft: '3px solid var(--warn-ink)', marginBottom: 10 }}>
              {error}
            </div>
          )}

          {/* El resumen antes de guardar: lo que va a quedar escrito. Un arqueo no se
              puede borrar ni editar, así que conviene leerlo una vez. */}
          <div className="card" style={{ padding: '12px 14px', fontSize: 12.5, lineHeight: 1.6, marginBottom: 10 }}>
            {resumen.contadas === 0
              ? <>No contaste ninguna moneda. Va a quedar como <b>caja dada por buena sin contar</b>.</>
              : resumen.conDiferencia.length === 0
                ? <>Contaste <b>{resumen.contadas}</b> moneda{resumen.contadas > 1 ? 's' : ''} y <b>cuadra</b>.</>
                : <>Hay diferencia en <b>{resumen.conDiferencia.map(f => f.moneda).join(', ')}</b>. Queda registrada.</>}
            <div style={{ color: 'var(--muted)', marginTop: 4 }}>
              Un arqueo no se puede borrar ni editar: si quedó mal, se hace otro.
            </div>
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="btn-primary" disabled={guardando} onClick={() => guardar(false)}>
              {guardando ? 'Guardando…' : 'Guardar arqueo'}
            </button>
            <button className="chip" disabled={guardando} onClick={() => guardar(true)}
              title="Deja la caja cerrada sin cargar el conteo. Queda la fecha, la hora y quién la cerró.">
              La caja está bien, sin detalle
            </button>
          </div>
          </>
          )}
        </div>
      </aside>
    </>
  )
}
