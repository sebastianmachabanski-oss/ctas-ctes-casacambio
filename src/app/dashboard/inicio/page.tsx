import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import TableroInicio from '@/components/inicio/TableroInicio'
import TransaccionesView from '@/components/transacciones/TransaccionesView'
import RefrescoAutomatico from '@/components/RefrescoAutomatico'
import { traerTransacciones } from '@/lib/consultas/transacciones'
import { esAdmin, esStaff } from '@/lib/roles'

// Desde el 10/9/2026 Inicio es la pantalla OPERATIVA: saldos de caja, cotizaciones y el
// listado completo de transacciones, que dejó de tener pantalla propia en el menú. Los
// reportes de análisis que estaban acá —saldos por cliente y gráficos de dólares— se
// mudaron a Ganancias.
//
// Los parámetros del listado viajan con el prefijo `t` (tdesde, thasta, tpagina, tcli…)
// porque `desde`/`hasta` ya estaban tomados por el período de los saldos. Sin el prefijo,
// filtrar el listado por fecha movería los totales de caja de arriba.

// Siempre se renderiza en el momento: es una pantalla de datos que cambian con cada
// carga. Sin esto, Next puede servir una versión guardada y mostrar información vieja.
export const dynamic = 'force-dynamic'


// Columnas de "calle" (dinero con repartidor asignado). Regla de la planilla: al total
// solo suman los valores POSITIVOS.
const COLS_CALLE = ['pesos', 'cheques', 'dolares', 'euros', 'reales', 'usdt', 'libras'] as const

// Período elegido en el tablero → rango de fechas (hoy en huso de Argentina).
function hoyArgentina(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date())
}
// Períodos de CALENDARIO (pedido 17/7/2026): Día = hoy, Semana = desde el lunes,
// Mes = desde el 1 del mes en curso, Año = desde el 1/1. Así "Mes" coincide con
// filtrar los días del mes actual en la planilla (antes eran ventanas móviles de
// 30/365 días corridos y los totales no cerraban contra el Sheet).
const PERIODOS = ['dia', 'semana', 'mes', 'anio'] as const
function inicioPeriodo(p: string, hoy: string): string {
  if (p === 'semana') {
    const d = new Date(hoy + 'T12:00:00Z')
    d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)) // retrocede al lunes
    return d.toISOString().slice(0, 10)
  }
  if (p === 'mes') return hoy.slice(0, 8) + '01'
  if (p === 'anio') return hoy.slice(0, 5) + '01-01'
  return hoy // dia
}

