'use client'

/**
 * Qué entra en el resultado: cuenta corriente, gastos y transferencias.
 *
 * ── POR QUÉ ESTÁ ACÁ Y NO EN CADA PANTALLA (17/12/2026) ────────────────────
 * Estos tres controles existían en Ganancias y en Origen por separado, y habían quedado
 * distintos sin que nadie lo decidiera: en Ganancias eran tres bloques con interruptores
 * y textos largos; en Origen, un bloque llamado "Qué entra en la cuenta" con tres chips y
 * una línea. Mismo efecto sobre el número, dos presentaciones.
 *
 * Es el mismo problema que ya resolvió `ganancias-composicion.ts` con las fórmulas: dos
 * copias se desincronizan, y la primera corrección entra en una sola sin que nada falle,
 * porque las dos siguen mostrando algo plausible.
 *
 * El par de monedas y las operaciones incluidas NO están acá: esos sí son propios de
 * Ganancias, que calcula de a una moneda por vez.
 */
export default function QueEntra({ cc, gastos, transferencias, onCc, onGastos, onTransferencias }: {
  cc: boolean
  gastos: boolean
  transferencias: boolean
  onCc: (v: boolean) => void
  onGastos: (v: boolean) => void
  onTransferencias: (v: boolean) => void
}) {
  return (
    <>
      <div className="card param">
        <p className="param-name">Cuentas corrientes</p>
        <label className="switch">
          <input type="checkbox" checked={cc} onChange={e => onCc(e.target.checked)} />
          <span className="track" />Incluir operaciones por cta cte
        </label>
        <div className="param-what">
          Qué modifica: <b>si lo comprado/vendido por cuenta corriente suma al volumen</b>.
          Por defecto se incluye.
        </div>
      </div>

      <div className="card param">
        <p className="param-name">Gastos</p>
        <label className="switch">
          <input type="checkbox" checked={gastos} onChange={e => onGastos(e.target.checked)} />
          <span className="track" />Descontar gastos del período
        </label>
        <div className="param-what">
          Qué modifica: <b>si el número grande resta los gastos</b>. Apagado muestra la
          ganancia bruta.
        </div>
      </div>

      <div className="card param">
        <p className="param-name">Transferencias</p>
        <label className="switch">
          <input type="checkbox" checked={transferencias}
            onChange={e => onTransferencias(e.target.checked)} />
          <span className="track" />Sumar el resultado de las transferencias
        </label>
        <div className="param-what">
          Qué modifica: <b>si el número grande incluye las transferencias</b> (las operaciones
          marcadas con Op = T). Su ganancia es lo que ENTRA menos lo que SALE de cada par, sin
          calce ni spread: no tienen pata en pesos y por eso no entran en el cálculo de
          compras y ventas. El neto se convierte a pesos con la cotización del período.
          Solo cuentan las que tienen <b>sus dos puntas cargadas</b>; las que están a medio
          cargar se muestran aparte como transferencias en curso y este interruptor no las toca.
        </div>
      </div>
    </>
  )
}
