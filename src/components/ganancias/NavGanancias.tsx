import Link from 'next/link'

/**
 * Las tres vistas de Ganancias, siempre a la vista.
 *
 * Contestan preguntas distintas y conviene que se note cuáles existen: con un chip
 * suelto en cada pantalla, la tercera no se descubre nunca.
 *
 *   Por moneda  cuánto gané — el detalle del cálculo, una moneda por vez
 *   Origen      de qué está hecho el resultado de este período, todas las monedas
 *   Tablero     cómo viene — trece meses y la comparación
 *
 * El CRITERIO de valuación va aparte, a la derecha y separado: no es una cuarta vista
 * del resultado sino la decisión de cómo se calcula, y afecta a las tres por igual. Al
 * costado y con el engranaje se ve que es de otra clase, pero se alcanza desde
 * cualquiera — antes solo estaba dentro del panel de la primera, y al pasar a otra
 * pantalla no había forma de llegar.
 *
 * Es un componente de servidor a propósito: recibe el query armado en vez de leerlo con
 * `useSearchParams`, que obligaría a envolverlo en Suspense en cada pantalla.
 */

export type VistaGanancias = 'moneda' | 'composicion' | 'tablero'

const VISTAS: [VistaGanancias, string, string][] = [
  ['moneda', '/dashboard/ganancias', 'Por moneda'],
  ['composicion', '/dashboard/ganancias/composicion', 'Origen'],
  ['tablero', '/dashboard/ganancias/tablero', 'Tablero'],
]

export default function NavGanancias({ actual, qs = '' }: {
  actual: VistaGanancias
  /** Query string a arrastrar (sin el '?'), para no perder el período al cambiar de vista. */
  qs?: string
}) {
  return (
    <nav style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}
      aria-label="Vistas de Ganancias">
      {VISTAS.map(([id, href, label]) => (
        id === actual ? (
          <span key={id} className="chip on" aria-current="page">{label}</span>
        ) : (
          <Link key={id} href={qs ? `${href}?${qs}` : href} className="chip">{label}</Link>
        )
      ))}
      <span aria-hidden="true" style={{
        width: 1, alignSelf: 'stretch', minHeight: 20,
        background: 'var(--ring)', margin: '0 4px',
      }} />
      <Link href="/dashboard/ganancias/criterio" className="chip"
        style={{ color: 'var(--ink-2)' }}>
        ⚙ Criterio de valuación
      </Link>
    </nav>
  )
}
