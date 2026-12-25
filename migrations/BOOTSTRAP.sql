-- ============================================================================
-- BOOTSTRAP — base completa desde cero
--
-- GENERADO por scripts/generar-bootstrap.mts el 2026-11-30. NO EDITAR A MANO:
-- el próximo que corra el generador pisa los cambios. Para modificarlo, tocá la
-- migración correspondiente y volvé a generar.
--
-- CÓMO SE USA: pegar entero en el SQL Editor de Supabase.
--
--   · En un proyecto NUEVO, lo levanta de cero.
--   · En uno que YA TIENE DATOS, lo pone al día: agrega lo que falte y deja lo que
--     esté. Es idempotente (todo va con `if not exists` / `create or replace` /
--     `drop ... if exists` antes de crear), así que se puede correr las veces que
--     haga falta. Los archivos que corrigen datos ya cargados quedan EXCLUIDOS a
--     propósito, justamente para que correrlo sobre una base viva sea seguro.
--
-- Es la forma de mantener dos bases espejadas: se corre en las dos y quedan iguales.
--
-- Contiene 30 archivos. Quedan afuera 4:
--   · 2026-07-06_ve_ganancias.sql
--     SUPERADA por 2026-08-11_roles.sql, que elimina `ve_ganancias` y la reemplaza por el rol. Esa migración se protege con un `if exists` sobre la columna, así que funciona sin esta.
--   · 2026-08-13_rollback_roles.sql
--     ROLLBACK: deshace el modelo de roles. Incluirla dejaría la base en el modelo viejo.
--   · 2026-09-01_corregir_signo_cta_cte.sql
--     Corrige el signo de filas YA CARGADAS. En una base vacía no hay nada que corregir.
--   · 2026-09-01_detectar_huerfanas_diario.sql
--     Diagnóstico: solo consulta, no modifica nada. Es una herramienta, no un paso de instalación.
-- ============================================================================


-- ══════════════════════════════════════════════════════════════════════════
-- schema.sql
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================
-- SCHEMA COMPLETO - Casa de Cambio
-- Ejecutar en el SQL Editor de Supabase (nuevo proyecto)
-- ============================================================

-- ── 0. MODELO DE ROLES ───────────────────────────────────────────
--   cliente        solo su cuenta corriente y su contraseña
--   operador       cuentas corrientes y transacciones; carga, pero NO edita ni borra
--   administrador  acceso total SIN Ganancias
--   superadmin     acceso total CON Ganancias
--
-- El rol es la ÚNICA fuente de verdad de permisos. Las policies no comparan strings:
-- llaman a los predicados de más abajo, que son el espejo de src/lib/roles.ts.


-- ── 1. TABLA: profiles ───────────────────────────────────────────
create table if not exists public.profiles (
  id                 uuid primary key references auth.users(id) on delete cascade,
  email              text not null unique,
  nombre             text not null,
  rol                text not null check (rol in ('superadmin', 'administrador', 'operador', 'cliente')),
  activo             boolean not null default true,
  cuenta_cte         text,
  telefono           text,
  notas              text,
  debe_cambiar_clave boolean not null default false,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

alter table public.profiles enable row level security;

-- Predicados de permiso — el único lugar donde vive la jerarquía.
-- `security definer` para que puedan consultar `profiles` sin quedar atrapados en la
-- RLS de la propia tabla.
create or replace function public.rol_actual()
returns text language sql stable security definer set search_path = public as $$
  select rol from public.profiles where id = auth.uid()
$$;

create or replace function public.es_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.rol_actual() in ('superadmin', 'administrador'), false)
$$;

create or replace function public.es_staff()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.rol_actual() in ('superadmin', 'administrador', 'operador'), false)
$$;

create or replace function public.ve_ganancias()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.rol_actual() = 'superadmin', false)
$$;

drop policy if exists "Usuarios ven su propio perfil" on public.profiles;
create policy "Usuarios ven su propio perfil"
  on public.profiles for select
  using (auth.uid() = id);

drop policy if exists "Administradores ven todos los perfiles" on public.profiles;
create policy "Administradores ven todos los perfiles"
  on public.profiles for select
  using (public.es_admin());

drop policy if exists "Administradores editan perfiles" on public.profiles;
create policy "Administradores editan perfiles"
  on public.profiles for update
  using (public.es_admin());

drop policy if exists "Usuarios actualizan su propio perfil" on public.profiles;
create policy "Usuarios actualizan su propio perfil"
  on public.profiles for update
  using (auth.uid() = id);

-- Trigger para updated_at
create or replace function public.handle_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists on_profiles_updated on public.profiles;
create trigger on_profiles_updated
  before update on public.profiles
  for each row execute procedure public.handle_updated_at();

-- Trigger: crear perfil automáticamente al registrar usuario en auth
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer as $$
begin
  insert into public.profiles (id, email, nombre, rol)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data->>'nombre', split_part(new.email, '@', 1)),
    coalesce(new.raw_user_meta_data->>'rol', 'cliente')
  );
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();


-- ── 2. TABLA: cuentas_corrientes ─────────────────────────────────
create table if not exists public.cuentas_corrientes (
  id         uuid primary key default gen_random_uuid(),
  nombre     text not null unique,
  activo     boolean not null default true,
  created_at timestamptz not null default now()
);

alter table public.cuentas_corrientes enable row level security;

drop policy if exists "Autenticados ven cuentas activas" on public.cuentas_corrientes;
create policy "Autenticados ven cuentas activas"
  on public.cuentas_corrientes for select
  to authenticated
  using (activo = true);

drop policy if exists "Administradores gestionan cuentas" on public.cuentas_corrientes;
create policy "Administradores gestionan cuentas"
  on public.cuentas_corrientes for all
  using (public.es_admin());


-- ── 3. TABLA: tipos_operacion ────────────────────────────────────
create table if not exists public.tipos_operacion (
  id          uuid primary key default gen_random_uuid(),
  codigo      text not null unique,
  descripcion text not null,
  activo      boolean not null default true,
  created_at  timestamptz not null default now()
);

alter table public.tipos_operacion enable row level security;

drop policy if exists "Autenticados ven tipos activos" on public.tipos_operacion;
create policy "Autenticados ven tipos activos"
  on public.tipos_operacion for select
  to authenticated
  using (activo = true);

drop policy if exists "Administradores gestionan tipos" on public.tipos_operacion;
create policy "Administradores gestionan tipos"
  on public.tipos_operacion for all
  using (public.es_admin());

-- Tipos de operación iniciales (ajustar según necesidad)
insert into public.tipos_operacion (codigo, descripcion) values
  ('COMPRA',  'Compra de divisa'),
  ('VENTA',   'Venta de divisa'),
  ('INGRESO', 'Ingreso de fondos'),
  ('EGRESO',  'Egreso de fondos')
on conflict (codigo) do nothing;


-- ── 4. TABLA: diario ─────────────────────────────────────────────
create table if not exists public.diario (
  id                uuid primary key default gen_random_uuid(),
  fecha             date not null,
  tipo              text not null,
  cuenta_cte        text not null,
  operacion         text not null,
  concepto          text,
  evento            text,
  detalle           text,
  recibo            text,
  moneda            text not null default 'ARS',
  monto             numeric(18,2) not null default 0,
  cc_pesos          numeric(18,2),
  cc_dolares        numeric(18,2),
  cc_euros          numeric(18,2),
  cc_reales         numeric(18,2),
  anulado           boolean not null default false,
  anulado_por       text,
  anulado_at        timestamptz,
  motivo_anulacion  text,
  notas             text,
  creado_por        text,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create index if not exists idx_diario_fecha      on public.diario(fecha);
create index if not exists idx_diario_cuenta_cte on public.diario(cuenta_cte);
create index if not exists idx_diario_tipo       on public.diario(tipo);

alter table public.diario enable row level security;

drop policy if exists "Clientes ven sus propios movimientos" on public.diario;
create policy "Clientes ven sus propios movimientos"
  on public.diario for select
  using (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid()
        and p.rol = 'cliente'
        and p.cuenta_cte = diario.cuenta_cte
    )
  );

drop policy if exists "Staff ve el diario" on public.diario;
create policy "Staff ve el diario"
  on public.diario for select
  using (public.es_staff());

drop policy if exists "Staff inserta en el diario" on public.diario;
create policy "Staff inserta en el diario"
  on public.diario for insert
  with check (public.es_staff());

drop policy if exists "Administradores actualizan el diario" on public.diario;
create policy "Administradores actualizan el diario"
  on public.diario for update
  using (public.es_admin());

drop trigger if exists on_diario_updated on public.diario;
create trigger on_diario_updated
  before update on public.diario
  for each row execute procedure public.handle_updated_at();


-- ── 5. VISTA: saldos_cuenta_corriente ────────────────────────────
drop view if exists public.saldos_cuenta_corriente cascade;
create or replace view public.saldos_cuenta_corriente as
select
  cuenta_cte,
  sum(cc_pesos)    as saldo_pesos,
  sum(cc_dolares)  as saldo_dolares,
  sum(cc_euros)    as saldo_euros,
  sum(cc_reales)   as saldo_reales,
  max(fecha)       as ultimo_movimiento
from public.diario
where anulado = false and tipo = 'CTA CTE'
group by cuenta_cte;


-- ── 6. FUNCIONES RPC ─────────────────────────────────────────────

-- Obtener el rol del usuario actual
create or replace function public.get_my_role()
returns text language sql security definer stable as $$
  select rol from public.profiles where id = auth.uid();
$$;

-- Obtener la cuenta corriente del usuario actual
create or replace function public.get_my_cuenta_cte()
returns text language sql security definer stable as $$
  select cuenta_cte from public.profiles where id = auth.uid();
$$;

-- Marcar que el usuario ya cambió su clave
create or replace function public.marcar_clave_cambiada(p_user_id uuid)
returns void language plpgsql security definer as $$
begin
  update public.profiles
  set debe_cambiar_clave = false, updated_at = now()
  where id = p_user_id;
end;
$$;

-- Crear usuario administrado (un administrador invita a un cliente/operador).
-- HEREDADA: la app no la usa (el alta va por /api/admin/usuarios). Queda por
-- compatibilidad; la comprobación de permiso usa el predicado nuevo.
create or replace function public.crear_usuario_admin(
  p_email      text,
  p_password   text,
  p_nombre     text,
  p_rol        text,
  p_cuenta_cte text default null
)
returns uuid language plpgsql security definer as $$
declare
  v_user_id uuid;
begin
  -- Solo administradores pueden llamar esta función
  if not public.es_admin() then
    raise exception 'Sin permisos';
  end if;

  -- Crear usuario en auth.users
  v_user_id := (
    select id from auth.users where email = p_email
  );

  if v_user_id is null then
    insert into auth.users (
      id, email, encrypted_password, email_confirmed_at,
      raw_user_meta_data, created_at, updated_at,
      aud, role
    ) values (
      gen_random_uuid(),
      p_email,
      crypt(p_password, gen_salt('bf')),
      now(),
      jsonb_build_object('nombre', p_nombre, 'rol', p_rol),
      now(), now(),
      'authenticated', 'authenticated'
    )
    returning id into v_user_id;
  end if;

  -- Actualizar o crear el perfil
  insert into public.profiles (id, email, nombre, rol, cuenta_cte, debe_cambiar_clave)
  values (v_user_id, p_email, p_nombre, p_rol, p_cuenta_cte, true)
  on conflict (id) do update set
    nombre             = excluded.nombre,
    rol                = excluded.rol,
    cuenta_cte         = excluded.cuenta_cte,
    debe_cambiar_clave = true,
    activo             = true,
    updated_at         = now();

  return v_user_id;
end;
$$;

-- Cambiar contraseña de un usuario (por un administrador).
-- HEREDADA: la app no la usa (el reseteo va por /api/admin/usuarios).
create or replace function public.admin_cambiar_clave(
  p_user_id uuid,
  p_nueva_clave text
)
returns void language plpgsql security definer as $$
begin
  if not public.es_admin() then
    raise exception 'Sin permisos';
  end if;

  update auth.users
  set encrypted_password = crypt(p_nueva_clave, gen_salt('bf')),
      updated_at = now()
  where id = p_user_id;

  update public.profiles
  set debe_cambiar_clave = true, updated_at = now()
  where id = p_user_id;
end;
$$;


-- ── 7. SUPERADMIN INICIAL ────────────────────────────────────────
-- IMPORTANTE: Reemplazá el email y contraseña antes de ejecutar
-- Después de ejecutar esto, iniciá sesión con estas credenciales

-- Opción A: Crear desde el Dashboard de Supabase
--   Authentication > Users > Add user
--   Email: tu@email.com | Password: TuClave123!

-- Opción B: Ejecutar este bloque (reemplazá los valores)
/*
do $$
declare v_id uuid;
begin
  insert into auth.users (
    id, email, encrypted_password, email_confirmed_at,
    raw_user_meta_data, created_at, updated_at, aud, role
  ) values (
    gen_random_uuid(),
    'REEMPLAZAR@EMAIL.COM',
    crypt('REEMPLAZAR_CLAVE', gen_salt('bf')),
    now(), '{}', now(), now(), 'authenticated', 'authenticated'
  ) returning id into v_id;

  update public.profiles set rol = 'superadmin', debe_cambiar_clave = false
  where id = v_id;
end $$;
*/


-- ══════════════════════════════════════════════════════════════════════════
-- migrations/add_cotizacion.sql
-- ══════════════════════════════════════════════════════════════════════════

-- Agrega columna cotizacion a la tabla diario
ALTER TABLE public.diario ADD COLUMN IF NOT EXISTS cotizacion numeric(18,4);


