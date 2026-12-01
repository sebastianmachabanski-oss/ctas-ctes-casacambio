/**
 * La referencia de un movimiento, como se muestra en pantalla.
 *
 * Los movimientos que genera el circuito de cheques llevan una referencia con dos partes:
 * el texto que se lee —"Devolución del cheque 1007"— y, detrás de un punto medio, el id
 * del cheque. El id no está de adorno: es lo que permite encontrar DESPUÉS el gasto o la
 * salida que hay que borrar cuando se deshace una baja, sin tener que adivinar por importe
 * y fecha. Dos cheques pueden tener el mismo número en bancos distintos, así que el número
 * solo no alcanza para identificar.
 *
 * Pero el id es ruido para quien mira la pantalla, y peor en el extracto que recibe el
 * cliente. Así que se guarda entero y se muestra recortado: una sola función, y el dato
 * técnico sigue estando donde el código lo busca.
 *
 * Solo recorta cuando lo que sigue al separador es un UUID. Una referencia escrita a mano
 * que tenga un punto medio —"RETIRO · OFICINA"— se muestra completa.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SEPARADOR = ' · '

export function referenciaVisible(texto: string | null | undefined): string | null {
  const t = (texto ?? '').trim()
  if (!t) return null
  const corte = t.lastIndexOf(SEPARADOR)
  if (corte < 0) return t
  const cola = t.slice(corte + SEPARADOR.length).trim()
  if (!UUID.test(cola)) return t
  const cabeza = t.slice(0, corte).trim()
  return cabeza || null
}

/**
 * De dónde sale la referencia de un movimiento: el sync la deja en `evento` y el alta de
 * la app la escribía solo en `notas`. Se miran las dos para que lo cargado antes del
 * 1/9/2026 no aparezca sin referencia.
 */
export function refDeMovimiento(
  m: { evento?: string | null; notas?: string | null },
): string | null {
  return referenciaVisible(m.evento) ?? referenciaVisible(m.notas)
}
