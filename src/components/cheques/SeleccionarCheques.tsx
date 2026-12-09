'use client'
import { useEffect, useMemo, useState } from 'react'
import {
  pesos, pesosExacto, fechaCorta, textoVencimiento, validarChequesEntregados,
} from '@/lib/cheques'

// Elegir cuáles cheques de la cartera se entregan en una operación (30/11/2026).
//
// EL CASO
// Una casa de cambio puede pagar una compra de moneda con cheques: COMPRA DOLARES contra
// CHEQUES. Esa operación ya funcionaba —es una operación común, con CHEQUES como moneda
// externa— pero no había forma de decir CUÁLES cheques se entregaban, así que seguían en
// la cartera y en el calendario de vencimientos para siempre.
//
// LA REGLA ESPEJO DEL ALTA
// Cuando el cheque entra, su suma define el nominal de la operación. Cuando sale, la suma
// de los elegidos tiene que dar la pata de CHEQUES del movimiento. Si no cierra, la
// cartera y la caja dicen cosas distintas sin que nada falle.

export type ChequeCartera = {
  id: string
  numero: string
  importe: number
  fecha_pago: string
  librador: string | null
  banco: string | null
  /** Lo que costó, prorrateado dentro de su operación. `null` si no se pudo calcular. */
  pagado: number | null
  prorrateado: boolean
}

/** Una cifra del bloque de resultado. */
function Cifra({ rotulo, valor, color, destacado }: {
  rotulo: string; valor: string; color?: string; destacado?: boolean
}) {
  return (
    <div style={{ minWidth: 0 }}>
      <div style={{
        fontSize: 10, fontWeight: 700, letterSpacing: '.05em',
        textTransform: 'uppercase', color: 'var(--muted)',
      }}>{rotulo}</div>
      <div className="num" style={{
        fontSize: destacado ? 16 : 14,
        fontWeight: destacado ? 700 : 600,
        marginTop: 1,
        color,
      }}>{valor}</div>
    </div>
  )
}

