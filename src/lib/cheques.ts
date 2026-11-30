/**
 * Cheques: estados, vencimientos y concentración.
 *
 * Vive en `lib` y no en el componente por la misma razón que `posicion.ts` y
 * `ganancias-tt.ts`: son cuentas que se tienen que poder correr sin montar un navegador.
 * Las valida `scripts/validar-cheques.mts`.
 *
 * El modelo de datos está en `migrations/2026-11-22_cheques.sql` y los flujos en
 * `docs/CHEQUES.md`.
 */

export const ESTADOS = [
  'en_cartera', 'depositado', 'acreditado', 'rechazado', 'endosado', 'devuelto',
  'incobrable', 'vendido',
] as const
export type Estado = typeof ESTADOS[number]

export const ESTADO_LABEL: Record<Estado, string> = {
  en_cartera: 'En cartera',
  depositado: 'Depositado',
  acreditado: 'Acreditado',
  rechazado: 'Rechazado',
  endosado: 'Endosado',
  devuelto: 'Devuelto',
  incobrable: 'Incobrable',
  vendido: 'Vendido',
}

/**
 * LA MÁQUINA DE ESTADOS, en un solo lugar.
 *
 * La pantalla ofrece como botones exactamente lo que esta tabla permite, así que no
 * existe un botón que lleve a un estado inválido. Si mañana hay que admitir otro camino,
 * se agrega acá y la pantalla lo muestra sola.
 */
export const TRANSICIONES: Record<Estado, readonly Estado[]> = {
  // `acreditado` directo desde cartera es el COBRO POR VENTANILLA (27/11/2026): el cheque
  // se cobra el día de pago sin pasar por el banco. Antes la máquina asumía que todo
  // cheque se depositaba, y para registrar un cobro de ventanilla había que marcarlo
  // depositado primero — un hecho que no ocurrió, mintiendo en el historial.
  // `vendido` es el REDESCUENTO: volver a descontar el cheque en otra financiera. Se
  // llega por Nueva operación (VENTA de CHEQUES), no por un botón de la ficha — ver
  // SOLO_POR_OPERACION más abajo.
  en_cartera: ['depositado', 'acreditado', 'endosado', 'devuelto', 'vendido'],
  // Un cheque depositado se acredita o rebota: no hay tercera opción.
  depositado: ['acreditado', 'rechazado'],
  // Las salidas del rechazo (27/11/2026). El rechazo en sí NO mueve plata: el cheque
  // todavía puede reintentarse, no pasó nada definitivo. La plata se mueve al RESOLVERLO,
  // que es un segundo momento:
  //   · reintentar        → `depositado`, sin plata
  //   · repone en efectivo → `devuelto`, el cheque sale contra caja
  //   · se lo debito       → `devuelto`, el cheque sale y la cuenta del cliente se debita
  //   · canje por otro     → `devuelto`, sale el viejo y entra el nuevo
  //   · nadie lo levanta   → `incobrable`, el cheque se da de baja contra pérdida
  rechazado: ['depositado', 'devuelto', 'incobrable'],
  // Acreditado dejó de ser terminal el 27/11/2026, cuando pasó a generar el movimiento de
  // plata. Antes un clic equivocado solo ponía mal un estado; ahora mete dinero en la
  // caja, y una operación que mueve plata sin forma de deshacerse se arregla tocando la
  // base. Deshacer borra el movimiento y devuelve el cheque DE DONDE VINO: a `depositado`
  // si se cobró por banco, a `en_cartera` si fue por ventanilla. Por eso los dos destinos.
  acreditado: ['depositado', 'en_cartera'],
  // Endosado dejó de ser terminal el 30/11/2026. El endosante responde solidariamente:
  // si el cheque rebota después de entregarlo, el que lo recibió se lo reclama a la casa
  // y hay que poder registrarlo. Antes no había forma, y el reclamo vivía en un mail.
  endosado: ['rechazado'],
  // Vendido rebota igual que endosado: la casa firmó al dorso para entregarlo, así que
  // responde solidariamente y se lo pueden volver.
  vendido: ['rechazado'],
  devuelto: [],
  // Dar de baja un cheque mueve plata, así que tiene que poder deshacerse: vuelve al
  // rechazo del que vino y se borran las dos filas de la baja.
  incobrable: ['rechazado'],
}

