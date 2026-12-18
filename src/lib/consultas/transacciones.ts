import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Consulta del listado de transacciones.
 *
 * Vive acá y no en la página porque desde el 10/9/2026 el listado se muestra DENTRO de
 * Inicio: la pantalla propia de Transacciones desapareció del menú. Dejar la consulta
 * pegada a una página que ya no se usa era la forma segura de que las dos versiones se
 * separaran con el tiempo.
 */

export const POR_PAGINA = 100

export type ParamsTransacciones = {
  desde?: string; hasta?: string; pagina?: string
  /** '1' para ver el saldo de caja después de cada movimiento. Ver `saldos` abajo. */
  saldo?: string
  cli?: string; tipo?: string; op?: string; notas?: string; autor?: string; monto?: string
  propio?: string; externo?: string
}

/**
 * Valor del filtro de moneda externa para "las que no tienen".
 *
 * INGRESAN, EGRESAN y GASTOS no cambian una moneda por otra, así que no declaran moneda
 * externa. Son una porción grande del listado, y sin esta opción no habría forma de
 * pedirlas: filtrar por cada moneda una por una nunca las traería.
 *
 * El valor guardado para esas filas es `null` en lo cargado desde la app y cadena vacía en
 * parte de lo migrado, así que el filtro contempla las dos formas.
 */
export const SIN_EXTERNA = '(sin)'

/**
 * Une las dos fuentes de nombres del desplegable, sin repetidos y en orden alfabético.
 *
 * Compara SIN distinguir mayúsculas ni espacios de sobra, porque las dos tablas se
 * llenaron por caminos distintos y el mismo nombre puede estar escrito de dos formas. Ante
 * un empate gana el del padrón, que es el que coincide carácter por carácter con lo que
 * hay guardado en los movimientos — y el filtro compara por igualdad exacta.
 */
export function unirPadron(padron: string[], cuentas: string[]): string[] {
  const clave = (n: string) => n.trim().toUpperCase()
  const porClave = new Map<string, string>()
  for (const n of [...padron, ...cuentas]) {
    const nombre = (n ?? '').trim()
    if (!nombre) continue
    if (!porClave.has(clave(nombre))) porClave.set(clave(nombre), nombre)
  }
  return Array.from(porClave.values()).sort((a, b) => a.localeCompare(b, 'es'))
}

