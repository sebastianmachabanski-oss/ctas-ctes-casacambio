-- La POSICIÓN ACUMULADA de cada moneda a una fecha (11/12/2026).
--
-- POR QUÉ HACE FALTA
-- Ganancias valuaba "el stock" del período, que es `compras − ventas` de esos días. Eso
-- no es lo que la casa tiene: es cuánto se desbalanceó en el período elegido. Mirando el
-- lunes y el martes por separado valúa dos veces mil dólares; mirando la semana, cero.
-- Medido sobre la base real, los desbalances mensuales suman 36,5 veces el anual.
--
-- Para valuar lo que la casa TIENE hace falta la tenencia acumulada desde el principio,
-- y eso es una suma sobre toda la tabla, no sobre los días del período.
--
-- POR QUÉ UNA FUNCIÓN Y NO UNA CONSULTA DESDE LA APP
-- Son todas las filas de la historia. Traerlas al servidor de Node para sumarlas sería
-- mover megabytes por red para devolver doce números. Postgres ya sabe sumar.
--
-- POR QUÉ NO ALCANZA `caja_totales`
-- Esa función existe desde el 5/7/2026 y es la que usa Inicio, pero le faltan tres
-- columnas que Ganancias sí mira: `libras`, `cc_usdt` y `cc_libras`. Se la deja como
-- está —cambiarla tocaría la pantalla de Inicio sin necesidad— y esta trae el juego
-- completo.
--
-- TODAS LAS OPERACIONES, no solo compras y ventas: un ingreso o un egreso también
-- cambian lo que hay en la caja. La tenencia es el saldo, no el resultado.
--
-- Es SEGURO correr esta migración dos veces: es un create or replace.

create or replace function public.posicion_acumulada(p_hasta date)
returns jsonb
language sql
stable
as $$
  select jsonb_build_object(
    'filas',      count(*),
    'pesos',      coalesce(sum(pesos), 0),
    'cheques',    coalesce(sum(cheques), 0),
    'dolares',    coalesce(sum(dolares), 0),
    'euros',      coalesce(sum(euros), 0),
    'reales',     coalesce(sum(reales), 0),
    'usdt',       coalesce(sum(usdt), 0),
    'libras',     coalesce(sum(libras), 0),
    'cc_pesos',   coalesce(sum(cc_pesos), 0),
    'cc_dolares', coalesce(sum(cc_dolares), 0),
    'cc_euros',   coalesce(sum(cc_euros), 0),
    'cc_reales',  coalesce(sum(cc_reales), 0),
    'cc_usdt',    coalesce(sum(cc_usdt), 0),
    'cc_libras',  coalesce(sum(cc_libras), 0)
  )
  from public.movimientos_caja
  where fecha <= p_hasta;
$$;

comment on function public.posicion_acumulada(date) is
  'Tenencia de cada moneda al cierre de p_hasta: la suma de TODOS los movimientos hasta '
  'esa fecha, inclusive. La usa Ganancias para valuar lo que la casa tiene, en lugar del '
  'desbalance del período. Ver docs/GANANCIAS.md.';