/**
 * Los destinos que se confirman antes de aplicarse desde la ficha.
 *
 * Son los que mueven plata **con un solo clic**, sin un panel de por medio que ya obligue
 * a mirar lo que se está haciendo. El endoso, la venta y la devolución también mueven
 * plata pero piden importe, fecha y contrapartida en un formulario: ahí el formulario ES
 * la confirmación y pedir otra sería un aviso que se tilda sin leer.
 *
 * Hasta el 27/11/2026 se confirmaba lo que no se podía deshacer, que era un buen criterio
 * cuando ninguna transición tocaba la caja.
 */
export const MUEVE_PLATA: readonly Estado[] = ['acreditado', 'incobrable', 'vendido']
export const muevePlata = (e: Estado): boolean => MUEVE_PLATA.includes(e)

/**
 * Estados a los que NO se llega desde la ficha, aunque la máquina los permita.
 *
 * La línea que ordena el circuito: cuando el cheque es la MERCADERÍA de un intercambio
 * que se está decidiendo ahora —comprarlo, venderlo, entregarlo como pago de una compra
 * de moneda— eso es una operación y se carga en Nueva operación, donde el motor calcula
 * las dos patas. Cuando el cheque es un INSTRUMENTO al que le pasó algo —se depositó, el
 * banco lo acreditó, rebotó— eso se marca en la cartera.
 *
 * `vendido` es lo primero: el redescuento es un intercambio. Ofrecerlo como botón de la
 * ficha obligaría a inventar una segunda forma de registrar la misma operación, con su
 * propio cálculo, que es exactamente como se desincronizan dos números.
 *
 * `endosado` queda afuera por otro motivo: SÍ se hace desde la ficha, pero por un panel
 * que pregunta contra qué se pagó, no por un botón que solo cambie el estado.
 */
export const SOLO_POR_OPERACION: readonly Estado[] = ['vendido']
export const soloPorOperacion = (e: Estado): boolean => SOLO_POR_OPERACION.includes(e)

/**
 * El concepto con el que se registra la baja de un incobrable.
 *
 * Va en el campo CLIENTE del gasto, que es por donde la pantalla de Gastos busca y
 * agrupa. Sin un concepto fijo, la pérdida por cheques quedaría mezclada con el alquiler
 * y los sueldos, y dejaría de poder consultarse — que es justo el número que justifica
 * medir la concentración por librador.
 */
export const CONCEPTO_INCOBRABLE = 'CHEQUE INCOBRABLE'

/**
 * Con quién se liquida un cobro cuando el cheque no tiene banco cargado.
 *
 * Vive acá y no en `cheques-movimiento.ts` porque ESTE archivo es puro: no toca la base ni
 * importa nada de Node. El otro usa `node:crypto` y, en cuanto una pantalla de cliente lo
 * importaba aunque fuera por esta constante, el bundle del navegador se rompía
 * (`UnhandledSchemeError`). La frontera entre lo que corre en los dos lados y lo que corre
 * solo en el servidor pasa por acá.
 */
export const CLIENTE_SIN_BANCO = 'COBRO DE CHEQUES'

/**
 * De dónde venía el cheque antes de su estado actual, según el historial.
 *
 * Lo usa el deshacer: un cobro se revierte al estado del que vino, que no siempre es el
 * mismo. Si se depositó y el banco acreditó, vuelve a `depositado`; si se cobró por
 * ventanilla, vuelve a `en_cartera`. Mandarlo siempre a `depositado` inventaría un
 * depósito que nunca ocurrió.
 *
 * `eventos` viene del más viejo al más nuevo, como lo arma la ficha. Devuelve `null` si
 * no hay de dónde volver —un solo evento— o si ese estado ya no es un destino válido,
 * y entonces quien llama decide; no se adivina.
 */
