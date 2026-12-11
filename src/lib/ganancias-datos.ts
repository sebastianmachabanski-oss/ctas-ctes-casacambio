/**
 * La carga de datos de Ganancias, agregada por día.
 *
 * POR QUÉ ESTÁ ACÁ
 * La usan DOS pantallas —Ganancias y la composición del resultado— y es la parte más
 * fácil de romper sin que se note: una columna que falta en el `select` no da error,
 * devuelve `undefined`, se redondea a cero, y el número en pantalla sigue pareciendo
 * razonable. Ya pasó con `cc_usdt` el 20/11/2026: las operaciones de USDT por cuenta
 * corriente no contaban y nada lo decía.
 *
 * Duplicada en dos páginas, el próximo arreglo entraría en una sola.
 */
import { repartirTT, ttVacio } from '@/lib/ganancias-tt'
import { PARES as CLAVES_PAR } from '@/lib/ganancias-composicion'
import type { DiaAgg, ParAgg, TTAgg, ParKey } from '@/lib/ganancias-composicion'
import { leerCriterio, CLAVE_CRITERIO, type CriterioCasa } from '@/lib/ganancias-criterio'
import {
  cierreDeMercado, DIAS_HACIA_ATRAS, type Cierre, type FilaCierre,
} from '@/lib/cotizaciones/cierre'

const parVacio = (): ParAgg => ({ vC: 0, aC: 0, vV: 0, aV: 0, vCcc: 0, aCcc: 0, vVcc: 0, aVcc: 0 })

/**
 * CHEQUES es el único que solo tiene columna de caja (no existe `cc_cheques`): su pata CC
 * queda siempre en 0, y no es una pérdida, porque en cuenta corriente el cheque se
 * registra igual en la columna CHEQUES con la contrapartida en CC PESOS, así que el margen
 * se mide lo mismo. USDT sí tiene `cc_usdt` desde el 25/8/2026.
 */
const PARES: ['usd' | 'eur' | 'brl' | 'usdt' | 'gbp' | 'chq', string, string][] = [
  ['usd', 'dolares', 'cc_dolares'], ['eur', 'euros', 'cc_euros'], ['brl', 'reales', 'cc_reales'],
  ['usdt', 'usdt', 'cc_usdt'], ['gbp', 'libras', 'cc_libras'], ['chq', 'cheques', 'cc_cheques'],
]

/** Postgrest corta cualquier respuesta en 1.000 filas: todo lo que lea tiene que paginar. */
const PAGE = 1000

export type DatosGanancias = {
  dias: DiaAgg[]
  /** Posición de las patas de transferencia que todavía no encontraron pareja. */
  abiertas: TTAgg
  /** Cuántas patas de transferencia quedaron sin parear. */
  puntasAbiertas: number
  /** Transferencias realizadas EN EL PERÍODO cuyo egreso superó al ingreso (error de carga). */
  paresNegativos: number
}

/**
 * Trae las operaciones del período y las agrega por día.
 *
 * Usa las columnas CALCULADAS por el motor (las mismas que escribe el alta y que traía la
 * planilla), no recalcula nada: la exactitud contra el Sheet depende de eso.
 */
