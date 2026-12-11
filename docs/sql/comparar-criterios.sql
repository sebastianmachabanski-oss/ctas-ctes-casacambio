-- COMPARAR LOS CRITERIOS DE VALUACIÓN, MES A MES (11/12/2026)
--
-- Solo lectura: no escribe ni cambia nada. Se pega en el SQL Editor de Supabase.
--
-- PARA QUÉ
-- Contesta una sola pregunta: cuánto cambia el resultado de cada mes según se valúe el
-- stock al costo, con un margen fijo o a cotización de cierre. Da las tres columnas al
-- lado y la diferencia entre las dos que importan, para poder verlo antes de elegir.
--
-- ALCANCE
-- Dólares, caja más cuenta corriente, los últimos trece meses. No incluye gastos ni
-- transferencias, que son del negocio y no de la moneda: por eso los números no coinciden
-- con el total de la pantalla de Ganancias, pero sí la DIFERENCIA entre criterios, que es
-- lo único que esta consulta compara.
--
-- LAS TRES FÓRMULAS
--   costo   calzado × spread                      (la operación, y nada más)
--   fijo    calzado × spread + (qC − qV) × margen  (margen sobre lo que entró en el mes)
--   cierre  P₀ × (c₁ − c₀) + qC × (c₁ − t₁) + qV × (t₂ − c₁)
--
--   qC, qV   dólares comprados y vendidos en el mes
--   t₁, t₂   precio promedio de compra y de venta del mes
--   P₀       dólares en poder de la casa al empezar el mes
--   c₀, c₁   cotización al empezar y al cerrar el mes

with parametros as (
  -- El margen del criterio "fijo", en pesos por dólar. Cambiar acá para probar otro.
  select 0.05::numeric as margen
),

meses as (
  select
    (date_trunc('month', current_date) - (n || ' months')::interval)::date as ini,
    (date_trunc('month', current_date) - (n || ' months')::interval
      + interval '1 month' - interval '1 day')::date as fin
  from generate_series(0, 12) as n
),

-- ── LAS OPERACIONES DEL MES ────────────────────────────────────────────────
-- Cada fila de movimientos_caja tiene dos patas: la de caja (dolares / pesos) y la de
-- cuenta corriente (cc_dolares / cc_pesos). Una fila usa una sola de las dos. Una pata
-- cuenta como cambio solo si tiene volumen Y contrapartida en pesos.
--
-- Las transferencias (op = 'T') quedan afuera: no tienen pata en pesos, así que no hay
-- spread que sacarles. Va con `op is null or op <> 'T'` porque `op` es NULL en casi todo
-- el histórico y un `op <> 'T'` dejaría afuera justamente esas filas.
patas as (
  select
    mc.fecha,
    mc.operacion,
    mc.dolares as vol,
    mc.pesos   as ars
  from public.movimientos_caja mc
  where mc.operacion in ('COMPRA', 'VENTA')
    and (mc.op is null or mc.op <> 'T')
    and coalesce(mc.dolares, 0) <> 0
    and coalesce(mc.pesos, 0) <> 0
  union all
  select
    mc.fecha,
    mc.operacion,
    mc.cc_dolares as vol,
    mc.cc_pesos   as ars
  from public.movimientos_caja mc
  where mc.operacion in ('COMPRA', 'VENTA')
    and (mc.op is null or mc.op <> 'T')
    and coalesce(mc.cc_dolares, 0) <> 0
    and coalesce(mc.cc_pesos, 0) <> 0
),

ops as (
  select
    m.ini,
    m.fin,
    coalesce(sum(case when p.operacion = 'COMPRA' and p.vol > 0 and p.ars < 0
                      then p.vol end), 0) as qc,
    coalesce(sum(case when p.operacion = 'COMPRA' and p.vol > 0 and p.ars < 0
                      then -p.ars end), 0) as ac,
    coalesce(sum(case when p.operacion = 'VENTA' and p.vol < 0 and p.ars > 0
                      then -p.vol end), 0) as qv,
    coalesce(sum(case when p.operacion = 'VENTA' and p.vol < 0 and p.ars > 0
                      then p.ars end), 0) as av
  from meses m
  left join patas p on p.fecha between m.ini and m.fin
  group by m.ini, m.fin
),