export default async function InicioPage({
  searchParams,
}: {
  searchParams: {
    p?: string; desde?: string; hasta?: string
    tdesde?: string; thasta?: string; tpagina?: string
    tcli?: string; ttipo?: string; top?: string; tnotas?: string; tautor?: string; tmonto?: string
    tpropio?: string; texterno?: string; tsaldo?: string
  }
}) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')
  const { data: profileData } = await supabase.from('profiles').select('rol, nombre').eq('id', user.id).single()
  const profile = profileData as { rol: string; nombre: string } | null
  if (!profile) redirect('/login')
  if (!esStaff(profile.rol)) redirect('/dashboard/cuenta-corriente')

  // Rango del período: sin parámetros = TODO el historial (situación actual de caja).
  // Con p=dia|semana|mes|anio o desde/hasta, TODOS los reportes se consultan con ese rango.
  const p = searchParams.p ?? ''
  let desde: string | null = null
  let hasta: string | null = null
  if (searchParams.desde || searchParams.hasta) {
    desde = searchParams.desde || null
    hasta = searchParams.hasta || null
  } else if ((PERIODOS as readonly string[]).includes(p)) {
    hasta = hoyArgentina()
    desde = inicioPeriodo(p, hasta)
  }

  // 1) Totales de caja del período (saldo/movimiento por moneda = suma de cada columna).
  const { data: totalesData } = await (supabase as any).rpc('caja_totales', { p_desde: desde, p_hasta: hasta })
  const t = (totalesData ?? {}) as Record<string, number>

  // 2) Total en calle por moneda (solo positivos).
  //
  // Lo suma Postgres en una consulta. Antes se traían las filas de a 1.000 y se sumaban
  // acá: decenas de viajes contra la base en cada carga de la pantalla operativa, que es
  // la que más se abre. El arqueo usa EL MISMO `caja_en_calle`, y eso importa — si cada
  // uno lo calculara por su lado, un día las tarjetas y el arqueo dirían cosas distintas
  // y nadie sabría cuál creer.
  //
  // SI ESTA CONSULTA FALLA, LA PANTALLA NO MUESTRA NÚMEROS.
  // Sin la calle, el "saldo en caja" daría igual al total de la moneda: un número
  // perfectamente creíble y perfectamente equivocado, justo el que se usa para contar
  // la plata. Entre un cartel de error y un importe mal, va el cartel.
  const { data: calleData, error: errCalle } = await (supabase as any).rpc('caja_en_calle')
  const calleRpc = (calleData ?? {}) as Record<string, number>
  const calle: Record<string, number> = {}
  for (const col of COLS_CALLE) calle[col] = Number(calleRpc[col]) || 0

  // 3) El listado de transacciones, con sus propios filtros y su propia paginación.
  const tx = await traerTransacciones(supabase, {
    desde: searchParams.tdesde, hasta: searchParams.thasta, pagina: searchParams.tpagina,
    cli: searchParams.tcli, tipo: searchParams.ttipo, op: searchParams.top,
    notas: searchParams.tnotas, autor: searchParams.tautor, monto: searchParams.tmonto,
    propio: searchParams.tpropio, externo: searchParams.texterno,
    saldo: searchParams.tsaldo,
  })

  // 4) Los arqueos recientes: la línea de "última vez que se cerró la caja" arriba y las
  //    marcas dentro del listado.
  //
  //    Si la tabla todavía no existe —la migración se corre a mano en el editor de
  //    Supabase— la consulta falla, y eso NO puede tumbar la pantalla operativa: sin
  //    arqueos la pantalla es exactamente la de antes.
  const { data: arqueosData } = await (supabase as any)
    .from('arqueos')
    .select('id, fecha, momento, estado, usuario_nombre')
    .order('fecha', { ascending: false })
    .order('momento', { ascending: false })
    .limit(120)
  const arqueos = (arqueosData ?? []) as {
    id: string; fecha: string; momento: string; estado: string; usuario_nombre: string
  }[]

  // "Saldo en caja" = valor en la moneda (el número grande de la tarjeta, del período
  // elegido) − calle: el efectivo físico que debería haber en la caja (fila "Saldo en
  // caja" de la planilla). Coincide con filtrar la planilla por ese mismo período.
  const kpis = [
    { cur: 'Pesos',   col: '#2563eb', caja: t.pesos ?? 0,   calle: calle.pesos,   enCaja: (t.pesos ?? 0) - calle.pesos,     cc: t.cc_pesos ?? 0 },
    { cur: 'Dólares', col: '#16a34a', caja: t.dolares ?? 0, calle: calle.dolares, enCaja: (t.dolares ?? 0) - calle.dolares, cc: t.cc_dolares ?? 0 },
    { cur: 'Euros',   col: '#7c3aed', caja: t.euros ?? 0,   calle: calle.euros,   enCaja: (t.euros ?? 0) - calle.euros,     cc: t.cc_euros ?? 0 },
    { cur: 'Reales',  col: '#eab308', caja: t.reales ?? 0,  calle: calle.reales,  enCaja: (t.reales ?? 0) - calle.reales,   cc: t.cc_reales ?? 0 },
    { cur: 'USDT',    col: '#26a17b', caja: t.usdt ?? 0,    calle: calle.usdt,    enCaja: (t.usdt ?? 0) - calle.usdt,       cc: null },
    { cur: 'Libras',  col: '#be123c', caja: t.libras ?? 0,  calle: calle.libras,  enCaja: (t.libras ?? 0) - calle.libras,   cc: t.cc_libras ?? 0 },
    { cur: 'Cheques', col: '#0d9488', caja: t.cheques ?? 0, calle: calle.cheques, enCaja: (t.cheques ?? 0) - calle.cheques, cc: null },
    { cur: 'Banco',   col: '#8a94a6', caja: t.banco ?? 0,   calle: null,          enCaja: null,                              cc: null },
  ]

  return (
    <>
      {/* Los saldos y el listado se vuelven a pedir cada minuto: con más de un operador
          cargando a la vez, la pantalla de los demás se quedaba vieja sin ninguna señal
          (11/9/2026). El refresco conserva filtros, página y scroll. */}
      <RefrescoAutomatico segundos={60} />

      {errCalle ? (
        <div className="px-4 md:px-6 pt-3">
          <div className="card p-6 text-center text-red-600 text-sm">
            No se pudieron calcular los saldos de caja: {errCalle.message}.
            <div style={{ color: 'var(--muted)', marginTop: 6 }}>
              Los importes no se muestran para no dar un número equivocado. El listado de
              abajo sigue siendo correcto.
            </div>
          </div>
        </div>
      ) : (
      <TableroInicio
        kpis={kpis}
        periodo={(PERIODOS as readonly string[]).includes(p) ? p : ''}
        rDesde={searchParams.desde ?? ''}
        rHasta={searchParams.hasta ?? ''}
        ultimoArqueo={arqueos[0] ?? null}
      />
      )}

      {/* El listado arranca donde estaba la banda de cotizaciones, que se mudó a la barra
          superior (10/9/2026): es la razón de ser de la pantalla y tiene que verse sin
          scrollear. Va sin título de sección: la tabla se explica sola y el rótulo eran
          dos renglones menos de listado a la vista. */}
      <div className="px-4 md:px-6 pb-4 md:pb-6">
        {tx.error ? (
          <div className="card p-6 text-center text-red-600 text-sm">
            No se pudieron cargar los movimientos: {tx.error.message}
          </div>
        ) : (
          <TransaccionesView
            ruta="/dashboard/inicio"
            pref="t"
            filtros={tx.filtros}
            totales={tx.totales}
            hayFiltro={tx.hayFiltro}
            clientes={tx.clientes}
            clientesSel={tx.clientesSel}
            movimientos={tx.movimientos}
            saldos={tx.saldos}
            verSaldo={tx.verSaldo}
            arqueos={arqueos}
            puedeEditar={esAdmin(profile.rol)}
            desde={tx.desde}
            hasta={tx.hasta}
            total={tx.total}
            pagina={tx.pagina}
            totalPaginas={tx.totalPaginas}
          />
        )}
      </div>
    </>
  )
}