export function estadoAnterior(
  eventos: readonly { estado: Estado }[],
  desde: Estado,
): Estado | null {
  if (eventos.length < 2) return null
  const previo = eventos[eventos.length - 2].estado
  return puedeIr(desde, previo) ? previo : null
}

export const esTerminal = (e: Estado): boolean => TRANSICIONES[e].length === 0
export const puedeIr = (desde: Estado, hasta: Estado): boolean =>
  TRANSICIONES[desde].includes(hasta)

/**
 * Los estados que siguen siendo cartera: lo que todavía puede cobrarse o rebotar.
 * Lo acreditado, endosado y devuelto ya no se mira — por eso el índice de la base
 * también es parcial sobre estos dos.
 */
export const ACTIVOS: readonly Estado[] = ['en_cartera', 'depositado']
export const esActivo = (e: Estado): boolean => ACTIVOS.includes(e)

/**
 * Los estados en los que el cheque TODAVÍA ES UN RIESGO: la cartera más los rechazados.
 *
 * Un rechazado no es cartera —no se espera cobrarlo por el circuito normal— pero la plata
 * sigue afuera y el librador sigue debiendo. Para medir exposición hay que contarlo, y es
 * justamente el librador del que habría que desconfiar.
 *
 * Esto corrige un error del 27/11/2026: la pantalla le pasaba a `concentracionPorLibrador`
 * los activos Y los rechazados, pero la función descartaba los rechazados por dentro. La
 * intención del llamador era la correcta; la que estaba mal era la función.
 */
export const esRiesgo = (e: Estado): boolean => esActivo(e) || e === 'rechazado'

/**
 * Cuántos días después de la fecha de pago se sigue contando un endosado como riesgo.
 *
 * La casa NUNCA SE ENTERA de que un cheque endosado se cobró: el papel ya no es suyo y
 * nadie le avisa de un cobro normal. Solo se entera si rebota, porque ahí se lo reclaman.
 * Entonces la regla es por descarte: pasada la fecha de pago más este margen sin que nadie
 * haya vuelto, se asume cobrado.
 *
 * Treinta días es tiempo de sobra para que un rechazo llegue y poco para que el número
 * quede inflado con cheques viejos.
 */
export const DIAS_RECLAMO = 30

/**
 * ¿Este cheque sigue siendo riesgo de la casa?
 *
 * Es la versión por CHEQUE de `esRiesgo`, que mira solo el estado y no alcanza desde el
 * 30/11/2026: un ENDOSADO salió de la cartera pero no necesariamente de la exposición.
 * El endosante responde solidariamente, así que mientras la casa haya quedado como garante
 * y no haya pasado el plazo de reclamo, se lo pueden volver. Sin garantía —o entregado al
 * portador sin firmar— sale de la exposición el mismo día.
 *
 * Vive acá y no en `cheques-endoso.ts` para no armar un ciclo de imports: este archivo es
 * la base y no importa a nadie.
 */
export function siguenSiendoRiesgo(c: Cheque, hoy: string): boolean {
  if (esRiesgo(c.estado)) return true
  // Endosado y vendido son el mismo caso: en los dos la casa firmó al dorso para
  // entregarlo, así que responde solidariamente. Lo que cambia es la operación, no el
  // riesgo.
  if (c.estado !== 'endosado' && c.estado !== 'vendido') return false
  if (c.endoso_con_garantia !== true) return false
  return diasHasta(c.fecha_pago, hoy) + DIAS_RECLAMO >= 0
}

