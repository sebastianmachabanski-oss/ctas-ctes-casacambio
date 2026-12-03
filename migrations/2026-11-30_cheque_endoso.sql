-- ═════════════════════════════════════════════════════════════════════════
-- Endoso de cheques: si la casa quedó como garante (30/11/2026)
-- ═════════════════════════════════════════════════════════════════════════
-- Todos los que firman un cheque quedan SOLIDARIAMENTE OBLIGADOS: si rebota, el que lo
-- recibió se lo reclama a la casa, que ya no lo tiene pero sigue respondiendo. Salir de
-- la cartera y salir de la exposición son dos cosas distintas, y hasta ahora la app las
-- trataba como una sola — un cheque endosado desaparecía de la concentración por
-- librador, que es justo donde hay que verlo.
--
-- La excepción es el endoso SIN GARANTÍA, que libera de responder. Entregar un cheque al
-- portador sin firmarlo es el mismo caso: no se es endosante. Por eso hace falta
-- guardarlo: es lo que decide si el cheque sigue contando como riesgo.
--
--   true   endosado con garantía  → sigue siendo exposición hasta la fecha de pago
--   false  endosado sin garantía  → sale de la exposición el mismo día
--   null   todavía no se endosó
--
-- SEGURA DE CORRER DOS VECES. Agrega una columna que admite nulos; no toca ninguna fila.
-- ═════════════════════════════════════════════════════════════════════════

alter table public.cheques
  add column if not exists endoso_con_garantia boolean;

comment on column public.cheques.endoso_con_garantia is
  'Si la casa quedó como garante al endosar. NULL mientras no esté endosado. '
  'Decide si el cheque sigue contando como exposición: el endosante responde '
  'solidariamente salvo endoso sin garantía.';

-- Los endosados con garantía se consultan para medir exposición, y son pocos frente al
-- total: índice parcial, como el del calendario de vencimientos.
create index if not exists cheques_endoso_garantia_idx
  on public.cheques (fecha_pago)
  where estado = 'endosado' and endoso_con_garantia;
