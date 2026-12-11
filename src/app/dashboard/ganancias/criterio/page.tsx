import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { veGanancias } from '@/lib/roles'
import { hoyArgentina } from '@/lib/periodos'
import { cargarCriterio, cargarCierres } from '@/lib/ganancias-datos'
import CriterioView from '@/components/ganancias/CriterioView'
import Link from 'next/link'

/**
 * Dónde la casa elige cómo valuar su stock (11/12/2026).
 *
 * Hasta ahora el criterio era estado de React en el drawer de Ganancias: se perdía al
 * recargar, era por navegador, y las otras dos pantallas lo ignoraban. Acá se decide una
 * vez, queda en `app_config` y lo leen las tres.
 *
 * El drawer de Ganancias sigue existiendo y sigue sirviendo para lo mismo que antes:
 * probar un supuesto sin cambiarle el número a nadie.
 */
export const dynamic = 'force-dynamic'

export default async function CriterioPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const { data: profileData } = await supabase
    .from('profiles').select('rol').eq('id', user.id).single()
  const rol = (profileData as { rol: string } | null)?.rol

  // El mismo corte que el resto de Ganancias: quien no puede ver el resultado tampoco
  // decide cómo se calcula.
  if (!veGanancias(rol)) {
    return (
      <div className="p-4 md:p-6 space-y-4 max-w-3xl">
        <div className="card p-8 text-center space-y-3">
          <p className="text-4xl">🔒</p>
          <p className="font-semibold text-gray-900">Acceso restringido</p>
          <p className="text-sm text-gray-500 max-w-md mx-auto">
            El criterio de valuación es parte de Ganancias, un módulo exclusivo del rol{' '}
            <b>Superadmin</b>.
          </p>
        </div>
      </div>
    )
  }

  // Los cierres de HOY, solo para mostrar a qué valor se valuaría si se eligiera
  // "a cotización de cierre". No se usan para calcular nada en esta pantalla.
  const hoy = hoyArgentina()
  const [criterio, cierres] = await Promise.all([
    cargarCriterio(supabase),
    cargarCierres(supabase, hoy),
  ])

  return (
    <CriterioView
      nav={
        <Link href="/dashboard/ganancias" className="chip">← Volver a Ganancias</Link>
      }
      inicial={criterio}
      cierres={cierres}
    />
  )
}
