'use client'
import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  DENOMINACIONES, MONEDAS_ARQUEO, NOMBRE_ARQUEO, SIMBOLO_ARQUEO,
  pistaDeDiferencia, sumaDelConteo,
  type Conteo, type MonedaArqueo,
} from '@/lib/arqueo'

const nf = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 2 })
const fmt = (n: number) => nf.format(Math.round(n * 100) / 100)

/**
 * El arqueo de caja: contar lo que hay y dejarlo registrado.
 *
 * ── UN SOLO BOTÓN, Y LA PREGUNTA AL GUARDAR (18/12/2026) ──────────────────
 * Había dos botones: "Guardar arqueo" y "Guardar sin detalle". Parecía cubrir los dos
 * casos —conté todo / no conté nada— pero el caso real es el del medio y era el único
 * que quedaba roto: en esta casa se cuentan los pesos y los dólares todos los días, y
 * los euros y los reales casi no se mueven. Quien contaba pesos y dólares y después
 * tocaba "Guardar sin detalle" PERDÍA lo que había contado, sin ningún aviso.
 *
 * Ahora hay un botón solo. Si quedó alguna moneda sin cargar, el panel pregunta antes de
 * guardar, y hay dos salidas: darlas por buenas, o volver y cargarlas.
 *
 * ── NO EXISTE EL ARQUEO A MEDIAS ──────────────────────────────────────────
 * Hubo una versión con una tercera salida —"no las conté", que dejaba el arqueo marcado
 * como parcial— y se descartó por pedido del usuario: o se cierra el arqueo en el
 * momento, o no se hace. Un control que dice "verifiqué una parte" obliga a averiguar
 * cuál cada vez que se lo consulta, y esa averiguación es el trabajo que el arqueo venía
 * a evitar.
 *
 * Por eso la pregunta no tiene una opción para seguir de largo: lo contado se guarda
 * siempre, y lo que falta o se cuenta o se da por bueno.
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

  const [guardando, setGuardando] = useState(false)
  /** Si está a la vista el pop-up de confirmación de antes de guardar. */
  const [preguntando, setPreguntando] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // La clase del `body` es lo que abre y cierra el cajón. Al desmontar se saca sí o sí:
  // si la pantalla cambia con el panel abierto, la clase quedaría puesta y el próximo
  // drawer aparecería solo.
  useEffect(() => {
    document.body.classList.toggle('cfg-open', abierto)
    // Al cerrar se borra lo que es de este intento y no del arqueo: si alguien cierra con
    // la pregunta a la vista, al volver a abrir no tiene que encontrarla ahí esperando.
    if (!abierto) { setPreguntando(false); setError(null) }
    return () => { document.body.classList.remove('cfg-open') }
  }, [abierto])

  useEffect(() => {
    if (!abierto) return
    // Con el pop-up a la vista, Escape lo cierra a él y no al cajón: si cerrara los dos,
    // una tecla descartaría todo el conteo cargado.
    const onEsc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (preguntando) setPreguntando(false)
      else onCerrar()
    }
    window.addEventListener('keydown', onEsc)
    return () => window.removeEventListener('keydown', onEsc)
  }, [abierto, preguntando, onCerrar])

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
      faltan: filas.filter(f => f.contado === null),
    }
  }, [conteos, sueltos, saldos])

  useEffect(() => {
    if (preguntando && resumen.faltan.length === 0 && resumen.conDiferencia.length === 0) {
      setPreguntando(false)
    }
  }, [preguntando, resumen.faltan.length, resumen.conDiferencia.length])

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

  /**
   * El botón de guardar. Pide confirmación en los dos casos que conviene mirar dos veces:
   * una moneda sin cargar —que al guardar pasa a estar dada por buena— y una diferencia.
   * Si no hay ni una cosa ni la otra, el arqueo cuadra entero y no hay nada que preguntar.
   */
  function intentarGuardar() {
    if (resumen.faltan.length === 0 && resumen.conDiferencia.length === 0) { guardar(); return }
    setPreguntando(true)
  }

  /**
   * Qué dice el botón que confirma. Nombra lo que se está afirmando en vez de "Aceptar":
   * dar una moneda por buena o dejar asentada una diferencia son dos cosas distintas, y
   * un botón que dice lo mismo en los dos casos se aprieta sin leer.
   */
  const textoDelBoton = resumen.conDiferencia.length > 0
    ? (resumen.faltan.length > 0 ? 'Guardar así' : 'Guardar con la diferencia')
    : `Las revisé, ${resumen.faltan.length > 1 ? 'están' : 'está'} bien`

  /**
   * Guardar.
   *
   * ── EL BOTÓN TIENE QUE VOLVER SIEMPRE (20/12/2026) ────────────────────────
   * La primera versión hacía `await fetch(...)` sin try/catch. Si el pedido no llegaba a
   * contestar —la red del teléfono, la función del servidor cortada a la mitad— la
   * promesa se rechazaba, el `setGuardando(false)` de abajo NUNCA corría, y el botón se
   * quedaba en "Guardando…" para siempre, sin un solo mensaje. Pasó en la demo.
   *
   * Dos cosas lo evitan: el `finally`, que devuelve el botón pase lo que pase, y el
   * corte por tiempo, porque un `fetch` sin plazo puede esperar minutos.
   *
   * ── Y EL MENSAJE TIENE QUE DECIR QUÉ HACER ────────────────────────────────
   * Cuando no se sabe si llegó, no se puede decir "volvé a intentar" sin más: el arqueo
   * pudo haberse guardado igual y el segundo intento deja dos. Por eso el aviso manda a
   * mirar Inicio antes de repetir.
   */
  async function guardar() {
    setGuardando(true); setError(null); setPreguntando(false)
    const monedas: Record<string, { contado: number | null; detalle: Conteo | null }> = {}
    for (const m of MONEDAS_ARQUEO) {
      const c = conteos[m]
      const tiene = c && Object.keys(c).length > 0
      monedas[m] = { contado: contadoDe(m), detalle: tiene ? c : null }
    }

    const corte = new AbortController()
    const reloj = setTimeout(() => corte.abort(), 30_000)
    try {
      const res = await fetch('/api/arqueos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ monedas, notas: notas.trim() || null }),
        signal: corte.signal,
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(json?.error ?? `No se pudo guardar el arqueo (error ${res.status}).`)
        return
      }
      onCerrar()
      router.refresh()
    } catch (e) {
      setError(
        (e as Error)?.name === 'AbortError'
          ? 'El servidor tardó demasiado y no contestó. Fijate en Inicio si el arqueo quedó guardado antes de hacer otro.'
          : 'Se cortó la conexión al guardar. Fijate en Inicio si el arqueo quedó guardado antes de hacer otro.',
      )
    } finally {
      clearTimeout(reloj)
      setGuardando(false)
    }
  }

  return (
    <>
      <div className="cfg-scrim" onClick={onCerrar} />
      <aside className="cfg-drawer" role="dialog" aria-modal="true" aria-label="Arqueo de caja">
        <div className="cfg-head">
          <b>Arqueo de caja</b>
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
                  <p className="param-name" style={{ margin: 0 }}>{NOMBRE_ARQUEO[f.moneda]}</p>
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
                      placeholder={hayConteo ? fmt(sumaDelConteo(conteos[f.moneda])) : ''}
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

          {/* Cuánto se lleva cargado. Lo que hay que CONTESTAR —falta una moneda, hay
              diferencia— ya no vive acá: va en el pop-up de antes de guardar, porque como
              párrafo al pie de una lista larga se leía como información y no como una
              pregunta. Acá queda el estado del formulario y nada más. */}
          <div className="card" style={{ padding: '12px 14px', fontSize: 12.5, lineHeight: 1.6, marginBottom: 10 }}>
            {resumen.contadas === 0
              ? <>Todavía no cargaste ningún conteo.</>
              : <>Contaste <b>{resumen.contadas}</b> de {resumen.filas.length} monedas.</>}
            <div style={{ color: 'var(--muted)', marginTop: 4 }}>
              Un arqueo no se puede borrar ni editar: si quedó mal, se hace otro.
            </div>
          </div>

          {error && (
            <div className="card" style={{ padding: '10px 14px', fontSize: 12.5, lineHeight: 1.55, borderLeft: '3px solid var(--warn-ink)', marginBottom: 10 }}>
              {error}
            </div>
          )}

          <button className="btn-primary" disabled={guardando} onClick={intentarGuardar}>
            {guardando ? 'Guardando…' : 'Guardar arqueo'}
          </button>
          </>
          )}
        </div>
      </aside>

      {/* ── EL POP-UP DE ANTES DE GUARDAR (18/12/2026) ──────────────────────
          Los dos avisos —falta cargar alguna moneda, hay diferencia— estaban dentro
          del cajón, debajo de todo, y se leían como un párrafo más en vez de como algo
          que hay que contestar. Acá aparecen encima, con el cajón intacto atrás: lo
          que se venía cargando sigue donde estaba si se vuelve.

          Es UNO solo aunque los dos casos se den juntos. Encadenar dos carteles
          obligaría a dos clics para guardar un arqueo que el operador ya revisó, y el
          segundo se contesta sin leer. Cada hecho va en su renglón, con su importe. */}
      {preguntando && (
        <div className="pop-scrim" role="presentation" onClick={() => setPreguntando(false)}>
          <div className="pop-card" role="alertdialog" aria-modal="true"
            aria-label="Confirmar el arqueo" onClick={e => e.stopPropagation()}>
            <h3>Revisá antes de guardar</h3>

            {resumen.faltan.length > 0 && (
              <div className="pop-hecho">
                <b>Sin contar: {resumen.faltan.map(f => NOMBRE_ARQUEO[f.moneda]).join(', ')}.</b>
                {' '}La caja dice {resumen.faltan.map(f => `${SIMBOLO_ARQUEO[f.moneda]} ${fmt(f.sistema)}`).join(', ')}.
                {' '}Si guardás así, queda{resumen.faltan.length > 1 ? 'n' : ''} registrada{resumen.faltan.length > 1 ? 's' : ''}
                {' '}como revisada{resumen.faltan.length > 1 ? 's' : ''} por fuera.
              </div>
            )}

            {resumen.conDiferencia.map(f => (
              <div className="pop-hecho" key={f.moneda}>
                <b>
                  {NOMBRE_ARQUEO[f.moneda]}:
                  {' '}{f.diferencia! > 0 ? 'sobra' : 'falta'} {SIMBOLO_ARQUEO[f.moneda]} {fmt(Math.abs(f.diferencia!))}.
                </b>
                {' '}Contaste {SIMBOLO_ARQUEO[f.moneda]} {fmt(f.contado!)} y la caja dice
                {' '}{SIMBOLO_ARQUEO[f.moneda]} {fmt(f.sistema)}. La diferencia queda registrada.
              </div>
            ))}

            {/* El rótulo del botón dice lo que se está afirmando, no "Aceptar": dar una
                moneda por buena es una afirmación del operador y tiene que leerse. */}
            <div className="pop-botones">
              <button className="btn-primary" disabled={guardando} onClick={() => guardar()}>
                {guardando ? 'Guardando…' : textoDelBoton}
              </button>
              <button className="chip" disabled={guardando} onClick={() => setPreguntando(false)}>
                Volver y revisar
              </button>
            </div>

            <p style={{ fontSize: 11.5, color: 'var(--muted)', margin: '12px 0 0', lineHeight: 1.5 }}>
              Lo que ya contaste se guarda igual. Un arqueo no se puede borrar ni editar:
              si quedó mal, se hace otro.
            </p>
          </div>
        </div>
      )}
    </>
  )
}