export type Cheque = {
  id: string
  numero: string
  importe: number
  /** YYYY-MM-DD. La fecha a partir de la cual se puede cobrar. */
  fecha_pago: string
  fecha_emision: string | null
  estado: Estado
  tipo: 'papel' | 'echeq'
  librador: string | null
  cuit_librador: string | null
  banco: string | null
  sucursal: string | null
  cuenta: string | null
  cmc7: string | null
  id_echeq: string | null
  archivo_url: string | null
  notas: string | null
  movimiento_id: string
  /**
   * Si la casa quedó como garante al endosarlo. `null` mientras no esté endosado.
   *
   * Decide si el cheque sigue contando como exposición después de salir de la cartera:
   * el endosante responde solidariamente salvo que el endoso sea sin garantía. Ver
   * `cheques-endoso.ts`.
   */
  endoso_con_garantia: boolean | null
}

export type Evento = {
  id: string
  cheque_id: string
  fecha: string
  estado: Estado
  movimiento_id: string | null
  notas: string | null
}

// ── Fechas ────────────────────────────────────────────────────────────────
// Todo son cadenas YYYY-MM-DD y se comparan como cadenas, que para ese formato es lo
// mismo que comparar fechas y no arrastra zonas horarias. Para sumar días sí hace falta
// convertir, y se hace al mediodía UTC para que ningún corrimiento de huso cambie el día.

const aFecha = (iso: string): Date => new Date(iso + 'T12:00:00Z')

export function sumarDias(iso: string, dias: number): string {
  const d = aFecha(iso)
  d.setUTCDate(d.getUTCDate() + dias)
  return d.toISOString().slice(0, 10)
}

/** Días desde hoy hasta la fecha de pago. Negativo si ya pasó, 0 si vence hoy. */
export function diasHasta(fechaPago: string, hoy: string): number {
  return Math.round((aFecha(fechaPago).getTime() - aFecha(hoy).getTime()) / 86_400_000)
}

/** "hoy", "en 3 d", "hace 8 d" — el texto que va al lado de la fecha en el listado. */
export function textoVencimiento(fechaPago: string, hoy: string): string {
  const d = diasHasta(fechaPago, hoy)
  if (d === 0) return 'hoy'
  return d > 0 ? `en ${d} d` : `hace ${-d} d`
}

/**
 * Vencido y todavía en cartera: la plata está parada por olvido. Un cheque YA
 * DEPOSITADO cuya fecha pasó no es esto — está en el circuito bancario, esperando.
 */
export const vencidoSinDepositar = (c: Cheque, hoy: string): boolean =>
  c.estado === 'en_cartera' && c.fecha_pago < hoy

// ── Los cuatro números de arriba de la pantalla ───────────────────────────

export type Grupo = { cheques: number; importe: number }
export type Resumen = {
  vencenHoy: Grupo
  vencenSemana: Grupo
  vencidosSinDepositar: Grupo
  rechazados: Grupo
  enCartera: Grupo
}

const vacio = (): Grupo => ({ cheques: 0, importe: 0 })
const sumar = (g: Grupo, c: Cheque) => { g.cheques++; g.importe += c.importe }

/**
 * `vencenSemana` son los próximos SIETE DÍAS SIN CONTAR HOY: hoy ya tiene su propio
 * número y sumarlo en los dos lados haría que las dos tarjetas no se puedan sumar.
 */
export function resumenCartera(cheques: Cheque[], hoy: string): Resumen {
  const r: Resumen = {
    vencenHoy: vacio(), vencenSemana: vacio(), vencidosSinDepositar: vacio(),
    rechazados: vacio(), enCartera: vacio(),
  }
  const finSemana = sumarDias(hoy, 7)
  for (const c of cheques) {
    if (c.estado === 'rechazado') sumar(r.rechazados, c)
    if (!esActivo(c.estado)) continue
    sumar(r.enCartera, c)
    if (c.fecha_pago === hoy) sumar(r.vencenHoy, c)
    else if (c.fecha_pago > hoy && c.fecha_pago <= finSemana) sumar(r.vencenSemana, c)
    if (vencidoSinDepositar(c, hoy)) sumar(r.vencidosSinDepositar, c)
  }
  return r
}

