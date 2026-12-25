-- CIERRE DE SESIÓN EN AUDITORÍA (25/12/2026)
--
-- POR QUÉ
-- El registro de ingresos quedó andando, pero faltaba la otra mitad: cuándo la persona
-- se va. Sin el cierre, una sesión abierta a las nueve de la mañana y otra abierta al
-- día siguiente se leen igual, y no hay forma de saber si alguien dejó el sistema
-- abierto toda la noche en una máquina del mostrador.
--
-- `accion` tiene un CHECK con la lista cerrada de acciones, así que hay que ampliarla.
-- El nombre del constraint es el que le pone Postgres a un check declarado en la
-- columna: <tabla>_<columna>_check.
--
-- Es SEGURO correr esta migración dos veces.

alter table public.auditoria drop constraint if exists auditoria_accion_check;
alter table public.auditoria
  add constraint auditoria_accion_check check (accion in
    ('alta', 'edicion', 'borrado', 'ingreso_calle',
     'login', 'logout', 'login_fallido', 'usuario', 'config', 'arqueo'));

comment on column public.auditoria.accion is
  'login: se abrió una sesión (con la clave tipeada o guardada en el navegador). '
  'logout: la persona cerró sesión desde el botón Salir. Una sesión abandonada sin '
  'cerrar no deja línea de logout: caduca sola y nadie avisa.';