export async function cargarGanancias(
  supabase: any, ini: string, fin: string,
): Promise<DatosGanancias> {
  // ── Compras, ventas y gastos del período ─────────────────────────────────
  const filas: any[] = []
  for (let from = 0; ; from += PAGE) {
    const { data: pg } = await supabase.from('movimientos_caja')
      // `cc_usdt` va en la lista desde el 20/11/2026. Faltaba, y como la pata se lee por
      // nombre de columna, su ausencia no daba error: devolvía `undefined`, que se
      // redondea a 0. Las compras y ventas de USDT por CUENTA CORRIENTE —que existen desde
      // el 25/8/2026— no contaban en Ganancias y no había nada en pantalla que lo dijera.
      .select('fecha,operacion,pesos,cheques,dolares,euros,reales,usdt,libras,cc_pesos,cc_dolares,cc_euros,cc_reales,cc_usdt,cc_libras')
      .in('operacion', ['COMPRA', 'VENTA', 'GASTOS'])
      // Las transferencias se miden con su propia regla (más abajo), no con el calce de
      // compras y ventas. Si alguna vez una COMPRA se marcara con T, contarla en los dos
      // lados la duplicaría. Va con `or` y no con `neq` porque `op` es NULL en casi todo el
      // histórico y un `neq` dejaría afuera justamente esas filas.
      .or('op.is.null,op.neq.T')
      .gte('fecha', ini)
      .lte('fecha', fin)
      .order('fecha', { ascending: true })
      .range(from, from + PAGE - 1)
    const rows = (pg ?? []) as any[]
    filas.push(...rows)
    if (rows.length < PAGE) break
  }

  const porDia = new Map<string, DiaAgg>()
  const diaDe = (f: string): DiaAgg => {
    let d = porDia.get(f)
    if (!d) {
      d = {
        f, usd: parVacio(), eur: parVacio(), brl: parVacio(),
        usdt: parVacio(), gbp: parVacio(), chq: parVacio(),
        g: 0, gcc: 0, tt: ttVacio(),
      }
      porDia.set(f, d)
    }
    return d
  }

  for (const m of filas) {
    const dia = diaDe(m.fecha)
    if (m.operacion === 'GASTOS') {
      // GASTOS solo existe en PESOS (regla del dominio); las columnas ya traen el signo.
      dia.g += Number(m.pesos) || 0
      dia.gcc += Number(m.cc_pesos) || 0
      continue
    }
    for (const [par, col, colCC] of PARES) {
      // Pata por caja y pata por cta cte: en una fila solo una tiene valores.
      const patas: [number, number, boolean][] = [
        [Number(m[col]) || 0, Number(m.pesos) || 0, false],
        [Number(m[colCC]) || 0, Number(m.cc_pesos) || 0, true],
      ]
      for (const [vol, ars, esCC] of patas) {
        if (!vol || !ars) continue // no es un cambio de esta moneda contra pesos
        const agg = dia[par]
        if (m.operacion === 'COMPRA' && vol > 0 && ars < 0) {
          if (esCC) { agg.vCcc += vol; agg.aCcc += -ars } else { agg.vC += vol; agg.aC += -ars }
        } else if (m.operacion === 'VENTA' && vol < 0 && ars > 0) {
          if (esCC) { agg.vVcc += -vol; agg.aVcc += ars } else { agg.vV += -vol; agg.aV += ars }
        }
      }
    }
  }

  // ── Transferencias (op = 'T') ────────────────────────────────────────────
  // La ganancia de una transferencia NO sale del calce de compras y ventas: no hay pata en
  // pesos y por lo tanto no hay tasa de la que sacar un spread. Es, simplemente, lo que
  // ENTRA menos lo que SALE de cada par de movimientos — criterio confirmado por el cliente
  // el 1/9/2026.
  //
  // Se traen TODAS las transferencias hasta el fin del período, no solo las del período:
  // para saber si un grupo tiene sus dos puntas hay que mirar su historia completa. Una
  // punta puede haberse cargado meses antes.
  const filasTT: any[] = []
  for (let from = 0; ; from += PAGE) {
    const { data: pg } = await supabase.from('movimientos_caja')
      .select('id,fecha,notas,operacion,pesos,dolares,euros,reales,usdt,libras,cheques')
      .eq('op', 'T')
      .lte('fecha', fin)
      .order('fecha', { ascending: true })
      .range(from, from + PAGE - 1)
    const rows = (pg ?? []) as any[]
    filasTT.push(...rows)
    if (rows.length < PAGE) break
  }

  // El reparto entre "resultado del período" y "posición abierta" vive en
  // `src/lib/ganancias-tt.ts` para poder validarlo sin montar un navegador ni tener la base
  // delante. Ver scripts/validar-ganancias-tt.mts.
  const { porFecha, abiertas, puntasAbiertas, paresNegativos } = repartirTT(filasTT, ini)
  porFecha.forEach((t, f) => { diaDe(f).tt = t })

  return {
    dias: Array.from(porDia.values()).sort((a, b) => a.f.localeCompare(b.f)),
    abiertas,
    puntasAbiertas,
    // Pares cuyo egreso superó al ingreso. Por definición del negocio no deberían existir
    // (ver ganancias-tt.ts); los que se realizaron DENTRO del período se avisan en pantalla
    // para corregir la carga, en vez de dejarlos diluidos adentro del total.
    paresNegativos: paresNegativos.filter((p: { fecha: string }) => p.fecha >= ini).length,
  }
}

// ── EL CRITERIO DE VALUACIÓN Y LAS COTIZACIONES DE CIERRE (11/12/2026) ─────
//
// Las tres pantallas de Ganancias necesitan lo mismo: cómo valúa la casa, y a qué precio
// cerró cada moneda. Vive acá, al lado de `cargarGanancias`, por la misma razón que esa
// función: duplicado en tres páginas, el próximo arreglo entraría en una sola.

/**
 * El criterio que eligió la casa, de `app_config`.
 *
 * Si la clave no está, o está ilegible, devuelve el estándar: una instalación que nunca
 * configuró nada tiene que ver exactamente los números de antes.
 */
export async function cargarCriterio(supabase: any): Promise<CriterioCasa> {
  const { data } = await supabase
    .from('app_config').select('value').eq('key', CLAVE_CRITERIO).maybeSingle()
  return leerCriterio((data as { value: unknown } | null)?.value)
}

