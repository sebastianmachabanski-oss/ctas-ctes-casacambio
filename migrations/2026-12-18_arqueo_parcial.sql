-- ARQUEO PARCIAL (18/12/2026)
--
-- POR QUÉ
-- El arqueo nació con tres estados: cuadra, con_diferencia y sin_detalle. Eso suponía que
-- el operador cuenta todo o no cuenta nada, y el caso real es el del medio: en esta casa
-- los pesos y los dólares se cuentan todos los días, y los euros y los reales casi no se
-- mueven — cargarlos es trabajo de más para un importe que no mueve la aguja.
--
-- Entonces lo normal es "conté lo que importa". Y lo que quedó sin contar puede quedar de
-- dos formas, que NO son lo mismo:
--
--   el operador las revisó por fuera y dice que están bien  → sigue siendo un control
--   nadie las miró                                          → no hay control sobre ellas
--
-- El segundo caso es el que faltaba nombrar. Un arqueo que dijera "la caja cuadra" sin
-- que nadie haya mirado los euros mandaría a buscar un descuadre de euros a partir de una
-- fecha en la que no se verificó nada — que es exactamente el problema que el arqueo vino
-- a resolver.
--
-- QUÉ CAMBIA
-- Un estado más: `parcial`. Nada de lo ya guardado se toca.
--
-- Es SEGURO correr esta migración dos veces.

alter table public.arqueos
  drop constraint if exists arqueos_estado_ok;
alter table public.arqueos
  add constraint arqueos_estado_ok check (estado in
    ('cuadra', 'con_diferencia', 'sin_detalle', 'parcial'));

comment on column public.arqueos.estado is
  'cuadra: todo lo contado coincide y nada quedó sin verificar. '
  'con_diferencia: alguna moneda contada no coincide. '
  'sin_detalle: no se contó nada, pero el operador dio la caja por buena. '
  'parcial: quedó al menos una moneda sin contar y sin dar por buena.';