-- ══════════════════════════════════════════════════════════════════════════
-- migrations/2026-06-15_diario_delete_policy.sql
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================
-- FIX: Falta policy de DELETE en la tabla diario
-- ============================================================
-- Problema: con RLS activado, si no existe una policy FOR DELETE,
-- todos los DELETE afectan 0 filas SIN dar error. Por eso el sync
-- nunca borraba los datos viejos y se acumulaban duplicados
-- (ej: el registro 9,27 generado por una version vieja del parser).
--
-- Ejecutar este bloque en el SQL Editor de Supabase UNA sola vez.
-- ============================================================

drop policy if exists "Superusuarios borran" on public.diario;
create policy "Superusuarios borran"
  on public.diario for delete
  using (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.rol = 'superusuario'
    )
  );

-- Despues de ejecutar esto, entra a la app y sincroniza una vez.
-- El sync ahora SI borra los datos viejos antes de reinsertar,
-- eliminando los duplicados.


-- ══════════════════════════════════════════════════════════════════════════
-- migrations/2026-06-24_sync_state.sql
-- ══════════════════════════════════════════════════════════════════════════

-- Estado del proceso de sincronización.
-- Guarda, entre otras cosas, el modifiedTime del archivo CAJA en Drive para que el
-- cron incremental pueda saltar trabajo cuando la planilla no cambió desde la última corrida.
create table if not exists public.sync_state (
  key        text primary key,
  value      text,
  updated_at timestamptz not null default now()
);

-- Solo el backend (service role) la lee/escribe; no se expone a clientes.
alter table public.sync_state enable row level security;


-- ══════════════════════════════════════════════════════════════════════════
-- migrations/2026-06-30_clientes.sql
-- ══════════════════════════════════════════════════════════════════════════

-- Lista de clientes para el selector de "Nueva Transacción".
--
-- Distinto de `cuentas_corrientes`: esa tabla solo guarda clientes con movimientos de
-- tipo CTA CTE (la usa también la pantalla de Cuenta Corriente para filtrar extractos).
-- `clientes` es la unión de TODOS los nombres que aparecen en las columnas CLIENTE y CAJA
-- de la planilla (sea cual sea el tipo de operación), calculada por el sync.
create table if not exists public.clientes (
  id         uuid primary key default gen_random_uuid(),
  nombre     text not null unique,
  activo     boolean not null default true,
  created_at timestamptz not null default now()
);

alter table public.clientes enable row level security;

drop policy if exists "Autenticados ven clientes activos" on public.clientes;
create policy "Autenticados ven clientes activos"
  on public.clientes for select
  to authenticated
  using (activo = true);

drop policy if exists "Superusuarios gestionan clientes" on public.clientes;
create policy "Superusuarios gestionan clientes"
  on public.clientes for all
  using (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.rol = 'superusuario'
    )
  );


-- ══════════════════════════════════════════════════════════════════════════
-- migrations/2026-07-05_movimientos_caja.sql
-- ══════════════════════════════════════════════════════════════════════════

-- Tabla `movimientos_caja`: TODAS las filas de la solapa CAJA de la planilla (compras,
-- ventas, gastos, ingresos/egresos, saldos iniciales, cta cte, etc.), cargadas por el
-- sync nocturno. Es la base de datos sobre la que se construyen los reportes de la app
-- (situación de caja, clientes, histórico, ganancias) para poder prescindir del Sheet.
--
-- Distinto de `diario`: esa tabla solo tiene los movimientos de CTA CTE con el esquema
-- que necesita la pantalla de extractos. Esta tabla es el espejo completo de CAJA.

create table if not exists public.movimientos_caja (
  id          uuid primary key default gen_random_uuid(),
  fila_sheet  integer,            -- nro de fila en la planilla (trazabilidad del sync)
  fecha       date not null,
  tipo        text not null,      -- 'CAJA' | 'CTA CTE'
  cliente     text,               -- ver comment de la columna
  operacion   text not null,      -- COMPRA / VENTA / INGRESAN / EGRESAN / GASTOS / ...
  propio      text,               -- moneda propia
  externo     text,               -- moneda externa ('' si no aplica)
  monto       numeric(18,2) not null default 0,
  cot         numeric(18,6),
  costo_pct   numeric(9,6),
  debe        text,               -- repartidor: si está cargado, el dinero está "en la calle"
  notas       text,
  cuenta      text,               -- agrupación de reportes de la planilla (CAJA/CAMBIO DIVISAS/...)

  -- Columnas calculadas POR LA PLANILLA. Durante la convivencia son la fuente de verdad;
  -- el motor de cálculo de la app (src/lib/motor-calculo) las recalcula en paralelo para
  -- validar antes de reemplazarlas.
  pesos       numeric(18,2) not null default 0,
  cheques     numeric(18,2) not null default 0,
  dolares     numeric(18,2) not null default 0,
  euros       numeric(18,2) not null default 0,
  reales      numeric(18,2) not null default 0,
  banco       numeric(18,2) not null default 0,
  cc_pesos    numeric(18,2) not null default 0,
  cc_dolares  numeric(18,2) not null default 0,
  cc_euros    numeric(18,2) not null default 0,
  cc_reales   numeric(18,2) not null default 0,

  synced_at   timestamptz not null default now()
);

comment on column public.movimientos_caja.cliente is
  'Texto libre, NO normalizado: en las filas de tipo CAJA son clientes eventuales tal '
  'como se tipearon en la planilla (decisión de negocio 5/7/2026 — normalizar dependerá '
  'del uso futuro de la app). En filas CTA CTE es el nombre de la cuenta corriente.';

create index if not exists idx_mcaja_fecha     on public.movimientos_caja(fecha);
create index if not exists idx_mcaja_cliente   on public.movimientos_caja(cliente);
create index if not exists idx_mcaja_operacion on public.movimientos_caja(operacion);
create index if not exists idx_mcaja_tipo      on public.movimientos_caja(tipo);
-- Parcial: la vista de "dinero en la calle" solo mira filas con repartidor cargado.
create index if not exists idx_mcaja_debe      on public.movimientos_caja(debe) where debe is not null;

alter table public.movimientos_caja enable row level security;

-- Solo el personal ve la caja completa (los clientes ya tienen su vista en `diario`).
drop policy if exists "Operadores y superusuarios ven movimientos de caja" on public.movimientos_caja;
create policy "Operadores y superusuarios ven movimientos de caja"
  on public.movimientos_caja for select
  using (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.rol in ('operador', 'superusuario')
    )
  );
-- Sin policies de escritura: solo escribe el sync (service role, que saltea RLS).

-- Totales de control para validar cada corrida del sync (conteo + suma por columna).
-- La usa el sync tras insertar, y sirve también para chequeos manuales.
drop function if exists public.caja_totales(date, date);
create or replace function public.caja_totales(p_desde date default null, p_hasta date default null)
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
    'banco',      coalesce(sum(banco), 0),
    'cc_pesos',   coalesce(sum(cc_pesos), 0),
    'cc_dolares', coalesce(sum(cc_dolares), 0),
    'cc_euros',   coalesce(sum(cc_euros), 0),
    'cc_reales',  coalesce(sum(cc_reales), 0)
  )
  from public.movimientos_caja
  where (p_desde is null or fecha >= p_desde)
    and (p_hasta is null or fecha <= p_hasta);
$$;


-- ══════════════════════════════════════════════════════════════════════════
-- migrations/2026-07-06_cot_efectiva.sql
-- ══════════════════════════════════════════════════════════════════════════

-- La planilla calcula las columnas de moneda con COTEXT (=IF(COT=0;1;COT)), pero en
-- ~490 filas históricas el operador pisó esa fórmula a mano con la cotización efectiva
-- (con decimales) mientras en COT quedó un valor redondeado. Para que el motor de
-- cálculo reproduzca EXACTO a la planilla hay que conservar ambas: `cot` (lo que cargó
-- el operador) y `cot_efectiva` (COTEXT, la que usa el cálculo).
alter table public.movimientos_caja
  add column if not exists cot_efectiva numeric(18,6);

comment on column public.movimientos_caja.cot_efectiva is
  'Columna COTEXT de la planilla: la cotización que realmente usa el cálculo. '
  'Normalmente igual a cot (o 1 si cot está vacía), salvo en filas donde el operador '
  'la pisó a mano con la tasa efectiva con decimales.';


-- ══════════════════════════════════════════════════════════════════════════
-- migrations/2026-07-06_editar_movimientos.sql
-- ══════════════════════════════════════════════════════════════════════════

-- Edición de movimientos desde la app (pantalla Transacciones → Editar).
-- SOLO superusuario puede editar (el operador ve la pantalla pero no la acción).
--
-- IMPORTANTE (decisión de negocio 5/7/2026): mientras la planilla siga siendo la fuente
-- de verdad, la edición NO se escribe en el Google Sheet, y el próximo sync (que borra y
-- reinserta) PISA los cambios hechos desde la app. La funcionalidad queda construida
-- para el momento en que la app pase a ser la única fuente de verdad.

alter table public.movimientos_caja
  add column if not exists editado_por text,
  add column if not exists editado_at  timestamptz;

comment on column public.movimientos_caja.editado_por is
  'Nombre del usuario de la app que editó la fila por última vez. Se pierde con el '
  'próximo sync mientras dure la convivencia con la planilla (comportamiento asumido).';

-- Se elimina la versión anterior de la policy si existiera (permitía también operador).
drop policy if exists "Operadores y superusuarios editan movimientos de caja"
  on public.movimientos_caja;
drop policy if exists "Superusuarios editan movimientos de caja"
  on public.movimientos_caja;

drop policy if exists "Superusuarios editan movimientos de caja" on public.movimientos_caja;
create policy "Superusuarios editan movimientos de caja"
  on public.movimientos_caja for update
  using (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.rol = 'superusuario'
    )
  )
  with check (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.rol = 'superusuario'
    )
  );


-- ══════════════════════════════════════════════════════════════════════════
-- migrations/2026-07-09_tablero_inicio.sql
-- ══════════════════════════════════════════════════════════════════════════

-- Objetos de datos para el tablero de Inicio (situación de caja + histórico), todos
-- derivados EXACTAMENTE de movimientos_caja (misma fuente validada contra la planilla:
-- la suma de cada columna de moneda = saldo en caja de esa moneda).
--
-- Seguro correrla más de una vez (create or replace / drop if exists).

-- ── Vista: totales de CAJA por cliente (para la pestaña "Caja" de la tabla de clientes) ──
-- security_invoker: respeta la RLS de movimientos_caja (solo staff la consulta).
drop view if exists public.caja_clientes;
create view public.caja_clientes
with (security_invoker = true) as
select
  cliente,
  sum(pesos)   as pesos,
  sum(dolares) as dolares,
  sum(euros)   as euros,
  sum(reales)  as reales,
  count(*)     as movimientos
from public.movimientos_caja
where operacion <> 'OPERACION?'
  and cliente is not null
  and btrim(cliente) <> ''
group by cliente;

-- ── RPC: saldo diario acumulado por moneda (para el gráfico de línea del tablero) ──
-- Devuelve, por cada fecha con movimientos, el saldo acumulado (running sum) de la
-- columna de la moneda pedida. La app toma la ventana que necesite (p. ej. últimos 90
-- días) y deriva de ahí los deltas mensuales. security invoker por defecto → respeta RLS.
create or replace function public.caja_saldo_diario(p_moneda text default 'dolares')
returns table(fecha date, saldo numeric)
language sql
stable
as $$
  select fecha,
    sum(sum(
      case lower(p_moneda)
        when 'pesos'   then pesos
        when 'dolares' then dolares
        when 'euros'   then euros
        when 'reales'  then reales
        else dolares
      end
    )) over (order by fecha) as saldo
  from public.movimientos_caja
  where operacion <> 'OPERACION?'
  group by fecha
  order by fecha;
$$;


-- ══════════════════════════════════════════════════════════════════════════
-- migrations/2026-07-10_caja_clientes_periodo.sql
-- ══════════════════════════════════════════════════════════════════════════

-- Totales de CAJA por cliente FILTRABLES POR PERÍODO, para que los filtros del tablero
-- de Inicio (Día/Semana/Mes/Año/Rango) afecten también a la tabla de clientes.
-- Misma lógica que la vista caja_clientes, con rango opcional de fechas.
-- SECURITY INVOKER (default de las funciones): respeta la RLS de movimientos_caja.
-- Segura de correr más de una vez (create or replace).
drop function if exists public.caja_clientes_periodo(date, date);
create or replace function public.caja_clientes_periodo(p_desde date default null, p_hasta date default null)
returns table(cliente text, pesos numeric, dolares numeric, euros numeric, reales numeric, movimientos bigint)
language sql
stable
as $$
  select
    cliente,
    sum(pesos)   as pesos,
    sum(dolares) as dolares,
    sum(euros)   as euros,
    sum(reales)  as reales,
    count(*)     as movimientos
  from public.movimientos_caja
  where operacion <> 'OPERACION?'
    and cliente is not null
    and btrim(cliente) <> ''
    and (p_desde is null or fecha >= p_desde)
    and (p_hasta is null or fecha <= p_hasta)
  group by cliente;
$$;


-- ══════════════════════════════════════════════════════════════════════════
-- migrations/2026-07-11_app_config.sql
-- ══════════════════════════════════════════════════════════════════════════

-- Configuración de la app editable sin deploy (clave/valor JSON).
-- Primer uso: umbral de alerta de Nueva transacción, expresado en DÓLARES
-- (decisión 11/7/2026: la alerta evalúa el valor en USD de la operación).
-- Segura de correr más de una vez.
create table if not exists public.app_config (
  key        text primary key,
  value      jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.app_config enable row level security;

drop policy if exists "Staff lee configuración" on public.app_config;
drop policy if exists "Staff lee configuración" on public.app_config;
create policy "Staff lee configuración"
  on public.app_config for select
  using (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.rol in ('operador', 'superusuario')
    )
  );