/**
 * La cotización de cierre de cada moneda al día `fin`.
 *
 * Devuelve el mapa completo, con `null` donde no hay de dónde sacarla: las libras, que
 * ninguna fuente publica, y los cheques, que no se valúan a mercado.
 */
export async function cargarCierres(
  supabase: any, fin: string,
): Promise<Record<ParKey, Cierre | null>> {
  // La ventana arranca unos días antes porque un sábado no tiene cotización:
  // `cierreDeMercado` retrocede hasta encontrar la última y avisa cuando lo hace.
  const desde = new Date(`${fin}T12:00:00Z`)
  desde.setUTCDate(desde.getUTCDate() - (DIAS_HACIA_ATRAS + 2))
  const { data } = await supabase
    .from('cotizaciones_mercado')
    .select('fuente,clave,compra,venta,tomada_en')
    .gte('tomada_en', desde.toISOString())
    .lte('tomada_en', `${fin}T23:59:59-03:00`)
    .order('tomada_en', { ascending: true })

  const lecturas = ((data ?? []) as unknown) as FilaCierre[]
  const out = {} as Record<ParKey, Cierre | null>
  for (const par of CLAVES_PAR) out[par] = cierreDeMercado(lecturas, par, fin)
  return out
}

/**
 * Lo mismo que `cargarCierres`, pero para VARIOS cierres de una sola consulta.
 *
 * Lo usa el tablero, que mira trece meses y necesita el cierre de cada uno: ir trece
 * veces a la base para traer lo mismo sería tonto. Devuelve una función que, dado el
 * último día de un mes, da sus supuestos ya armados.
 */
export async function cargarCierresPorMes(
  supabase: any, desdeDia: string, hastaDia: string,
): Promise<(finDeMes: string) => Record<ParKey, Cierre | null>> {
  const desde = new Date(`${desdeDia}T12:00:00Z`)
  desde.setUTCDate(desde.getUTCDate() - (DIAS_HACIA_ATRAS + 2))
  const { data } = await supabase
    .from('cotizaciones_mercado')
    .select('fuente,clave,compra,venta,tomada_en')
    .gte('tomada_en', desde.toISOString())
    .lte('tomada_en', `${hastaDia}T23:59:59-03:00`)
    .order('tomada_en', { ascending: true })

  const lecturas = ((data ?? []) as unknown) as FilaCierre[]
  return (finDeMes: string) => {
    const out = {} as Record<ParKey, Cierre | null>
    for (const par of CLAVES_PAR) out[par] = cierreDeMercado(lecturas, par, finDeMes)
    return out
  }
}

// ── LA TENENCIA (11/12/2026) ───────────────────────────────────────────────
//
// Cuántas unidades de cada moneda tiene la casa a una fecha, acumulado desde el primer
// movimiento. Es lo que el criterio "a cotización de cierre" valúa, en lugar del
// desbalance del período, que no es lo que la casa tiene sino cuánto se desbalanceó.
//
// Sale del RPC `posicion_acumulada` (migrations/2026-12-11_posicion_acumulada.sql) y no
// de los días que ya trae `cargarGanancias`: esos vienen filtrados a COMPRA/VENTA/GASTOS
// y recortados al período, y la tenencia necesita TODAS las operaciones desde siempre —
// un ingreso o un egreso también cambian lo que hay en la caja.

/** La tenencia de una moneda, separada como la separa el resto del sistema. */
export type Tenencia = { caja: number; cc: number }

/** Qué columna de `posicion_acumulada` le corresponde a cada par. */
const COLUMNA_POS: Record<ParKey, [string, string | null]> = {
  usd: ['dolares', 'cc_dolares'],
  eur: ['euros', 'cc_euros'],
  brl: ['reales', 'cc_reales'],
  usdt: ['usdt', 'cc_usdt'],
  gbp: ['libras', 'cc_libras'],
  // CHEQUES no tiene pata de cuenta corriente: en cuenta corriente el cheque se registra
  // en CHEQUES con la contrapartida en CC PESOS. Lo mismo que ya documenta `cargarGanancias`.
  chq: ['cheques', null],
}

/**
 * La tenencia de cada moneda al cierre de `hasta`.
 *
 * Devuelve ceros si el RPC todavía no existe en esta base: una instalación que no corrió
 * la migración tiene que seguir mostrando Ganancias, con el cálculo de antes, en vez de
 * una pantalla rota. Lo que se pierde es la valuación contra la tenencia, y eso la
 * pantalla lo dice.
 */
