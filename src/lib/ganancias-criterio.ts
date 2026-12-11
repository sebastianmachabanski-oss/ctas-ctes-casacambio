/**
 * EL CRITERIO DE VALUACIÓN DE LA CASA (11/12/2026).
 *
 * Cómo valúa esta casa de cambio lo que compró y todavía no vendió. Es una decisión
 * contable del cliente —la que su contador defiende—, no una preferencia de quien está
 * mirando la pantalla.
 *
 * ── POR QUÉ EXISTE ESTE ARCHIVO ────────────────────────────────────────────
 * Hasta hoy el criterio era estado de React en la pantalla de Ganancias: se perdía al
 * recargar, era por navegador, y las otras dos pantallas —composición y tablero— ni se
 * enteraban. Se podía elegir "a cotización de cierre" en una y ver margen fijo en la
 * siguiente: dos respuestas distintas para el mismo mes, que delante de alguien con
 * formación contable es lo peor que puede pasar.
 *
 * Ahora el criterio vive en `app_config` y lo leen las tres desde el servidor. El drawer
 * de Ganancias sigue siendo un "qué pasaría si": explora sin cambiarle el número a nadie.
 *
 * ── LA REGLA QUE NO SE NEGOCIA ─────────────────────────────────────────────
 * CHEQUES NO HEREDA EL CRITERIO DE LAS DIVISAS. La cartera se valúa a valor nominal
 * (decisión del 11/8/2026): así la diferencia contra lo pagado se reconoce como ganancia
 * el día del descuento. Si heredara el de divisas con una cotización de 1.500, un millón
 * de pesos en cartera mostraría más de 1.499 millones de ganancia inexistente. Por eso el
 * criterio es POR MONEDA y los cheques quedan clavados salvo pedido explícito.
 *
 * Todo lo que entra por `leerCriterio` pasa por esa regla, venga de donde venga.
 */
import { PARES, SUPUESTOS_PAR, type ParKey, type Supuesto } from './ganancias-composicion'

/** La clave de `app_config` donde vive. */
export const CLAVE_CRITERIO = 'ganancias_criterio'

/** Cómo se valúa una moneda. El valor de cierre no se guarda: sale del mercado. */
export type CriterioMoneda = {
  resid: Supuesto['resid']
  /** Solo se usa con `resid: 'fijo'`. Cuántos pesos por unidad en stock. */
  margen: number
}

export type CriterioCasa = Record<ParKey, CriterioMoneda>

const RESIDS: Supuesto['resid'][] = ['fijo', 'costo', 'mtm']

/** Qué quiere decir cada criterio, en el idioma del negocio. */
export const NOMBRE_RESID: Record<Supuesto['resid'], string> = {
  fijo: 'Margen fijo por unidad',
  costo: 'Al costo, sin ganancia',
  mtm: 'A cotización de cierre',
}

/**
 * El criterio cuando nadie eligió nada: el mismo que la pantalla usaba antes de que esto
 * existiera, para que una instalación que no toca la configuración no vea cambiar ningún
 * número el día que esto se despliega.
 */
export const CRITERIO_POR_DEFECTO: CriterioCasa = PARES.reduce((acc, par) => {
  acc[par] = { resid: SUPUESTOS_PAR[par].resid, margen: SUPUESTOS_PAR[par].margen }
  return acc
}, {} as CriterioCasa)

/**
 * Interpreta lo guardado en `app_config`, que puede ser cualquier cosa: la escribió una
 * versión anterior, la tocó alguien a mano por SQL, o todavía no existe.
 *
 * Nada de lo que venga mal rompe la pantalla: cada moneda que no se entienda cae a su
 * valor por defecto. Un criterio ilegible que deja la pantalla en blanco es peor que uno
 * que vuelve al estándar, porque la pantalla en blanco no se puede ni diagnosticar.
 */
