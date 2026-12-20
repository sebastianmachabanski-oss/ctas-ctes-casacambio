-- ARQUEO DE CAJA (18/12/2026)
--
-- POR QUÉ
-- Dos episodios en una semana: un faltante el viernes y un sobrante el lunes. Las dos
-- veces se perdieron horas, y las dos veces la pregunta era la misma — "¿hasta cuándo
-- sabemos que la caja estaba bien?". No había forma de contestarla: nadie dejaba
-- registro de haber contado.
--
-- Un arqueo guardado convierte esa pregunta en una consulta. Y la diferencia, cuando la
-- hay, deja de depender de que alguien se acuerde: queda escrita, con fecha, con quién
-- contó y con cuánto decía el sistema en ese momento.
--
-- DOS FORMAS DE CERRAR, LAS DOS VÁLIDAS
-- Con detalle de billetes, que es lo que permite encontrar un error de conteo. Y sin él
-- —"la cuenta ya está hecha, la caja está bien"—, porque en muchas casas el arqueo se
-- hace en papel y obligar a tipearlo de nuevo haría que no se registre ninguno. Un
-- arqueo sin detalle igual deja lo que importa: cuándo, quién, y que estaba conforme.
--
-- EL SALDO QUE SE GUARDA ES EL DEL MOMENTO, NO UNA REFERENCIA
-- `saldo_sistema` se copia al arquear y no se recalcula nunca. Si mañana alguien edita
-- un movimiento viejo, el arqueo tiene que seguir diciendo qué se comparó ese día; si no,
-- la diferencia que se registró dejaría de tener sentido. Es el mismo criterio que ya
-- usa `auditoria` al copiar el nombre del usuario en vez de apuntarlo.
--
-- Es SEGURO correr esta migración dos veces.

create table if not exists public.arqueos (
  id            uuid primary key default gen_random_uuid(),
  -- El día de la caja que se arquea. Puede no ser hoy: a veces se cierra al día
  -- siguiente, antes de abrir.
  fecha         date        not null,
  -- Cuándo se registró, que es otra cosa: sirve para ubicar el arqueo entre los
  -- movimientos del día.
  momento       timestamptz not null default now(),

  -- Quién contó. Copiado y no por join, igual que en `auditoria`: si mañana se borra o
  -- se renombra el usuario, el arqueo tiene que seguir diciendo quién lo hizo.
  usuario_id     uuid references auth.users(id),
  usuario_nombre text not null,

  /*
   * Cómo cerró:
   *   cuadra            contado y sistema coinciden en todas las monedas con detalle
   *   con_diferencia    hay al menos una moneda donde no coinciden
   *   sin_detalle       se dio por bueno sin cargar el conteo
   *
   * No hay un cuarto estado para el arqueo a medias: se probó y se descartó. Una moneda
   * sin conteo es una moneda que el operador dio por buena, no una que nadie miró — o se
   * cierra el arqueo en el momento, o no se hace.
   *
   * Lo calcula la app al guardar y se guarda, en lugar de deducirlo al leer: el día que
   * cambie la forma de calcularlo, los arqueos viejos tienen que seguir diciendo lo que
   * dijeron.
   */
  estado        text not null,
  notas         text,
  creado_en     timestamptz not null default now()
);

alter table public.arqueos
  drop constraint if exists arqueos_estado_ok;
alter table public.arqueos
  add constraint arqueos_estado_ok check (estado in ('cuadra', 'con_diferencia', 'sin_detalle'));

-- Para ubicar el último arqueo de un día, que es la consulta de todos los días.
create index if not exists arqueos_fecha_idx on public.arqueos (fecha desc, momento desc);