drop policy if exists "Superusuarios escriben configuración" on public.app_config;
drop policy if exists "Superusuarios escriben configuración" on public.app_config;
create policy "Superusuarios escriben configuración"
  on public.app_config for all
  using (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.rol = 'superusuario'
    )
  )
  with check (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.rol = 'superusuario'
    )
  );

-- Valor inicial: US$ 1.000 (ajustable desde la app).
insert into public.app_config (key, value)
  values ('umbral_alerta_usd', '{"usd": 1000}'::jsonb)
  on conflict (key) do nothing;


-- ══════════════════════════════════════════════════════════════════════════
-- migrations/2026-07-11_delete_movimientos_caja.sql
-- ══════════════════════════════════════════════════════════════════════════

-- Borrado de movimientos desde la app (pantalla Transacciones → 🗑️).
-- SOLO superusuario (mismo criterio que editar). Igual que la edición, NO toca el
-- Google Sheet: si la fila también existe en la planilla, el próximo sync la vuelve
-- a traer (comportamiento asumido durante la convivencia).
-- Segura de correr más de una vez (drop if exists + create).
drop policy if exists "Superusuarios eliminan movimientos de caja"
  on public.movimientos_caja;
drop policy if exists "Superusuarios eliminan movimientos de caja" on public.movimientos_caja;
create policy "Superusuarios eliminan movimientos de caja"
  on public.movimientos_caja for delete
  using (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.rol = 'superusuario'
    )
  );


-- ══════════════════════════════════════════════════════════════════════════
-- migrations/2026-07-11_insert_movimientos_caja.sql
-- ══════════════════════════════════════════════════════════════════════════

-- Escritura directa de movimientos desde la app (Nueva transacción → movimientos_caja).
-- Hasta ahora solo escribía el sync (service role); para que el movimiento se vea al
-- instante en Transacciones/Inicio/Ganancias, el staff necesita policy de INSERT.
-- Segura de correr más de una vez (drop if exists + create).
drop policy if exists "Operadores y superusuarios insertan movimientos de caja"
  on public.movimientos_caja;
drop policy if exists "Operadores y superusuarios insertan movimientos de caja" on public.movimientos_caja;
create policy "Operadores y superusuarios insertan movimientos de caja"
  on public.movimientos_caja for insert
  with check (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.rol in ('operador', 'superusuario')
    )
  );


-- ══════════════════════════════════════════════════════════════════════════
-- migrations/2026-07-20_usdt.sql
-- ══════════════════════════════════════════════════════════════════════════

-- USDT (20/7/2026): nueva moneda que NO existe en la planilla; se opera únicamente desde
-- la app y solo en CAJA (compra/venta contra pesos y dólares, ingresos/egresos). Como el
-- sync borra y reinserta movimientos_caja desde el Sheet, se agrega la columna `origen`
-- para que el sync SOLO toque las filas provenientes de la planilla ('sheet') y respete
-- las cargadas en la app ('app'), donde vive USDT.
--
-- Es seguro correrla más de una vez (usa IF NOT EXISTS y CREATE OR REPLACE).

-- Columna de saldo USDT (solo caja, sin contrapartida de cuenta corriente).
alter table public.movimientos_caja
  add column if not exists usdt numeric(18,2) not null default 0;

-- Procedencia de la fila. Las existentes quedan como 'sheet' (las maneja el sync).
alter table public.movimientos_caja
  add column if not exists origen text not null default 'sheet';

comment on column public.movimientos_caja.usdt is
  'USDT (Tether). Moneda SOLO-app: no existe en la planilla. Solo movimientos de CAJA '
  '(sin cuenta corriente). Cargada desde la app, el sync no la escribe.';
