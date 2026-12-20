/**
 * El arqueo de caja: contar lo que hay y contrastarlo con lo que dice el sistema.
 *
 * ── POR QUÉ ESTÁ EN `lib` Y NO EN EL COMPONENTE ───────────────────────────
 * Mismo criterio que `posicion.ts` y `ganancias-composicion.ts`: son cuentas de plata, y
 * una cuenta de plata que solo vive adentro de un componente no se puede correr sin
 * montar un navegador. Acá se pueden probar con `validar-arqueo.mts`.
 *
 * ── LAS DOS FORMAS DE CERRAR ──────────────────────────────────────────────
 * Con detalle de billetes, que es lo que permite encontrar un error de conteo: si la
 * diferencia es de 10.000 y hay billetes de 10.000, probablemente falte uno.
 *
 * Y sin detalle: "la cuenta ya está hecha, la caja está bien". En muchas casas el arqueo
 * se hace en papel, y obligar a tipearlo de nuevo logra que no se registre ninguno. Un
 * arqueo sin detalle igual deja lo que más importa — cuándo, quién, y que estaba
 * conforme—, que es el punto desde el cual mirar cuando algo no cuadra.
 */

/** Las monedas que se arquean, con el nombre que usa el motor de cálculo. */
export const MONEDAS_ARQUEO = ['PESOS', 'DOLARES', 'EUROS', 'REALES', 'USDT', 'LIBRAS'] as const
export type MonedaArqueo = typeof MONEDAS_ARQUEO[number]

/**
 * Billetes de cada moneda, del más grande al más chico.
 *
 * `null` significa que esa moneda NO se cuenta en billetes. USDT es el caso: no es
 * efectivo, es un saldo en una billetera. Se puede dar por bueno o escribir el saldo,
 * pero pedir "cuántos billetes de USDT hay" no significa nada.
 *
 * Las monedas metálicas quedan afuera a propósito: en una casa de cambio no se arquean
 * monedas, y una lista con 1, 2, 5 y 10 pesos haría el formulario el doble de largo para
 * un importe que no mueve la aguja.
 *
 * Esta lista cambia con el tiempo — el billete de 20.000 pesos no existía en 2023 — y
 * por eso vive acá y no en la base: agregar uno es una línea, no una migración.
 */
export const DENOMINACIONES: Record<MonedaArqueo, number[] | null> = {
  PESOS:   [20000, 10000, 2000, 1000, 500, 200, 100],
  DOLARES: [100, 50, 20, 10, 5, 2, 1],
  EUROS:   [500, 200, 100, 50, 20, 10, 5],
  REALES:  [200, 100, 50, 20, 10, 5, 2],
  LIBRAS:  [50, 20, 10, 5],
  USDT:    null,
}

/**
 * Cómo se escribe cada moneda en pantalla.
 *
 * La clave (`DOLARES`, `USDT`) es la del motor de cálculo y no se toca; esto es solo
 * para mostrar. Hace falta porque poner la clave en minúscula dentro de una oración deja
 * "dolares" sin acento y "usdt" en minúscula, que es una sigla.
 */
export const NOMBRE_ARQUEO: Record<MonedaArqueo, string> = {
  PESOS: 'Pesos', DOLARES: 'Dólares', EUROS: 'Euros',
  REALES: 'Reales', USDT: 'USDT', LIBRAS: 'Libras',
}

export const SIMBOLO_ARQUEO: Record<MonedaArqueo, string> = {
  PESOS: '$', DOLARES: 'US$', EUROS: '€', REALES: 'R$', USDT: 'USDT', LIBRAS: '£',
}

/** Cuántos billetes de cada denominación. La clave es el valor del billete. */
export type Conteo = Record<string, number>

export type MonedaContada = {
  moneda: MonedaArqueo
  /** Lo que dice el sistema que debería haber EN CAJA (total menos la calle). */
  saldoSistema: number
  /**
   * Lo contado, o `null` si la moneda se dio por buena sin contarla.
   *
   * `null` NO es cero: cero es un saldo contado —la caja de euros está vacía— y null es
   * "no la conté, pero está bien". Guardar uno por el otro inventaría una diferencia que
   * nadie observó.
   */
  saldoContado: number | null
  /** El conteo por denominación, o `null` si se cerró sin detalle. */
  detalle: Conteo | null
}

