'use client'
import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import SelectorPeriodo from '@/components/SelectorPeriodo'
import {
  calcPar, cotizacionPar, cotizacionUsd, SUPUESTOS_PAR, NOMBRE_PAR, SIMBOLO as SYM,
  type Cfg, type DiaAgg, type ParAgg, type TTAgg, type ParKey,
} from '@/lib/ganancias-composicion'
import { textoDeCierre, type Cierre } from '@/lib/cotizaciones/cierre'
import { describirCriterio, type CriterioCasa } from '@/lib/ganancias-criterio'
import type { Tenencia } from '@/lib/ganancias-datos'

// "COMPRA" -> "Compra" en los chips de operación.
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

// EL CÁLCULO NO ESTÁ ACÁ. Vive en `src/lib/ganancias-composicion.ts`, por dos razones:
// para poder correrlo sin montar un navegador (mismo criterio que `posicion.ts`, ver
// scripts/validar-ganancias-composicion.mts), y porque lo comparte con la pantalla de
// composición. Una fórmula de plata duplicada en dos archivos se desincroniza sin que
// nadie lo note: las dos pantallas siguen mostrando un número plausible.
//
// Se re-exportan los tipos para no obligar a cada pantalla a saber dónde viven.
export type { ParAgg, TTAgg, DiaAgg }

const fmt0 = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 0 })
const fmt3 = new Intl.NumberFormat('es-AR', { minimumFractionDigits: 3, maximumFractionDigits: 3 })
const ars = (n: number) => `$ ${n < 0 ? '(' + fmt0.format(-n) + ')' : fmt0.format(n)}`
const usd = (n: number) => `US$ ${n < 0 ? '(' + fmt0.format(-n) + ')' : fmt0.format(n)}`

/** Las monedas de un neto de transferencias que efectivamente tienen algo, para listarlas. */
const monedasConSaldo = (t: TTAgg) =>
  (['usd', 'eur', 'brl', 'usdt', 'gbp', 'chq', 'pesos'] as const)
    .map(k => [k, t[k]] as const)
    .filter(([, v]) => Math.round(v) !== 0)