comment on column public.movimientos_caja.origen is
  'Procedencia de la fila: ''sheet'' = la escribe y borra el sync desde la planilla; '
  '''app'' = alta hecha en la app (ej. USDT) — el sync NO la toca.';

-- El sync borra por origen; un índice ayuda a esa operación masiva.
create index if not exists idx_mcaja_origen on public.movimientos_caja(origen);

-- caja_totales: sumar también la columna USDT (el resto queda igual).
drop function if exists public.caja_totales(date, date);
create or replace function public.caja_totales(p_desde date default null, p_hasta date default null)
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
    'banco',      coalesce(sum(banco), 0),
    'cc_pesos',   coalesce(sum(cc_pesos), 0),
    'cc_dolares', coalesce(sum(cc_dolares), 0),
    'cc_euros',   coalesce(sum(cc_euros), 0),
    'cc_reales',  coalesce(sum(cc_reales), 0)
  )
  from public.movimientos_caja
  where (p_desde is null or fecha >= p_desde)
    and (p_hasta is null or fecha <= p_hasta);
$$;


-- ══════════════════════════════════════════════════════════════════════════
-- migrations/2026-07-29_auditoria.sql
-- ══════════════════════════════════════════════════════════════════════════

-- Auditoría: quién hizo qué y cuándo.
--
-- POR QUÉ UNA TABLA APARTE Y NO COLUMNAS EN movimientos_caja:
-- el sync full (diario) hace `delete().neq('origen','app')` + reinsert, con lo cual
--   (a) borra cualquier dato de auditoría guardado en la fila, y
--   (b) REGENERA los uuid.
-- Por eso el log vive en su propia tabla, que el sync no toca, cada evento es
-- autocontenido (guarda su propia foto de los datos) y la referencia a la fila es
-- BLANDA (sin foreign key), apoyada además en una `huella` de contenido que sí es
-- estable entre corridas del sync.
--
-- Es SEGURO correr esta migración dos veces (todo es if not exists / drop-create).

-- ─────────────────────────────────────────────────────────────────────────
-- 1. Tabla de auditoría (append-only)
-- ─────────────────────────────────────────────────────────────────────────
create table if not exists public.auditoria (
  id             bigint generated always as identity primary key,
  ts             timestamptz not null default now(),

  -- El usuario se guarda COPIADO, no por join: si mañana se borra o se renombra el
  -- perfil, el log tiene que seguir siendo legible tal como se registró.
  usuario_id     uuid,
  usuario_nombre text not null,
  usuario_rol    text,
  -- 'usuario' = lo hizo una persona en la app. 'sistema' = lo generó el sync o un
  -- proceso automático (ej. la carga inicial desde la planilla). Nunca se le atribuye
  -- a una persona algo que no hizo.
  actor          text not null default 'usuario'
                 check (actor in ('usuario', 'sistema')),

  accion         text not null
                 check (accion in ('alta', 'edicion', 'borrado', 'ingreso_calle',
                                   'login', 'logout', 'login_fallido', 'usuario',
                                   'config', 'arqueo')),
  entidad        text not null default 'movimientos_caja',

  -- Referencia BLANDA a la fila: sirve mientras el uuid viva, pero el sync full lo
  -- regenera. La identificación duradera es `huella`.
  movimiento_id  uuid,
  -- Identificación por CONTENIDO (fecha|cliente|operación|monedas|monto|cot), el mismo
  -- criterio que ya usa el borrado espejado. Estable entre corridas del sync.
  huella         text,

  resumen        text,      -- descripción legible, para listar sin parsear los jsonb
  campos         text[],    -- nombres de los campos que cambiaron (solo en 'edicion')
  datos_antes    jsonb,     -- foto previa (en 'borrado' es la fila completa: permite deshacer)
  datos_despues  jsonb
);

comment on table public.auditoria is
  'Registro inmutable de acciones. Append-only: un trigger bloquea UPDATE y DELETE '
  'incluso para el service_role, para que el log no se pueda alterar desde la app.';
comment on column public.auditoria.huella is
  'Identificación por contenido del movimiento. Necesaria porque el sync full regenera '
  'los uuid de movimientos_caja en cada corrida.';
comment on column public.auditoria.actor is
  'usuario = acción de una persona en la app; sistema = sync / carga inicial. Evita '
  'atribuirle a una persona filas que en realidad vinieron de la planilla.';

create index if not exists auditoria_ts_idx            on public.auditoria (ts desc);
create index if not exists auditoria_movimiento_id_idx on public.auditoria (movimiento_id);
create index if not exists auditoria_huella_idx        on public.auditoria (huella);
create index if not exists auditoria_usuario_idx       on public.auditoria (usuario_id);
create index if not exists auditoria_accion_idx        on public.auditoria (accion);

-- ─────────────────────────────────────────────────────────────────────────
-- 2. Inmutabilidad real
-- ─────────────────────────────────────────────────────────────────────────
-- Las policies de RLS no alcanzan: el backend usa el service_role, que las saltea.
-- Un trigger sí frena a todos. Un log que el propio auditado puede editar no sirve
-- como auditoría.
create or replace function public.auditoria_solo_lectura()
returns trigger
language plpgsql
as $$
begin
  raise exception 'La auditoría es inmutable: no se puede % un registro existente.',
    lower(tg_op);
end;
$$;

drop trigger if exists auditoria_no_modificar on public.auditoria;
drop trigger if exists auditoria_no_modificar on public.auditoria;
create trigger auditoria_no_modificar
  before update or delete on public.auditoria
  for each row execute function public.auditoria_solo_lectura();

-- (Si alguna vez hiciera falta una corrección excepcional, se desactiva a mano con
--  `alter table public.auditoria disable trigger auditoria_no_modificar;` y se vuelve
--  a activar. Que requiera ese paso explícito es justamente el punto.)

-- ─────────────────────────────────────────────────────────────────────────
-- 3. RLS: se puede insertar y leer; nunca modificar
-- ─────────────────────────────────────────────────────────────────────────
alter table public.auditoria enable row level security;

drop policy if exists "Staff registra auditoría" on public.auditoria;
drop policy if exists "Staff registra auditoría" on public.auditoria;
create policy "Staff registra auditoría"
  on public.auditoria for insert
  with check (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.rol in ('superusuario', 'operador')
    )
  );

drop policy if exists "Superusuarios leen auditoría" on public.auditoria;
drop policy if exists "Superusuarios leen auditoría" on public.auditoria;
create policy "Superusuarios leen auditoría"
  on public.auditoria for select
  using (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.rol = 'superusuario'
    )
  );

-- No se crean policies de UPDATE ni DELETE: sin policy, RLS las niega. El trigger de
-- arriba cubre además al service_role.

-- ─────────────────────────────────────────────────────────────────────────
-- 4. Autor visible en la fila (denormalizado, para mostrar en Transacciones)
-- ─────────────────────────────────────────────────────────────────────────
-- Duplica lo que ya está en la auditoría, pero evita un join por fila en el listado.
-- El sync lo repuebla en cada corrida (ver sync-background.mts), así que se
-- autocorrige y no queda desactualizado.
alter table public.movimientos_caja
  add column if not exists creado_por text,
  add column if not exists creado_at  timestamptz;

comment on column public.movimientos_caja.creado_por is
  'Quién cargó la fila. Las filas que vienen de la planilla llevan la leyenda de carga '
  'inicial, NO el nombre de una persona: nadie de la app las cargó realmente.';

create index if not exists movimientos_caja_creado_por_idx
  on public.movimientos_caja (creado_por);


-- ══════════════════════════════════════════════════════════════════════════
-- migrations/2026-08-11_roles.sql
-- ══════════════════════════════════════════════════════════════════════════

-- Modelo de roles de cuatro niveles (definido 11/8/2026).
--
-- POR QUÉ
-- Hasta ahora el permiso de Ganancias era una columna booleana aparte (`ve_ganancias`)
-- y el rol administrativo era uno solo (`superusuario`). Dos fuentes de verdad para una
-- misma pregunta —"¿qué puede hacer este usuario?"— repartidas además en ~20 policies y
-- ~25 archivos de código con comparaciones literales de string. Fue exactamente por ahí
-- que se coló el agujero: alcanzaba con que UN camino se olvidara de mirar la columna.
--
-- EL MODELO NUEVO
--   cliente        solo su cuenta corriente y su contraseña
--   operador       cuentas corrientes y transacciones; carga, pero NO edita ni borra
--   administrador  acceso total SIN Ganancias
--   superadmin     acceso total CON Ganancias
--
-- El rol pasa a ser la ÚNICA fuente de verdad: `ve_ganancias` se elimina. Y las policies
-- dejan de comparar strings: pasan a llamar a `es_admin()` / `es_staff()` / `ve_ganancias()`.
-- Agregar o mover un permiso vuelve a ser un solo lugar, no veinte.
--
-- Es SEGURO correr esta migración dos veces: la conversión de datos está guardada por la
-- existencia de la columna vieja, y todo lo demás es create-or-replace / drop-create.

-- ─────────────────────────────────────────────────────────────────────────
-- 1. Convertir los datos y el check del rol
-- ─────────────────────────────────────────────────────────────────────────
-- Se quita primero el trigger de protección (si una corrida anterior lo dejó puesto):
-- de lo contrario bloquearía la propia conversión de roles de acá abajo. Se recrea al
-- final, en la sección 4.
drop trigger if exists profiles_proteger_permisos on public.profiles;

alter table public.profiles drop constraint if exists profiles_rol_check;

do $$
begin
  -- Solo en la primera corrida: mientras exista `ve_ganancias`, ese booleano es el que
  -- decide si un superusuario queda como superadmin o como administrador.
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'profiles' and column_name = 've_ganancias'
  ) then
    update public.profiles
       set rol = case when coalesce(ve_ganancias, false) then 'superadmin' else 'administrador' end
     where rol = 'superusuario';

    alter table public.profiles drop column ve_ganancias;
  end if;

  -- Red de seguridad: si quedara algún 'superusuario' suelto (por ejemplo creado entre
  -- el deploy y esta migración), entra como administrador. Fail-closed: sin Ganancias.
  update public.profiles set rol = 'administrador' where rol = 'superusuario';
end $$;

alter table public.profiles
  add constraint profiles_rol_check
  check (rol in ('superadmin', 'administrador', 'operador', 'cliente'));

comment on column public.profiles.rol is
  'Única fuente de verdad de permisos. superadmin = acceso total con Ganancias; '
  'administrador = acceso total sin Ganancias; operador = carga y consulta, sin editar '
  'ni borrar; cliente = solo su cuenta corriente.';

-- ─────────────────────────────────────────────────────────────────────────
-- 2. Predicados de permiso — el único lugar donde vive la jerarquía
-- ─────────────────────────────────────────────────────────────────────────
-- `stable` y no `immutable`: leen una tabla. `security definer` es IMPRESCINDIBLE: sin
-- eso, una policy de `profiles` que consulte `profiles` entra en recursión infinita y la
-- app deja de cargar por completo.
--
-- En las policies se las llama SIEMPRE envueltas en un subselect —`(select es_admin())`—
-- porque Postgres no puede insertar en línea una función `security definer`: sin el
-- subselect se ejecuta una vez POR FILA, y las pantallas que leen decenas de miles de
-- filas se pasan del statement timeout.
create or replace function public.rol_actual()
returns text language sql stable security definer set search_path = public as $$
  select rol from public.profiles where id = auth.uid()
$$;

create or replace function public.es_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.rol_actual() in ('superadmin', 'administrador', 'superusuario'), false)
$$;

create or replace function public.es_staff()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.rol_actual() in ('superadmin', 'administrador', 'operador', 'superusuario'), false)
$$;

create or replace function public.ve_ganancias()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.rol_actual() = 'superadmin', false)
$$;

comment on function public.es_admin() is
  'administrador o superadmin. Único lugar donde se define qué es "acceso total".';
comment on function public.es_staff() is
  'operador, administrador o superadmin: todo el personal interno.';
comment on function public.ve_ganancias() is
  'Solo superadmin. El módulo de Ganancias es del dueño del negocio.';

-- ─────────────────────────────────────────────────────────────────────────
-- 3. Policies reescritas sobre los predicados
-- ─────────────────────────────────────────────────────────────────────────

-- profiles — OJO: estas dos policies NO pueden consultar `profiles` con un `exists
-- (select ... from profiles)`. Esa forma es recursiva y tumba la app entera (pasó el
-- 13/8/2026: ninguna pantalla cargaba). Por eso van contra el predicado, que resuelve el
-- rol con `security definer` y corta la recursión.
drop policy if exists "Superusuarios ven todos los perfiles" on public.profiles;
drop policy if exists "Administradores ven todos los perfiles" on public.profiles;
drop policy if exists "Administradores ven todos los perfiles" on public.profiles;
create policy "Administradores ven todos los perfiles"
  on public.profiles for select using ((select public.es_admin()));

drop policy if exists "Superusuarios editan perfiles" on public.profiles;
drop policy if exists "Administradores editan perfiles" on public.profiles;
drop policy if exists "Administradores editan perfiles" on public.profiles;
create policy "Administradores editan perfiles"
  on public.profiles for update using ((select public.es_admin()));

-- cuentas_corrientes
drop policy if exists "Superusuarios gestionan cuentas" on public.cuentas_corrientes;
drop policy if exists "Administradores gestionan cuentas" on public.cuentas_corrientes;
drop policy if exists "Administradores gestionan cuentas" on public.cuentas_corrientes;
create policy "Administradores gestionan cuentas"
  on public.cuentas_corrientes for all using ((select public.es_admin()));

-- tipos_operacion
drop policy if exists "Superusuarios gestionan tipos" on public.tipos_operacion;
drop policy if exists "Administradores gestionan tipos" on public.tipos_operacion;
drop policy if exists "Administradores gestionan tipos" on public.tipos_operacion;
create policy "Administradores gestionan tipos"
  on public.tipos_operacion for all using ((select public.es_admin()));

-- clientes
drop policy if exists "Superusuarios gestionan clientes" on public.clientes;
drop policy if exists "Administradores gestionan clientes" on public.clientes;
drop policy if exists "Administradores gestionan clientes" on public.clientes;
create policy "Administradores gestionan clientes"
  on public.clientes for all using ((select public.es_admin()));

-- diario
drop policy if exists "Operadores y superusuarios ven todo" on public.diario;
drop policy if exists "Staff ve el diario" on public.diario;
drop policy if exists "Staff ve el diario" on public.diario;
create policy "Staff ve el diario"
  on public.diario for select using ((select public.es_staff()));

drop policy if exists "Operadores y superusuarios insertan" on public.diario;
drop policy if exists "Staff inserta en el diario" on public.diario;
drop policy if exists "Staff inserta en el diario" on public.diario;
create policy "Staff inserta en el diario"
  on public.diario for insert with check ((select public.es_staff()));

drop policy if exists "Superusuarios actualizan" on public.diario;
drop policy if exists "Administradores actualizan el diario" on public.diario;
drop policy if exists "Administradores actualizan el diario" on public.diario;
create policy "Administradores actualizan el diario"
  on public.diario for update using ((select public.es_admin()));

drop policy if exists "Superusuarios borran" on public.diario;
drop policy if exists "Administradores borran del diario" on public.diario;
drop policy if exists "Administradores borran del diario" on public.diario;
create policy "Administradores borran del diario"
  on public.diario for delete using ((select public.es_admin()));

-- movimientos_caja
drop policy if exists "Operadores y superusuarios ven movimientos de caja" on public.movimientos_caja;
drop policy if exists "Staff ve movimientos de caja" on public.movimientos_caja;
drop policy if exists "Staff ve movimientos de caja" on public.movimientos_caja;
create policy "Staff ve movimientos de caja"
  on public.movimientos_caja for select using ((select public.es_staff()));

drop policy if exists "Operadores y superusuarios insertan movimientos de caja" on public.movimientos_caja;
drop policy if exists "Staff inserta movimientos de caja" on public.movimientos_caja;
drop policy if exists "Staff inserta movimientos de caja" on public.movimientos_caja;
create policy "Staff inserta movimientos de caja"
  on public.movimientos_caja for insert with check ((select public.es_staff()));

drop policy if exists "Superusuarios editan movimientos de caja" on public.movimientos_caja;
drop policy if exists "Administradores editan movimientos de caja" on public.movimientos_caja;
drop policy if exists "Administradores editan movimientos de caja" on public.movimientos_caja;
create policy "Administradores editan movimientos de caja"
  on public.movimientos_caja for update
  using ((select public.es_admin())) with check ((select public.es_admin()));

drop policy if exists "Superusuarios eliminan movimientos de caja" on public.movimientos_caja;
drop policy if exists "Administradores eliminan movimientos de caja" on public.movimientos_caja;
drop policy if exists "Administradores eliminan movimientos de caja" on public.movimientos_caja;
create policy "Administradores eliminan movimientos de caja"
  on public.movimientos_caja for delete using ((select public.es_admin()));

-- app_config
drop policy if exists "Staff lee configuración" on public.app_config;
drop policy if exists "Staff lee configuración" on public.app_config;
create policy "Staff lee configuración"
  on public.app_config for select using ((select public.es_staff()));

drop policy if exists "Superusuarios escriben configuración" on public.app_config;
drop policy if exists "Administradores escriben configuración" on public.app_config;
drop policy if exists "Administradores escriben configuración" on public.app_config;
create policy "Administradores escriben configuración"
  on public.app_config for all
  using ((select public.es_admin())) with check ((select public.es_admin()));

-- auditoria
drop policy if exists "Staff registra auditoría" on public.auditoria;
drop policy if exists "Staff registra auditoría" on public.auditoria;
create policy "Staff registra auditoría"
  on public.auditoria for insert with check ((select public.es_staff()));

drop policy if exists "Superusuarios leen auditoría" on public.auditoria;
drop policy if exists "Administradores leen auditoría" on public.auditoria;
drop policy if exists "Administradores leen auditoría" on public.auditoria;
create policy "Administradores leen auditoría"
  on public.auditoria for select using ((select public.es_admin()));

-- ─────────────────────────────────────────────────────────────────────────
-- 4. Protección del rol contra escritura directa
-- ─────────────────────────────────────────────────────────────────────────
-- La policy "Usuarios actualizan su propio perfil" permite update sobre la propia fila
-- sin restringir columnas. Como la clave anónima viaja en el navegador, cualquier
-- usuario logueado podía escribirse `rol` llamando directo a PostgREST, sin pasar por la
-- app. Este trigger lo impide. Las rutas de administración usan la clave de servicio y
-- quedan exceptuadas: ahí las reglas las aplica el servidor
-- (src/app/api/admin/usuarios/[id]/route.ts).
create or replace function public.profiles_proteger_permisos()
returns trigger language plpgsql as $$
begin
  if current_user in ('service_role', 'postgres', 'supabase_admin', 'supabase_auth_admin') then
    return new;
  end if;

  if new.rol        is distinct from old.rol
  or new.activo     is distinct from old.activo
  or new.cuenta_cte is distinct from old.cuenta_cte then
    raise exception
      'El rol y el estado de un usuario solo se modifican desde la pantalla de Usuarios'
      using errcode = '42501';   -- insufficient_privilege
  end if;

  return new;
end;
$$;

comment on function public.profiles_proteger_permisos() is
  'Impide que un usuario se cambie el rol escribiendo directo contra la API REST con la '
  'clave anónima. Las rutas de administración usan la clave de servicio y no pasan por acá.';

drop trigger if exists profiles_proteger_permisos on public.profiles;
drop trigger if exists profiles_proteger_permisos on public.profiles;
create trigger profiles_proteger_permisos
  before update on public.profiles
  for each row execute function public.profiles_proteger_permisos();

-- ─────────────────────────────────────────────────────────────────────────
-- 5. Funciones heredadas
-- ─────────────────────────────────────────────────────────────────────────
-- `crear_usuario_admin` y `admin_cambiar_clave` (schema.sql) comparan contra el rol
-- 'superusuario', que ya no existe: quedan fail-closed, rechazando a todo el mundo. No
-- las usa la app —el alta y el reseteo de clave van por /api/admin/usuarios— así que se
-- las deja bloqueadas a propósito en lugar de reactivarlas.

-- ─────────────────────────────────────────────────────────────────────────
-- 6. Verificación
-- ─────────────────────────────────────────────────────────────────────────
select email, nombre, rol from public.profiles order by rol, nombre;


-- ══════════════════════════════════════════════════════════════════════════
-- migrations/2026-08-25_clientes_ultimo_movimiento.sql
-- ══════════════════════════════════════════════════════════════════════════

-- Inicio: fecha del ultimo movimiento de cada cliente (25/8/2026).
--
-- La tabla de clientes del tablero lista TODOS los clientes en orden alfabetico, y son
-- mas de 1.000. El que opero ayer queda enterrado entre cientos que no aparecen hace un
-- anio. Con esta fecha, la pantalla puede mostrar primero a los activos y esconder al
-- resto, sin perderlos: siguen apareciendo al buscarlos por nombre.
--
-- Es SEGURO correr esta migracion dos veces (create or replace / drop-create).
--
-- Los comentarios van sin acentos ni guiones largos a proposito: el SQL Editor de
-- Supabase rompe la linea al pegar esos caracteres y la consulta falla.

-- Totales de CAJA por cliente, con la fecha de su ultimo movimiento.
--
-- Se borra primero: la funcion ya existia y ahora devuelve una columna mas, y Postgres
-- no permite cambiar las columnas de salida con create or replace.
drop function if exists public.caja_clientes_periodo(date, date);

create function public.caja_clientes_periodo(p_desde date default null, p_hasta date default null)
returns table(
  cliente text, pesos numeric, dolares numeric, euros numeric, reales numeric,
  movimientos bigint, ultimo_movimiento date
)
language sql
stable
as $$
  select
    cliente,
    sum(pesos)   as pesos,
    sum(dolares) as dolares,
    sum(euros)   as euros,
    sum(reales)  as reales,
    count(*)     as movimientos,
    max(fecha)   as ultimo_movimiento
  from public.movimientos_caja
  where operacion <> 'OPERACION?'
    and cliente is not null
    and btrim(cliente) <> ''
    and (p_desde is null or fecha >= p_desde)
    and (p_hasta is null or fecha <= p_hasta)
  group by cliente;
$$;

-- Misma informacion en la vista de respaldo: la pantalla cae a esta vista si la
-- funcion no esta disponible.
drop view if exists public.caja_clientes;
create view public.caja_clientes
with (security_invoker = true) as
select
  cliente,
  sum(pesos)   as pesos,
  sum(dolares) as dolares,
  sum(euros)   as euros,
  sum(reales)  as reales,
  count(*)     as movimientos,
  max(fecha)   as ultimo_movimiento
from public.movimientos_caja
where operacion <> 'OPERACION?'
  and cliente is not null
  and btrim(cliente) <> ''
group by cliente;


-- ══════════════════════════════════════════════════════════════════════════
-- migrations/2026-08-25_indice_fila_sheet.sql
-- ══════════════════════════════════════════════════════════════════════════

-- Índice para el orden de la pantalla Transacciones (25/8/2026).
--
-- El listado pasa a ordenarse por `fila_sheet` descendente —la secuencia de la planilla,
-- dada vuelta— en lugar de por fecha. Sin índice, cada página obliga a ordenar las más de
-- 35.000 filas de la tabla.
--
-- Es SEGURO correrla dos veces.

create index if not exists movimientos_caja_fila_sheet_idx
  on public.movimientos_caja (fila_sheet desc nulls first);


-- ══════════════════════════════════════════════════════════════════════════
-- migrations/2026-08-25_usdt_cta_cte.sql
-- ══════════════════════════════════════════════════════════════════════════

-- USDT en CUENTA CORRIENTE (25/8/2026).
--
-- Cambia la regla del 20/7/2026, que limitaba USDT a operaciones de CAJA. El motivo por
-- el que se había limitado —que USDT no existe en la planilla— sigue siendo cierto, pero
-- no es un impedimento: NO hay ni una transacción con USDT cargada en el Sheet y no la va
-- a haber. Es una moneda que nace con la app.
--
-- Consecuencia a tener presente: los saldos USDT de cuenta corriente viven SOLO en la
-- app. Si alguna vez hay que reconstruir desde el Sheet, no están ahí.
--
-- Es SEGURO correr esta migración dos veces.

-- ─────────────────────────────────────────────────────────────────────────
-- 1. La columna, en las dos tablas
-- ─────────────────────────────────────────────────────────────────────────
alter table public.movimientos_caja
  add column if not exists cc_usdt numeric(18,2) not null default 0;

alter table public.diario
  add column if not exists cc_usdt numeric(18,2);

-- ─────────────────────────────────────────────────────────────────────────
-- 2. Proteger de la sincronización lo que carga la app
-- ─────────────────────────────────────────────────────────────────────────
-- El sync full borra las filas de cuenta corriente de `diario` y las reinserta desde el
-- Sheet. `movimientos_caja` ya se protegía con `origen`, pero `diario` no: borraba TODO.
-- Sin esta columna, la primera sincronización se llevaría puestos los saldos USDT —y
-- también cualquier movimiento de cta cte cargado en la app cuya escritura al Sheet haya
-- fallado, que es un agujero que ya existía.
alter table public.diario
  add column if not exists origen text not null default 'sheet';

comment on column public.diario.origen is
  'sheet = vino de la planilla y el sync lo puede regenerar. app = se cargó en la app y '
  'NO existe en el Sheet (USDT y cualquier alta cuya replicación al Sheet haya fallado): '
  'el sync no lo toca, porque si lo borrara no habría forma de recuperarlo.';

create index if not exists diario_origen_idx on public.diario (origen);

-- ─────────────────────────────────────────────────────────────────────────
-- 3. La vista de saldos suma también USDT
-- ─────────────────────────────────────────────────────────────────────────
drop view if exists public.saldos_cuenta_corriente;
drop view if exists public.saldos_cuenta_corriente cascade;
create or replace view public.saldos_cuenta_corriente as
select
  cuenta_cte,
  sum(cc_pesos)             as saldo_pesos,
  sum(cc_dolares)           as saldo_dolares,
  sum(cc_euros)             as saldo_euros,
  sum(cc_reales)            as saldo_reales,
  sum(coalesce(cc_usdt, 0)) as saldo_usdt,
  max(fecha)                as ultimo_movimiento
from public.diario
where anulado = false and tipo = 'CTA CTE'
group by cuenta_cte;

comment on view public.saldos_cuenta_corriente is
  'Saldo por cuenta corriente. USDT solo puede venir de la app: en la planilla no existe.';


-- ══════════════════════════════════════════════════════════════════════════
-- migrations/2026-08-25_cta_cte_paginado.sql
-- ══════════════════════════════════════════════════════════════════════════

-- Cuentas Corrientes: una página con el saldo acumulado ya calculado (25/8/2026).
--
-- QUÉ PROBLEMA RESUELVE
-- La pantalla traía TODOS los movimientos de la cuenta —7.661 en la más grande, con
-- todas sus columnas y en 8 viajes a la base—, calculaba el saldo acumulado fila por fila
-- en el servidor y después mandaba las 7.661 filas al navegador. De ahí la demora.
--
-- Con esta función es UN viaje que devuelve solo la página pedida, con el acumulado ya
-- resuelto por la base.
--
-- POR QUÉ EL ACUMULADO NO SE PUEDE CALCULAR SOBRE LA PÁGINA
-- El saldo de una fila es el de TODOS los movimientos hasta esa fecha, no el de los que
-- entraron en pantalla. Por eso la ventana recorre la cuenta entera en orden cronológico
-- y recién después se aplica el filtro de fechas y se corta la página. Es lo mismo que
-- antes hacía el "saldo previo al rango", pero en una sola pasada.
--
-- Es SEGURO correr esta migración dos veces.

-- Índice para la ventana: la función siempre entra por cuenta y ordena por fecha.
create index if not exists diario_cta_cte_fecha_idx
  on public.diario (cuenta_cte, fecha)
  where tipo = 'CTA CTE' and anulado = false;

drop function if exists public.cta_cte_movimientos(text, date, date, text, integer, integer);

create or replace function public.cta_cte_movimientos(
  p_cuenta    text,
  p_desde     date default null,
  p_hasta     date default null,
  p_operacion text default null,   -- 'INGRESO' | 'EGRESO' | null
  p_limit     integer default 200,
  p_offset    integer default 0
)
returns table (
  id           uuid,
  fecha        date,
  cuenta_cte   text,
  operacion    text,
  concepto     text,
  evento       text,
  notas        text,
  moneda       text,
  monto        numeric,
  cc_pesos     numeric,
  cc_dolares   numeric,
  cc_euros     numeric,
  cc_reales    numeric,
  cc_usdt      numeric,
  acum_pesos   numeric,
  acum_dolares numeric,
  acum_euros   numeric,
  acum_reales  numeric,
  acum_usdt    numeric,
  total_filas  bigint
)
language sql
stable
security invoker   -- respeta la RLS de `diario`: un cliente solo ve su propia cuenta
set search_path = public
as $$
  with todos as (
    select
      d.id, d.fecha, d.cuenta_cte, d.operacion, d.concepto, d.evento, d.notas,
      d.moneda, d.monto, d.created_at,
      d.cc_pesos, d.cc_dolares, d.cc_euros, d.cc_reales, d.cc_usdt,
      -- Acumulado desde el primer movimiento de la cuenta hasta esta fila.
      sum(coalesce(d.cc_pesos, 0))   over w as acum_pesos,
      sum(coalesce(d.cc_dolares, 0)) over w as acum_dolares,
      sum(coalesce(d.cc_euros, 0))   over w as acum_euros,
      sum(coalesce(d.cc_reales, 0))  over w as acum_reales,
      sum(coalesce(d.cc_usdt, 0))    over w as acum_usdt
    from public.diario d
    where d.tipo = 'CTA CTE'
      and d.anulado = false
      and d.cuenta_cte = p_cuenta
    -- `id` como desempate final: sin él, dos filas del mismo día y el mismo instante
    -- podrían ordenarse distinto entre llamadas y el acumulado bailaría.
    window w as (order by d.fecha, d.created_at, d.id rows between unbounded preceding and current row)
  ),
  filtrado as (
    select * from todos t
    where (p_desde is null or t.fecha >= p_desde)
      and (p_hasta is null or t.fecha <= p_hasta)
      -- El filtro es por DIRECCIÓN, no por un código exacto: conviven INGRESAN/EGRESAN
      -- con los valores viejos DONACION/COMPROMISO. "INGRES" no es subcadena de
      -- "EGRESAN" ni viceversa, así que no se pisan.
      and (
        p_operacion is null
        or (p_operacion = 'INGRESO' and (t.operacion ilike '%INGRES%' or t.operacion = 'DONACION'))
        or (p_operacion = 'EGRESO'  and (t.operacion ilike '%EGRES%'  or t.operacion = 'COMPROMISO'))
      )
  )
  -- Se listan las columnas una por una: `f.*` arrastraría `created_at`, que se usa para
  -- ordenar pero no forma parte de lo que devuelve la función.
  select
    f.id, f.fecha, f.cuenta_cte, f.operacion, f.concepto, f.evento, f.notas,
    f.moneda, f.monto,
    f.cc_pesos, f.cc_dolares, f.cc_euros, f.cc_reales, f.cc_usdt,
    f.acum_pesos, f.acum_dolares, f.acum_euros, f.acum_reales, f.acum_usdt,
    count(*) over () as total_filas
  from filtrado f
  -- Exactamente al revés que la ventana, para que la pantalla muestre lo más nuevo arriba
  -- y el acumulado de cada fila sea el que le corresponde.
  order by f.fecha desc, f.created_at desc, f.id desc
  limit p_limit offset p_offset
$$;

comment on function public.cta_cte_movimientos(text, date, date, text, integer, integer) is
  'Una página de movimientos de una cuenta corriente, con el saldo acumulado por fila ya '
  'calculado. El acumulado se resuelve sobre la cuenta COMPLETA y recién después se '
  'aplica el filtro de fechas: el saldo de una fila es el de todo lo anterior, no el de '
  'lo que entró en pantalla.';


-- ══════════════════════════════════════════════════════════════════════════
-- migrations/2026-08-26_op_transferencias.sql
-- ══════════════════════════════════════════════════════════════════════════

-- Transferencias: traer el marcador OP y la OPERACION EXTERNA de la planilla (26/8/2026).
--
-- QUE PROBLEMA RESUELVE
-- El cliente marca las transferencias poniendo "T" en la columna OP de la planilla y
-- escribe los participantes en NOTAS. Con eso armaba la tabla dinamica RESULTADO TT.
--
-- El sync nunca leyo esa columna y la base no tenia donde guardarla, asi que en la app
-- no habia forma de saber cual movimiento es una transferencia. Lo mismo con OPERACION
-- EXTERNA, que era una de las filas de esa tabla dinamica.
--
-- DESPUES DE CORRER ESTO HAY QUE CORRER UN SYNC FULL
-- Las columnas quedan vacias hasta que el sync vuelva a leer la planilla. Un sync full
-- desde GitHub Actions (workflow "Sincronizar CAJA", modo full) las completa.
--
-- Es SEGURO correr esta migracion dos veces.
--
-- Los comentarios van sin acentos a proposito: el SQL Editor de Supabase rompe la linea
-- al pegar acentos y guiones largos.

alter table public.movimientos_caja
  add column if not exists op                text,
  add column if not exists operacion_externa text;

comment on column public.movimientos_caja.op is
  'Marcador de la columna OP de la planilla. "T" = la fila es parte de una transferencia; '
  '"C" = operacion comun. Los participantes de la transferencia van en NOTAS.';

comment on column public.movimientos_caja.operacion_externa is
  'Columna OPERACION EXTERNA de la planilla: la contrapartida de OPERACION. Se usa en el '
  'listado de transferencias.';

-- La pantalla de transferencias entra siempre por op = 'T'. Indice parcial: las filas
-- con "C" son la enorme mayoria y no hace falta indexarlas.
create index if not exists idx_mcaja_op_t
  on public.movimientos_caja (fecha desc)
  where op = 'T';


-- ══════════════════════════════════════════════════════════════════════════
-- migrations/2026-09-11_senal_cambios.sql
-- ══════════════════════════════════════════════════════════════════════════

-- ═══════════════════════════════════════════════════════════════════════════
-- Senal de cambios: una consulta baratisima para saber si hay algo nuevo
-- ═══════════════════════════════════════════════════════════════════════════
--
-- POR QUE
-- La pantalla de Inicio se refrescaba sola cada 60 segundos. El problema no era el
-- refresco en si, sino QUE recalculaba: los totales del listado se computan trayendo
-- todas las filas que coinciden con el filtro, asi que sin filtros se recorria la tabla
-- entera, cada minuto, por cada pestaña abierta. Y el 99% de las veces no habia cambiado
-- nada.
--
-- Ahora el navegador primero pregunta por esta señal. Si no cambio, no hace nada. El
-- refresco caro ocurre solo cuando de verdad hubo un movimiento.
--
-- QUE MIRA, Y POR QUE MIRA DOS COSAS
--   1. auditoria.ts    -> alta, edicion y borrado hechos DESDE LA APP. Es un indice
--                         (auditoria_ts_idx, ts desc), asi que max() se resuelve leyendo
--                         una sola entrada del indice.
--   2. movimientos_caja.creado_at -> lo que trae el SYNC desde la planilla. El sync lee
--                         la auditoria pero no escribe en ella, asi que sin esta segunda
--                         parte los movimientos que llegan por sincronizacion no
--                         dispararian ningun refresco.
--
-- LIMITE CONOCIDO: un borrado hecho por el sync (no por la app) no mueve ninguno de los
-- dos valores. Es el unico camino que queda sin cubrir; se resuelve al navegar o al
-- recargar, igual que antes.
--
-- SECURITY DEFINER: la lectura de `auditoria` esta restringida por RLS a superusuario, y
-- esta señal la necesitan tambien operadores y administradores. La funcion no expone
-- ningun dato: devuelve dos marcas de tiempo, nada mas.
--
-- Es SEGURO correr esta migracion dos veces.

-- ─────────────────────────────────────────────────────────────────────────
-- 1. Indice para que max(creado_at) no recorra la tabla
-- ─────────────────────────────────────────────────────────────────────────
create index if not exists idx_mcaja_creado_at
  on public.movimientos_caja (creado_at desc);

-- ─────────────────────────────────────────────────────────────────────────
-- 2. La señal
-- ─────────────────────────────────────────────────────────────────────────
create or replace function public.senal_cambios()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select max(ts)::text         from public.auditoria), '')
      || '|'
      || coalesce((select max(creado_at)::text  from public.movimientos_caja), '');
$$;

comment on function public.senal_cambios() is
  'Marca que cambia cuando hay movimientos nuevos, editados o borrados desde la app, o '
  'cuando el sync trae filas de la planilla. La usa el refresco automatico de Inicio '
  'para no recalcular la pantalla cuando no paso nada.';

revoke all on function public.senal_cambios() from public;
grant execute on function public.senal_cambios() to authenticated;


-- ══════════════════════════════════════════════════════════════════════════
-- migrations/2026-10-16_libras.sql
-- ══════════════════════════════════════════════════════════════════════════

-- LIBRAS (16/10/2026): nueva moneda, con paridad completa con el resto.
--
-- Opera en CAJA y en CUENTA CORRIENTE desde el primer día, y se cotiza contra todas las
-- demás. Igual que USDT, es una moneda SOLO-APP: no existe ni una transacción con libras
-- en la planilla y no la va a haber, así que no afecta la validación del motor contra el
-- Sheet.
--
-- QUÉ TOCA
--   1. Columnas nuevas: movimientos_caja.libras / .cc_libras y diario.cc_libras.
--   2. Seis objetos que enumeran las monedas una por una y por lo tanto hay que recrear:
--      caja_totales, caja_saldo_diario, caja_clientes_periodo, la vista caja_clientes,
--      saldos_cuenta_corriente y cta_cte_movimientos.
--
-- ES SEGURO CORRERLA DOS VECES: las columnas van con `if not exists` y las funciones y
-- vistas se reemplazan. Las que cambian de columnas de salida se borran antes, porque
-- `create or replace` no puede cambiar el tipo de retorno.

-- ─────────────────────────────────────────────────────────────────────────
-- 1. Columnas
-- ─────────────────────────────────────────────────────────────────────────
alter table public.movimientos_caja
  add column if not exists libras    numeric(18,2) not null default 0,
  add column if not exists cc_libras numeric(18,2) not null default 0;

alter table public.diario
  add column if not exists cc_libras numeric(18,2);

comment on column public.movimientos_caja.libras is
  'Libras esterlinas. Moneda SOLO-APP: no existe en la planilla (16/10/2026).';
comment on column public.diario.cc_libras is
  'Saldo en libras de la cuenta corriente. Solo puede venir de la app.';

-- ─────────────────────────────────────────────────────────────────────────
-- 2. Totales de caja (tablero de Inicio)
-- ─────────────────────────────────────────────────────────────────────────
drop function if exists public.caja_totales(date, date);
create or replace function public.caja_totales(p_desde date default null, p_hasta date default null)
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
    'banco',      coalesce(sum(banco), 0),
    'cc_pesos',   coalesce(sum(cc_pesos), 0),
    'cc_dolares', coalesce(sum(cc_dolares), 0),
    'cc_euros',   coalesce(sum(cc_euros), 0),
    'cc_reales',  coalesce(sum(cc_reales), 0),
    'cc_libras',  coalesce(sum(cc_libras), 0)
  )
  from public.movimientos_caja
  where (p_desde is null or fecha >= p_desde)
    and (p_hasta is null or fecha <= p_hasta);
$$;

-- ─────────────────────────────────────────────────────────────────────────
-- 3. Evolución del saldo por moneda (gráfico de Ganancias)
-- ─────────────────────────────────────────────────────────────────────────
create or replace function public.caja_saldo_diario(p_moneda text default 'dolares')
returns table(fecha date, saldo numeric)
language sql
stable
as $$
  select fecha,
    sum(sum(
      case lower(p_moneda)
        when 'pesos'   then pesos
        when 'dolares' then dolares
        when 'euros'   then euros
        when 'reales'  then reales
        when 'usdt'    then usdt
        when 'libras'  then libras
        else dolares
      end
    )) over (order by fecha) as saldo
  from public.movimientos_caja
  where operacion <> 'OPERACION?'
  group by fecha
  order by fecha;
$$;

-- ─────────────────────────────────────────────────────────────────────────
-- 4. Totales por cliente (tabla Clientes de Ganancias)
-- ─────────────────────────────────────────────────────────────────────────
-- Cambian las columnas de salida, así que hay que borrarla: `create or replace` no puede.
--
-- OJO: esta función y su vista NO traían USDT, y se mantiene así. Agregarlo es un cambio
-- aparte y no corresponde colarlo en el de libras; queda anotado como pendiente.
drop function if exists public.caja_clientes_periodo(date, date);

create function public.caja_clientes_periodo(p_desde date default null, p_hasta date default null)
returns table(
  cliente text, pesos numeric, dolares numeric, euros numeric, reales numeric,
  libras numeric, movimientos bigint, ultimo_movimiento date
)
language sql
stable
as $$
  select
    cliente,
    sum(pesos)   as pesos,
    sum(dolares) as dolares,
    sum(euros)   as euros,
    sum(reales)  as reales,
    sum(libras)  as libras,
    count(*)     as movimientos,
    max(fecha)   as ultimo_movimiento
  from public.movimientos_caja
  where operacion <> 'OPERACION?'
    and cliente is not null
    and btrim(cliente) <> ''
    and (p_desde is null or fecha >= p_desde)
    and (p_hasta is null or fecha <= p_hasta)
  group by cliente;
$$;

-- Vista de respaldo: la pantalla cae acá si la función no está disponible.
drop view if exists public.caja_clientes;
create view public.caja_clientes
with (security_invoker = true) as
select
  cliente,
  sum(pesos)   as pesos,
  sum(dolares) as dolares,
  sum(euros)   as euros,
  sum(reales)  as reales,
  sum(libras)  as libras,
  count(*)     as movimientos,
  max(fecha)   as ultimo_movimiento
from public.movimientos_caja
where operacion <> 'OPERACION?'
  and cliente is not null
  and btrim(cliente) <> ''
group by cliente;

-- ─────────────────────────────────────────────────────────────────────────
-- 5. Saldos por cuenta corriente
-- ─────────────────────────────────────────────────────────────────────────
-- Se borra antes de crearla: `create or replace view` no puede agregar columnas en el
-- medio ni quitarlas, y acá se suma una.
drop view if exists public.saldos_cuenta_corriente cascade;
create view public.saldos_cuenta_corriente as
select
  cuenta_cte,
  sum(cc_pesos)               as saldo_pesos,
  sum(cc_dolares)             as saldo_dolares,
  sum(cc_euros)               as saldo_euros,
  sum(cc_reales)              as saldo_reales,
  sum(coalesce(cc_usdt, 0))   as saldo_usdt,
  sum(coalesce(cc_libras, 0)) as saldo_libras,
  max(fecha)                  as ultimo_movimiento
from public.diario
where anulado = false and tipo = 'CTA CTE'
group by cuenta_cte;

comment on view public.saldos_cuenta_corriente is
  'Saldo por cuenta corriente. USDT y LIBRAS solo pueden venir de la app: en la planilla '
  'no existen.';

-- ─────────────────────────────────────────────────────────────────────────
-- 6. Página de movimientos con saldo acumulado
-- ─────────────────────────────────────────────────────────────────────────
drop function if exists public.cta_cte_movimientos(text, date, date, text, integer, integer);

create function public.cta_cte_movimientos(
  p_cuenta    text,
  p_desde     date default null,
  p_hasta     date default null,
  p_operacion text default null,   -- 'INGRESO' | 'EGRESO' | null
  p_limit     integer default 200,
  p_offset    integer default 0
)
returns table (
  id           uuid,
  fecha        date,
  cuenta_cte   text,
  operacion    text,
  concepto     text,
  evento       text,
  notas        text,
  moneda       text,
  monto        numeric,
  cc_pesos     numeric,
  cc_dolares   numeric,
  cc_euros     numeric,
  cc_reales    numeric,
  cc_usdt      numeric,
  cc_libras    numeric,
  acum_pesos   numeric,
  acum_dolares numeric,
  acum_euros   numeric,
  acum_reales  numeric,
  acum_usdt    numeric,
  acum_libras  numeric,
  total_filas  bigint
)
language sql
stable
security invoker   -- respeta la RLS de `diario`: un cliente solo ve su propia cuenta
set search_path = public
as $$
  with todos as (
    select
      d.id, d.fecha, d.cuenta_cte, d.operacion, d.concepto, d.evento, d.notas,
      d.moneda, d.monto, d.created_at,
      d.cc_pesos, d.cc_dolares, d.cc_euros, d.cc_reales, d.cc_usdt, d.cc_libras,
      -- Acumulado desde el primer movimiento de la cuenta hasta esta fila.
      sum(coalesce(d.cc_pesos, 0))   over w as acum_pesos,
      sum(coalesce(d.cc_dolares, 0)) over w as acum_dolares,
      sum(coalesce(d.cc_euros, 0))   over w as acum_euros,
      sum(coalesce(d.cc_reales, 0))  over w as acum_reales,
      sum(coalesce(d.cc_usdt, 0))    over w as acum_usdt,
      sum(coalesce(d.cc_libras, 0))  over w as acum_libras
    from public.diario d
    where d.tipo = 'CTA CTE'
      and d.anulado = false
      and d.cuenta_cte = p_cuenta
    -- `id` como desempate final: sin él, dos filas del mismo día y el mismo instante
    -- podrían ordenarse distinto entre llamadas y el acumulado bailaría.
    window w as (order by d.fecha, d.created_at, d.id rows between unbounded preceding and current row)
  ),
  filtrado as (
    select * from todos t
    where (p_desde is null or t.fecha >= p_desde)
      and (p_hasta is null or t.fecha <= p_hasta)
      -- El filtro es por DIRECCIÓN, no por un código exacto: conviven INGRESAN/EGRESAN
      -- con los valores viejos DONACION/COMPROMISO. "INGRES" no es subcadena de
      -- "EGRESAN" ni viceversa, así que no se pisan.
      and (
        p_operacion is null
        or (p_operacion = 'INGRESO' and (t.operacion ilike '%INGRES%' or t.operacion = 'DONACION'))
        or (p_operacion = 'EGRESO'  and (t.operacion ilike '%EGRES%'  or t.operacion = 'COMPROMISO'))
      )
  )
  -- Se listan las columnas una por una: `f.*` arrastraría `created_at`, que se usa para
  -- ordenar pero no forma parte de lo que devuelve la función.
  select
    f.id, f.fecha, f.cuenta_cte, f.operacion, f.concepto, f.evento, f.notas,
    f.moneda, f.monto,
    f.cc_pesos, f.cc_dolares, f.cc_euros, f.cc_reales, f.cc_usdt, f.cc_libras,
    f.acum_pesos, f.acum_dolares, f.acum_euros, f.acum_reales, f.acum_usdt, f.acum_libras,
    count(*) over () as total_filas
  from filtrado f
  -- Exactamente al revés que la ventana, para que la pantalla muestre lo más nuevo arriba
  -- y el acumulado de cada fila sea el que le corresponde.
  order by f.fecha desc, f.created_at desc, f.id desc
  limit p_limit offset p_offset
$$;

comment on function public.cta_cte_movimientos(text, date, date, text, integer, integer) is
  'Una página de movimientos de una cuenta corriente, con el saldo acumulado por fila ya '
  'calculado. El acumulado se resuelve sobre la cuenta COMPLETA y recién después se '
  'aplica el filtro de fechas: el saldo de una fila es el de todo lo anterior, no el de '
  'lo que entró en pantalla.';


-- ══════════════════════════════════════════════════════════════════════════
-- migrations/2026-10-30_vinculo_diario.sql
-- ══════════════════════════════════════════════════════════════════════════

-- ─────────────────────────────────────────────────────────────────────────
-- VÍNCULO ENTRE `movimientos_caja` Y `diario`  (30/10/2026)
--
-- EL PROBLEMA
-- Un movimiento de cuenta corriente vive en las dos tablas y hay que tocarlas a la par.
-- Como no compartían ningún identificador, la fila gemela se buscaba por CONTENIDO:
-- cuenta + fecha + operación + monto, desempatando por la referencia.
--
-- Esa búsqueda falla justo cuando más importa. Caso real de producción, 30/10/2026: se
-- cargaron DOS ingresos de U$S 19.300 el mismo día en la misma cuenta, los dos sin
-- referencia. Al borrar uno, la búsqueda encontró dos filas idénticas en `diario`, no se
-- animó a elegir y no borró ninguna. El movimiento desapareció del listado y el saldo del
-- cliente siguió contándolo — y ese saldo es lo que se le manda al cliente.
--
-- LA SOLUCIÓN
-- Una columna `vinculo` con el mismo uuid en las dos filas, que escribe el alta. Deja de
-- ser una deducción y pasa a ser un dato.
--
-- Es NULL en todo lo anterior a hoy y en todo lo que traiga la sincronización desde la
-- planilla, que no tiene cómo conocerlo. Para esas filas se sigue usando la búsqueda por
-- contenido de siempre, así que esto no rompe nada de lo que hoy funciona: solo agrega
-- certeza donde antes había que adivinar.
--
-- SE PUEDE CORRER DOS VECES SIN PROBLEMA.
-- ─────────────────────────────────────────────────────────────────────────

alter table public.movimientos_caja add column if not exists vinculo uuid;
alter table public.diario            add column if not exists vinculo uuid;

comment on column public.movimientos_caja.vinculo is
  'uuid compartido con la fila gemela de `diario`. Lo escribe el alta de la app. NULL en '
  'lo cargado antes del 30/10/2026 y en lo que trae el sync desde la planilla: para esas '
  'filas la gemela se sigue ubicando por contenido (ver src/lib/diario.ts).';

comment on column public.diario.vinculo is
  'uuid compartido con la fila gemela de `movimientos_caja`. Ver el comentario de esa '
  'columna.';

-- Los dos índices son parciales: la enorme mayoría de las filas históricas tienen el
-- vínculo en NULL y no aportan nada al índice.
create index if not exists idx_mcaja_vinculo  on public.movimientos_caja(vinculo) where vinculo is not null;
create index if not exists idx_diario_vinculo on public.diario(vinculo)            where vinculo is not null;


-- ══════════════════════════════════════════════════════════════════════════
-- migrations/2026-11-19_cotizaciones_mercado.sql
-- ══════════════════════════════════════════════════════════════════════════

-- Cotizaciones de MERCADO: el referencial externo contra el que se mide si se compró y
-- se vendió bien. Nada de esto sale de los datos del sistema.
--
-- ES SEGURO CORRERLA DOS VECES: todo va con `if not exists` / `create or replace`, y las
-- policies se borran antes de crearse.
--
-- ── POR QUÉ UNA COLUMNA `fuente` Y NO UNA TABLA POR SITIO ──────────────────
-- Porque todavía no sabemos cuál sirve. El cliente mira dolarhoy, que NO tiene API y hay
-- que leer scrapeando su HTML. El día que se eligió, dolarhoy y dolarapi —que sí es una
-- API— daban exactamente el mismo blue (1.620 / 1.640) y el mismo oficial (1.535 / 1.585),
-- con cinco minutos de diferencia entre lecturas. Si eso se sostiene un par de semanas, el
-- lector de HTML sobra y se tira.
--
-- Así que se guardan las tres en paralelo y se mide, en vez de decidir por intuición:
--   dolarhoy     la que mira el cliente. Intradiaria, compra y venta, dólar/euro/real.
--   dolarapi     API, intradiaria, y la única con USDT —que dolarhoy no publica—.
--   monitorargy  API con quince años de historia diaria. Una foto por la mañana, y solo
--                la venta: no sirve para el momento, sí para llenar el pasado.
--
-- Cuando la medición decida, sacar una fuente es dejar de escribirla. La tabla no cambia.
--
-- ── POR QUÉ DOS FECHAS ─────────────────────────────────────────────────────
-- `tomada_en` es cuándo la leímos nosotros. `actualizado` es cuándo dice LA FUENTE que se
-- actualizó. Sin la segunda, una fuente congelada es indistinguible de un mercado quieto:
-- las dos se ven como un valor que no cambia.

create table if not exists public.cotizaciones_mercado (
  id                bigserial primary key,
  tomada_en         timestamptz not null default now(),
  fuente            text        not null,
  -- Moneda normalizada entre fuentes: cada sitio la nombra distinto —la página del blue de
  -- dolarhoy se titula "Dólar Libre"— y sin esto no se pueden comparar.
  clave             text        not null,
  compra            numeric(18,4),
  -- Nulo a propósito en monitorargy, que publica un solo valor y declara que es la venta.
  -- Inventar la compra restándole un spread sería fabricar un dato de mercado.
  venta             numeric(18,4),
  actualizado       timestamptz,
  -- El texto crudo tal como lo publica la fuente ("19/11/26 06:24 PM"). Para diagnosticar
  -- el día que la conversión de fecha empiece a dar cualquier cosa.
  actualizado_texto text,
  creado_at         timestamptz not null default now()
);

comment on table public.cotizaciones_mercado is
  'Cotizaciones de referencia de fuentes externas (dolarhoy, dolarapi, monitorargy). '
  'Se guardan las tres en paralelo para medir cuánto se separan. Ver src/lib/cotizaciones.';
comment on column public.cotizaciones_mercado.tomada_en is 'Cuándo la leímos nosotros.';
comment on column public.cotizaciones_mercado.actualizado is
  'Cuándo dice la FUENTE que se actualizó. Es lo que delata una fuente congelada.';

-- Solo se escribe cuando el valor CAMBIÓ respecto de la última fila de esa fuente y esa
-- moneda (lo decide quien escribe, no la base). Una foto cada 15 minutos durante un año
-- serían cientos de miles de filas casi todas repetidas; así la tabla es la historia de
-- los cambios, que además es lo que se quiere consultar.
create index if not exists idx_cotiz_clave_fecha
  on public.cotizaciones_mercado (clave, tomada_en desc);
create index if not exists idx_cotiz_fuente_clave_fecha
  on public.cotizaciones_mercado (fuente, clave, tomada_en desc);

-- ─────────────────────────────────────────────────────────────────────────
-- Permisos
-- ─────────────────────────────────────────────────────────────────────────
-- Lectura para el staff: es un dato de referencia, no hay nada sensible. ESCRITURA PARA
-- NADIE: la única que escribe es la función programada, que usa el service role y no pasa
-- por las policies. Sin policy de insert, ningún usuario puede meter una cotización a mano
-- y hacerla pasar por dato de mercado.
alter table public.cotizaciones_mercado enable row level security;

drop policy if exists "Staff lee cotizaciones de mercado" on public.cotizaciones_mercado;
drop policy if exists "Staff lee cotizaciones de mercado" on public.cotizaciones_mercado;
create policy "Staff lee cotizaciones de mercado"
  on public.cotizaciones_mercado for select
  using (public.es_staff());

-- ─────────────────────────────────────────────────────────────────────────
-- Verificación
-- ─────────────────────────────────────────────────────────────────────────
-- Tiene que devolver la tabla con sus dos índices y una sola policy, de select.
select
  (select count(*) from information_schema.tables
    where table_schema = 'public' and table_name = 'cotizaciones_mercado')  as tabla,
  (select count(*) from pg_indexes
    where schemaname = 'public' and tablename = 'cotizaciones_mercado')     as indices,
  (select count(*) from pg_policies
    where schemaname = 'public' and tablename = 'cotizaciones_mercado')     as policies;


-- ══════════════════════════════════════════════════════════════════════════
-- migrations/2026-11-22_cheques.sql
-- ══════════════════════════════════════════════════════════════════════════

-- CHEQUES COMO INSTRUMENTO, NO COMO MONEDA (22/11/2026).
--
-- ── QUÉ PROBLEMA RESUELVE ─────────────────────────────────────────────────
-- Hoy un cheque es un importe en la columna CHEQUES de `movimientos_caja`. Eso
-- alcanza para el margen del descuento —la cartera se valúa a nominal y la ganancia
-- se reconoce al tomar el documento, criterio del 11/8/2026— pero no para contestar
-- la pregunta que hace una casa que descuenta cheques: QUÉ cheques tengo, CUÁNDO
-- vencen y EN QUÉ ESTADO están.
--
-- Mil dólares son mil dólares. Un cheque es un objeto específico: librador, banco,
-- número, importe, fecha de pago y un estado que cambia en el tiempo. Un importe en
-- una columna no puede guardar eso por más bien que se lea la foto.
--
-- ── LAS DOS TABLAS ────────────────────────────────────────────────────────
--   `cheques`          el instrumento, colgado de la operación que lo trajo
--   `cheques_eventos`  su curso: cómo llegó al estado en el que está
--
-- Una operación trae N cheques: el cliente llega con cinco y se lleva un solo pago.
-- Por eso los cheques cuelgan del movimiento y no al revés.
--
-- ── LA PLATA NO SE DUPLICA ────────────────────────────────────────────────
-- Los importes siguen viviendo en `movimientos_caja`. Estas tablas guardan el
-- instrumento, no una segunda contabilidad. `cheques_descuadrados()` existe para
-- avisar si las dos se despegan, que es la misma clase de regla que valida
-- `scripts/validar-posicion.mts`: dos lugares que muestran lo mismo y tienen que
-- coincidir.
--
-- ── ESTAS FILAS NACEN EN LA APP ───────────────────────────────────────────
-- Igual que USDT, el Sheet no las tiene y no las va a tener. En una instancia con
-- sync activo queda pendiente decidir qué pasa si el sync reescribe el movimiento al
-- que un cheque está atado. No se resuelve acá: hoy ese caso no existe (el cliente
-- actual no opera cheques y los clientes nuevos no tienen planilla).
--
-- Es SEGURO correr esta migración dos veces.

-- ═════════════════════════════════════════════════════════════════════════
-- 1. El instrumento
-- ═════════════════════════════════════════════════════════════════════════
create table if not exists public.cheques (
  id            uuid primary key default gen_random_uuid(),

  -- De qué operación vino. RESTRICT y no CASCADE a propósito: borrar un movimiento
  -- que tiene cheques con historia (depositado, rechazado) se llevaría el registro
  -- sin avisar, que es exactamente el accidente que ya pasó con `diario` el
  -- 1/9/2026. Que falle, y que lo resuelva la pantalla diciendo por qué.
  movimiento_id uuid not null references public.movimientos_caja(id) on delete restrict,

  -- 'papel' y 'echeq' son el MISMO instrumento con distinta puerta de entrada: los
  -- campos que importan (librador, importe, fecha de pago, estado) son los mismos, y
  -- separarlos en dos tablas duplicaría el calendario, los estados, las alertas y
  -- todos los reportes. Lo que cambia es de dónde salen los datos.
  tipo          text not null default 'papel',
  estado        text not null default 'en_cartera',

  -- El instrumento
  numero        text not null,
  importe       numeric(18,2) not null,
  fecha_emision date,
  -- La fecha que arma el calendario. En un cheque "al día" es igual a la de emisión:
  -- no es un caso aparte, es el mismo modelo con el calendario vacío.
  fecha_pago    date not null,

  -- Quién lo libró. `cuit_librador` es lo que permite medir concentración, que es el
  -- riesgo real del negocio: no importa tener muchos cheques, importa tener muchos
  -- del mismo.
  librador      text,
  cuit_librador text,
  banco         text,
  sucursal      text,
  cuenta        text,

  -- De dónde salieron los datos
  cmc7          text,   -- solo papel: la banda de abajo, la parte legible a máquina
  id_echeq      text,   -- solo echeq: el identificador de COELSA
  archivo_url   text,   -- la foto del cheque o el archivo del echeq
  origen_datos  text not null default 'manual',

  notas         text,
  creado_en     timestamptz not null default now(),
  creado_por    uuid references auth.users(id),

  constraint cheques_tipo_ok     check (tipo in ('papel', 'echeq')),
  constraint cheques_estado_ok   check (estado in
    ('en_cartera', 'depositado', 'acreditado', 'rechazado', 'endosado', 'devuelto')),
  constraint cheques_importe_ok  check (importe > 0),
  constraint cheques_fechas_ok   check (fecha_emision is null or fecha_pago >= fecha_emision),
  constraint cheques_origen_ok   check (origen_datos in ('manual', 'ocr', 'archivo'))
);

comment on table public.cheques is
  'Un cheque concreto, colgado de la operación que lo trajo. La PLATA vive en '
  'movimientos_caja: acá está el instrumento. Una operación puede traer varios.';
comment on column public.cheques.fecha_pago is
  'La fecha a partir de la cual se puede cobrar. Es la que arma el calendario de '
  'vencimientos. En un cheque al día coincide con la de emisión.';
comment on column public.cheques.estado is
  'El estado de HOY, para consultar rápido. Cómo llegó hasta acá está en '
  'cheques_eventos; los dos se escriben juntos.';
comment on column public.cheques.cuit_librador is
  'Permite medir concentración por librador, que es el riesgo propio de descontar '
  'cheques: diez cheques de un mismo librador son un solo riesgo, no diez.';

-- El calendario de vencimientos es la consulta de todos los días: índice parcial,
-- porque lo acreditado y lo devuelto ya no se miran.
create index if not exists cheques_fecha_pago_idx on public.cheques (fecha_pago)
  where estado in ('en_cartera', 'depositado');
create index if not exists cheques_estado_idx     on public.cheques (estado);
create index if not exists cheques_movimiento_idx on public.cheques (movimiento_id);
create index if not exists cheques_cuit_idx       on public.cheques (cuit_librador)
  where cuit_librador is not null;

-- Un echeq es único de verdad. Un cheque PAPEL no: el mismo número se repite entre
-- bancos, y uno rechazado puede volver a entrar legítimamente. Ahí la pantalla avisa
-- del posible duplicado en vez de impedirlo — con cero o varias coincidencias se
-- avisa, no se adivina, igual que en el resto de la app.
create unique index if not exists cheques_echeq_unico on public.cheques (id_echeq)
  where id_echeq is not null;


-- ═════════════════════════════════════════════════════════════════════════
-- 2. El curso del cheque
-- ═════════════════════════════════════════════════════════════════════════
-- `cheques.estado` dice dónde está hoy. Esta tabla dice cómo llegó, que es lo que
-- se pide cuando un cheque rebota y hay que reconstruir qué se hizo y cuándo.
create table if not exists public.cheques_eventos (
  id            uuid primary key default gen_random_uuid(),
  cheque_id     uuid not null references public.cheques(id) on delete cascade,
  fecha         date not null default current_date,
  estado        text not null,
  -- Si el evento movió plata —un rechazo que se le debita al cliente—, acá va el
  -- movimiento que lo registra. La plata NUNCA se guarda en esta tabla.
  movimiento_id uuid references public.movimientos_caja(id) on delete set null,
  notas         text,
  creado_en     timestamptz not null default now(),
  creado_por    uuid references auth.users(id),

  constraint cheques_eventos_estado_ok check (estado in
    ('en_cartera', 'depositado', 'acreditado', 'rechazado', 'endosado', 'devuelto'))
);

comment on table public.cheques_eventos is
  'Una fila por cambio de estado de un cheque. El alta escribe la primera '
  '(en_cartera). Si el evento movió plata, movimiento_id apunta a ese movimiento.';

create index if not exists cheques_eventos_cheque_idx on public.cheques_eventos (cheque_id, fecha);


-- ═════════════════════════════════════════════════════════════════════════
-- 3. Que cierre contra la caja
-- ═════════════════════════════════════════════════════════════════════════
-- La suma de los cheques de un movimiento tiene que dar la columna CHEQUES de ese
-- movimiento. Si no da, alguien cargó un cheque de más, de menos, o editó el importe
-- en un solo lado. Devuelve vacío cuando está todo bien.
create or replace function public.cheques_descuadrados()
returns table (
  movimiento_id uuid,
  fecha         date,
  en_la_caja    numeric,
  suma_cheques  numeric,
  diferencia    numeric
)
language sql
stable
as $$
  select m.id, m.fecha, abs(m.cheques), coalesce(sum(c.importe), 0),
         abs(m.cheques) - coalesce(sum(c.importe), 0)
  from public.movimientos_caja m
  join public.cheques c on c.movimiento_id = m.id
  group by m.id, m.fecha, m.cheques
  -- Medio centavo: los importes son numeric(18,2), así que cualquier diferencia real
  -- es de al menos un centavo. No es una tolerancia de negocio.
  having abs(abs(m.cheques) - coalesce(sum(c.importe), 0)) > 0.005;
$$;

comment on function public.cheques_descuadrados() is
  'Movimientos donde la suma de sus cheques no coincide con la columna CHEQUES. '
  'Vacío = todo cierra. Mismo criterio que validar-posicion: dos lugares que '
  'muestran lo mismo tienen que dar lo mismo.';


-- ═════════════════════════════════════════════════════════════════════════
-- 4. Permisos
-- ═════════════════════════════════════════════════════════════════════════
-- A diferencia de `movimientos_caja`, donde solo escribe el sync, estas filas nacen
-- en la app: el personal escribe de verdad. Los predicados de rol son los de
-- `docs/ROLES.md` — nunca comparar roles a mano.
alter table public.cheques         enable row level security;
alter table public.cheques_eventos enable row level security;

drop policy if exists "Staff ve cheques" on public.cheques;
drop policy if exists "Staff ve cheques" on public.cheques;
create policy "Staff ve cheques"
  on public.cheques for select using (public.es_staff());

drop policy if exists "Staff carga cheques" on public.cheques;
drop policy if exists "Staff carga cheques" on public.cheques;
create policy "Staff carga cheques"
  on public.cheques for insert with check (public.es_staff());

drop policy if exists "Staff edita cheques" on public.cheques;
drop policy if exists "Staff edita cheques" on public.cheques;
create policy "Staff edita cheques"
  on public.cheques for update using (public.es_staff());

-- Borrar un cheque es excepcional: lo normal es cambiarle el estado a 'devuelto'.
drop policy if exists "Admin borra cheques" on public.cheques;
drop policy if exists "Admin borra cheques" on public.cheques;
create policy "Admin borra cheques"
  on public.cheques for delete using (public.es_admin());

drop policy if exists "Staff ve eventos de cheques" on public.cheques_eventos;
drop policy if exists "Staff ve eventos de cheques" on public.cheques_eventos;
create policy "Staff ve eventos de cheques"
  on public.cheques_eventos for select using (public.es_staff());

drop policy if exists "Staff carga eventos de cheques" on public.cheques_eventos;
drop policy if exists "Staff carga eventos de cheques" on public.cheques_eventos;
create policy "Staff carga eventos de cheques"
  on public.cheques_eventos for insert with check (public.es_staff());

-- El historial no se edita ni se borra: es el registro de lo que pasó. Sin policies
-- de update ni de delete, nadie que pase por RLS puede tocarlo.


-- ═════════════════════════════════════════════════════════════════════════
-- Verificación
-- ═════════════════════════════════════════════════════════════════════════
-- Tiene que devolver las dos tablas, seis índices propios además de las claves
-- primarias, y seis policies.
--
-- select table_name, count(*) as policies
-- from information_schema.tables t
-- join pg_policies p on p.tablename = t.table_name
-- where t.table_name in ('cheques', 'cheques_eventos')
-- group by table_name;
--
-- Y esta tiene que dar cero filas siempre:
-- select * from public.cheques_descuadrados();


-- ══════════════════════════════════════════════════════════════════════════
-- migrations/2026-11-23_cheques_imagenes.sql
-- ══════════════════════════════════════════════════════════════════════════

-- LA FOTO DEL CHEQUE (23/11/2026).
--
-- ── QUÉ RESUELVE Y QUÉ NO ─────────────────────────────────────────────────
-- La imagen NO es el instrumento: el instrumento es el papel, y una vez depositado lo
-- tiene el banco. Sirve en dos momentos, los dos breves: verificar un dato tipeado antes
-- de depositar, y la gestión de cobro si el cheque rebota.
--
-- Lo que la justifica a largo plazo es otra cosa: es el INSUMO DEL OCR. Sin imagen
-- guardada no hay con qué reprocesar ni con qué mejorar la lectura más adelante.
--
-- ── DATOS DE TERCEROS ─────────────────────────────────────────────────────
-- Un cheque muestra CUIT, número de cuenta y FIRMA DEL LIBRADOR, que no es el cliente de
-- la casa de cambio: es alguien que nunca aceptó nada. Por eso el bucket es PRIVADO y no
-- público: a las imágenes se llega con un enlace firmado y de vida corta, nunca con una
-- URL adivinable.
--
-- Queda pendiente definir CUÁNTO TIEMPO se conservan. No se resuelve acá porque con cero
-- cheques no hay nada que conservar, pero se decide antes de que sean miles de imágenes.
--
-- ── DÓNDE SE GUARDA LA REFERENCIA ─────────────────────────────────────────
-- En `cheques.archivo_url` va la RUTA dentro del bucket (p. ej. `2026/11/<uuid>.jpg`), no
-- una URL. Una URL firmada vence; guardarla sería guardar algo que dentro de una hora no
-- sirve. La pantalla pide la firma cada vez que muestra la imagen.
--
-- Es SEGURO correr esta migración dos veces.

-- ═════════════════════════════════════════════════════════════════════════
-- 1. El bucket
-- ═════════════════════════════════════════════════════════════════════════
-- `public = false`: sin esto cualquiera con la URL ve la firma del librador.
-- 10 MB alcanza de sobra para una foto de teléfono; el tope existe para que un video
-- cargado por error no se suba entero antes de fallar.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'cheques', 'cheques', false, 10485760,
  array[
    'image/jpeg', 'image/png', 'image/webp',
    -- Los teléfonos de Apple sacan HEIC por defecto. Sin esto, la mitad de las fotos
    -- tomadas desde el mostrador se rechazan sin que se entienda por qué.
    'image/heic', 'image/heif',
    -- Un echeq no es una foto: es un archivo. Suele venir en PDF.
    'application/pdf'
  ]
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- ═════════════════════════════════════════════════════════════════════════
-- 2. Quién puede qué
-- ═════════════════════════════════════════════════════════════════════════
-- Los predicados de rol son los de `docs/ROLES.md`. Nunca comparar roles a mano.
-- Un cliente NO ve estas imágenes: son documentos de terceros, no de su cuenta.

drop policy if exists "Staff ve imágenes de cheques" on storage.objects;
drop policy if exists "Staff ve imágenes de cheques" on storage.objects;
create policy "Staff ve imágenes de cheques"
  on storage.objects for select
  using (bucket_id = 'cheques' and public.es_staff());

drop policy if exists "Staff sube imágenes de cheques" on storage.objects;
drop policy if exists "Staff sube imágenes de cheques" on storage.objects;
create policy "Staff sube imágenes de cheques"
  on storage.objects for insert
  with check (bucket_id = 'cheques' and public.es_staff());

-- Reemplazar una imagen es excepcional —la foto es de un momento— y borrarla, más.
drop policy if exists "Admin reemplaza imágenes de cheques" on storage.objects;
drop policy if exists "Admin reemplaza imágenes de cheques" on storage.objects;
create policy "Admin reemplaza imágenes de cheques"
  on storage.objects for update
  using (bucket_id = 'cheques' and public.es_admin());

drop policy if exists "Admin borra imágenes de cheques" on storage.objects;
drop policy if exists "Admin borra imágenes de cheques" on storage.objects;
create policy "Admin borra imágenes de cheques"
  on storage.objects for delete
  using (bucket_id = 'cheques' and public.es_admin());

-- ═════════════════════════════════════════════════════════════════════════
-- 3. Qué guarda la columna
-- ═════════════════════════════════════════════════════════════════════════
comment on column public.cheques.archivo_url is
  'RUTA dentro del bucket privado `cheques` (ej. 2026/11/<uuid>.jpg), NO una URL: una '
  'URL firmada vence y guardarla sería guardar algo que mañana no sirve. La pantalla '
  'pide la firma cada vez que muestra la imagen.';

-- ═════════════════════════════════════════════════════════════════════════
-- Verificación
-- ═════════════════════════════════════════════════════════════════════════
-- El bucket tiene que figurar como privado:
--   select id, public, file_size_limit from storage.buckets where id = 'cheques';
--
-- Y tiene que haber cuatro policies suyas:
--   select policyname, cmd from pg_policies
--    where tablename = 'objects' and policyname ilike '%cheques%';


-- ══════════════════════════════════════════════════════════════════════════
-- migrations/2026-11-27_cheque_incobrable.sql
-- ══════════════════════════════════════════════════════════════════════════

-- ═════════════════════════════════════════════════════════════════════════
-- Cheque incobrable (27/11/2026)
-- ═════════════════════════════════════════════════════════════════════════
-- Un cheque rechazado que nadie levanta no es lo mismo que uno devuelto: en el devuelto
-- el cliente resolvió y se llevó el papel; en el incobrable la casa se quedó con un
-- documento que no vale y perdió la plata que adelantó.
--
-- Mezclarlos en `devuelto` haría que la pérdida por incobrables deje de ser consultable, y
-- es justamente el número que justifica medir la concentración por librador: cuánto se
-- pierde y con quién.
--
-- SEGURA DE CORRER DOS VECES. Solo reemplaza dos CHECK por versiones con un valor más;
-- no toca ninguna fila y no borra nada.
-- ═════════════════════════════════════════════════════════════════════════

alter table public.cheques
  drop constraint if exists cheques_estado_ok;

alter table public.cheques
  add constraint cheques_estado_ok check (estado in
    ('en_cartera', 'depositado', 'acreditado', 'rechazado', 'endosado', 'devuelto',
     'incobrable'));

alter table public.cheques_eventos
  drop constraint if exists cheques_eventos_estado_ok;

alter table public.cheques_eventos
  add constraint cheques_eventos_estado_ok check (estado in
    ('en_cartera', 'depositado', 'acreditado', 'rechazado', 'endosado', 'devuelto',
     'incobrable'));

comment on column public.cheques.estado is
  'El estado de HOY, para consultar rápido. Cómo llegó hasta acá está en '
  'cheques_eventos; los dos se escriben juntos. `incobrable` es el rechazado que '
  'nadie levantó: la casa se quedó el papel y perdió lo que adelantó.';


-- ══════════════════════════════════════════════════════════════════════════
-- migrations/2026-11-30_cheque_endoso.sql
-- ══════════════════════════════════════════════════════════════════════════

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


-- ══════════════════════════════════════════════════════════════════════════
-- migrations/2026-11-30_cheque_vendido.sql
-- ══════════════════════════════════════════════════════════════════════════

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


-- ─────────────────────────────────────────────────────────────────────────
-- ARQUEO DE CAJA (18/12/2026) — migrations/2026-12-18_arqueos.sql
-- ─────────────────────────────────────────────────────────────────────────
--
-- Cada vez que alguien cuenta la caja y la da por cerrada. Deja el punto desde el cual se
-- sabe que estaba bien, que es por donde hay que empezar a mirar cuando no cuadra.
--
-- Se puede cerrar con detalle de billetes —lo único que permite encontrar un error de
-- conteo— o sin él, porque en muchas casas el arqueo se hace en papel y obligar a
-- tipearlo de nuevo haría que no se registre ninguno.
--
-- NADIE puede borrar ni editar un arqueo: si se pudiera, el faltante del viernes se
-- arregla borrando el arqueo del jueves.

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

comment on column public.arqueos.estado is
  'cuadra: todo lo que se contó coincide. '
  'con_diferencia: alguna moneda contada no coincide. '
  'sin_detalle: no se contó ninguna, pero el operador dio la caja por buena. '
  'No existe el arqueo a medias: una moneda sin conteo es una moneda dada por buena.';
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

-- ─────────────────────────────────────────────────────────────────────────
-- EL DINERO EN LA CALLE, EN UNA SOLA CONSULTA (20/12/2026)
-- migrations/2026-12-20_caja_en_calle.sql
-- ─────────────────────────────────────────────────────────────────────────
--
-- La suma del dinero con repartidor asignado, por moneda, adentro de Postgres. Antes se
-- traían las filas de a 1.000 y se sumaban en JavaScript: decenas de viajes contra la
-- base en cada carga de Inicio y en cada arqueo, lo bastante lento como para que la
-- función de Netlify se cortara por tiempo.
--
-- La usan la pantalla de Inicio y el endpoint del arqueo, y tiene que ser LA MISMA para
-- las dos: si cada una lo calculara por su lado, un día las tarjetas y el arqueo dirían
-- cosas distintas y nadie sabría cuál creer.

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

-- ─────────────────────────────────────────────────────────────────────────
-- CIERRE DE SESIÓN EN AUDITORÍA (25/12/2026)
-- migrations/2026-12-25_auditoria_logout.sql
-- ─────────────────────────────────────────────────────────────────────────

alter table public.auditoria drop constraint if exists auditoria_accion_check;
alter table public.auditoria
  add constraint auditoria_accion_check check (accion in
    ('alta', 'edicion', 'borrado', 'ingreso_calle',
     'login', 'logout', 'login_fallido', 'usuario', 'config', 'arqueo'));

comment on column public.auditoria.accion is
  'login: se abrió una sesión (con la clave tipeada o guardada en el navegador). '
  'logout: la persona cerró sesión desde el botón Salir. Una sesión abandonada sin '
  'cerrar no deja línea de logout: caduca sola y nadie avisa.';
