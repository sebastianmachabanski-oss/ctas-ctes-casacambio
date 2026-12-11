'use client'
import { useEffect } from 'react'
import Link from 'next/link'
import { resumenCriterio, type CriterioCasa } from '@/lib/ganancias-criterio'

/**
 * El panel de configuración de Ganancias, compartido por las tres pantallas.
 *
 * ── POR QUÉ ES UNO SOLO ────────────────────────────────────────────────────
 * Cada vista tiene sus propios ajustes —qué operaciones entran, qué moneda se mira, si
 * cuentan las de cuenta corriente— y todas comparten uno: el criterio con el que se
 * valúa el stock.
 *
 * Ese criterio estuvo un rato como botón suelto al lado de las vistas porque el panel
 * existía solo en la primera pantalla, y desde las otras dos no había forma de llegar.
 * Arreglar eso era hacer que el panel existiera en las tres, no sacar el criterio de
 * adentro: un segundo botón de configuración al lado del primero es otra cosa que hay
 * que aprender.
 *
 * Los ajustes propios de cada pantalla llegan como `children`; el criterio va siempre al
 * final, separado, porque es lo único que se guarda y lo único que le cambia el número a
 * las demás.
 */

/** El chip que abre el panel. Va donde cada pantalla lo necesite. */
export function BotonConfig() {
  return (
    <button className="chip" onClick={() => document.body.classList.add('cfg-open')}>
      ⚙ Configuración
    </button>
  )
}

export default function DrawerConfig({ criterio, children }: {
  /** El criterio vigente, para decir cuál rige sin tener que ir a mirarlo. */
  criterio: CriterioCasa
  /** Los ajustes propios de la pantalla. Puede no haber ninguno. */
  children?: React.ReactNode
}) {
  const cerrar = () => document.body.classList.remove('cfg-open')

  useEffect(() => {
    const onEsc = (e: KeyboardEvent) => { if (e.key === 'Escape') cerrar() }
    window.addEventListener('keydown', onEsc)
    return () => { window.removeEventListener('keydown', onEsc); cerrar() }
  }, [])

  return (
    <>
      <div className="cfg-scrim" onClick={cerrar} />
      <aside className="cfg-drawer" role="dialog" aria-modal="true"
        aria-label="Configuración del cálculo">
        <div className="cfg-head">
          <b>Configuración del cálculo</b>
          <button className="xbtn" onClick={cerrar} aria-label="Cerrar">✕</button>
        </div>
        <div className="cfg-scroll">
          {children}

          {/* EL CRITERIO, al final y marcado. Todo lo de arriba se prueba y se pierde al
              cerrar; esto se guarda y le cambia el número a las tres pantallas. Por eso
              es un enlace y no un control más: el paso de más es la diferencia entre
              probar y decidir. */}
          <div className="card param" style={{ borderLeft: '3px solid var(--brand)' }}>
            <p className="param-name">Criterio de valuación del stock</p>
            <div className="param-what" style={{ marginBottom: 10 }}>
              Lo de arriba es para mirar: se pierde al recargar y solo lo ves vos. Esto se
              guarda, rige en <b>las tres pantallas</b> de Ganancias y queda registrado en
              Auditoría.
              <br />
              Hoy rige: <b>{resumenCriterio(criterio)}</b>.
            </div>
            <Link href="/dashboard/ganancias/criterio" className="chip chip-accion"
              onClick={cerrar}>
              Cambiar el criterio
            </Link>
          </div>
        </div>
      </aside>
    </>
  )
}
