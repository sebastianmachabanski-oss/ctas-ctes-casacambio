-- ═════════════════════════════════════════════════════════════════════════
-- Venta de cheques: el redescuento (30/11/2026)
-- ═════════════════════════════════════════════════════════════════════════
-- Volver a descontar un cheque en otra financiera. La casa lo tomó al 88 y lo vende al
-- 92: la diferencia entre los dos descuentos es el resultado. Para algunas oficinas ESE
-- es el negocio, no una variante.
--
-- ESTADO PROPIO Y NO `endosado`. Para entregarle el cheque a la financiera hay que
-- endosarlo —el acto jurídico es el mismo— pero la OPERACIÓN es distinta: endosar cancela
-- una deuda, vender da liquidez. Con un solo estado, la pregunta "¿cuánto gano
-- redescontando?" no se puede contestar.
--
-- Lo que sí se comparte es todo lo que depende del acto jurídico y no de la operación: la
-- responsabilidad solidaria (`endoso_con_garantia`) y el límite de endosos del BCRA.
--
-- SEGURA DE CORRER DOS VECES. Solo reemplaza dos CHECK por versiones con un valor más;
-- no toca ninguna fila y no borra nada.
-- ═════════════════════════════════════════════════════════════════════════

alter table public.cheques
  drop constraint if exists cheques_estado_ok;

alter table public.cheques
  add constraint cheques_estado_ok check (estado in
    ('en_cartera', 'depositado', 'acreditado', 'rechazado', 'endosado', 'devuelto',
     'incobrable', 'vendido'));

alter table public.cheques_eventos
  drop constraint if exists cheques_eventos_estado_ok;

alter table public.cheques_eventos
  add constraint cheques_eventos_estado_ok check (estado in
    ('en_cartera', 'depositado', 'acreditado', 'rechazado', 'endosado', 'devuelto',
     'incobrable', 'vendido'));

-- El índice de exposición cubre los dos: vendido con garantía sigue siendo riesgo igual
-- que endosado con garantía, porque en los dos casos la casa firmó.
drop index if exists public.cheques_endoso_garantia_idx;

create index if not exists cheques_endoso_garantia_idx
  on public.cheques (fecha_pago)
  where estado in ('endosado', 'vendido') and endoso_con_garantia;

comment on column public.cheques.endoso_con_garantia is
  'Si la casa quedó como garante al entregar el cheque, sea por endoso o por venta: '
  'en los dos casos firmó al dorso. NULL mientras siga en cartera. Decide si el cheque '
  'sigue contando como exposición.';