/** Cuánto suma un conteo de billetes. */
export function sumaDelConteo(conteo: Conteo | null | undefined): number {
  if (!conteo) return 0
  let total = 0
  for (const [valor, cantidad] of Object.entries(conteo)) {
    const v = Number(valor), c = Number(cantidad)
    if (!isFinite(v) || !isFinite(c) || v <= 0 || c <= 0) continue
    total += v * c
  }
  return Math.round(total * 100) / 100
}

/** La diferencia de una moneda: contado menos sistema. `null` si no se contó. */
export function diferenciaDe(m: MonedaContada): number | null {
  if (m.saldoContado === null) return null
  return Math.round((m.saldoContado - m.saldoSistema) * 100) / 100
}

export type EstadoArqueo = 'cuadra' | 'con_diferencia' | 'sin_detalle'

/**
 * Cómo cerró el arqueo.
 *
 * ── UN ARQUEO SE CIERRA ENTERO O NO SE HACE (18/12/2026) ──────────────────
 * No existe el arqueo a medias. Hubo una versión con un estado `parcial` —algunas monedas
 * contadas y otras sin mirar— y se descartó por pedido del usuario: un control que dice
 * "verifiqué una parte" obliga a averiguar cuál cada vez que se lo consulta, y esa
 * averiguación es justamente el trabajo que el arqueo venía a evitar.
 *
 * Entonces toda moneda queda resuelta de una de dos formas, y la pantalla no deja guardar
 * sin resolverlas todas:
 *
 *   con conteo        `saldoContado` tiene un número y la diferencia se calcula
 *   dada por buena    `saldoContado` en null: el operador la revisó por fuera y
 *                     dice que está bien
 *
 * ── EL ORDEN DE LAS PREGUNTAS ─────────────────────────────────────────────
 * Primero si hay alguna diferencia, porque una sola moneda descuadrada hace que el arqueo
 * entero no cuadre aunque el resto esté perfecto. Si se preguntara primero por el detalle,
 * un arqueo con los pesos mal y los dólares dados por buenos saldría como "sin conteo" y
 * la diferencia quedaría escondida detrás de una etiqueta tibia.
 */
export function estadoDeArqueo(monedas: MonedaContada[]): EstadoArqueo {
  const contadas = monedas.filter(m => m.saldoContado !== null)
  if (contadas.some(m => (diferenciaDe(m) ?? 0) !== 0)) return 'con_diferencia'
  if (contadas.length === 0) return 'sin_detalle'
  return 'cuadra'
}

/** Qué decir del arqueo en una línea. */
export function describirArqueo(estado: EstadoArqueo): string {
  if (estado === 'cuadra') return 'La caja cuadra'
  if (estado === 'con_diferencia') return 'Hay diferencia'
  return 'Está bien, sin conteo'
}

/**
 * Qué billetes explicarían una diferencia.
 *
 * Con una diferencia de 10.000 y billetes de 10.000 en la caja, lo más probable es que
 * falte uno —o que se haya contado uno de más—. Decirlo ahorra el segundo conteo entero:
 * se va derecho a la pila de esa denominación.
 *
 * Devuelve las denominaciones que dividen exacto a la diferencia, de la más grande a la
 * más chica, y cuántos billetes serían. Solo mira las que tienen conteo cargado: sugerir
 * revisar una pila que nadie contó no ayuda.
 */
export function pistaDeDiferencia(m: MonedaContada): { billete: number; cantidad: number }[] {
  const dif = diferenciaDe(m)
  if (dif === null || dif === 0) return []
  const denoms = DENOMINACIONES[m.moneda]
  if (!denoms) return []
  const falta = Math.abs(dif)
  return denoms
    .filter(d => falta % d === 0 && falta / d <= 20)
    .map(d => ({ billete: d, cantidad: falta / d }))
}

/**
 * ¿El conteo cargado se corresponde con el saldo contado?
 *
 * Cuando hay detalle, el saldo contado TIENE que ser la suma de los billetes: si no, uno
 * de los dos números está mal y no hay forma de saber cuál. La pantalla usa esto para no
 * dejar guardar un arqueo que se contradice a sí mismo.
 */