export function leerCriterio(guardado: unknown): CriterioCasa {
  const fuente = (guardado && typeof guardado === 'object' ? guardado : {}) as Record<string, unknown>
  const out = {} as CriterioCasa

  for (const par of PARES) {
    const crudo = fuente[par]
    const base = CRITERIO_POR_DEFECTO[par]
    if (!crudo || typeof crudo !== 'object') { out[par] = { ...base }; continue }

    const c = crudo as Record<string, unknown>
    const resid = RESIDS.includes(c.resid as Supuesto['resid'])
      ? (c.resid as Supuesto['resid'])
      : base.resid
    const margenCrudo = Number(c.margen)
    const margen = isFinite(margenCrudo) && margenCrudo >= 0 ? margenCrudo : base.margen
    out[par] = { resid, margen }
  }

  // La regla de los cheques se aplica SIEMPRE y al final: no importa qué diga lo
  // guardado. Ver la cabecera de este archivo.
  out.chq = { ...CRITERIO_POR_DEFECTO.chq }
  return out
}

/**
 * Pasa el criterio a los supuestos que `componer()` entiende, poniéndole a cada moneda su
 * cotización de cierre.
 *
 * `cierres` son los valores de mercado del período; lo que no tenga cae al supuesto de
 * siempre. Con `resid` distinto de `mtm` el cierre no se usa para nada, que es el caso
 * normal: el criterio estándar es el margen fijo.
 */
export function supuestosDe(
  criterio: CriterioCasa,
  cierres?: Partial<Record<ParKey, { valor: number } | null>>,
): Record<ParKey, Supuesto> {
  const out = {} as Record<ParKey, Supuesto>
  for (const par of PARES) {
    out[par] = {
      resid: criterio[par].resid,
      margen: criterio[par].margen,
      // Los cheques se valúan a NOMINAL: su "cierre" es 1 peso por peso de cheque y no
      // tiene nada que ver con el mercado. Tomarlo de una cotización sería el desastre
      // que describe la cabecera.
      cierre: par === 'chq'
        ? SUPUESTOS_PAR.chq.cierre
        : (cierres?.[par]?.valor ?? SUPUESTOS_PAR[par].cierre),
    }
  }
  return out
}

/** ¿Este criterio es el estándar, o el cliente lo cambió? */
export function esElPorDefecto(c: CriterioCasa): boolean {
  return PARES.every(par =>
    c[par].resid === CRITERIO_POR_DEFECTO[par].resid
    && Math.abs(c[par].margen - CRITERIO_POR_DEFECTO[par].margen) < 1e-9)
}

/** Una línea por moneda, para mostrar y para el registro de auditoría. */
export function describirCriterio(c: CriterioCasa, par: ParKey): string {
  const m = c[par]
  if (m.resid === 'fijo') return `${NOMBRE_RESID.fijo} de ${m.margen.toFixed(3)}`
  if (m.resid === 'costo') return NOMBRE_RESID.costo
  return par === 'chq' ? 'A valor nominal' : NOMBRE_RESID.mtm
}

/**
 * Qué se guarda en `app_config`: solo lo que el cliente eligió, sin los cheques.
 *
 * Los cheques no se guardan porque no son configurables, y guardarlos invitaría a que
 * alguien los editara por SQL creyendo que surte efecto.
 */
export function paraGuardar(c: CriterioCasa): Record<string, CriterioMoneda> {
  const out: Record<string, CriterioMoneda> = {}
  for (const par of PARES) {
    if (par === 'chq') continue
    out[par] = { resid: c[par].resid, margen: c[par].margen }
  }
  return out
}

/**
 * El criterio en una línea, para mostrarlo sin tener que abrir la pantalla.
 *
 * Cuando todas las monedas comparten criterio —lo normal— dice ese. Cuando no, lo dice:
 * es un estado válido pero inusual, y resumirlo en uno de los dos escondería el otro.
 */
export function resumenCriterio(c: CriterioCasa): string {
  const configurables = PARES.filter(p => p !== 'chq')
  const primero = c[configurables[0]]
  const uniforme = configurables.every(par =>
    c[par].resid === primero.resid
    && Math.abs(c[par].margen - primero.margen) < 1e-9)
  if (!uniforme) return 'criterios distintos según la moneda'
  if (primero.resid === 'fijo') return `${NOMBRE_RESID.fijo.toLowerCase()} de ${primero.margen.toFixed(3)}`
  return NOMBRE_RESID[primero.resid].toLowerCase()
}