// ── Concentración por librador ────────────────────────────────────────────

/** Por encima de esto, un solo librador es demasiado de la cartera. */
export const UMBRAL_CONCENTRACION = 0.20

export type Concentracion = {
  librador: string
  cuit: string | null
  cheques: number
  importe: number
  /** Fracción de la cartera activa, 0 a 1. */
  parte: number
  excede: boolean
}

/**
 * Agrupa por librador lo que todavía es riesgo —cartera más rechazados—, de mayor a menor.
 *
 * Agrupa por CUIT cuando está, y por nombre normalizado cuando no: el nombre se tipea a
 * mano y "ACME SA" y "Acme S.A." son el mismo riesgo. Sin esto la concentración se
 * reparte entre variantes de escritura y nunca se enciende la alerta, que es justo lo
 * contrario de lo que se quiere.
 */
export function concentracionPorLibrador(cheques: Cheque[], hoy: string): Concentracion[] {
  const enRiesgo = cheques.filter(c => siguenSiendoRiesgo(c, hoy))
  const total = enRiesgo.reduce((a, c) => a + c.importe, 0)
  const porClave = new Map<string, Concentracion>()

  for (const c of enRiesgo) {
    const nombre = (c.librador ?? '').trim() || 'Sin librador'
    const cuit = (c.cuit_librador ?? '').trim() || null
    const clave = cuit ?? nombre.toUpperCase().replace(/[^A-Z0-9]/g, '')
    let g = porClave.get(clave)
    if (!g) {
      g = { librador: nombre, cuit, cheques: 0, importe: 0, parte: 0, excede: false }
      porClave.set(clave, g)
    }
    g.cheques++
    g.importe += c.importe
  }

  // `Array.from` y no un spread: el target de TypeScript del proyecto no itera Maps.
  const lista = Array.from(porClave.values())
  for (const g of lista) {
    g.parte = total > 0 ? g.importe / total : 0
    g.excede = g.parte > UMBRAL_CONCENTRACION
  }
  return lista.sort((a, b) => b.importe - a.importe)
}

// ── El alta: un cheque tal como lo carga el formulario ───────────────────

export type ChequeNuevo = {
  numero: string
  importe: number
  /** YYYY-MM-DD */
  fecha_pago: string
  fecha_emision: string | null
  librador: string
  cuit_librador: string | null
  banco: string | null
  sucursal: string | null
  cuenta: string | null
  tipo: 'papel' | 'echeq'
  /** Ruta dentro del bucket privado, no una URL. Ver `src/lib/cheques-archivo.ts`. */
  archivo_url: string | null
}

export const chequeNuevoVacio = (): ChequeNuevo => ({
  numero: '', importe: 0, fecha_pago: '', fecha_emision: null,
  librador: '', cuit_librador: null, banco: null, sucursal: null, cuenta: null,
  tipo: 'papel', archivo_url: null,
})

const ES_FECHA = /^\d{4}-\d{2}-\d{2}$/

/**
 * ¿La lista de cheques se puede guardar contra este nominal?
 *
 * Devuelve el motivo del rechazo o `null` si está bien. La usan el FORMULARIO —para
 * avisar mientras se carga— y el SERVIDOR —para no confiar en el navegador—, y es una
 * sola definición justamente para que no se puedan separar.
 *
 * La regla que no se puede aflojar es la última: la suma tiene que dar el nominal de la
 * operación. Es la misma que verifica `cheques_descuadrados()` en la base, y dejarla
 * pasar acá sería sembrar el descuadre que esa función existe para encontrar.
 */