export async function cargarPosicion(
  supabase: any, hasta: string,
): Promise<Record<ParKey, Tenencia> | null> {
  const { data, error } = await supabase.rpc('posicion_acumulada', { p_hasta: hasta })
  if (error || !data) return null
  const t = data as Record<string, number>
  const out = {} as Record<ParKey, Tenencia>
  for (const par of CLAVES_PAR) {
    const [caja, cc] = COLUMNA_POS[par]
    out[par] = { caja: Number(t[caja]) || 0, cc: cc ? Number(t[cc]) || 0 : 0 }
  }
  return out
}

/**
 * La tenencia con la que abre CADA MES de una ventana.
 *
 * Lo usa el tablero, que mira trece meses y necesita la apertura de cada uno.
 *
 * ── POR QUÉ NO SON TRECE CONSULTAS ─────────────────────────────────────────
 * La primera versión pedía `posicion_acumulada` una vez por mes, en paralelo. Cada una
 * de esas suma la tabla ENTERA desde el primer movimiento, así que eran trece recorridas
 * completas para una sola pantalla: en Netlify el tablero se caía con un error de
 * servidor, y durante la navegación eso se ve como una excepción del navegador, que no
 * dice nada (11/12/2026).
 *
 * Ahora son dos consultas. La posición al abrir la ventana —una sola suma completa— y
 * los movimientos de esos trece meses, que se van acumulando mes a mes acá. La segunda
 * recorre trece meses, no toda la historia, y es la misma ventana que la pantalla ya
 * trae para sus cifras.
 *
 * Se piden TODAS las operaciones, no solo compras y ventas: un ingreso o un egreso
 * también cambian lo que hay en la caja.
 */
export async function cargarPosicionesMensuales(
  supabase: any, desde: string, hasta: string,
): Promise<Record<string, Record<ParKey, Tenencia>> | null> {
  // La apertura del primer mes: todo lo anterior a la ventana, de una sola vez.
  const apertura = new Date(`${desde}T12:00:00Z`)
  apertura.setUTCDate(apertura.getUTCDate() - 1)
  const base = await cargarPosicion(supabase, apertura.toISOString().slice(0, 10))
  if (!base) return null

  const COLS = 'fecha,dolares,euros,reales,usdt,libras,cheques,'
    + 'cc_dolares,cc_euros,cc_reales,cc_usdt,cc_libras'
  const filas: any[] = []
  const PAGE = 1000
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase.from('movimientos_caja')
      .select(COLS).gte('fecha', desde).lte('fecha', hasta)
      .order('fecha', { ascending: true }).range(from, from + PAGE - 1)
    if (error) return null
    const pg = (data ?? []) as any[]
    filas.push(...pg)
    if (pg.length < PAGE) break
  }

  return aperturasPorMes(base, filas, desde, hasta)
}

/**
 * La apertura de cada mes, dada la del primero y los movimientos de la ventana.
 *
 * Está separada de la consulta para poder probarla sin base: es aritmética de fechas y
 * acumulación, que es justo donde se cometen los errores que después no se ven en
 * pantalla porque el número sigue pareciendo razonable.
 */
export function aperturasPorMes(
  base: Record<ParKey, Tenencia>,
  filas: { fecha: string;[col: string]: unknown }[],
  desde: string,
  hasta: string,
): Record<string, Record<ParKey, Tenencia>> {
  // Lo que se movió en cada mes, por moneda.
  const delta = new Map<string, Record<ParKey, Tenencia>>()
  for (const f of filas) {
    const mes = String(f.fecha).slice(0, 7)
    let m = delta.get(mes)
    if (!m) {
      m = {} as Record<ParKey, Tenencia>
      for (const par of CLAVES_PAR) m[par] = { caja: 0, cc: 0 }
      delta.set(mes, m)
    }
    for (const par of CLAVES_PAR) {
      const [caja, cc] = COLUMNA_POS[par]
      m[par].caja += Number(f[caja]) || 0
      if (cc) m[par].cc += Number(f[cc]) || 0
    }
  }

  // Y la apertura de cada mes: la del anterior más lo que se movió en él.
  const out: Record<string, Record<ParKey, Tenencia>> = {}
  let corriente = base
  const meses: string[] = []
  for (let d = new Date(`${desde.slice(0, 7)}-01T12:00:00Z`);
    d.toISOString().slice(0, 7) <= hasta.slice(0, 7);
    d.setUTCMonth(d.getUTCMonth() + 1)) meses.push(d.toISOString().slice(0, 7))

  for (const mes of meses) {
    out[mes] = corriente
    const m = delta.get(mes)
    if (!m) continue
    const siguiente = {} as Record<ParKey, Tenencia>
    for (const par of CLAVES_PAR) {
      siguiente[par] = {
        caja: corriente[par].caja + m[par].caja,
        cc: corriente[par].cc + m[par].cc,
      }
    }
    corriente = siguiente
  }
  return out
}