export async function traerTransacciones(
  supabase: SupabaseClient<any, any, any>,
  sp: ParamsTransacciones,
) {
  const desde = sp.desde || ''
  const hasta = sp.hasta || ''
  const pagina = Math.max(1, parseInt(sp.pagina ?? '1', 10) || 1)

  // Filtros por columna. Van EN EL SERVIDOR, no sobre la página ya traída: filtrando en
  // el cliente, buscar un cliente mostraba solo sus movimientos dentro de las 100 filas
  // de la página actual y seguía ofreciendo 23 páginas del resto (25/8/2026).
  // Lista de clientes elegidos. Van separados por "|" porque la coma aparece en nombres
  // reales ("PEREZ, JUAN") y rompería el separador.
  const clientesSel = (sp.cli ?? '').split('|').map(c => c.trim()).filter(Boolean)
  const fCli = clientesSel.join('|')
  const fTipo  = (sp.tipo  ?? '').trim()
  const fOp    = (sp.op    ?? '').trim()
  const fNotas = (sp.notas ?? '').trim()
  const fAutor = (sp.autor ?? '').trim()
  const fMonto = (sp.monto ?? '').trim()
  const fPropio  = (sp.propio  ?? '').trim().toUpperCase()
  const fExterno = (sp.externo ?? '').trim().toUpperCase()

  // Un solo lugar arma los filtros: lo usan la consulta de la página y la de los totales.
  // Duplicarlos sería garantizar que en algún momento dejen de coincidir.
  const conFiltros = (columnas: string, opciones?: { count: 'exact' }) => {
    let q = supabase.from('movimientos_caja')
      .select(columnas, opciones)
      .neq('operacion', 'OPERACION?')
    if (desde) q = q.gte('fecha', desde)
    if (hasta) q = q.lte('fecha', hasta)
    // Selección exacta, no búsqueda por texto: el usuario ya eligió de la lista.
    if (clientesSel.length === 1) q = q.eq('cliente', clientesSel[0])
    else if (clientesSel.length > 1) q = q.in('cliente', clientesSel)
    if (fTipo)  q = q.eq('tipo', fTipo)
    if (fOp)    q = q.eq('operacion', fOp)
    if (fPropio) q = q.eq('propio', fPropio)
    if (fExterno) {
      // Las filas sin moneda externa se guardaron de dos maneras: `null` desde la app y
      // cadena vacía en parte de lo migrado. Pedir una sola dejaría afuera a la otra.
      q = fExterno === SIN_EXTERNA.toUpperCase()
        ? q.or('externo.is.null,externo.eq.')
        : q.eq('externo', fExterno)
    }
    if (fNotas) q = q.ilike('notas', `%${fNotas}%`)
    if (fAutor) {
      q = /CARGA/i.test(fAutor)
        ? q.is('creado_por', null)
        : q.or(`creado_por.ilike.%${fAutor}%,editado_por.ilike.%${fAutor}%`)
    }
    if (fMonto) {
      const op = fMonto.match(/^(>=|<=|>|<|=)/)?.[1] ?? '='
      const crudo = fMonto.replace(/^(>=|<=|>|<|=)\s*/, '').replace(/\./g, '').replace(',', '.')
      const val = Number(crudo)
      if (isFinite(val) && crudo !== '') {
        // Se compara el valor ABSOLUTO: los egresos se guardan en negativo.
        if (op === '>')       q = q.or(`monto.gt.${val},monto.lt.${-val}`)
        else if (op === '>=') q = q.or(`monto.gte.${val},monto.lte.${-val}`)
        else if (op === '<')  q = q.lt('monto', val).gt('monto', -val)
        else if (op === '<=') q = q.lte('monto', val).gte('monto', -val)
        else                  q = q.or(`monto.eq.${val},monto.eq.${-val}`)
      }
    }
    return q
  }

  // Padrón para el desplegable del filtro. Paginado: Postgrest corta en 1.000 y hay más
  // clientes que eso, así que sin esto faltarían los del final del abecedario.
  const delPadron: string[] = []
  for (let from = 0; ; from += 1000) {
    const { data } = await supabase.from('clientes')
      .select('nombre').eq('activo', true).order('nombre').range(from, from + 999)
    const filas = (data ?? []) as any[]
    delPadron.push(...filas.map(c => c.nombre))
    if (filas.length < 1000) break
  }

  // Y TAMBIÉN las cuentas corrientes (12/11/2026).
  //
  // El desplegable salía solo de `clientes`, que llena la sincronización desde la
  // planilla. Una cuenta creada DESDE LA APP no pasa por ahí, así que no aparecía en la
  // lista y no había forma de filtrar por ella: el movimiento se veía en el listado y el
  // filtro juraba que no existía. Pasó en producción con dos cuentas.
  //
  // Las dos listas se unen en vez de elegir una: `clientes` tiene los clientes eventuales
  // de las filas de CAJA, que no son cuentas, y `cuentas_corrientes` tiene las cuentas
  // nuevas. Ninguna de las dos sola alcanza.
  const { data: ctas } = await supabase
    .from('cuentas_corrientes').select('nombre').eq('activo', true)
  const clientes = unirPadron(delPadron, ((ctas ?? []) as any[]).map(c => c.nombre))

  /**
   * EL SALDO ACUMULADO OBLIGA A CAMBIAR EL ORDEN (17/12/2026).
   *
   * El orden normal es el de la planilla, y ahí las filas cargadas en la app —sin
   * `fila_sheet`— van todas arriba de todo, cualquiera sea su fecha. Un saldo acumulado
   * sobre ese orden sumaría movimientos de diciembre antes que los de octubre: el
   * número existiría pero no sería ningún saldo.
   *
   * Así que el modo saldo ordena por fecha. Es el mismo orden —al revés— con el que la
   * función `saldos_acumulados` suma, y los dos tienen que seguir coincidiendo: si uno
   * cambia sin el otro, la columna muestra saltos que nunca ocurrieron.
   */
  const verSaldo = sp.saldo === '1'

  let query = conFiltros('*', { count: 'exact' })
  if (verSaldo) {
    query = query
      .order('fecha', { ascending: false })
      .order('fila_sheet', { ascending: false, nullsFirst: false })
      .order('creado_at', { ascending: false, nullsFirst: false })
      .order('id', { ascending: false })
  } else {
    query = query
    // MISMA SECUENCIA QUE LA PLANILLA, dada vuelta: lo más nuevo arriba (25/8/2026).
    //
    // Manda `fila_sheet` —la posición de la fila en la solapa CAJA— y NO la fecha. La
    // planilla es un registro corrido: el orden de carga es el de las filas, y ese es el
    // orden que el negocio reconoce. Ordenar por fecha se despegaba de la planilla en
    // cuanto alguien cargaba una fila con fecha anterior a la de arriba.
    //
    // Los nulos van PRIMERO a propósito: son las transacciones cargadas en la app que
    // todavía no tienen lugar en el Sheet, y tienen que verse arriba de todo. Entre
    // ellas desempata la fecha de carga.
    //
    // Ojo con no invertir estas dos: al sincronizar, las filas que nacieron en la app
    // recuperan su `creado_at` desde la auditoría. Si `creado_at` mandara, esas filas
    // saltarían arriba de toda la planilla aunque ya estén integradas en el Sheet.
    .order('fila_sheet', { ascending: false, nullsFirst: true })
    .order('creado_at', { ascending: false, nullsFirst: false })
  }
  query = query.range((pagina - 1) * POR_PAGINA, pagina * POR_PAGINA - 1)

  // ¿Hay filtro POR COLUMNA? El rango de fechas no cuenta: la pantalla siempre tiene un
  // período puesto (Día/Semana/Mes/Año/Todo), así que contarlo sería decir que siempre
  // hay filtro. Decide si se muestran —y si se calculan— los totales de abajo.
  const hayFiltro = Boolean(
    fCli || fTipo || fOp || fNotas || fAutor || fMonto || fPropio || fExterno)

  // Totales del resultado filtrado COMPLETO. Sumar solo la página respondería otra
  // pregunta: filtrando un cliente, lo que interesa es su total, no el de las 100 filas
  // que entraron en pantalla. Se traen dos columnas y se suman acá; Postgrest no agrega.
  //
  // SOLO CON FILTRO (18/11/2026). Sin filtrar, estos totales son los mismos que ya muestran
  // las tarjetas de arriba, y calcularlos cuesta recorrer TODAS las filas que coinciden, de
  // a mil por vez. Con el período en "Todo" eso es leer la tabla entera en cada carga de la
  // pantalla para repetir un número que ya está a la vista. Filtrando un cliente, en cambio,
  // es justo el dato que no está en ningún otro lado.
  const PAGINA_TOT = 1000
  const totales = { pesos: 0, dolares: 0 }
  if (hayFiltro) {
    for (let from = 0; ; from += PAGINA_TOT) {
      const { data: pg } = await conFiltros('pesos, dolares').range(from, from + PAGINA_TOT - 1)
      const filas = (pg ?? []) as any[]
      for (const f of filas) {
        totales.pesos   += Number(f.pesos) || 0
        totales.dolares += Number(f.dolares) || 0
      }
      if (filas.length < PAGINA_TOT) break
    }
  }

  const { data, count, error } = await query
  const movimientos = (data ?? []) as any[]
  const total = count ?? movimientos.length
  const totalPaginas = Math.max(1, Math.ceil(total / POR_PAGINA))

  /**
   * EL SALDO DE CAJA DESPUÉS DE CADA MOVIMIENTO DE ESTA PÁGINA.
   *
   * Se pide solo para el rango de fechas que la página realmente muestra, no para todo
   * el período: cien filas suelen caer en pocos días, y la función ya suma por su cuenta
   * toda la historia anterior a ese rango. Pedirlo para "Todo" traería decenas de miles
   * de filas para usar cien.
   *
   * Ignora los filtros a propósito: es el saldo de la CAJA. Filtrando un cliente, un
   * acumulado que solo sumara sus operaciones sería un número que no existe en ningún
   * lado. Por eso la función recibe fechas y no la lista de ids.
   *
   * Si el RPC todavía no está en esta base, se devuelve el mapa vacío y la grilla
   * muestra un guion: una pantalla sin la columna es mejor que una pantalla rota.
   */
  const saldos: Record<string, { pesos: number; dolares: number }> = {}
  if (verSaldo && movimientos.length) {
    const fechas = movimientos.map(m => String(m.fecha)).sort()
    const { data: acum } = await (supabase as any).rpc('saldos_acumulados', {
      p_desde: fechas[0], p_hasta: fechas[fechas.length - 1],
    })
    for (const f of ((acum ?? []) as any[])) {
      saldos[String(f.id)] = {
        pesos: Number(f.saldo_pesos) || 0,
        dolares: Number(f.saldo_dolares) || 0,
      }
    }
  }

  return {
    error,
    movimientos,
    /** Saldo de caja después de cada movimiento, por id. Vacío si no se pidió. */
    saldos,
    verSaldo,
    clientes,
    clientesSel,
    totales,
    hayFiltro,
    total,
    pagina,
    totalPaginas,
    desde,
    hasta,
    filtros: {
      cli: fCli, tipo: fTipo, op: fOp, notas: fNotas, autor: fAutor, monto: fMonto,
      propio: fPropio, externo: fExterno,
    },
  }
}
