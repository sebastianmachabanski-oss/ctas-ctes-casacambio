'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import SelectBuscable from '@/components/SelectBuscable'
import { pesos, pesosExacto, type Cheque } from '@/lib/cheques'

// Devolver un cheque de la cartera (30/11/2026).
//
// El cliente se arrepiente, o la casa no lo quiere: se le devuelve el papel y él devuelve
// la plata que se le adelantó. No rebotó nada, la operación se deshace.
//
// POR QUÉ EL IMPORTE ARRANCA EN EL COSTO Y NO EN EL NOMINAL
// Es el revés de la devolución que sale de un rechazo. Ahí el cheque no se pagó y el
// cliente DEBE el nominal, porque endosó un documento y garantizó que se cobraba. Acá no
// pasó nada malo: lo que corresponde devolver es lo que se adelantó, ni más ni menos.
//
// Si devuelve exactamente eso, la cotización de salida es la de compra, el spread es cero
// y la casa no gana ni pierde — que es lo correcto. Si devuelve algo más por los días que
// la casa estuvo sin la plata, la diferencia aparece como ganancia sin cuenta aparte.

export default function DevolverCheque({ cheque, costo, cuentas, hoy, onCancelar }: {
  cheque: Cheque
  /** Lo que costó el cheque, prorrateado. `null` si no se pudo calcular. */
  costo: number | null
  cuentas: string[]
  hoy: string
  onCancelar: () => void
}) {
  const router = useRouter()
  const [destino, setDestino] = useState<'efectivo' | 'cuenta'>('efectivo')
  const [cuenta, setCuenta] = useState('')
  const [fecha, setFecha] = useState(hoy)
  // Arranca en lo que costó. Sin ese dato queda vacío: poner el nominal sería proponer
  // cobrarle de más a un cliente que no hizo nada mal.
  const [importe, setImporte] = useState(costo != null ? String(Math.round(costo * 100) / 100) : '')
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const monto = Number(importe.replace(',', '.'))
  const valido = monto > 0 && monto <= cheque.importe
    && (destino === 'efectivo' || !!cuenta)
  const diferencia = costo != null && monto > 0 ? monto - costo : null

  async function enviar() {
    if (enviando) return
    setEnviando(true); setError(null)
    try {
      const r = await fetch('/api/cheques/devolver', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: cheque.id, destino, cuenta: destino === 'cuenta' ? cuenta : undefined,
          fecha, importe: monto,
        }),
      })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) { setError(j.error || 'No se pudo registrar la devolución'); return }
      router.refresh()
      onCancelar()
    } catch {
      setError('No se pudo conectar. Probá de nuevo.')
    } finally {
      setEnviando(false)
    }
  }

  return (
    <div className="card" style={{ borderColor: '#8a94a6' }}>
      <div className="card-h">
        <div className="card-t">Devolver al cliente</div>
        <div style={{ fontSize: 12, color: 'var(--muted)' }}>
          Nominal {pesos(cheque.importe)}
          {costo != null && ` · costó ${pesos(costo)}`}
        </div>
      </div>

      <div style={{ padding: '4px 16px 16px', display: 'flex', flexDirection: 'column', gap: 14 }}>

        <div style={{ display: 'grid', gap: 8, gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))' }}>
          {([
            ['efectivo', 'Repone en efectivo', 'La plata vuelve a la caja'],
            ['cuenta', 'Debitar en cuenta', 'Queda debiendo en su cuenta corriente'],
          ] as const).map(([clave, titulo, detalle]) => (
            <button key={clave} type="button" onClick={() => setDestino(clave)}
              style={{
                textAlign: 'left', padding: '10px 12px', borderRadius: 9, cursor: 'pointer',
                border: `1.5px solid ${destino === clave ? '#64748b' : 'var(--ring)'}`,
                background: destino === clave ? '#f1f5f9' : 'var(--card)',
                fontFamily: 'inherit',
              }}>
              <div style={{ fontSize: 13, fontWeight: 600 }}>{titulo}</div>
              <div style={{ fontSize: 11.5, color: 'var(--muted)', marginTop: 1 }}>{detalle}</div>
            </button>
          ))}
        </div>

        <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))' }}>
          <div>
            <label className="label" htmlFor="dv-fecha">Fecha</label>
            <input id="dv-fecha" type="date" className="input" max={hoy}
              value={fecha} onChange={e => setFecha(e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="dv-importe">Lo que te devuelve</label>
            <input id="dv-importe" type="number" step="0.01" min="0" max={cheque.importe}
              className="input" value={importe} onChange={e => setImporte(e.target.value)} />
            <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 3 }}>
              {monto > cheque.importe
                ? 'No puede superar el nominal'
                : costo == null
                  ? 'No se encontró la operación que lo trajo: poné el importe a mano'
                  : diferencia === null || Math.abs(diferencia) < 0.005
                    ? 'Devuelve lo que se le adelantó: no hay resultado'
                    : diferencia > 0
                      ? `Ganás ${pesosExacto(diferencia)} por los días que estuviste sin la plata`
                      : `Resignás ${pesosExacto(-diferencia)} sobre lo que le adelantaste`}
            </div>
          </div>
          {destino === 'cuenta' && (
            <div>
              <label className="label">Cuenta a debitar</label>
              <SelectBuscable opciones={cuentas} value={cuenta} onChange={setCuenta} />
            </div>
          )}
        </div>

        {error && <div className="banner banner-warn">{error}</div>}

        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <button className="btn-primary" disabled={!valido || enviando} onClick={enviar}>
            {enviando ? 'Registrando…' : 'Devolver'}
          </button>
          <button className="chip" disabled={enviando} onClick={onCancelar}>Cancelar</button>
          <span style={{ fontSize: 12, color: 'var(--muted)' }}>
            El cheque sale de la cartera y no vuelve.
          </span>
        </div>
      </div>
    </div>
  )
}