export default function GananciasView({ dias, abiertas, puntasAbiertas, paresNegativos, periodo, fecha, rDesde, rHasta, hoy, nav, cierres, cierresVispera, posicion, finPeriodo, criterio }: {
  dias: DiaAgg[]
  /** La navegación entre las tres vistas. Llega armada del servidor: es un Link y no
      puede construirse acá sin leer la URL con un hook que exigiría Suspense. */
  nav?: React.ReactNode
  /** Posición de las patas de transferencia que todavía no encontraron pareja. */
  abiertas: TTAgg
  /** Cuántas patas de transferencia quedaron sin parear. */
  puntasAbiertas: number
  /** Transferencias realizadas en el período cuyo egreso superó al ingreso (error de carga). */
  paresNegativos: number
  periodo: string; fecha: string; rDesde: string; rHasta: string; hoy: string
  /**
   * La cotización de cierre del período por moneda, sacada de las fuentes de mercado
   * (11/12/2026). `null` donde no hay de dónde: las libras no las publica nadie y los
   * cheques no se valúan a mercado. Ver src/lib/cotizaciones/cierre.ts.
   */
  cierres: Record<ParKey, Cierre | null>
  /** El último día del período: es la fecha del cierre, no la de hoy. */
  finPeriodo: string
  /**
   * Cómo valúa la casa, según `app_config` (11/12/2026). Es con lo que la pantalla abre
   * y lo que usan también composición y tablero. El drawer explora sobre esto sin
   * guardarlo: para cambiar el criterio de la casa está su propia pantalla.
   */
  criterio: CriterioCasa
  /** Las cotizaciones del día anterior al período: el precio con el que se abre. */
  cierresVispera: Record<ParKey, Cierre | null>
  /**
   * La tenencia de cada moneda al abrir el período (11/12/2026), o `null` si esta base
   * todavía no corrió `migrations/2026-12-11_posicion_acumulada.sql`. Sin ella, "a
   * cotización de cierre" vuelve a valuar el desbalance del período y la pantalla lo dice.
   */
  posicion: Record<ParKey, Tenencia> | null
}) {
  const esRango = !!(rDesde && rHasta)

  // El valor de cierre arranca en el de MERCADO del par, no en un número inventado. Si no
  // hay cotización —libras, o un período sin lecturas— cae al supuesto de siempre.
  const cierreDe = (par: ParKey) => cierres[par]?.valor ?? SUPUESTOS_PAR[par].cierre

  const [cfg, setCfg] = useState<Cfg>({
    ops: new Set(['COMPRA', 'VENTA', 'GASTOS']), par: 'usd', cc: true,
    resid: criterio.usd.resid, margen: criterio.usd.margen, cierre: cierreDe('usd'),
    gastos: true, transferencias: true,
  })
  const setC = (patch: Partial<Cfg>) => setCfg(c => ({ ...c, ...patch }))

  // Al cambiar de período cambia el cierre: el de noviembre no es el de diciembre. Se
  // repone el valor propuesto, incluso si estaba editado a mano — un número tipeado para
  // otro mes es justamente lo que no hay que arrastrar.
  useEffect(() => {
    setCfg(c => ({ ...c, cierre: cierres[c.par]?.valor ?? SUPUESTOS_PAR[c.par].cierre }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finPeriodo])
  const toggleOp = (op: string) => setCfg(c => {
    const ops = new Set(c.ops); ops.has(op) ? ops.delete(op) : ops.add(op)
    return { ...c, ops }
  })
  // "Estándar" es el criterio DE LA CASA, no un valor escrito acá: si el cliente eligió
  // valuar a cotización de cierre, ese es su estándar y el sello tiene que decirlo.
  const esDefault = cfg.ops.size === 3 && cfg.par === 'usd' && cfg.cc
    && cfg.resid === criterio.usd.resid
    && Math.abs(cfg.margen - criterio.usd.margen) < 1e-9
    && cfg.gastos && cfg.transferencias

  useEffect(() => {
    const onEsc = (e: KeyboardEvent) => { if (e.key === 'Escape') document.body.classList.remove('cfg-open') }
    window.addEventListener('keydown', onEsc)
    return () => { window.removeEventListener('keydown', onEsc); document.body.classList.remove('cfg-open') }
  }, [])

  const cotPar = useMemo(() => cotizacionPar(dias, cfg.par), [dias, cfg.par])

  // LA TENENCIA CON LA QUE SE ABRE EL PERÍODO. Respeta el mismo interruptor de cuenta
  // corriente que el resto del cálculo: si las operaciones por cuenta corriente entran
  // al volumen, su saldo también es exposición al precio.
  //
  // Hace falta la tenencia Y el precio de la víspera: sin los dos no se puede saber
  // cuánto se movió lo que ya se tenía, y el cálculo cae al de antes.
  const tenencia = useMemo(() => {
    const t = posicion?.[cfg.par]
    const c0 = cierresVispera[cfg.par]?.valor
    if (!t || c0 == null) return null
    return { pos0: t.caja + (cfg.cc ? t.cc : 0), cot0: c0 }
  }, [posicion, cierresVispera, cfg.par, cfg.cc])

  const r = useMemo(
    () => calcPar(dias, { ...cfg, pos0: tenencia?.pos0, cot0: tenencia?.cot0 }, cotPar),
    [dias, cfg, cotPar, tenencia],
  )
  // Equivalente en dólares del mismo resultado. Por construcción se cumple exacto que
  // netoUsd × cotUsd = neto en pesos, así que los dos paneles nunca se contradicen.
  const cotUsd = useMemo(() => cotizacionUsd(dias), [dias])
  const netoUsd = cotUsd ? r.neto / cotUsd : null


  const LEAD: Record<string, string> = { dia: 'Este día ganaste', semana: 'Esta semana ganaste', mes: 'Este mes ganaste', anio: 'Este año ganaste' }
  const lead = esRango ? 'En el período ganaste' : (LEAD[periodo] ?? 'Ganaste')
  const sinDatos = r.vC === 0 && r.vV === 0 && r.g === 0 && r.ttMoneda === 0
  const sym = SYM[cfg.par]
  // Los cheques se valúan contra su valor nominal (1), no contra una cotización de
  // mercado: el rótulo y el paso del campo cambian para que se lea como lo que es.
  const esChq = cfg.par === 'chq'
  /** El cierre de mercado del par que se está mirando, o null si no hay fuente. */
  const cierreActual = cierres[cfg.par]

  return (
    <>
    <div className="px-4 md:px-6 pt-4 pb-2" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 12 }}>
      {/* Filtros de período + configuración */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap' }}>
        <SelectorPeriodo
          ruta="/dashboard/ganancias"
          periodo={periodo} fecha={fecha} rDesde={rDesde} rHasta={rHasta} hoy={hoy}
        />
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          {nav}
          <button className="chip" onClick={() => document.body.classList.add('cfg-open')}>⚙ Configuración</button>
        </div>
      </div>

      {/* Resultado: el mismo número en las dos monedas y, al lado, la posición abierta.
          Las tres en una fila (10/9/2026) para que el ancho se aproveche y el desglose
          quede a la vista sin scrollear. */}
      <div className="gn-res">
        <div className="card gn-card">
          <div className="gn-lbl">{sinDatos ? 'Sin operaciones del par en el período' : lead}</div>
          <div className={`gn-num num ${r.neto >= 0 ? 'pos' : 'neg'}`}>{ars(Math.round(r.neto))}</div>
          <div className="gn-pie">en pesos</div>
        </div>

        <div className="card gn-card">
          <div className="gn-lbl">El mismo resultado, en dólares</div>
          {netoUsd === null ? (
            <>
              <div className="gn-num num" style={{ color: 'var(--muted)' }}>—</div>
              <div className="gn-pie">
                {sinDatos
                  ? 'sin operaciones en el período'
                  : 'no hubo operaciones en dólares en el período de las que tomar la cotización'}
              </div>
            </>
          ) : (
            <>
              <div className={`gn-num num ${netoUsd >= 0 ? 'pos' : 'neg'}`}>{usd(Math.round(netoUsd))}</div>
              <div className="gn-pie">
                convertido a <b>$ {fmt3.format(cotUsd!)}</b> — cotización promedio de las
                operaciones en dólares del período
              </div>
            </>
          )}
        </div>

        {/* Transferencias en curso: NO son ganancia todavía. Mostrarlas como resultado
            sería contar como ganado algo que puede no volver nunca; esconderlas sería
            peor, porque es plata real inmovilizada. Van acá, rotuladas como posición. */}
        {puntasAbiertas > 0 && (
          <div className="card gn-card" style={{ borderLeft: '3px solid var(--warn-ink)' }}>
            <div className="gn-lbl">
              Transferencias en curso · {puntasAbiertas} sin su contrapartida
            </div>
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'baseline' }}>
              {monedasConSaldo(abiertas).map(([k, v]) => (
                <span key={k} className={`gn-num num ${v >= 0 ? 'pos' : 'neg'}`}>
                  {SYM[k]} {v < 0 ? `(${fmt0.format(-Math.round(v))})` : fmt0.format(Math.round(v))}
                </span>
              ))}
            </div>
            <div className="gn-pie">
              <b>No suman al resultado</b>: la ganancia se computa cuando la transferencia
              se realiza, y para eso falta cargar el movimiento que la cubre. Es una
              posición acumulada al cierre del período, no un resultado del período.
            </div>
          </div>
        )}
      </div>

      {/* Por definición del negocio el ingreso de una transferencia SIEMPRE es mayor o igual
          al egreso: si no, no hay negocio. Un par que da negativo es un error de carga, no
          una pérdida. Se avisa para corregirlo en vez de dejarlo diluido adentro del total. */}
      {paresNegativos > 0 && (
        <div className="card" style={{ padding: '12px 16px', fontSize: 13, lineHeight: 1.5, borderLeft: '3px solid var(--warn-ink)' }}>
          ⚠️ {paresNegativos === 1
            ? <>Hay <b>1 transferencia</b> realizada en el período cuyo egreso superó al ingreso.</>
            : <>Hay <b>{paresNegativos} transferencias</b> realizadas en el período cuyo egreso superó al ingreso.</>}
          {' '}Por definición no debería pasar, así que probablemente sea un error de carga:
          conviene revisar los importes antes de tomar este resultado por bueno.
        </div>
      )}

      {r.ttSinCotizacion && (
        <div className="card" style={{ padding: '12px 16px', fontSize: 13, lineHeight: 1.5, borderLeft: '3px solid var(--warn-ink)' }}>
          ⚠️ En el período hay <b>{sym} {fmt0.format(Math.round(r.ttMoneda))}</b> de resultado por
          transferencias, pero <b>no se pudieron sumar al total</b>: no hubo compras ni ventas de
          {' '}{NOMBRE_PAR[cfg.par].toLowerCase()} de las que tomar una cotización para pasarlos a pesos.
        </div>
      )}

      {!esDefault && (
        <div style={{ display: 'inline-block', fontSize: 12.5, fontWeight: 600, background: 'var(--warn-bg)', color: 'var(--warn-ink)', padding: '5px 11px', borderRadius: 8 }}>
          Cálculo con configuración modificada
        </div>
      )}
      {esDefault && !sinDatos && (
        <div style={{ display: 'inline-block', fontSize: 12.5, fontWeight: 600, background: 'var(--pos-bg)', color: 'var(--pos-ink)', padding: '5px 11px', borderRadius: 8 }}>
          ✓ Cálculo con los supuestos estándar
        </div>
      )}

      {/* Datos del período */}
      {!sinDatos && (
        <div className="kpis-caja" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
          {[
            ['Compraste', `${sym} ${fmt0.format(r.vC)}`, r.vC ? `a $ ${fmt0.format(r.t1)} promedio` : 'sin compras'],
            ['Vendiste', `${sym} ${fmt0.format(r.vV)}`, r.vV ? `a $ ${fmt0.format(r.t2)} promedio` : 'sin ventas'],
            ['Te quedaron en stock', `${sym} ${fmt0.format(r.stock)}`, 'comprados sin vender'],
            ['Gastos', ars(Math.round(r.g)), cfg.gastos && cfg.ops.has('GASTOS') ? 'descontados del total' : 'no descontados'],
            ['Transferencias cerradas', `${sym} ${fmt0.format(Math.round(r.ttMoneda))}`,
              !cfg.transferencias ? 'no sumadas'
                : r.ttMoneda === 0 ? 'sin transferencias del par'
                : r.ttSinCotizacion ? '⚠️ sin cotización para pasarlas a pesos'
                : `${ars(Math.round(r.ttEnPesos))} sumados al total`],
          ].map(([k, v, s]) => (
            <div className="kpi" key={k as string}>
              <span className="cur">{k}</span>
              <div className="val num" style={{ fontSize: 18 }}>{v}</div>
              <div style={{ fontSize: 12, color: 'var(--muted)' }}>{s}</div>
            </div>
          ))}
        </div>
      )}

      {/* Desglose */}
      <details className="card" style={{ padding: 0 }}>
        <summary style={{ listStyle: 'none', cursor: 'pointer', padding: '14px 18px', fontSize: 13.5, fontWeight: 600, color: 'var(--ink-2)' }}>
          ¿Cómo se calcula este número? ›
        </summary>
        <div style={{ borderTop: '1px solid var(--grid)', padding: '6px 18px 14px' }}>
          {/* Explicación del método, para que el número no sea una caja negra. */}
          <div className="gn-prosa" style={{ padding: '12px 0 6px', fontSize: 13, color: 'var(--ink-2)', lineHeight: 1.55 }}>
            <p style={{ margin: '0 0 8px' }}>
              <b>En pesos.</b> La ganancia surge del <b>calce</b> entre lo que compraste y lo que
              vendiste en el período, no de cada transacción por separado: una compra no genera
              ganancia hasta que se vende. Se promedian las tasas de compra y de venta —ponderadas
              por volumen—, la diferencia se multiplica por el volumen que se compró <i>y</i> se
              vendió, y a eso se le suma la valuación de lo que quedó en stock y se le restan los
              gastos.
            </p>
            <p style={{ margin: '0 0 8px' }}>
              <b>La valuación del {esChq ? 'la cartera' : 'stock'}.</b> El período corta el negocio
              por la mitad: al cerrarlo quedan {esChq ? 'documentos tomados y todavía no cobrados'
                : 'divisas compradas y todavía no vendidas'}. Si no se contaran, el mes en que
              comprás mucho y vendés poco se vería pobre y el siguiente espléndido, aunque hayas
              trabajado igual en los dos: el resultado dependería de <b>qué día cortás el período</b>
              más que de cómo operaste. Por eso se les asigna un valor y ese valor entra al resultado.
            </p>
            <p style={{ margin: '0 0 8px' }}>
              <b>Es el único número de acá que no tiene una operación detrás</b> — los demás salen de
              cosas que pasaron; este, de un supuesto sobre algo que todavía no pasó. Por eso se elige
              en ⚙ Configuración. Con <b>margen fijo</b> se asume que cada unidad va a dejar ese margen
              cuando se venda: es prudente y pesa poco. Con <b>cotización de cierre</b> se valúa lo que
              quedó contra esa cotización, así que el resultado pasa a incluir cuánto vale hoy más —o
              menos— de lo que costó: eso ya no es ganancia por operar sino <b>por tener</b>, y se
              mueve con el dólar aunque no hayas hecho una sola operación.
            </p>
            <p style={{ margin: '0 0 8px' }}>
              <b>Transferencias.</b> Las operaciones marcadas con <b>Op = T</b> no pasan por ese
              calce: no tienen pata en pesos, así que no hay tasa de compra ni de venta de la que
              sacar un spread. Su ganancia es lo que <b>entra menos lo que sale</b> de cada par de
              movimientos, en la moneda de la operación, y se suma al total convertida con la misma
              cotización del período. Se puede desactivar en ⚙ Configuración.
            </p>
            <p style={{ margin: '0 0 8px' }}>
              <b>La ganancia se computa cuando la transferencia se realiza.</b> Una
              transferencia tiene resultado recién cuando <b>lo que entró quedó cubierto por
              lo que salió</b>, sea en una salida o en varias: lo que entra de una vez puede
              salir repartido en dos o tres pagos. Hasta entonces lo cargado no es ganancia
              sino plata en tránsito, y se muestra aparte como <b>transferencias en
              curso</b>. Cuando se cubre, la transferencia <b>entera</b> cuenta en esa
              fecha — no se reparte entre las fechas de cada pata, porque entonces un mes se
              quedaría con el ingreso y el siguiente con el egreso, y ese daría pérdida. El
              ingreso siempre tiene que ser mayor o igual al egreso: si no, no hay negocio.
            </p>
            <p style={{ margin: '0 0 8px' }}>
              <b>En dólares.</b> Es el mismo resultado, convertido con la cotización promedio
              ponderada de las operaciones <b>en dólares</b> del propio período. No se usa una
              cotización externa ni la del día de hoy: sale de las operaciones reales. Se toma
              siempre del par dólares aunque estés mirando euros o reales — si no, el panel
              mostraría euros rotulados como dólares. No es otro cálculo: es el mismo importe
              en otra moneda, el resultado en pesos dividido por esa cotización. Los dos
              paneles se muestran redondeados, así que rehacer la multiplicación a mano puede
              dar una diferencia de unos pesos.
            </p>
            <p style={{ margin: 0, color: 'var(--muted)', fontSize: 12.5 }}>
              Al ser un cálculo de período, el mismo conjunto de operaciones da un número distinto
              según mires el día, la semana o el mes: las tasas promedio se recalculan sobre el
              conjunto elegido. Por eso la suma de los días no da el total del mes. Y cuanto más
              corto el período, más pesa la valuación de arriba: en un solo día las compras y las
              ventas rara vez se equilibran, así que buena parte del número sale del supuesto y no
              de lo que pasó.
            </p>
          </div>
          {sinDatos ? (
            <div style={{ padding: '9px 0', fontSize: 13.5, color: 'var(--muted)' }}>Sin datos para este par en el período.</div>
          ) : ([
            [`Vendiste a <b>$ ${fmt3.format(r.t2)}</b> promedio y compraste a <b>$ ${fmt3.format(r.t1)}</b> → diferencia`, `$ ${fmt3.format(r.spread)}`, r.spread >= 0 ? 'pos' : 'neg'],
            // CON TENENCIA el reparto es otro, porque se está midiendo otra cosa: lo
            // comprado y lo vendido se miden cada uno contra el precio de cierre, y lo
            // que ya se tenía aporta por cuánto se movió el precio. Sin tenencia, el
            // calce de siempre y el desbalance del período.
            ...(r.conTenencia
              ? [
                [`<b>${sym} ${fmt0.format(r.vC)}</b> comprados a ${fmt3.format(r.t1)} y <b>${sym} ${fmt0.format(r.vV)}</b> vendidos a ${fmt3.format(r.t2)}, contra el cierre de ${fmt0.format(cfg.cierre)}`, ars(Math.round(r.porCalce)), r.porCalce >= 0 ? 'pos' : 'neg'],
                [`<b>${sym} ${fmt0.format(tenencia!.pos0)}</b> que ya tenía, de ${fmt0.format(tenencia!.cot0)} a ${fmt0.format(cfg.cierre)}`, ars(Math.round(r.gResid)), r.gResid >= 0 ? 'pos' : 'neg'],
              ]
              : [
                [`<b>${sym} ${fmt0.format(r.calzado)}</b> comprados y vendidos × esa diferencia`, ars(Math.round(r.calzado * r.spread)), r.calzado * r.spread >= 0 ? 'pos' : 'neg'],
                [`<b>${sym} ${fmt0.format(r.stock)}</b> en ${esChq ? 'cartera' : 'stock'}, ${cfg.resid === 'fijo' ? `a margen fijo $ ${fmt3.format(cfg.margen)}` : cfg.resid === 'costo' ? 'valuados al costo' : esChq ? `valuados a nominal $ ${fmt3.format(cfg.cierre)}` : `valuados a cierre $ ${fmt0.format(cfg.cierre)}`}`, ars(Math.round(r.gResid)), r.gResid > 0 ? 'pos' : ''],
              ]),
            ['Gastos del período', ars(Math.round(r.g)), r.g < 0 ? 'neg' : ''],
            ['<b>Ganancia neta</b>', ars(Math.round(r.neto)), r.neto >= 0 ? 'pos' : 'neg'],
            ...(cotUsd !== null
              ? [[`La misma ganancia ÷ <b>$ ${fmt3.format(cotUsd)}</b> (cotización promedio de las operaciones en dólares del período)`,
                   usd(Math.round(netoUsd!)), netoUsd! >= 0 ? 'pos' : 'neg'] as [string, string, string]]
              : []),
          ] as [string, string, string][]).map(([d, a, c], i, arr) => (
            <div key={i} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '9px 0', borderBottom: i < arr.length - 1 ? '1px solid var(--grid)' : 'none', fontSize: 13.5 }}>
              <span dangerouslySetInnerHTML={{ __html: d }} />
              <b className={`num ${c}`} style={{ whiteSpace: 'nowrap' }}>{a}</b>
            </div>
          ))}
        </div>
      </details>

      <div className="banner banner-info">
        🔒 Módulo con permiso individual — solo lo ven los usuarios con acceso a Ganancias.
        Los supuestos del cálculo (margen del stock, gastos, par de monedas) se ajustan en ⚙ Configuración.
      </div>

      {/* Drawer de configuración */}
      <div className="cfg-scrim" onClick={() => document.body.classList.remove('cfg-open')} />
      <aside className="cfg-drawer" role="dialog" aria-modal="true" aria-label="Configuración del cálculo">
        <div className="cfg-head">
          <b>Configuración del cálculo</b>
          <button className="xbtn" onClick={() => document.body.classList.remove('cfg-open')} aria-label="Cerrar">✕</button>
        </div>
        <div className="cfg-scroll">
          <div className="card param">
            <p className="param-name">Operaciones incluidas</p>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {['COMPRA', 'VENTA', 'GASTOS'].map(op => (
                <button key={op} className={`chip ${cfg.ops.has(op) ? 'on' : ''}`} onClick={() => toggleOp(op)}>{cap(op.toLowerCase())}</button>
              ))}
            </div>
            <div className="param-what">Qué modifica: <b>qué movimientos entran al cálculo</b>.</div>
          </div>
          <div className="card param">
            <p className="param-name">Par de monedas</p>
            <select className="input" style={{ maxWidth: '100%' }} value={cfg.par}
              onChange={e => {
                // Al cambiar de par se reponen sus supuestos de valuación: cada moneda
                // tiene el suyo y arrastrar el de la anterior daría un número sin sentido.
                const par = e.target.value as Cfg['par']
                setC({
                  par,
                  resid: criterio[par].resid,
                  margen: criterio[par].margen,
                  cierre: cierreDe(par),
                })
              }}>
              <option value="usd">Dólares ↔ Pesos</option>
              <option value="eur">Euros ↔ Pesos</option>
              <option value="brl">Reales ↔ Pesos</option>
              <option value="usdt">USDT ↔ Pesos</option>
              <option value="gbp">Libras ↔ Pesos</option>
              <option value="chq">Cheques ↔ Pesos</option>
            </select>
            <div className="param-what">Qué modifica: <b>sobre qué monedas se mide la ganancia</b>. Cada par tiene su resultado propio, sin mezclarse con los demás.</div>
          </div>
          <div className="card param">
            <p className="param-name">Cuentas corrientes</p>
            <label className="switch">
              <input type="checkbox" checked={cfg.cc} onChange={e => setC({ cc: e.target.checked })} />
              <span className="track" />Incluir operaciones por cta cte
            </label>
            <div className="param-what">Qué modifica: <b>si lo comprado/vendido por cuenta corriente suma al volumen</b>. Por defecto se incluye.</div>
          </div>
          <div className="card param">
            <p className="param-name">{NOMBRE_PAR[cfg.par]} que quedan en stock</p>
            <div className="radio-row">
              <label>
                <input type="radio" name="gn-resid" checked={cfg.resid === 'fijo'} onChange={() => setC({ resid: 'fijo' })} />
                Margen fijo por {sym}
                <input className="inline-num num" type="number" value={cfg.margen} step={0.005} min={0}
                  onChange={e => setC({ margen: Number(e.target.value) || 0 })} />
              </label>
              <label>
                <input type="radio" name="gn-resid" checked={cfg.resid === 'costo'} onChange={() => setC({ resid: 'costo' })} />
                Al costo (sin ganancia)
              </label>
              <label>
                <input type="radio" name="gn-resid" checked={cfg.resid === 'mtm'} onChange={() => setC({ resid: 'mtm' })} />
                {esChq ? 'A valor nominal' : 'A cotización de cierre'}
                <input className="inline-num num" type="number" value={cfg.cierre} step={esChq ? 0.01 : 1} min={0}
                  onChange={e => setC({ cierre: Number(e.target.value) || 0 })} />
              </label>
            </div>
            {/* DE DÓNDE SALE EL NÚMERO (11/12/2026). Se dice siempre, no solo cuando hay
                algo raro: un valor que aparece solo en un campo editable y no explica su
                origen es un valor en el que nadie confía, y termina pisado a mano. */}
            {!esChq && (
              cierreActual ? (
                <div className="param-what" style={{ marginTop: 6 }}>
                  {textoDeCierre(cierreActual)}
                  {cierreActual.aviso && (
                    <span style={{ display: 'block', marginTop: 2, color: 'var(--ambar, #b07615)' }}>
                      {cierreActual.aviso}
                    </span>
                  )}
                  {Math.abs(cfg.cierre - cierreActual.valor) > 0.005 && (
                    <span style={{ display: 'block', marginTop: 2 }}>
                      Editado a mano. El de mercado es {fmt0.format(cierreActual.valor)}.{' '}
                      <button type="button" className="chip" style={{ marginTop: 4 }}
                        onClick={() => setC({ cierre: cierreActual.valor })}>
                        Volver al de mercado
                      </button>
                    </span>
                  )}
                </div>
              ) : (
                <div className="param-what" style={{ marginTop: 6 }}>
                  Ninguna de las fuentes publica {NOMBRE_PAR[cfg.par].toLowerCase()} para este
                  cierre, así que el valor se carga a mano.
                </div>
              )
            )}
            <div className="param-what">Qué modifica: <b>cuánta ganancia se le asigna a lo comprado que todavía no se vendió</b>. {esChq
              ? 'En cheques el criterio es valuar la cartera a valor nominal (1,00): así la diferencia contra lo pagado se reconoce como ganancia en el momento del descuento.'
              : 'Con margen fijo se asume un margen por unidad; a cotización de cierre se valúa contra el blue comprador del último día del período.'}</div>
          </div>
          <div className="card param">
            <p className="param-name">Gastos</p>
            <label className="switch">
              <input type="checkbox" checked={cfg.gastos} onChange={e => setC({ gastos: e.target.checked })} />
              <span className="track" />Descontar gastos del período
            </label>
            <div className="param-what">Qué modifica: <b>si el número grande resta los gastos</b>. Apagado muestra la ganancia bruta.</div>
          </div>
          <div className="card param">
            <p className="param-name">Transferencias</p>
            <label className="switch">
              <input type="checkbox" checked={cfg.transferencias} onChange={e => setC({ transferencias: e.target.checked })} />
              <span className="track" />Sumar el resultado de las transferencias
            </label>
            <div className="param-what">
              Qué modifica: <b>si el número grande incluye las transferencias</b> (las operaciones
              marcadas con Op = T). Su ganancia es lo que ENTRA menos lo que SALE de cada par, sin
              calce ni spread: no tienen pata en pesos y por eso no entran en el cálculo de
              compras y ventas. El neto se convierte a pesos con la cotización del período.
              Solo cuentan las que tienen <b>sus dos puntas cargadas</b>; las que están a medio
              cargar se muestran aparte como transferencias en curso y este interruptor no las toca.
            </div>
          </div>

          {/* EL CRITERIO DE LA CASA, al final y separado del resto (11/12/2026).
              Todo lo de arriba se prueba y se pierde al cerrar; esto se guarda y le
              cambia el número a las tres pantallas. Por eso no es un control más acá
              adentro sino un enlace: el paso de más es lo que marca la diferencia entre
              probar y decidir. */}
          <div className="card param" style={{ borderLeft: '3px solid var(--brand)' }}>
            <p className="param-name">Criterio de valuación de la casa</p>
            <div className="param-what" style={{ marginBottom: 10 }}>
              Lo de arriba es para probar: se pierde al recargar y solo lo ves vos. El
              criterio con el que se valúa el stock en <b>las tres pantallas</b> de
              Ganancias se decide aparte, se guarda y queda registrado en Auditoría.
              <br />
              Hoy rige: <b>{describirCriterio(criterio, cfg.par)}</b> para {NOMBRE_PAR[cfg.par].toLowerCase()}.
            </div>
            <Link href="/dashboard/ganancias/criterio" className="chip chip-accion">
              Cambiar el criterio de la casa
            </Link>
          </div>
        </div>
      </aside>
    </div>

    </>
  )
}
