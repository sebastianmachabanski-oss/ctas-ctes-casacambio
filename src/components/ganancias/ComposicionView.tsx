'use client'
import { useMemo, useState } from 'react'
import SelectorPeriodo from '@/components/SelectorPeriodo'
import {
  componer, SIMBOLO, type DiaAgg, type ParKey, type Supuesto,
} from '@/lib/ganancias-composicion'
import { describirCriterio, esElPorDefecto, type CriterioCasa } from '@/lib/ganancias-criterio'
import QueEntra from './QueEntra'
import DrawerConfig, { BotonConfig } from './DrawerConfig'

/**
 * De dónde sale la ganancia del período.
 *
 * QUÉ RESUELVE
 * La pantalla de Ganancias contesta "cuánto gané" para UNA moneda por vez, y su número
 * incluye los gastos y las transferencias enteros. Entonces los números de cada moneda no
 * se pueden sumar: hacerlo cuenta los gastos tantas veces como monedas haya. Acá el
 * número grande es el del negocio entero, y debajo se ve qué aportó cada moneda.
 *
 * El cálculo NO está acá: vive en `src/lib/ganancias-composicion.ts`, validado por
 * `scripts/validar-ganancias-composicion.mts`.
 */

const fmt0 = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 0 })
const fmt2 = new Intl.NumberFormat('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const fmt3 = new Intl.NumberFormat('es-AR', { minimumFractionDigits: 3, maximumFractionDigits: 3 })
const ars = (n: number) => `$ ${n < 0 ? '(' + fmt0.format(-n) + ')' : fmt0.format(n)}`
const usd = (n: number) => `US$ ${n < 0 ? '(' + fmt0.format(-n) + ')' : fmt0.format(n)}`

/** Un color por moneda, estable. No codifica estado: solo identifica la serie. */
const COLOR: Record<string, string> = {
  usd: '#16a34a', eur: '#7c3aed', brl: '#a16207',
  usdt: '#0891b2', gbp: '#be185d', chq: '#475569',
}

export default function ComposicionView({
  dias, periodo, fecha, rDesde, rHasta, hoy, nav, supuestos, criterio, tenencia,
}: {
  dias: DiaAgg[]
  periodo: string; fecha: string; rDesde: string; rHasta: string; hoy: string
  /** La navegación entre las tres vistas, armada en el servidor. */
  nav?: React.ReactNode
  /**
   * Cómo valuar el stock de cada moneda, ya resuelto en el servidor con el criterio de
   * la casa y las cotizaciones de cierre del período (11/12/2026).
   *
   * Antes esta pantalla no recibía nada y `componer` caía al supuesto por defecto, así
   * que podía mostrar un número distinto del de Ganancias para el mismo mes.
   */
  supuestos: Record<ParKey, Supuesto>
  criterio: CriterioCasa
  /** La tenencia al abrir el período, por moneda. Vacío si esta base no la tiene. */
  tenencia: Partial<Record<ParKey, { pos0: number; cot0: number }>>
}) {
  const esRango = !!(rDesde && rHasta)
  const [cc, setCc] = useState(true)
  const [gastos, setGastos] = useState(true)
  const [transferencias, setTransferencias] = useState(true)

  const c = useMemo(
    () => componer(dias, { cc, gastos, transferencias, supuestos, tenencia }),
    [dias, cc, gastos, transferencias, supuestos, tenencia],
  )

  // QUÉ CRITERIO SE USÓ. Solo cuando no es el estándar: si fuera siempre, se volvería
  // un cartel que nadie lee, y justo el día que importa pasaría inadvertido.
  const notaCriterio = esElPorDefecto(criterio)
    ? null
    : c.monedas.map(m => `${m.nombre}: ${describirCriterio(criterio, m.par)}`).join(' · ')

  const LEAD: Record<string, string> = {
    dia: 'Resultado del día', semana: 'Resultado de la semana',
    mes: 'Resultado del mes', anio: 'Resultado del año',
  }
  const lead = esRango ? 'Resultado del período' : (LEAD[periodo] ?? 'Resultado del período')
  const sinDatos = c.monedas.length === 0 && c.gastos === 0 && c.transferencias === 0

  // La barra de cada moneda se mide contra el mayor aporte positivo, no contra el
  // subtotal: con una moneda dominante el resto quedaría en un pelo invisible.
  const mayor = Math.max(1, ...c.monedas.map(m => Math.abs(m.aporta)))

  return (
    // `minmax(0, 1fr)` y no `1fr`: sin eso los hijos de una grilla no bajan de su ancho
    // mínimo de contenido y la tabla arrastra la página a lo ancho en el teléfono.
    <div className="px-4 md:px-6 pt-4 pb-6" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 12 }}>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap' }}>
        <SelectorPeriodo
          ruta="/dashboard/ganancias/composicion"
          periodo={periodo} fecha={fecha} rDesde={rDesde} rHasta={rHasta} hoy={hoy}
        />
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          {nav}
          <BotonConfig />
        </div>
      </div>

      {/* El resultado, en las dos monedas */}
      <div className="gn-res">
        <div className="card gn-card">
          <div className="gn-lbl">
            {sinDatos ? 'Sin operaciones en el período' : `${lead} · todas las monedas`}
          </div>
          <div className={`gn-num num ${c.neto >= 0 ? 'pos' : 'neg'}`}>{ars(Math.round(c.neto))}</div>
          <div className="gn-pie">en pesos</div>
        </div>

        <div className="card gn-card">
          <div className="gn-lbl">El mismo resultado, en dólares</div>
          {c.netoUsd === null ? (
            <>
              <div className="gn-num num" style={{ color: 'var(--muted)' }}>—</div>
              <div className="gn-pie">
                no hubo operaciones en dólares en el período de las que tomar la cotización
              </div>
            </>
          ) : (
            <>
              <div className={`gn-num num ${c.netoUsd >= 0 ? 'pos' : 'neg'}`}>{usd(Math.round(c.netoUsd))}</div>
              <div className="gn-pie">
                convertido a <b>$ {fmt3.format(c.cotUsd!)}</b> — cotización promedio de las
                operaciones en dólares del período
              </div>
            </>
          )}
        </div>
      </div>

      {/* Origen del resultado */}
      <div className="card">
        <div className="card-h">
          <span className="card-t">Origen del resultado</span>
          <span style={{ fontSize: 12, color: 'var(--muted)' }}>
            Cada moneda aporta su parte; los gastos y las transferencias se cuentan una sola vez
          </span>
        </div>
        {notaCriterio && (
          <div style={{ padding: '0 16px 10px', fontSize: 12, color: 'var(--muted)' }}>
            Stock valuado con el criterio de la casa — {notaCriterio}
          </div>
        )}

        {/* El cierre va DENTRO de la tabla, en un `tfoot`. Afuera, los importes quedaban
            pegados al borde de la tarjeta y no debajo de la columna "Aporta", que es con
            la que tienen que leerse en vertical. */}
        <div style={{ overflowX: 'auto' }}>
            <table className="cc-tbl densa">
              <thead>
                <tr>
                  <th>Moneda</th>
                  <th>Volumen operado</th>
                  <th>Volumen calzado</th>
                  {/* LOS DOS PRECIOS QUE FORMAN EL SPREAD (17/12/2026).
                      La tabla mostraba la diferencia entre puntas pero no las puntas, y
                      sin ellas no se puede contrastar la ganancia contra el volumen: a
                      cuánto se compró y a cuánto se vendió es la primera pregunta que
                      aparece al mirar este número. El cálculo ya los tenía. */}
                  <th>Compró a</th>
                  <th>Vendió a</th>
                  <th>Spread por unidad</th>
                  <th>Valuación del stock</th>
                  <th>Aporta</th>
                  <th style={{ width: 140 }}>&nbsp;</th>
                </tr>
              </thead>
              <tbody>
                {c.monedas.map(m => (
                  <tr key={m.par}>
                    <td>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                        <span aria-hidden="true" style={{
                          width: 9, height: 9, borderRadius: '50%', flex: 'none',
                          background: COLOR[m.par] ?? 'var(--ink-2)',
                        }} />
                        {m.nombre}
                      </span>
                    </td>
                    {/* Con el símbolo delante, porque la columna mezcla unidades: los
                        cheques se miden en pesos y las divisas en unidades de moneda.
                        Sin él, 11.807.755 de cheques al lado de 589.063 de dólares se
                        lee como si fueran veinte veces más. */}
                    <td className="num" style={{ color: 'var(--muted)' }}>
                      {SIMBOLO[m.par]} {fmt0.format(Math.round(m.operado))}
                    </td>
                    <td className="num">{SIMBOLO[m.par]} {fmt0.format(Math.round(m.calzado))}</td>
                    {/* Un precio en cero no es un precio: significa que de ese lado no
                        hubo operaciones en el período. Se muestra el guion y no "0,00",
                        que se leería como haber comprado regalado. */}
                    <td className="num" style={{ color: 'var(--muted)' }}>
                      {m.t1 > 0 ? `$ ${fmt2.format(m.t1)}` : <span className="zero">—</span>}
                    </td>
                    <td className="num" style={{ color: 'var(--muted)' }}>
                      {m.t2 > 0 ? `$ ${fmt2.format(m.t2)}` : <span className="zero">—</span>}
                    </td>
                    <td className="num">
                      {m.spread === 0
                        ? <span className="zero">—</span>
                        : `$ ${fmt2.format(m.spread)}`}
                    </td>
                    <td className="num" style={{ color: 'var(--muted)' }}>
                      {m.valuacionStock === 0
                        ? <span className="zero">—</span>
                        : ars(Math.round(m.valuacionStock))}
                    </td>
                    <td className={`num ${m.aporta >= 0 ? 'pos' : 'neg'}`} style={{ fontWeight: 700 }}>
                      {ars(Math.round(m.aporta))}
                    </td>
                    <td>
                      {/* La barra es lectura de magnitud, no decoración: el número ya está
                          a la izquierda, esto dice de un vistazo cuál mueve la aguja. */}
                      <span aria-hidden="true" style={{
                        display: 'block', height: 8, borderRadius: 3,
                        width: `${Math.max(2, Math.abs(m.aporta) / mayor * 100)}%`,
                        background: COLOR[m.par] ?? 'var(--ink-2)',
                        opacity: m.aporta >= 0 ? 1 : 0.35,
                      }} />
                    </td>
                  </tr>
                ))}
                {c.monedas.length === 0 && (
                  <tr>
                    <td colSpan={9} style={{ color: 'var(--muted)', fontWeight: 400 }}>
                      No hubo operaciones de cambio en el período.
                    </td>
                  </tr>
                )}
              </tbody>

              {/* El cierre: lo que se cuenta UNA sola vez. Los importes caen bajo la
                  columna "Aporta", que es la que continúan. */}
              <tfoot>
                <Cierre texto="Subtotal por cambio de monedas" valor={c.subtotalMonedas} primera />
                <Cierre
                  texto="Transferencias"
                  nota={transferencias ? 'una sola vez' : 'sin contar'}
                  valor={c.transferencias}
                  apagado={!transferencias}
                />
                <Cierre
                  texto="Gastos"
                  nota={gastos ? 'una sola vez' : 'sin contar'}
                  valor={c.gastos}
                  apagado={!gastos}
                />
                <Cierre texto={lead} valor={c.neto} total />
              </tfoot>
            </table>
        </div>

        <div style={{ padding: '10px 16px 11px', fontSize: 11.5, lineHeight: 1.5, color: 'var(--muted)', borderTop: '1px solid var(--grid)' }}>
          <b style={{ color: 'var(--ink-2)' }}>Operado</b> es todo lo que pasó por la ventanilla,
          compras más ventas. <b style={{ color: 'var(--ink-2)' }}>Calzado</b> es la parte que se
          compró <i>y</i> se vendió: la única que generó spread. La diferencia quedó en stock, y
          el stock se valúa con el supuesto de cada moneda.
        </div>
      </div>

      {/* Los tres interruptores de esta vista viven en el panel, igual que en las otras
          dos pantallas: un solo lugar de configuración en todo Ganancias. */}
      <DrawerConfig criterio={criterio}>
        <QueEntra
          cc={cc} gastos={gastos} transferencias={transferencias}
          onCc={setCc} onGastos={setGastos} onTransferencias={setTransferencias}
        />
      </DrawerConfig>

      {/* Avisos: una moneda con transferencias que no se pudo convertir queda fuera del
          total, y callarlo haría que el número grande esté mal sin ninguna señal. */}
      {c.ttSinCotizacion.length > 0 && (
        <div className="card" style={{ padding: '12px 16px', fontSize: 13, lineHeight: 1.5, borderLeft: '3px solid var(--warn-ink)' }}>
          ⚠️ Hay transferencias en{' '}
          <b>{c.ttSinCotizacion.map(p => SIMBOLO[p]).join(', ')}</b>{' '}
          que no se pudieron pasar a pesos: en el período no hubo compras ni ventas de esas
          monedas de las que tomar una cotización. <b>No están sumadas</b> en el resultado.
        </div>
      )}

      {c.sinMovimiento.length > 0 && c.monedas.length > 0 && (
        <div style={{ fontSize: 11.5, color: 'var(--muted)' }}>
          Sin operaciones en el período: {c.sinMovimiento.map(p => SIMBOLO[p]).join(' · ')}
        </div>
      )}
    </div>
  )
}

