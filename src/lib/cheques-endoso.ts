/**
 * El endoso: cuántos admite un cheque, y hasta cuándo sigue siendo riesgo de la casa.
 *
 * ── QUÉ ES ─────────────────────────────────────────────────────────────────
 * Un cheque es un título de crédito: circula. Endosarlo es firmarlo al dorso y
 * transferirle la propiedad a un tercero. No es cobrarlo ni venderlo — es usarlo como
 * MEDIO DE PAGO: en vez de darle plata al proveedor, se le da un documento que alguien
 * más le va a pagar.
 *
 * ── EL RIESGO NO SE VA CON EL PAPEL ────────────────────────────────────────
 * Todos los que firman un cheque quedan SOLIDARIAMENTE OBLIGADOS. Si rebota, el que lo
 * recibió se lo reclama a la casa, que ya no lo tiene pero sigue respondiendo. Salir de
 * la cartera y salir de la exposición son dos cosas distintas, y hasta el 30/11/2026 la
 * app las trataba como una sola: un endosado desaparecía de la concentración por
 * librador, que es justo donde hay que verlo.
 *
 * La excepción es el endoso SIN GARANTÍA, que libera de responder. Por eso se guarda:
 * decide si el cheque sigue contando. Entregar un cheque al portador sin firmarlo es el
 * mismo caso —no se es endosante— y entra por la misma puerta.
 *
 * ── CUÁNTOS ENDOSOS ADMITE ─────────────────────────────────────────────────
 * El tope no está en la Ley 24.452 sino en la Reglamentación de la Cuenta Corriente
 * Bancaria del BCRA, punto 5.1.1:
 *
 *   · cheque común, papel          1 endoso
 *   · cheque de pago diferido, papel   2 endosos
 *   · e-cheq                       sin límite (los endosos son electrónicos)
 *
 * No cuentan los endosos que las entidades financieras hacen para obtener financiación,
 * ni los hechos a favor de una entidad financiera o de un fiduciario de un fideicomiso
 * financiero. UNA CASA DE CAMBIO NO ES ENTIDAD FINANCIERA, así que el endoso que el
 * cliente le hace al descontar SÍ consume uno de los permitidos.
 *
 * Consecuencia práctica: un cheque común en papel que llegó por descuento ya no se puede
 * endosar. Se AVISA y no se bloquea (decisión del 30/11/2026), porque el dato puede estar
 * incompleto —`fecha_emision` es opcional, un cheque al portador no consumió endoso, un
 * endoso en procuración tampoco cuenta— y frenar una operación legítima sobre un dato
 * incierto es peor que informar y dejar decidir.
 *
 * El texto del BCRA fija el régimen para cheques presentados hasta el 31/12/27 y esas
 * fechas se prorrogan seguido: si deja de coincidir con la realidad, se corrige acá.
 */
import type { Cheque } from './cheques'

/** Topes del BCRA, por clase de cheque en papel. `null` = sin límite. */
export const TOPE_COMUN = 1
export const TOPE_DIFERIDO = 2

export type Clase = 'comun' | 'diferido' | 'echeq' | 'desconocida'

/**
 * Qué clase de cheque es, con los datos que ya hay.
 *
 * Un cheque "al día" tiene la fecha de pago igual a la de emisión; si la de pago es
 * posterior, es de pago diferido. Sin fecha de emisión no se puede saber, y ahí se dice
 * `desconocida` en vez de suponer: suponer "diferido" daría un endoso de más.
 */
export function claseDeCheque(c: Pick<Cheque, 'tipo' | 'fecha_emision' | 'fecha_pago'>): Clase {
  if (c.tipo === 'echeq') return 'echeq'
  if (!c.fecha_emision) return 'desconocida'
  return c.fecha_emision === c.fecha_pago ? 'comun' : 'diferido'
}

export type Disponibilidad = {
  clase: Clase
  /** Tope total del BCRA. `null` cuando no hay límite (e-cheq). */
  tope: number | null
  /** Los que se presumen gastados antes de llegar a la casa. */
  usados: number
  /** Cuántos quedan. `null` cuando no hay límite, `undefined` nunca. */
  quedan: number | null
  /** Si no se puede afirmar nada, por qué. */
  incierto: string | null
}

/**
 * Cuántos endosos le quedan a un cheque que está en poder de la casa.
 *
 * Se presume UN endoso ya usado: el del cliente que lo descontó. Es lo normal —el cheque
 * viene a la orden de alguien que lo endosa para entregarlo— pero no es seguro: si venía
 * al portador, o si la casa era la beneficiaria, no se gastó ninguno. Por eso el resultado
 * viene con `incierto` y la pantalla avisa en vez de bloquear.
 */
export function endososDisponibles(
  c: Pick<Cheque, 'tipo' | 'fecha_emision' | 'fecha_pago'>,
): Disponibilidad {
  const clase = claseDeCheque(c)

  if (clase === 'echeq')
    return { clase, tope: null, usados: 0, quedan: null, incierto: null }

  if (clase === 'desconocida')
    return {
      clase, tope: null, usados: 1, quedan: null,
      incierto: 'Sin fecha de emisión no se sabe si es común o de pago diferido, '
        + 'así que tampoco cuántos endosos admite.',
    }

  const tope = clase === 'comun' ? TOPE_COMUN : TOPE_DIFERIDO
  return {
    clase,
    tope,
    usados: 1,
    quedan: Math.max(0, tope - 1),
    incierto: 'Se cuenta un endoso ya usado, el del cliente que lo descontó. '
      + 'Si vino al portador o la casa era la beneficiaria, no se gastó ninguno.',
  }
}

/** El aviso para la pantalla, o `null` si no hay nada que decir. */
export function avisoDeEndoso(
  c: Pick<Cheque, 'tipo' | 'fecha_emision' | 'fecha_pago'>,
): string | null {
  const d = endososDisponibles(c)
  if (d.clase === 'echeq') return null
  if (d.quedan === null) return d.incierto
  if (d.quedan === 0)
    return 'Según el BCRA un cheque común en papel admite un solo endoso, y el del cliente '
      + 'que lo descontó ya lo usó. Endosarlo de nuevo puede hacer que el banco lo rechace. '
      + (d.incierto ?? '')
  return null
}

