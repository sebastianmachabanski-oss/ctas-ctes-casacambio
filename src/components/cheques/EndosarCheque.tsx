'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import SelectBuscable from '@/components/SelectBuscable'
import { pesos, pesosExacto, type Cheque } from '@/lib/cheques'
import { avisoDeEndoso } from '@/lib/cheques-endoso'

// Endosar un cheque (30/11/2026).
//
// Es una pantalla y no un botón porque hay tres cosas que preguntar y ninguna está en un
// dato previo: a quién, por cuánto, y si la casa queda como garante.
//
// LA GARANTÍA NO ES UN DETALLE
// El endosante responde solidariamente: si el cheque rebota, el que lo recibió se lo
// reclama a la casa, que ya no lo tiene. Entonces un endoso con garantía SIGUE SIENDO
// exposición y tiene que seguir contando en la concentración por librador. Sin garantía
// —o entregado al portador sin firmar— sale el mismo día.

export default function EndosarCheque({ cheque, cuentas, hoy, onCancelar }: {
  cheque: Cheque
  cuentas: string[]
  hoy: string
  onCancelar: () => void
}) {
  const router = useRouter()
  // Los dos destinos. El cheque sale igual en los dos; lo que cambia es contra qué se
  // registra: la cuenta corriente del proveedor, o un gasto de la casa.
  const [destino, setDestino] = useState<'cuenta' | 'gasto'>('cuenta')
  const [cuenta, setCuenta] = useState('')
  const [concepto, setConcepto] = useState('')
  const [fecha, setFecha] = useState(hoy)
  const [importe, setImporte] = useState(String(cheque.importe))
  const [conGarantia, setConGarantia] = useState(true)
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const monto = Number(importe.replace(',', '.'))
  const aQuien = destino === 'gasto' ? concepto.trim() : cuenta
  const valido = !!aQuien && monto > 0 && monto <= cheque.importe
  const aviso = avisoDeEndoso(cheque)

  async function enviar() {
    if (enviando) return
    setEnviando(true); setError(null)
    try {
      const r = await fetch('/api/cheques/endosar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: cheque.id, destino, cuenta: aQuien, fecha, importe: monto, conGarantia,
        }),
      })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) { setError(j.error || 'No se pudo registrar el endoso'); return }
      router.refresh()
      onCancelar()
    } catch {
      setError('No se pudo conectar. Probá de nuevo.')
    } finally {
      setEnviando(false)
    }
  }

  return (
    <div className="card" style={{ borderColor: '#7c3aed' }}>
      <div className="card-h">
        <div className="card-t">Endosar a un tercero</div>
        <div style={{ fontSize: 12, color: 'var(--muted)' }}>Nominal {pesos(cheque.importe)}</div>
      </div>

      <div style={{ padding: '4px 16px 16px', display: 'flex', flexDirection: 'column', gap: 14 }}>

        {/* El límite del BCRA. Avisa y deja seguir: el dato puede estar incompleto y
            frenar una operación legítima sobre algo incierto es peor que informar. */}
        {aviso && <div className="banner banner-warn">{aviso}</div>}

        <div style={{ display: 'grid', gap: 8, gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))' }}>
          {([
            ['cuenta', 'A una cuenta corriente', 'Le cancelás saldo a un proveedor'],
            ['gasto', 'Para pagar un gasto', 'Alquiler, servicios, lo que sea'],
          ] as const).map(([clave, titulo, detalle]) => (
            <button key={clave} type="button" onClick={() => setDestino(clave)}
              style={{
                textAlign: 'left', padding: '10px 12px', borderRadius: 9, cursor: 'pointer',
                border: `1.5px solid ${destino === clave ? '#7c3aed' : 'var(--ring)'}`,
                background: destino === clave ? '#f6f2fe' : 'var(--card)',
                fontFamily: 'inherit',
              }}>
              <div style={{ fontSize: 13, fontWeight: 600 }}>{titulo}</div>
              <div style={{ fontSize: 11.5, color: 'var(--muted)', marginTop: 1 }}>{detalle}</div>
            </button>
          ))}
        </div>

        <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))' }}>
          <div>
            <label className="label" htmlFor={destino === 'gasto' ? 'en-concepto' : undefined}>
              {destino === 'gasto' ? 'Concepto del gasto' : 'A quién'}
            </label>
            {destino === 'gasto' ? (
              <input id="en-concepto" className="input" value={concepto}
                onChange={e => setConcepto(e.target.value)}
                placeholder="ALQUILER, SERVICIOS…" />
            ) : (
              <SelectBuscable opciones={cuentas} value={cuenta} onChange={setCuenta} />
            )}
            <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 3 }}>
              {destino === 'gasto'
                ? 'Con este nombre lo vas a buscar en Gastos'
                : 'Se le cancela saldo en su cuenta corriente'}
            </div>
          </div>
          <div>
            <label className="label" htmlFor="en-fecha">Fecha</label>
            <input id="en-fecha" type="date" className="input" max={hoy}
              value={fecha} onChange={e => setFecha(e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="en-importe">Valor que te reconocen</label>
            <input id="en-importe" type="number" step="0.01" min="0" max={cheque.importe}
              className="input" value={importe} onChange={e => setImporte(e.target.value)} />
            <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 3 }}>
              {monto > cheque.importe
                ? 'No puede superar el nominal'
                : monto > 0 && monto < cheque.importe
                  ? `Te lo toman con una quita de ${pesosExacto(cheque.importe - monto)}`
                  : 'Arranca en el nominal del cheque'}
            </div>
          </div>
        </div>

        <div style={{
          border: '1px solid var(--ring)', borderRadius: 9, padding: '11px 13px',
          display: 'flex', flexDirection: 'column', gap: 7,
        }}>
          <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 13 }}>
            <input type="checkbox" checked={conGarantia} style={{ marginTop: 2 }}
              onChange={e => setConGarantia(e.target.checked)} />
            <span>
              <b>Quedás como garante</b>
              <span style={{ display: 'block', fontSize: 11.5, color: 'var(--muted)', marginTop: 1 }}>
                {conGarantia
                  ? 'Si el cheque rebota te lo pueden reclamar. Sigue contando como '
                    + 'exposición tuya y en la concentración por librador.'
                  : 'Endoso sin garantía, o entrega al portador sin firmar. El cheque sale '
                    + 'de tu exposición el mismo día.'}
              </span>
            </span>
          </label>
        </div>

        {error && <div className="banner banner-warn">{error}</div>}

        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <button className="btn-primary" disabled={!valido || enviando} onClick={enviar}>
            {enviando ? 'Registrando…' : 'Endosar'}
          </button>
          <button className="chip" disabled={enviando} onClick={onCancelar}>Cancelar</button>
        </div>
      </div>
    </div>
  )
}
