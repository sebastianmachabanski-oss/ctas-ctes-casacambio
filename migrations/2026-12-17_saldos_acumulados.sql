-- EL SALDO DE CAJA DESPUÉS DE CADA MOVIMIENTO (17/12/2026)
--
-- POR QUÉ HACE FALTA
-- Cuando la caja no cuadra, la pregunta es "¿en qué momento se despegó?". Hoy no hay
-- forma de contestarla: la grilla muestra los movimientos pero no cómo iba quedando el
-- saldo, así que hay que sumar a mano desde el principio del día.
--
-- La semana pasada costó horas: un faltante el viernes y un sobrante el lunes, y para
-- acotarlos hubo que mirar el día entero movimiento por movimiento.
--
-- QUÉ DEVUELVE
-- Para cada movimiento del rango, cuánto había en caja —pesos y dólares— DESPUÉS de ese
-- movimiento, contando TODA la historia anterior y no solo el rango.
--
-- POR QUÉ DOS PARTES
-- El saldo de una fila es la suma de todo lo anterior, y recorrer la tabla entera por
-- cada página sería una recorrida completa por pantalla. Acá son dos pasos: una suma
-- hasta el día anterior al rango —que el índice de fecha resuelve— y después el
-- acumulado dentro del rango, que son pocos días.
--
-- EL ORDEN ES EL MISMO QUE EL DE LA GRILLA, Y ESO NO ES UN DETALLE
-- Un acumulado solo significa algo si el orden en que suma es el orden en que se leen
-- las filas. Si no coinciden, la columna muestra saltos que no existieron. Por eso el
-- `order by` de acá tiene que ser el inverso exacto del que usa la grilla, y los dos
-- están escritos al lado de su explicación: `fecha`, después el lugar en la planilla,
-- después cuándo se cargó, y `id` para desempatar — sin ese último, dos filas idénticas
-- del mismo día podrían ordenarse distinto en dos consultas y el saldo bailaría.
--
-- SOLO LA CAJA, NO LA CUENTA CORRIENTE (corregido el 18/12/2026)
-- La primera versión sumaba las dos patas —`pesos + cc_pesos`— y el número no coincidía
-- con ninguna tarjeta de Inicio, que separa "Total pesos" de "Cta cte" como lo hace toda
-- la app. Un saldo que no se puede contrastar contra nada es un saldo en el que no se
-- puede confiar.
--
-- Ahora suma solo la columna de caja, así que con el período en "Todo" la última fila
-- tiene que dar exactamente "Total pesos" y "Total dólares" de las tarjetas. Esa es la
-- comprobación que cualquiera puede hacer en diez segundos, y por eso importa.
--
-- Lo que sigue sin coincidir, y está bien: "Saldo en caja" de la tarjeta resta el dinero
-- en la calle. Esta columna no lo resta — dice cuánto pasó por la caja, no cuánto queda
-- adentro del cajón.
--
-- IGNORA LOS FILTROS A PROPÓSITO
-- Es el saldo de la CAJA, no el de las filas que se están mirando. Filtrar por un
-- cliente y ver un acumulado que solo suma sus operaciones sería un número que no existe
-- en ningún lado.
--
-- Es SEGURO correr esta migración dos veces: es un create or replace.

create or replace function public.saldos_acumulados(p_desde date, p_hasta date)
returns table (
  id          uuid,
  saldo_pesos numeric,
  saldo_dolares numeric
)
language sql
stable
as $$
  with antes as (
    select
      coalesce(sum(coalesce(pesos, 0)), 0)   as pesos,
      coalesce(sum(coalesce(dolares, 0)), 0) as dolares
    from public.movimientos_caja
    where fecha < p_desde
  )
  select
    m.id,
    (select pesos from antes)   + sum(coalesce(m.pesos, 0))   over w,
    (select dolares from antes) + sum(coalesce(m.dolares, 0)) over w
  from public.movimientos_caja m
  where m.fecha >= p_desde and m.fecha <= p_hasta
  window w as (
    order by m.fecha, m.fila_sheet nulls last, m.creado_at, m.id
    rows between unbounded preceding and current row
  );
$$;

comment on function public.saldos_acumulados(date, date) is
  'Saldo de caja —pesos y dólares, SOLO la pata de caja— después de cada movimiento '
  'del rango, contando toda la historia anterior. Lo usa la grilla de Inicio para que se '
  'pueda ver en qué movimiento el saldo se despegó de lo contado. Ignora los filtros de '
  'la pantalla a propósito: es el saldo de la caja, no el de las filas visibles.';