export function validarChequesDelAlta(cheques: ChequeNuevo[], nominal: number): string | null {
  if (!cheques.length) return 'Cargá al menos un cheque'

  for (let i = 0; i < cheques.length; i++) {
    const c = cheques[i]
    const donde = `Cheque ${i + 1}`
    if (!c.numero.trim()) return `${donde}: falta el número`
    if (!(c.importe > 0)) return `${donde}: el importe tiene que ser mayor a cero`
    if (!ES_FECHA.test(c.fecha_pago)) return `${donde}: falta la fecha de pago`
    if (c.fecha_emision && !ES_FECHA.test(c.fecha_emision))
      return `${donde}: la fecha de emisión no es válida`
    if (c.fecha_emision && c.fecha_emision > c.fecha_pago)
      return `${donde}: la fecha de pago no puede ser anterior a la de emisión`
    if (c.tipo !== 'papel' && c.tipo !== 'echeq') return `${donde}: tipo desconocido`
  }

  // Dos veces el mismo número y banco DENTRO DE LA MISMA OPERACIÓN es, casi seguro, la
  // fila duplicada por error. Entre operaciones distintas sí puede pasar de verdad —el
  // mismo número se repite entre bancos, y un rechazado puede volver a entrar—, y por eso
  // la base no lo impide: ahí la pantalla avisa en vez de bloquear.
  const vistos = new Set<string>()
  for (const c of cheques) {
    const clave = `${(c.banco ?? '').trim().toUpperCase()}|${c.numero.trim().toUpperCase()}`
    if (vistos.has(clave))
      return `El cheque ${c.numero.trim()} está cargado dos veces en esta misma operación`
    vistos.add(clave)
  }

  const suma = cheques.reduce((a, c) => a + c.importe, 0)
  if (Math.abs(suma - nominal) > 0.005)
    return `Los cheques suman ${pesosExacto(suma)} y la operación dice ${pesosExacto(nominal)}`

  return null
}

/**
 * ¿Los cheques elegidos para entregar cierran contra la operación?
 *
 * Es la regla espejo de `validarChequesDelAlta`: cuando el cheque ENTRA, su suma tiene que
 * dar el nominal; cuando SALE, la suma de los que se entregan tiene que dar la pata de
 * CHEQUES del movimiento. Si no cierra, la cartera y la caja quedan diciendo cosas
 * distintas sin que nada falle.
 *
 * Devuelve el motivo del rechazo o `null` si está bien. La usan el FORMULARIO —para avisar
 * mientras se carga— y el SERVIDOR —para no confiar en el navegador—, una sola definición
 * para que no se puedan separar.
 */
export function validarChequesEntregados(
  importes: readonly number[],
  montoCheques: number,
): string | null {
  if (!importes.length) return 'Elegí los cheques que entregás'
  const suma = importes.reduce((a, v) => a + (Number(v) || 0), 0)
  if (Math.abs(suma - montoCheques) > 0.005)
    return `Los cheques elegidos suman ${pesosExacto(suma)} y la operación entrega `
      + `${pesosExacto(montoCheques)}`
  return null
}

/** El nominal de la operación: lo que suman los cheques, no un número que se tipea. */
export const sumaDeCheques = (cheques: ChequeNuevo[]): number =>
  cheques.reduce((a, c) => a + (Number(c.importe) || 0), 0)

// ── Formato ───────────────────────────────────────────────────────────────

const nf0 = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 0 })
const nf2 = new Intl.NumberFormat('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export const pesos = (v: number): string => `$ ${nf0.format(Math.round(v))}`
export const pesosExacto = (v: number): string => `$ ${nf2.format(v)}`
export const porcentaje = (v: number): string => `${nf2.format(v * 100)} %`
export const fechaCorta = (iso: string): string =>
  new Date(iso + 'T12:00:00Z').toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', timeZone: 'UTC' })
export const fechaLarga = (iso: string): string =>
  new Date(iso + 'T12:00:00Z').toLocaleDateString('es-AR', { timeZone: 'UTC' })