-- ── Una fila por moneda ────────────────────────────────────────────────────
--
-- Separada de `arqueos` porque un arqueo cubre varias monedas y cada una cierra por su
-- cuenta: los pesos pueden cuadrar y los dólares no.
create table if not exists public.arqueos_moneda (
  id            uuid primary key default gen_random_uuid(),
  arqueo_id     uuid not null references public.arqueos(id) on delete cascade,
  -- PESOS, DOLARES, EUROS, REALES, USDT, LIBRAS. Los mismos nombres que usa el motor.
  moneda        text not null,

  -- Lo que decía el sistema: el saldo EN CAJA, o sea el total del período menos lo que
  -- está en la calle. Es el efectivo que debería estar en el cajón, que es contra lo que
  -- se cuenta. Comparar contra el total daría diferencia siempre, por la plata afuera.
  saldo_sistema numeric(18,2) not null,

  -- Lo que se contó. NULO cuando la moneda se dio por buena sin contar: eso es distinto
  -- de haber contado cero, y guardarlo como 0 inventaría una diferencia que nadie midió.
  saldo_contado numeric(18,2),

  /*
   * El conteo por denominación: {"10000": 12, "2000": 40, ...}.
   *
   * En jsonb y no en una tercera tabla: las denominaciones cambian con el tiempo —el
   * billete de 20.000 no existía hace dos años— y una tabla de denominaciones obligaría
   * a migrar cada vez que el Banco Central saca uno nuevo. Acá entra lo que haya.
   *
   * NULO cuando se cerró sin detalle.
   */
  detalle       jsonb,

  creado_en     timestamptz not null default now()
);

create index if not exists arqueos_moneda_arqueo_idx on public.arqueos_moneda (arqueo_id);

comment on table public.arqueos is
  'Cada vez que alguien cuenta la caja y la da por cerrada. Deja el punto desde el cual '
  'se sabe que estaba bien, que es por donde hay que empezar a mirar cuando no cuadra.';
comment on column public.arqueos_moneda.saldo_sistema is
  'El saldo EN CAJA al momento de arquear: total menos lo que está en la calle. Copiado '
  'y nunca recalculado — si se edita un movimiento viejo, el arqueo tiene que seguir '
  'diciendo qué se comparó ese día.';
comment on column public.arqueos_moneda.saldo_contado is
  'NULO si la moneda se dio por buena sin contar. Distinto de contar cero.';

-- ── El arqueo deja su línea en Auditoría ───────────────────────────────────
--
-- Pedido del 18/12/2026: que quede registrado que se hizo la caja, con fecha, hora,
-- operador y cómo cerró. La pantalla de Auditoría ya es donde se mira "qué pasó acá", y
-- tener los arqueos en otro lado obligaría a cruzar dos listas a mano.
--
-- `accion` tiene un CHECK con la lista cerrada de acciones, así que hay que ampliarla.
-- El nombre del constraint es el que le pone Postgres a un check declarado en la
-- columna: <tabla>_<columna>_check.
alter table public.auditoria drop constraint if exists auditoria_accion_check;
alter table public.auditoria
  add constraint auditoria_accion_check check (accion in
    ('alta', 'edicion', 'borrado', 'ingreso_calle',
     'login', 'login_fallido', 'usuario', 'config', 'arqueo'));

-- ── Quién puede ver y registrar arqueos ────────────────────────────────────
--
-- Verlos: cualquiera del staff — un operador que no puede ver cómo cerró la caja no
-- puede usar el dato para nada.
-- Registrarlos: también el staff. Contar la caja es parte del trabajo del mostrador.
-- Borrarlos: NADIE. Un arqueo es un registro de lo que pasó; si se pudiera borrar, el
-- faltante del viernes se arregla borrando el arqueo del jueves.
alter table public.arqueos enable row level security;
alter table public.arqueos_moneda enable row level security;

drop policy if exists "Staff ve arqueos" on public.arqueos;
create policy "Staff ve arqueos" on public.arqueos
  for select using (public.es_staff());

drop policy if exists "Staff registra arqueos" on public.arqueos;
create policy "Staff registra arqueos" on public.arqueos
  for insert with check (public.es_staff());

drop policy if exists "Staff ve el detalle de arqueos" on public.arqueos_moneda;
create policy "Staff ve el detalle de arqueos" on public.arqueos_moneda
  for select using (public.es_staff());

drop policy if exists "Staff registra el detalle de arqueos" on public.arqueos_moneda;
create policy "Staff registra el detalle de arqueos" on public.arqueos_moneda
  for insert with check (public.es_staff());