export function conteoCoherente(m: MonedaContada): boolean {
  if (!m.detalle) return true
  return Math.abs(sumaDelConteo(m.detalle) - (m.saldoContado ?? 0)) < 0.005
}

/** Lo mínimo que hace falta saber de un arqueo para mostrarlo en una lista. */
export type ArqueoEnGrilla = {
  id: string
  /** El día de caja que cubre. */
  fecha: string
  /** Cuándo se registró, en UTC. */
  momento: string
  estado: string
  usuario_nombre: string
}

/**
 * Dónde va la marca de "acá se cerró la caja" dentro de las filas visibles.
 *
 * ── EL PROBLEMA ───────────────────────────────────────────────────────────
 * Un arqueo cubre todo lo que pasó HASTA una fecha. La grilla, en cambio, se ordena
 * normalmente por `fila_sheet` —la posición en la solapa CAJA— y no por fecha, así que
 * las fechas bajan pero no siempre en orden perfecto: lo cargado desde la app va arriba
 * de todo. Poner la marca "donde cambia la fecha" dibujaría una línea que miente: habría
 * movimientos posteriores al arqueo por debajo de ella.
 *
 * ── LA REGLA ──────────────────────────────────────────────────────────────
 * La marca va en la primera posición desde la cual TODO lo de abajo es de la fecha del
 * arqueo o anterior. Así lo que queda debajo de la línea está efectivamente arqueado,
 * que es para lo que sirve: revisar para atrás desde un punto en el que la caja daba.
 * Si en esta página no existe esa posición —porque el orden no lo permite, o porque el
 * arqueo es más viejo que la última fila a la vista— no se dibuja nada. La marca es una
 * ayuda para mirar, no el registro: el registro está en Auditoría y en `arqueos`.
 *
 * Devuelve, por índice de fila, los arqueos que van justo ARRIBA de esa fila.
 */
export function marcasDeArqueo(
  filas: { fecha: string }[],
  arqueos: ArqueoEnGrilla[],
): Map<number, ArqueoEnGrilla[]> {
  const marcas = new Map<number, ArqueoEnGrilla[]>()
  if (!filas.length || !arqueos.length) return marcas

  // La fecha MÁS ALTA de la fila i para abajo. Con esto, "todo lo de abajo es <= D" se
  // contesta de una sola mirada.
  const maxDesde: string[] = new Array(filas.length)
  let max = ''
  for (let i = filas.length - 1; i >= 0; i--) {
    if (filas[i].fecha > max) max = filas[i].fecha
    maxDesde[i] = max
  }

  for (const a of arqueos) {
    let pos = -1
    for (let i = 0; i < filas.length; i++) {
      if (maxDesde[i] <= a.fecha) { pos = i; break }
    }
    if (pos < 0) continue
    const ya = marcas.get(pos)
    if (ya) ya.push(a)
    else marcas.set(pos, [a])
  }
  return marcas
}

/**
 * El día de caja al que pertenece un momento dado.
 *
 * EN HUSO ARGENTINO, no en UTC. Argentina va tres horas atrás, así que desde las 21
 * `toISOString()` ya devuelve el día siguiente: una caja cerrada a las 21:30 del 20
 * quedaba registrada como la caja del 21, y la del 21 de verdad aparecía como la segunda
 * del día. Es el mismo criterio que usa la pantalla de Inicio para su "hoy".
 */
export function diaDeCajaArgentina(momento: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Argentina/Buenos_Aires',
  }).format(momento)
}

/**
 * La hora de un arqueo en huso argentino. `momento` viene en UTC.
 *
 * En 24 horas a propósito: `es-AR` por defecto da "05:47 p. m.", que al lado de la
 * palabra "hs" quedaba "05:47 p. m. hs" y encima obliga a traducir mentalmente para
 * compararla con el resto de la app, que es toda de 24.
 */
export function horaArgentina(momento: string): string {
  try {
    return new Intl.DateTimeFormat('es-AR', {
      timeZone: 'America/Argentina/Buenos_Aires',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).format(new Date(momento))
  } catch { return '' }
}

/** El color de la etiqueta según cómo cerró. La diferencia tiene que saltar a la vista. */
export const TAG_ARQUEO: Record<string, string> = {
  cuadra: 'tag-green', con_diferencia: 'tag-orange', sin_detalle: 'tag-gray',
}