export default function SeleccionarCheques({
  monto, recibido, hoy, elegidos, onChange, conGarantia, onGarantia,
}: {
  /** Cuánto entrega la operación en cheques. La selección tiene que dar esto. */
  monto: number
  /**
   * Pesos que recibe la operación, cuando los hay. Con esto el bloque puede mostrar el
   * RESULTADO de la venta antes de confirmarla, que para una oficina que vive del
   * redescuento es la operación entera. En una compra de moneda pagada con cheques no hay
   * pata en pesos y no se muestra.
   */
  recibido: number
  hoy: string
  elegidos: string[]
  onChange: (ids: string[]) => void
  conGarantia: boolean
  onGarantia: (v: boolean) => void
}) {
  const [cartera, setCartera] = useState<ChequeCartera[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busqueda, setBusqueda] = useState('')

  // Se pide recién cuando el bloque aparece: la pantalla de Nueva operación es la más
  // usada y en la mayoría de las cargas no hay cheques de por medio.
  useEffect(() => {
    let vivo = true
    fetch('/api/cheques/en-cartera')
      .then(r => r.json())
      .then(j => {
        if (!vivo) return
        if (j.error) { setError(j.error); return }
        setCartera(j.cheques ?? [])
      })
      .catch(() => { if (vivo) setError('No se pudo traer la cartera de cheques') })
    return () => { vivo = false }
  }, [])

  const porId = useMemo(
    () => new Map((cartera ?? []).map(c => [c.id, c])),
    [cartera])

  const seleccionados = elegidos.map(id => porId.get(id)).filter(Boolean) as ChequeCartera[]
  const suma = seleccionados.reduce((a, c) => a + c.importe, 0)
  const problema = validarChequesEntregados(seleccionados.map(c => c.importe), monto)

  // El resultado: lo que te pagan menos lo que te costó el paquete. Solo se muestra si
  // TODOS los elegidos tienen costo conocido — con uno solo sin dato, el número sería
  // optimista y no habría forma de que el operador lo notara.
  const sinCosto = seleccionados.filter(c => c.pagado === null).length
  const costo = seleccionados.reduce((a, c) => a + (c.pagado ?? 0), 0)
  const hayAproximado = seleccionados.some(c => c.prorrateado)
  const resultado = recibido > 0 && seleccionados.length && !sinCosto
    ? recibido - costo
    : null

  const visibles = useMemo(() => {
    const q = busqueda.trim().toLowerCase()
    const todos = cartera ?? []
    if (!q) return todos
    return todos.filter(c =>
      c.numero.toLowerCase().includes(q)
      || (c.librador ?? '').toLowerCase().includes(q)
      || (c.banco ?? '').toLowerCase().includes(q))
  }, [cartera, busqueda])

  const alternar = (id: string) =>
    onChange(elegidos.includes(id) ? elegidos.filter(x => x !== id) : [...elegidos, id])

  return (
    <div style={{
      border: '1px solid var(--ring)', borderRadius: 10, padding: '13px 15px',
      display: 'flex', flexDirection: 'column', gap: 11,
    }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
        <div style={{ fontSize: 13, fontWeight: 600 }}>Cheques que entregás</div>
        <div style={{
          fontSize: 12,
          color: problema ? '#b91c1c' : '#15803d',
          fontWeight: problema ? 400 : 600,
        }}>
          {seleccionados.length
            ? `${seleccionados.length} elegidos · ${pesosExacto(suma)} de ${pesosExacto(monto)}`
            : `Falta elegir ${pesos(monto)}`}
        </div>
      </div>

      {error && <div className="banner banner-warn">{error}</div>}
      {!cartera && !error && (
        <div style={{ fontSize: 12.5, color: 'var(--muted)' }}>Trayendo la cartera…</div>
      )}

      {cartera && cartera.length === 0 && (
        <div style={{ fontSize: 12.5, color: 'var(--muted)' }}>
          No hay cheques en cartera para entregar.
        </div>
      )}

      {cartera && cartera.length > 0 && (
        <>
          <input className="input" value={busqueda} onChange={e => setBusqueda(e.target.value)}
            placeholder="Buscar por número, librador o banco…" />

          <div style={{
            maxHeight: 230, overflowY: 'auto', border: '1px solid var(--ring)',
            borderRadius: 8,
          }}>
            {visibles.map(c => {
              const marcado = elegidos.includes(c.id)
              return (
                <label key={c.id} style={{
                  display: 'flex', alignItems: 'center', gap: 10, padding: '7px 10px',
                  borderBottom: '1px solid var(--ring)', cursor: 'pointer', fontSize: 12.5,
                  background: marcado ? '#f1f6fd' : undefined,
                }}>
                  <input type="checkbox" checked={marcado} onChange={() => alternar(c.id)} />
                  <span className="num" style={{ fontWeight: 600, minWidth: 74 }}>{c.numero}</span>
                  <span className="num" style={{ minWidth: 104, textAlign: 'right' }}>
                    {pesosExacto(c.importe)}
                  </span>
                  <span style={{ color: 'var(--muted)', minWidth: 108 }}>
                    {fechaCorta(c.fecha_pago)} · {textoVencimiento(c.fecha_pago, hoy)}
                  </span>
                  <span style={{
                    color: 'var(--muted)', overflow: 'hidden', textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap', minWidth: 0,
                  }}>
                    {c.librador || '—'}{c.banco ? ` · ${c.banco}` : ''}
                  </span>
                </label>
              )
            })}
            {!visibles.length && (
              <div style={{ padding: '9px 10px', fontSize: 12.5, color: 'var(--muted)' }}>
                Ningún cheque coincide con la búsqueda.
              </div>
            )}
          </div>

          {problema && seleccionados.length > 0 && (
            <div style={{ fontSize: 12, color: '#b91c1c' }}>{problema}</div>
          )}

          {/* EL RESULTADO DE LA VENTA. Es la mitad de la decisión que falta cuando la
              pantalla solo dice cuánto te pagan. */}
          {resultado !== null && !problema && (
            <div style={{
              border: '1px solid var(--ring)', borderRadius: 8, padding: '9px 11px',
              display: 'grid', gap: 10,
              gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))',
            }}>
              <Cifra rotulo="Te costaron" valor={pesosExacto(costo)} />
              <Cifra rotulo="Te pagan" valor={pesosExacto(recibido)} />
              <Cifra
                rotulo={resultado >= 0 ? 'Ganás' : 'Perdés'}
                valor={pesosExacto(Math.abs(resultado))}
                color={resultado >= 0 ? '#15803d' : '#b91c1c'}
                destacado
              />
              {hayAproximado && (
                <div style={{ gridColumn: '1 / -1', fontSize: 11, color: 'var(--muted)' }}>
                  Alguno vino en una operación con varios cheques, así que su costo está
                  prorrateado por importe: el resultado es aproximado.
                </div>
              )}
            </div>
          )}

          {sinCosto > 0 && seleccionados.length > 0 && (
            <div style={{ fontSize: 11.5, color: 'var(--muted)' }}>
              {sinCosto === 1
                ? 'De uno de los elegidos no se encontró la operación que lo trajo, así que no se puede calcular el resultado.'
                : `De ${sinCosto} de los elegidos no se encontró la operación que los trajo, así que no se puede calcular el resultado.`}
            </div>
          )}

          {/* Entregar un cheque es endosarlo, y el endosante responde solidariamente:
              el cheque puede seguir siendo exposición de la casa después de salir. */}
          <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 12.5 }}>
            <input type="checkbox" checked={conGarantia} style={{ marginTop: 2 }}
              onChange={e => onGarantia(e.target.checked)} />
            <span>
              Quedás como garante
              <span style={{ display: 'block', fontSize: 11, color: 'var(--muted)', marginTop: 1 }}>
                {conGarantia
                  ? 'Si alguno rebota te lo pueden reclamar: siguen contando en tu exposición.'
                  : 'Endoso sin garantía o entrega al portador: salen de tu exposición hoy.'}
              </span>
            </span>
          </label>
        </>
      )}
    </div>
  )
}