/**
 * Una línea del cierre, como fila de la tabla.
 *
 * El concepto ocupa las cinco primeras columnas y el importe cae en la sexta, que es la
 * de "Aporta": así la columna de plata se lee de corrido, de las monedas al total. La
 * séptima —la de las barras— queda vacía a propósito: un subtotal no tiene barra porque
 * no se compara contra las monedas, las resume.
 */
function Cierre({ texto, nota, valor, apagado = false, primera = false, total = false }: {
  texto: string; nota?: string; valor: number
  apagado?: boolean
  /** Primera del cierre: la separa de las monedas con una línea más marcada. */
  primera?: boolean
  /** El resultado final: más grande y en el color del signo. */
  total?: boolean
}) {
  const borde = total || primera ? '2px solid var(--grid)' : undefined
  return (
    <tr style={{ opacity: apagado ? 0.5 : 1 }}>
      {/* Siete, no cinco: la tabla pasó de siete columnas a nueve el 17/12/2026 al sumar
          los dos precios promedio. El texto llega hasta antes de "Aporta", que es la
          columna que estas filas continúan — con el número viejo, los importes del pie
          caían una columna corridos respecto de los de arriba. */}
      <td colSpan={7} style={{
        fontSize: total ? 13.5 : 13, fontWeight: total ? 700 : 400,
        borderTop: borde, padding: total ? '11px 9px' : undefined,
      }}>
        {texto}
        {nota && <span style={{ color: 'var(--muted)', fontWeight: 400 }}> · {nota}</span>}
      </td>
      <td className={`num ${total ? (valor >= 0 ? 'pos' : 'neg') : (valor < 0 ? 'neg' : '')}`} style={{
        fontSize: total ? 16 : 13, fontWeight: total ? 800 : 650, borderTop: borde,
      }}>
        {ars(Math.round(valor))}
      </td>
      <td style={{ borderTop: borde }} />
    </tr>
  )
}
