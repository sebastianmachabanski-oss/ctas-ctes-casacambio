-- LA CUENTA DE LA GANANCIA DE UN DÍA, PASO A PASO (17/12/2026)
--
-- Solo lectura: no escribe ni cambia nada. Se pega en el SQL Editor de Supabase.
--
-- PARA QUÉ
-- Contesta "¿de dónde sale este número?" renglón por renglón: a cuánto se compró, a
-- cuánto se vendió, cuánto de eso se calzó y qué quedó en stock. Es la misma cuenta que
-- hace la pantalla de Ganancias, abierta en sus partes.
--
-- ALCANCE
-- Dólares, caja más cuenta corriente, criterio de margen fijo —el que tiene puesto la
-- casa—. No incluye transferencias (op = 'T'): su ganancia es lo que entra menos lo que
-- sale, sin calce ni spread, porque no tienen pata en pesos de la que sacar una tasa.
--
-- VALIDADO contra el motor de la app: sobre un día de prueba con compras y ventas por
-- caja y por cuenta corriente, un gasto y una transferencia, los ocho renglones dan
-- exactamente lo mismo que `calcPar` (src/lib/ganancias-composicion.ts).
  select (current_date - 1)::date as dia, 0.05::numeric as margen
),

-- Cada fila de movimientos_caja tiene dos patas: la de caja (dolares / pesos) y la de
-- cuenta corriente (cc_dolares / cc_pesos). Una fila usa una sola de las dos, y cuenta
-- como cambio solo si tiene volumen Y contrapartida en pesos.
patas as (
  select mc.operacion, mc.cliente, mc.dolares as vol, mc.pesos as ars, 'caja' as pata
  from public.movimientos_caja mc, parametros p
  where mc.fecha = p.dia and mc.operacion in ('COMPRA', 'VENTA')
    and (mc.op is null or mc.op <> 'T')
    and coalesce(mc.dolares, 0) <> 0 and coalesce(mc.pesos, 0) <> 0
  union all
  select mc.operacion, mc.cliente, mc.cc_dolares, mc.cc_pesos, 'cta cte'
  from public.movimientos_caja mc, parametros p
  where mc.fecha = p.dia and mc.operacion in ('COMPRA', 'VENTA')
    and (mc.op is null or mc.op <> 'T')
    and coalesce(mc.cc_dolares, 0) <> 0 and coalesce(mc.cc_pesos, 0) <> 0
),

totales as (
  select
    coalesce(sum(case when operacion = 'COMPRA' and vol > 0 and ars < 0 then vol end), 0) as qc,
    coalesce(sum(case when operacion = 'COMPRA' and vol > 0 and ars < 0 then -ars end), 0) as ac,
    coalesce(sum(case when operacion = 'VENTA' and vol < 0 and ars > 0 then -vol end), 0) as qv,
    coalesce(sum(case when operacion = 'VENTA' and vol < 0 and ars > 0 then ars end), 0) as av
  from patas
),

gastos as (
  select coalesce(sum(coalesce(mc.pesos, 0) + coalesce(mc.cc_pesos, 0)), 0) as g
  from public.movimientos_caja mc, parametros p
  where mc.fecha = p.dia and mc.operacion = 'GASTOS'
),

cuenta as (
  select t.*, g.g, p.dia, p.margen,
    case when t.qc > 0 then t.ac / t.qc end as t1,
    case when t.qv > 0 then t.av / t.qv end as t2,
    least(t.qc, t.qv) as calzado
  from totales t, gastos g, parametros p
)

select * from (
  select 1 as n, 'Día' as paso, to_char(dia, 'DD/MM/YYYY') as detalle, null::numeric as valor from cuenta
  union all select 2, 'Dólares comprados', 'suma de las compras', qc from cuenta
  union all select 3, 'Pesos entregados por esas compras', 'suma', ac from cuenta
  union all select 4, 'Precio promedio de COMPRA (t1)', 'pesos entregados / dólares comprados', round(t1, 4) from cuenta
  union all select 5, 'Dólares vendidos', 'suma de las ventas', qv from cuenta
  union all select 6, 'Pesos recibidos por esas ventas', 'suma', av from cuenta
  union all select 7, 'Precio promedio de VENTA (t2)', 'pesos recibidos / dólares vendidos', round(t2, 4) from cuenta
  union all select 8, 'SPREAD por dólar', 't2 menos t1', round(t2 - t1, 4) from cuenta
  union all select 9, 'CALZADO', 'el menor entre comprados y vendidos', calzado from cuenta
  union all select 10, 'Ganancia por el calce', 'calzado x spread', round(calzado * (t2 - t1)) from cuenta
  union all select 11, 'Stock del día (con signo)', 'comprados menos vendidos', qc - qv from cuenta
  union all select 12, 'Valuación del stock', 'stock x margen de ' || margen, round((qc - qv) * margen) from cuenta
  union all select 13, 'Gastos del día', 'ya vienen en negativo', g from cuenta
  union all select 14, 'GANANCIA NETA', 'calce + valuación + gastos', round(calzado * (t2 - t1) + (qc - qv) * margen + g) from cuenta
) x order by n;
