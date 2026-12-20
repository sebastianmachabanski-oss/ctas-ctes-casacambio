-- EL DINERO EN LA CALLE, EN UNA SOLA CONSULTA (20/12/2026)
--
-- POR QUÉ
-- El total "en calle" por moneda se venía armando trayendo las filas al servidor de a
-- 1.000 y sumándolas en JavaScript. Con decenas de miles de movimientos eso son decenas
-- de viajes de ida y vuelta contra la base, y la función de Netlify tiene un límite de
-- tiempo: cuando se pasa, devuelve una página de error en vez de JSON y la pantalla no
-- puede ni leer el saldo.
--
-- Pasó en la demo el 20/12/2026: el arqueo abrió bien a las 16:12 y media hora después
-- ya no podía leer el saldo. Intermitente, que es lo que se espera de algo que está justo
-- en el límite.
--
-- Esto lo hace de una. La suma entera ocurre adentro de Postgres y vuelve un solo objeto.
--
-- LA REGLA ES LA DE LA PLANILLA, SIN CAMBIOS
-- Al total de la calle suman SOLO los valores positivos de cada columna —un valor
-- negativo es plata que volvió, y la planilla no la resta del dinero afuera— y quedan
-- afuera las filas sin repartidor asignado y las de operación 'OPERACION?'.
--
-- `greatest(columna, 0)` da 0 cuando la columna es nula, que es lo mismo que hacía
-- `Math.max(0, valor ?? 0)` en el código que reemplaza.
--
-- Es SEGURO correr esta migración dos veces.

create or replace function public.caja_en_calle()
returns jsonb
language sql
stable
as $$
  select jsonb_build_object(
    'pesos',   coalesce(sum(greatest(pesos,   0)), 0),
    'cheques', coalesce(sum(greatest(cheques, 0)), 0),
    'dolares', coalesce(sum(greatest(dolares, 0)), 0),
    'euros',   coalesce(sum(greatest(euros,   0)), 0),
    'reales',  coalesce(sum(greatest(reales,  0)), 0),
    'usdt',    coalesce(sum(greatest(usdt,    0)), 0),
    'libras',  coalesce(sum(greatest(libras,  0)), 0)
  )
  from public.movimientos_caja
  where debe is not null
    and operacion <> 'OPERACION?';
$$;

comment on function public.caja_en_calle() is
  'Dinero con repartidor asignado ("en la calle"), por moneda. Solo suman los valores '
  'positivos, como en la planilla. Sin parámetro de fecha a propósito: lo que está '
  'afuera está afuera, no depende del período que se esté mirando en pantalla.';

-- El índice hace que la consulta mire solo las filas con repartidor en vez de recorrer
-- la tabla entera. Son una minoría, así que va parcial.
create index if not exists movimientos_caja_debe_idx
  on public.movimientos_caja (debe)
  where debe is not null;