-- ── LA TENENCIA AL EMPEZAR EL MES ──────────────────────────────────────────
-- Todos los dólares que pasaron por la casa desde el primer movimiento hasta el día
-- anterior al mes, caja más cuenta corriente. Van TODAS las operaciones, no solo compras
-- y ventas: un ingreso o un egreso también cambian lo que hay en la caja.
tenencia as (
  select
    m.ini,
    coalesce((
      select sum(coalesce(mc.dolares, 0) + coalesce(mc.cc_dolares, 0))
      from public.movimientos_caja mc
      where mc.fecha < m.ini
    ), 0) as p0
  from meses m
),

-- ── LAS COTIZACIONES ───────────────────────────────────────────────────────
-- La vara es la VENTA del blue, la misma en los dos extremos: si un extremo saliera de la
-- venta y el otro de la compra, la resta mediría el spread entre puntas en vez del
-- movimiento del mercado. La compra queda de respaldo por si una fuente publicara compra
-- y no venta.
--
-- De cada fuente se toma su ÚLTIMA lectura del día (el cierre es con lo que terminó la
-- jornada, no el promedio del día), y después se promedian las fuentes.
lecturas as (
  select distinct on (cm.fuente, (cm.tomada_en at time zone 'America/Argentina/Buenos_Aires')::date)
    (cm.tomada_en at time zone 'America/Argentina/Buenos_Aires')::date as dia,
    cm.fuente,
    coalesce(nullif(cm.venta, 0), nullif(cm.compra, 0)) as valor
  from public.cotizaciones_mercado cm
  where cm.clave = 'blue'
    and coalesce(nullif(cm.venta, 0), nullif(cm.compra, 0)) > 0
  order by cm.fuente,
           (cm.tomada_en at time zone 'America/Argentina/Buenos_Aires')::date,
           cm.tomada_en desc
),

-- El promedio se redondea a dos decimales, igual que `cierre.ts`. Sin esto la cotización
-- difiere en centavos y, multiplicada por una tenencia de cientos de miles de dólares,
-- el resultado del mes se corre en miles de pesos.
cierres_dia as (
  select dia, round(avg(valor), 2) as valor
  from lecturas
  group by dia
),

-- La cotización de una fecha: la del día, o la del último día con datos dentro de los
-- cinco anteriores (un sábado toma el viernes). Más atrás no se estira.
cotizaciones as (
  select
    m.ini,
    (select c.valor from cierres_dia c
      where c.dia <= m.ini - 1 and c.dia >= m.ini - 6
      order by c.dia desc limit 1) as c0,
    (select c.valor from cierres_dia c
      where c.dia <= least(m.fin, current_date) and c.dia >= least(m.fin, current_date) - 5
      order by c.dia desc limit 1) as c1
  from meses m
),

-- ── LAS TRES FÓRMULAS ──────────────────────────────────────────────────────
base as (
  select
    o.ini,
    o.fin,
    o.qc, o.qv,
    case when o.qc > 0 then o.ac / o.qc end as t1,
    case when o.qv > 0 then o.av / o.qv end as t2,
    least(o.qc, o.qv) as calzado,
    t.p0,
    z.c0,
    z.c1,
    p.margen
  from ops o
  join tenencia t   on t.ini = o.ini
  join cotizaciones z on z.ini = o.ini
  cross join parametros p
),

calculado as (
  select
    b.*,
    case when b.qc > 0 and b.qv > 0 then b.calzado * (b.t2 - b.t1) else 0 end as por_calce,
    case when b.c0 is not null and b.c1 is not null then
      b.p0 * (b.c1 - b.c0)
      + b.qc * (b.c1 - coalesce(b.t1, b.c1))
      + b.qv * (coalesce(b.t2, b.c1) - b.c1)
    end as total_cierre
  from base b
)

select
  to_char(ini, 'YYYY-MM')                                   as mes,
  round(qc)                                                 as "dólares comprados",
  round(qv)                                                 as "dólares vendidos",
  round(p0)                                                 as "tenencia al abrir",
  round(c0, 2)                                              as "cotización apertura",
  round(c1, 2)                                              as "cotización cierre",
  round(por_calce)                                          as "al costo",
  round(por_calce + (qc - qv) * margen)                     as "margen fijo",
  round(total_cierre)                                       as "a cotización de cierre",
  round(total_cierre - (por_calce + (qc - qv) * margen))    as "diferencia"
from calculado
order by ini;
