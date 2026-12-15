-- Órdenes de Trabajo · Ruta de la Fruta
-- Pega este archivo completo en Supabase > SQL Editor y ejecútalo una vez.
-- Se puede volver a ejecutar sin perder datos.

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

create table if not exists public.usuarios (
  id uuid primary key default gen_random_uuid(),
  usuario text not null unique,
  nombre text not null,
  clave text,
  rol text not null check (rol in ('admin','trabajador')),
  activo boolean not null default true,
  fallos int not null default 0,
  bloqueado_hasta timestamptz,
  debe_cambiar boolean not null default false,
  creado timestamptz not null default now()
);

create table if not exists public.sesiones (
  token text primary key,
  usuario_id uuid not null references public.usuarios(id) on delete cascade,
  expira timestamptz not null
);

create table if not exists public.ordenes (
  id uuid primary key default gen_random_uuid(),
  numero serial,
  trabajador_id uuid not null references public.usuarios(id),
  titulo text not null,
  detalle text not null,
  ubicacion text not null default '',
  prioridad text not null default 'Normal',
  fecha_limite date,
  estado text not null default 'asignada' check (estado in ('asignada','revision','devuelta','cerrada')),
  creada timestamptz not null default now(),
  codigo_actividad text,
  descripcion_realizada text,
  foto text,
  enviado timestamptz,
  nota_devolucion text,
  nota_cierre text,
  cerrada timestamptz
);

alter table public.usuarios alter column clave drop not null;
alter table public.usuarios add column if not exists debe_cambiar boolean not null default false;
alter table public.usuarios add column if not exists de_turno boolean not null default false; -- técnico de turno fuera de horario
alter table public.usuarios add column if not exists telefono text; -- para avisar por WhatsApp; se escribe desde la página, no en este archivo
alter table public.usuarios add column if not exists turno_orden int; -- posición en la rotación de turnos de emergencia (vacío = no hace turnos)
alter table public.usuarios add column if not exists sin_horario boolean not null default false; -- centro de control que puede crear incidencias a cualquier hora (pruebas)
-- Roles: admin, trabajador (técnico de terreno) y control (centro de control).
alter table public.usuarios drop constraint if exists usuarios_rol_check;
alter table public.usuarios add constraint usuarios_rol_check check (rol in ('admin','trabajador','control','lector'));
alter table public.ordenes add column if not exists tipo text not null default 'ot'; -- 'ot' o 'incidencia'
alter table public.ordenes add column if not exists creada_por uuid references public.usuarios(id);
alter table public.ordenes add column if not exists actividad text; -- código de actividad que asigna el administrador
alter table public.ordenes add column if not exists cantidad numeric; -- cantidad programada para ese día
alter table public.ordenes add column if not exists unidad text;
alter table public.ordenes add column if not exists origen text not null default 'manual'; -- 'manual', 'plan', 'ronda' o 'flujometro'
alter table public.ordenes add column if not exists aceptada timestamptz; -- momento en que el técnico aceptó la orden y la puso en ejecución
alter table public.ordenes add column if not exists foto2 text; -- segunda foto del cierre (opcional)
alter table public.ordenes add column if not exists metros_cubicos numeric; -- lectura informada en las OT de Flujómetro
alter table public.ordenes add column if not exists nota_reasignacion text;
-- Hasta 5 fotos por trabajo (foto, foto2 … foto5). 'fotos_cambio' marca cuándo el técnico corrigió sus fotos después de enviar.
alter table public.ordenes add column if not exists foto3 text;
alter table public.ordenes add column if not exists foto4 text;
alter table public.ordenes add column if not exists foto5 text;
alter table public.ordenes add column if not exists fotos_cambio timestamptz;
alter table public.ordenes add column if not exists fotos_borradas timestamptz; -- momento en que se eliminaron sus fotos para liberar espacio -- historial de cambios de técnico hechos por el administrador
-- Estados: asignada -> ejecucion (el técnico la acepta) -> revision (envió su reporte) -> cerrada; devuelta = el administrador pidió corregir.
alter table public.ordenes drop constraint if exists ordenes_estado_check;
alter table public.ordenes add constraint ordenes_estado_check check (estado in ('asignada','ejecucion','revision','devuelta','cerrada'));

-- Ajustes generales. 'turno_ancla' es el viernes en que parte la rotación con el primer técnico.
create table if not exists public.ajustes (
  clave text primary key,
  valor text not null
);
alter table public.ajustes enable row level security;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on public.ajustes from anon, authenticated;
  end if;
end $$;
-- Rotación inicial: Luis Jiménez cubre desde ya y el turno que parte el viernes 13-11-2026 a las 14:30;
-- Ricardo Díaz toma el del viernes 20-11-2026, y así se van alternando cada semana.
insert into public.ajustes(clave, valor) values ('turno_ancla', '2026-11-13') on conflict (clave) do nothing;

-- Feriados: esos días completos cuentan como fuera del horario laboral.
create table if not exists public.feriados (
  fecha date primary key,
  nombre text not null default ''
);
alter table public.feriados enable row level security;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on public.feriados from anon, authenticated;
  end if;
end $$;
-- Feriados nacionales que quedan en 2026. Los de 2027 en adelante los agrega el administrador desde la página.
insert into public.feriados(fecha, nombre) values
  ('2026-12-08', 'Inmaculada Concepción'),
  ('2026-12-25', 'Navidad')
on conflict (fecha) do nothing;

-- Plan de mantenimiento preventivo: una fila por día, técnico y actividad.
-- Cuando llega la fecha, la fila se convierte sola en una orden de trabajo.
create table if not exists public.plan_preventivo (
  id uuid primary key default gen_random_uuid(),
  fecha date not null,
  trabajador_id uuid not null references public.usuarios(id),
  actividad text not null,
  titulo text not null,
  cantidad numeric not null check (cantidad > 0),
  unidad text not null default 'UN',
  generada timestamptz,
  creado timestamptz not null default now(),
  unique (fecha, trabajador_id, actividad)
);
alter table public.plan_preventivo enable row level security;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on public.plan_preventivo from anon, authenticated;
  end if;
end $$;

-- Ronda de luminarias: una OT automática por día para el técnico de turno de emergencia.
-- Esta tabla recuerda qué días ya tienen su ronda, para no repetirla.
create table if not exists public.rondas (
  fecha date primary key,
  orden_id uuid references public.ordenes(id) on delete set null,
  generada timestamptz not null default now()
);
alter table public.rondas enable row level security;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on public.rondas from anon, authenticated;
  end if;
end $$;
-- Las rondas se generan desde el momento en que se instala esta función (no se crean rondas de días pasados).
insert into public.ajustes(clave, valor)
  values ('ronda_desde', to_char(now() at time zone 'America/Santiago', 'YYYY-MM-DD HH24:MI:SS'))
  on conflict (clave) do nothing;

-- Flujómetro: una OT automática por día (8:30, todos los días) para el técnico de turno de emergencia.
create table if not exists public.flujometros (
  fecha date primary key,
  orden_id uuid references public.ordenes(id) on delete set null,
  generada timestamptz not null default now()
);
alter table public.flujometros enable row level security;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on public.flujometros from anon, authenticated;
  end if;
end $$;
-- Se generan desde el momento en que se instala esta función (no se crean lecturas de días pasados).
insert into public.ajustes(clave, valor)
  values ('flujo_desde', to_char(now() at time zone 'America/Santiago', 'YYYY-MM-DD HH24:MI:SS'))
  on conflict (clave) do nothing;

-- Hay dos flujómetros: 1 = planta de tratamiento, 2 = sala de servidores. Cada OT de Flujómetro dice a cuál corresponde
-- y cada día se genera una lectura por medidor, para el mismo técnico de turno.
alter table public.ordenes add column if not exists medidor smallint; -- solo en las OT de Flujómetro
update public.ordenes set medidor = 1 where actividad = 'Flujómetro' and medidor is null;
alter table public.flujometros add column if not exists medidor smallint not null default 1;
do $$
begin
  if not exists (select 1 from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
                  where c.conrelid = 'public.flujometros'::regclass and c.contype = 'p' and a.attname = 'medidor') then
    alter table public.flujometros drop constraint if exists flujometros_pkey;
    alter table public.flujometros add primary key (fecha, medidor);
  end if;
end $$;
-- El flujómetro 2 parte el día en que se instala (incluye la lectura de ese mismo día).
insert into public.ajustes(clave, valor)
  values ('flujo2_desde', to_char(date_trunc('day', now() at time zone 'America/Santiago'), 'YYYY-MM-DD HH24:MI:SS'))
  on conflict (clave) do nothing;
create or replace function public.ot_medidor_nombre(m int) returns text
language sql immutable as $$ select case m when 2 then 'Flujómetro 2 (sala de servidores)' else 'Flujómetro 1 (planta de tratamiento)' end $$;

-- Horas extras. 'turno' = las que recibe sola la persona de turno de emergencia; 'manual' = las que agrega el técnico.
create table if not exists public.horas_extras (
  id uuid primary key default gen_random_uuid(),
  trabajador_id uuid not null references public.usuarios(id),
  fecha date not null,
  horas numeric not null check (horas > 0 and horas <= 24),
  tipo text not null default 'manual' check (tipo in ('turno','manual')),
  descripcion text not null default '',
  creado timestamptz not null default now()
);
create index if not exists horas_extras_fecha on public.horas_extras(fecha);
-- Días que ya recibieron sus horas de turno (para no repetirlas, ni recrearlas si el administrador las quita).
create table if not exists public.horas_turno_dias (
  fecha date primary key,
  generada timestamptz not null default now()
);
alter table public.horas_extras enable row level security;
alter table public.horas_turno_dias enable row level security;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on public.horas_extras, public.horas_turno_dias from anon, authenticated;
  end if;
end $$;
-- Las horas de turno se cuentan desde el período que parte el 11-11-2026.
insert into public.ajustes(clave, valor) values ('horas_desde', '2026-11-11') on conflict (clave) do nothing;

-- Turnos de emergencia asignados a mano por calendario. 'viernes' es el viernes en que parte el turno.
-- La asignación manual manda sobre la rotación automática; si se quita, ese turno vuelve a la rotación.
create table if not exists public.turnos_manual (
  viernes date primary key check (extract(isodow from viernes) = 5),
  trabajador_id uuid not null references public.usuarios(id) on delete cascade,
  creado timestamptz not null default now()
);
alter table public.turnos_manual enable row level security;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on public.turnos_manual from anon, authenticated;
  end if;
end $$;

-- Cuentas iniciales, sin contraseña. El administrador crea la suya al entrar por primera vez
-- y entrega a cada técnico una clave temporal desde su panel.
insert into public.usuarios(usuario, nombre, rol, debe_cambiar) values
  ('admin', 'Administrador', 'admin', true),
  ('ladelrio', 'Luis Del Río', 'admin', true),
  ('ricardo.diaz', 'Ricardo Díaz', 'trabajador', true),
  ('luis.jimenez', 'Luis Jiménez', 'trabajador', true),
  ('manuel.pacheco', 'Manuel Pacheco', 'trabajador', true)
on conflict (usuario) do nothing;
-- Rotación de turnos de emergencia: Luis Jiménez y Ricardo Díaz. Manuel Pacheco aún no hace turnos.
do $$
begin
  if not exists (select 1 from public.usuarios where turno_orden is not null) then
    update public.usuarios set turno_orden = 1 where usuario = 'luis.jimenez';
    update public.usuarios set turno_orden = 2 where usuario = 'ricardo.diaz';
  end if;
end $$;

-- Corrección del 13-11-2026 (se aplica una sola vez): la rotación había quedado invertida.
-- Luis Jiménez toma el turno que parte el viernes 13-11-2026 a las 14:30 y Ricardo Díaz el del 20-11-2026.
do $$
begin
  if not exists (select 1 from public.ajustes where clave = 'turno_correccion_20261113') then
    update public.usuarios set turno_orden = turno_orden + 2
     where turno_orden is not null and usuario not in ('luis.jimenez', 'ricardo.diaz');
    update public.usuarios set turno_orden = 1 where usuario = 'luis.jimenez';
    update public.usuarios set turno_orden = 2 where usuario = 'ricardo.diaz';
    insert into public.ajustes(clave, valor) values ('turno_ancla', '2026-11-13')
      on conflict (clave) do update set valor = excluded.valor;
    insert into public.ajustes(clave, valor) values ('turno_correccion_20261113', 'aplicada');
  end if;
end $$;

-- Nadie lee ni escribe las tablas directamente: todo pasa por las funciones de abajo.
alter table public.usuarios enable row level security;
alter table public.sesiones enable row level security;
alter table public.ordenes enable row level security;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on public.usuarios, public.sesiones, public.ordenes from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on public.usuarios, public.sesiones, public.ordenes from authenticated;
  end if;
end $$;

-- ---------- funciones internas ----------

create or replace function public.ot_sesion(p_token text) returns public.usuarios
language plpgsql security definer set search_path = public, extensions as $$
declare u public.usuarios;
begin
  select us.* into u from public.sesiones s join public.usuarios us on us.id = s.usuario_id
   where s.token = encode(digest(coalesce(p_token,''), 'sha256'), 'hex')
     and s.expira > now() and us.activo;
  if not found then
    raise exception 'Tu sesión venció. Vuelve a ingresar.' using errcode = 'OT401';
  end if;
  return u;
end $$;

create or replace function public.ot_quien(p_token text) returns public.usuarios
language plpgsql security definer set search_path = public, extensions as $$
declare u public.usuarios;
begin
  u := public.ot_sesion(p_token);
  if u.debe_cambiar then
    raise exception 'Antes de continuar debes crear tu contraseña nueva.' using errcode = 'OT402';
  end if;
  return u;
end $$;

create or replace function public.ot_admin(p_token text) returns public.usuarios
language plpgsql security definer set search_path = public, extensions as $$
declare u public.usuarios;
begin
  u := public.ot_quien(p_token);
  if u.rol <> 'admin' then raise exception 'Solo el administrador puede hacer esto.'; end if;
  return u;
end $$;

create or replace function public.ot_abrir_sesion(p_usuario_id uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare t text; u public.usuarios;
begin
  t := encode(gen_random_bytes(32), 'hex');
  delete from public.sesiones where expira < now();
  insert into public.sesiones(token, usuario_id, expira)
    values (encode(digest(t, 'sha256'), 'hex'), p_usuario_id, now() + interval '30 days');
  select * into u from public.usuarios where id = p_usuario_id;
  return jsonb_build_object('ok', true, 'token', t,
    'usuario', jsonb_build_object('id', u.id, 'usuario', u.usuario, 'nombre', u.nombre, 'rol', u.rol, 'debe_cambiar', u.debe_cambiar));
end $$;

create or replace function public.ot_validar(p_usuario text, p_nombre text, p_clave text) returns text
language plpgsql immutable as $$
declare v text := lower(trim(coalesce(p_usuario,'')));
begin
  if v !~ '^[a-z0-9._-]{3,30}$' then
    raise exception 'El usuario debe tener entre 3 y 30 caracteres: letras, números, punto o guion.';
  end if;
  if length(trim(coalesce(p_nombre,''))) < 2 then raise exception 'Escribe el nombre de la persona.'; end if;
  if length(coalesce(p_clave,'')) < 8 then raise exception 'La contraseña debe tener al menos 8 caracteres.'; end if;
  return v;
end $$;

-- ---------- acceso ----------

create or replace function public.ot_estado() returns jsonb
language sql security definer set search_path = public, extensions as $$
  select jsonb_build_object('admin_pendiente',
    exists (select 1 from public.usuarios where rol = 'admin' and clave is null));
$$;

-- Primer ingreso del administrador: crea su contraseña. Solo funciona mientras no tenga una.
create or replace function public.ot_activar_admin(p_clave text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare a uuid;
begin
  lock table public.usuarios in exclusive mode;
  select id into a from public.usuarios where rol = 'admin' and clave is null order by creado limit 1;
  if not found then raise exception 'El administrador ya tiene contraseña. Ingresa con tu usuario.'; end if;
  if length(coalesce(p_clave,'')) < 8 then raise exception 'La contraseña debe tener al menos 8 caracteres.'; end if;
  update public.usuarios set clave = crypt(p_clave, gen_salt('bf')), debe_cambiar = false where id = a;
  return public.ot_abrir_sesion(a);
end $$;

create or replace function public.ot_login(p_usuario text, p_clave text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare u public.usuarios;
begin
  select * into u from public.usuarios where usuario = lower(trim(coalesce(p_usuario,'')));
  if not found or not u.activo then
    return jsonb_build_object('ok', false, 'error', 'Usuario o contraseña incorrectos.');
  end if;
  if u.clave is null then
    return jsonb_build_object('ok', false, 'error', 'Tu cuenta aún no tiene contraseña. Pide al administrador una clave temporal.');
  end if;
  if u.bloqueado_hasta is not null and u.bloqueado_hasta > now() then
    return jsonb_build_object('ok', false, 'error', 'Demasiados intentos fallidos. Espera 10 minutos e intenta otra vez.');
  end if;
  if u.clave <> crypt(coalesce(p_clave,''), u.clave) then
    update public.usuarios set fallos = fallos + 1,
      bloqueado_hasta = case when fallos + 1 >= 8 then now() + interval '10 minutes' else null end
      where id = u.id;
    return jsonb_build_object('ok', false, 'error', 'Usuario o contraseña incorrectos.');
  end if;
  update public.usuarios set fallos = 0, bloqueado_hasta = null where id = u.id;
  return public.ot_abrir_sesion(u.id);
end $$;

create or replace function public.ot_yo(p_token text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare u public.usuarios;
begin
  u := public.ot_sesion(p_token);
  return jsonb_build_object('id', u.id, 'usuario', u.usuario, 'nombre', u.nombre, 'rol', u.rol, 'debe_cambiar', u.debe_cambiar);
end $$;

create or replace function public.ot_salir(p_token text) returns void
language sql security definer set search_path = public, extensions as $$
  delete from public.sesiones where token = encode(digest(coalesce(p_token,''), 'sha256'), 'hex');
$$;

create or replace function public.ot_cambiar_mi_clave(p_token text, p_actual text, p_nueva text) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare u public.usuarios;
begin
  u := public.ot_sesion(p_token);
  if u.clave <> crypt(coalesce(p_actual,''), u.clave) then raise exception 'La contraseña actual no es correcta.'; end if;
  if length(coalesce(p_nueva,'')) < 8 then raise exception 'La contraseña nueva debe tener al menos 8 caracteres.'; end if;
  if p_nueva = p_actual then raise exception 'La contraseña nueva debe ser distinta de la actual.'; end if;
  update public.usuarios set clave = crypt(p_nueva, gen_salt('bf')), debe_cambiar = false where id = u.id;
end $$;

-- ---------- equipo (solo administrador) ----------

drop function if exists public.ot_crear_trabajador(text, text, text, text);
create or replace function public.ot_crear_trabajador(p_token text, p_usuario text, p_nombre text, p_clave text, p_rol text default 'trabajador') returns void
language plpgsql security definer set search_path = public, extensions as $$
declare v text;
begin
  perform public.ot_admin(p_token);
  if p_rol not in ('trabajador','control','lector') then raise exception 'El rol debe ser técnico, centro de control o lector.'; end if;
  v := public.ot_validar(p_usuario, p_nombre, p_clave);
  if exists (select 1 from public.usuarios where usuario = v) then
    raise exception 'El usuario "%" ya existe. Elige otro.', v;
  end if;
  insert into public.usuarios(usuario, nombre, clave, rol, debe_cambiar)
    values (v, trim(p_nombre), crypt(p_clave, gen_salt('bf')), p_rol, true);
end $$;

create or replace function public.ot_clave_trabajador(p_token text, p_id uuid, p_clave text) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform public.ot_admin(p_token);
  if length(coalesce(p_clave,'')) < 8 then raise exception 'La contraseña debe tener al menos 8 caracteres.'; end if;
  update public.usuarios set clave = crypt(p_clave, gen_salt('bf')), fallos = 0, bloqueado_hasta = null, debe_cambiar = true
    where id = p_id and rol in ('trabajador','control','lector');
  if not found then raise exception 'No se encontró al usuario.'; end if;
  delete from public.sesiones where usuario_id = p_id;
end $$;

create or replace function public.ot_activar_trabajador(p_token text, p_id uuid, p_activo boolean) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform public.ot_admin(p_token);
  update public.usuarios set activo = p_activo where id = p_id and rol in ('trabajador','control','lector');
  if not found then raise exception 'No se encontró al usuario.'; end if;
  if not p_activo then delete from public.sesiones where usuario_id = p_id; end if;
end $$;

-- ---------- turnos de emergencia ----------
-- Cada turno parte el viernes a las 14:30 (hora de Chile) y dura hasta el viernes siguiente a las 8:29:59.

-- Fecha del viernes en que partió el turno vigente en el momento dado.
create or replace function public.ot_turno_inicio(p_t timestamp) returns date
language plpgsql immutable as $$
declare d date := p_t::date; atras int := (extract(isodow from p_t)::int - 5 + 7) % 7;
begin
  if atras = 0 and p_t::time < time '14:30' then atras := 7; end if;
  return d - atras;
end $$;

-- Técnico al que le toca el turno que parte el viernes dado.
create or replace function public.ot_turno_de(p_inicio date) returns uuid
language plpgsql stable security definer set search_path = public, extensions as $$
declare ids uuid[]; ancla date; n int; idx int; m uuid;
begin
  select tm.trabajador_id into m
    from public.turnos_manual tm join public.usuarios u on u.id = tm.trabajador_id
   where tm.viernes = p_inicio and u.activo and u.rol = 'trabajador';
  if m is not null then return m; end if;

  ids := array(select id from public.usuarios where turno_orden is not null and rol = 'trabajador' and activo order by turno_orden, nombre);
  n := coalesce(array_length(ids, 1), 0);
  if n = 0 then return null; end if;
  select valor::date into ancla from public.ajustes where clave = 'turno_ancla';
  idx := (p_inicio - coalesce(ancla, p_inicio)) / 7;      -- semanas desde el ancla; negativo = turnos anteriores
  return ids[1 + ((idx % n) + n) % n];
end $$;

create or replace function public.ot_turno_actual() returns uuid
language sql stable security definer set search_path = public, extensions as $$
  select public.ot_turno_de(public.ot_turno_inicio((now() at time zone 'America/Santiago')::timestamp));
$$;

-- Incluye o saca a un técnico de la rotación de turnos.
create or replace function public.ot_turno(p_token text, p_id uuid, p_turno boolean) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform public.ot_admin(p_token);
  if coalesce(p_turno, false) then
    update public.usuarios set turno_orden = coalesce((select max(turno_orden) from public.usuarios), 0) + 1
     where id = p_id and rol = 'trabajador' and turno_orden is null;
  else
    update public.usuarios set turno_orden = null where id = p_id and rol = 'trabajador';
  end if;
end $$;

-- Deja a un técnico de la rotación como el que está de turno ahora; los siguientes turnos se corren desde ahí.
create or replace function public.ot_turno_fijar(p_token text, p_id uuid) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare ids uuid[]; pos int; inicio date;
begin
  perform public.ot_admin(p_token);
  ids := array(select id from public.usuarios where turno_orden is not null and rol = 'trabajador' and activo order by turno_orden, nombre);
  pos := array_position(ids, p_id);
  if pos is null then raise exception 'Ese técnico no está en la rotación de turnos. Inclúyelo primero.'; end if;
  inicio := public.ot_turno_inicio((now() at time zone 'America/Santiago')::timestamp);
  delete from public.turnos_manual where viernes = inicio;     -- una asignación manual del turno vigente dejaría esto sin efecto
  insert into public.ajustes(clave, valor) values ('turno_ancla', (inicio - 7 * (pos - 1))::text)
    on conflict (clave) do update set valor = excluded.valor;
end $$;

-- Fija a quién le toca el turno que parte el viernes dado.
create or replace function public.ot_turno_asignar(p_token text, p_inicio date, p_id uuid) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform public.ot_admin(p_token);
  if p_inicio is null or extract(isodow from p_inicio) <> 5 then
    raise exception 'Cada turno parte un viernes. Elige un viernes en el calendario.';
  end if;
  if p_inicio < public.ot_turno_inicio((now() at time zone 'America/Santiago')::timestamp) then
    raise exception 'No se pueden cambiar turnos que ya terminaron.';
  end if;
  if not exists (select 1 from public.usuarios where id = p_id and rol = 'trabajador' and activo) then
    raise exception 'Elige a un técnico activo.';
  end if;
  insert into public.turnos_manual(viernes, trabajador_id) values (p_inicio, p_id)
    on conflict (viernes) do update set trabajador_id = excluded.trabajador_id, creado = now();
end $$;

-- Quita la asignación manual: ese turno vuelve a la rotación automática.
create or replace function public.ot_turno_quitar(p_token text, p_inicio date) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform public.ot_admin(p_token);
  if p_inicio < public.ot_turno_inicio((now() at time zone 'America/Santiago')::timestamp) then
    raise exception 'No se pueden cambiar turnos que ya terminaron.';
  end if;
  delete from public.turnos_manual where viernes = p_inicio;
end $$;

create or replace function public.ot_telefono(p_token text, p_id uuid, p_telefono text) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare t text := regexp_replace(coalesce(p_telefono,''), '[^0-9+]', '', 'g');
begin
  perform public.ot_admin(p_token);
  if length(trim(coalesce(p_telefono,''))) > 0 and t !~ '^\+?[0-9]{8,15}$' then raise exception 'Escribe el teléfono con código de país, por ejemplo +56912345678.'; end if;
  update public.usuarios set telefono = nullif(t, '') where id = p_id and rol in ('trabajador','control','lector');
  if not found then raise exception 'No se encontró al usuario.'; end if;
end $$;

-- Permite o impide que un usuario de centro de control cree incidencias a cualquier hora (para pruebas).
create or replace function public.ot_sin_horario(p_token text, p_id uuid, p_valor boolean) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform public.ot_admin(p_token);
  update public.usuarios set sin_horario = coalesce(p_valor, false) where id = p_id and rol = 'control';
  if not found then raise exception 'No se encontró al usuario de centro de control.'; end if;
end $$;

-- ---------- incidencias fuera de horario (centro de control) ----------

-- Horario laboral, hora de Chile: lunes a jueves de 8:30 a 18:30, viernes de 8:30 a 14:30.
-- Sábados, domingos y feriados cuentan completos como fuera de horario.
create or replace function public.ot_fuera_horario() returns boolean
language plpgsql stable security definer set search_path = public, extensions as $$
declare ahora timestamp := now() at time zone 'America/Santiago'; d int := extract(isodow from ahora); h time := ahora::time;
begin
  if exists (select 1 from public.feriados where fecha = ahora::date) then return true; end if;
  if d between 1 and 4 then return h < time '08:30' or h >= time '18:30'; end if;
  if d = 5 then return h < time '08:30' or h >= time '14:30'; end if;
  return true;
end $$;

create or replace function public.ot_incidencia_crear(p_token text, p_trabajador uuid, p_descripcion text, p_ubicacion text) returns int
language plpgsql security definer set search_path = public, extensions as $$
declare u public.usuarios; n int; d text := trim(coalesce(p_descripcion,''));
begin
  u := public.ot_quien(p_token);
  if u.rol <> 'control' then raise exception 'Solo el centro de control puede crear incidencias.'; end if;
  if not u.sin_horario and not public.ot_fuera_horario() then
    raise exception 'Las incidencias solo se pueden crear fuera del horario laboral (lunes a jueves de 8:30 a 18:30, viernes de 8:30 a 14:30, sin contar feriados).';
  end if;
  if not exists (select 1 from public.usuarios
                  where id = p_trabajador and rol = 'trabajador' and activo
                    and (turno_orden is not null or id = public.ot_turno_actual())) then
    raise exception 'Elige a un técnico activo que haga turnos de emergencia.';
  end if;
  if length(d) = 0 then raise exception 'Describe lo que está pasando.'; end if;
  insert into public.ordenes(tipo, creada_por, trabajador_id, titulo, detalle, ubicacion, prioridad)
    values ('incidencia', u.id, p_trabajador, case when length(d) > 80 then left(d, 77) || '…' else d end, d,
            trim(coalesce(p_ubicacion,'')), 'Urgente')
    returning numero into n;
  return n;
end $$;

create or replace function public.ot_feriado_agregar(p_token text, p_fecha date, p_nombre text) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform public.ot_admin(p_token);
  if p_fecha is null then raise exception 'Elige la fecha del feriado.'; end if;
  insert into public.feriados(fecha, nombre) values (p_fecha, trim(coalesce(p_nombre,'')))
    on conflict (fecha) do update set nombre = excluded.nombre;
end $$;

create or replace function public.ot_feriado_quitar(p_token text, p_fecha date) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform public.ot_admin(p_token);
  delete from public.feriados where fecha = p_fecha;
end $$;

-- ---------- ronda de luminarias ----------

-- Crea la OT "Ronda de luminarias" para el técnico de turno de emergencia, una por día (hora de Chile):
--   lunes a jueves a las 18:30 y viernes a las 14:30 (hora de salida del horario laboral);
--   sábados, domingos y feriados a las 8:30.
-- Se ejecuta sola cada vez que alguien abre o actualiza la página y, si el proyecto tiene pg_cron, cada 5 minutos.
create or replace function public.ot_generar_rondas() returns int
language plpgsql security definer set search_path = public, extensions as $$
declare ahora timestamp := now() at time zone 'America/Santiago'; desde timestamp; d date; momento timestamp;
  libre boolean; tec uuid; oid uuid; c int; n int := 0;
begin
  select valor::timestamp into desde from public.ajustes where clave = 'ronda_desde';
  if desde is null then return 0; end if;
  for d in select g::date from generate_series(greatest(desde::date, ahora::date - 7)::timestamp, ahora::date::timestamp, interval '1 day') g loop
    libre := extract(isodow from d) >= 6 or exists (select 1 from public.feriados where fecha = d);
    momento := d + case when libre then time '08:30' when extract(isodow from d) = 5 then time '14:30' else time '18:30' end;
    continue when momento > ahora or momento < desde;
    continue when exists (select 1 from public.rondas where fecha = d);
    tec := public.ot_turno_de(public.ot_turno_inicio(momento));   -- quien estaba de turno a esa hora
    continue when tec is null;
    insert into public.rondas(fecha) values (d) on conflict (fecha) do nothing;
    get diagnostics c = row_count;
    continue when c = 0;
    insert into public.ordenes(trabajador_id, titulo, detalle, prioridad, fecha_limite, origen)
      values (tec, 'Ronda de luminarias',
        'Ronda de luminarias a cargo del técnico de turno de emergencia. Generada automáticamente el ' ||
        to_char(momento, 'DD-MM-YYYY') || ' a las ' || to_char(momento, 'HH24:MI') || '.',
        'Normal', d, 'ronda')
      returning id into oid;
    update public.rondas set orden_id = oid where fecha = d;
    n := n + 1;
  end loop;
  return n;
end $$;

-- ---------- flujómetro ----------

-- Crea cada día a las 8:30 (hora de Chile; también fines de semana y feriados) una OT "Flujómetro" por cada medidor
-- para el técnico que está de turno de emergencia a esa hora. Se crea primero la del 2, para que la del 1 quede primera en la cola.
create or replace function public.ot_generar_flujometros() returns int
language plpgsql security definer set search_path = public, extensions as $$
declare ahora timestamp := now() at time zone 'America/Santiago'; desde1 timestamp; desde2 timestamp; desde timestamp;
  d date; m int; momento timestamp; tec uuid; oid uuid; c int; n int := 0;
begin
  select valor::timestamp into desde1 from public.ajustes where clave = 'flujo_desde';
  select valor::timestamp into desde2 from public.ajustes where clave = 'flujo2_desde';
  if desde1 is null and desde2 is null then return 0; end if;
  for d in select g::date from generate_series(greatest(least(coalesce(desde1, desde2), coalesce(desde2, desde1))::date, ahora::date - 7)::timestamp,
                                               ahora::date::timestamp, interval '1 day') g loop
    momento := d + time '08:30';
    continue when momento > ahora;
    tec := public.ot_turno_de(public.ot_turno_inicio(momento));
    continue when tec is null;
    foreach m in array array[2, 1] loop
      desde := case m when 1 then desde1 else desde2 end;
      continue when desde is null or momento < desde;
      continue when exists (select 1 from public.flujometros where fecha = d and medidor = m);
      insert into public.flujometros(fecha, medidor) values (d, m) on conflict (fecha, medidor) do nothing;
      get diagnostics c = row_count;
      continue when c = 0;
      insert into public.ordenes(trabajador_id, actividad, titulo, detalle, ubicacion, prioridad, fecha_limite, origen, medidor)
        values (tec, 'Flujómetro', 'Lectura ' || lower(left(public.ot_medidor_nombre(m), 1)) || substr(public.ot_medidor_nombre(m), 2),
          'Lectura diaria del ' || lower(left(public.ot_medidor_nombre(m), 1)) || substr(public.ot_medidor_nombre(m), 2) ||
          ': adjunta una foto del medidor y anota los metros cúbicos. Generada automáticamente el ' ||
          to_char(momento, 'DD-MM-YYYY') || ' a las ' || to_char(momento, 'HH24:MI') || '.',
          case m when 2 then 'Sala de servidores' else 'Planta de tratamiento' end, 'Normal', d, 'flujometro', m)
        returning id into oid;
      update public.flujometros set orden_id = oid where fecha = d and medidor = m;
      n := n + 1;
    end loop;
  end loop;
  return n;
end $$;

-- Lecturas de días anteriores al sistema: el administrador las carga a mano (fecha, medidor y m³).
-- No son OT. Si un día ya tiene la lectura de una OT, se usa esa y no se acepta la manual.
create table if not exists public.flujo_manual (
  fecha date not null,
  medidor smallint not null check (medidor in (1, 2)),
  m3 numeric not null check (m3 >= 0),
  cargada_por uuid references public.usuarios(id) on delete set null,
  cargada timestamptz not null default now(),
  primary key (fecha, medidor)
);
alter table public.flujo_manual enable row level security;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on public.flujo_manual from anon, authenticated;
  end if;
end $$;

-- p_filas: [{"fecha":"2026-10-01","m3":1250.5}, ...]. Guarda o corrige; devuelve cuántas guardó.
create or replace function public.ot_flujo_manual_guardar(p_token text, p_medidor smallint, p_filas jsonb) returns int
language plpgsql security definer set search_path = public, extensions as $$
declare u public.usuarios; f jsonb; d date; v numeric; otn int; n int := 0; hoy date := (now() at time zone 'America/Santiago')::date;
begin
  u := public.ot_admin(p_token);
  if p_medidor not in (1, 2) then raise exception 'Elige el flujómetro 1 o 2.'; end if;
  if jsonb_typeof(p_filas) <> 'array' or jsonb_array_length(p_filas) = 0 then raise exception 'No hay lecturas para guardar.'; end if;
  if jsonb_array_length(p_filas) > 1000 then raise exception 'Son demasiadas lecturas. Cárgalas por partes (hasta 1000).'; end if;
  for f in select * from jsonb_array_elements(p_filas) loop
    d := (f->>'fecha')::date; v := (f->>'m3')::numeric;
    if d is null or d > hoy then raise exception 'La fecha % no es válida: tiene que ser hoy o antes.', coalesce(f->>'fecha', '(vacía)'); end if;
    if v is null or v < 0 then raise exception 'La lectura del % no es un número válido.', to_char(d, 'DD-MM-YYYY'); end if;
    select o.numero into otn from public.ordenes o
     where o.actividad = 'Flujómetro' and coalesce(o.medidor, 1) = p_medidor and o.fecha_limite = d
       and o.metros_cubicos is not null and o.enviado is not null limit 1;
    if found then raise exception 'El % ya tiene la lectura de la OT-%. Esa no se reemplaza a mano.', to_char(d, 'DD-MM-YYYY'), lpad(otn::text, 4, '0'); end if;
    insert into public.flujo_manual(fecha, medidor, m3, cargada_por) values (d, p_medidor, v, u.id)
      on conflict (fecha, medidor) do update set m3 = excluded.m3, cargada_por = excluded.cargada_por, cargada = now();
    n := n + 1;
  end loop;
  return n;
end $$;

create or replace function public.ot_flujo_manual_eliminar(p_token text, p_medidor smallint, p_fecha date) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform public.ot_admin(p_token);
  delete from public.flujo_manual where medidor = p_medidor and fecha = p_fecha;
  if not found then raise exception 'Esa lectura ya no existe.'; end if;
end $$;

-- ---------- horas extras ----------
-- Los períodos van del día 11 de un mes al día 10 del siguiente.

-- Día 11 en que parte el período que contiene la fecha dada.
create or replace function public.ot_periodo_inicio(p_dia date) returns date
language sql immutable as $$
  select case when extract(day from p_dia) >= 11 then date_trunc('month', p_dia)::date + 10
              else (date_trunc('month', p_dia) - interval '1 month')::date + 10 end;
$$;

-- Da las horas de turno de cada día a quien está de turno de emergencia a las 18:30 de ese día (hora de Chile):
-- 2 horas de lunes a viernes y 6 horas los sábados, domingos y feriados. El viernes cuenta para quien entra a turno.
create or replace function public.ot_generar_horas_turno() returns int
language plpgsql security definer set search_path = public, extensions as $$
declare ahora timestamp := now() at time zone 'America/Santiago'; desde date; d date; momento timestamp;
  libre boolean; tec uuid; c int; n int := 0;
begin
  select valor::date into desde from public.ajustes where clave = 'horas_desde';
  if desde is null then return 0; end if;
  for d in select g::date from generate_series(greatest(desde, ahora::date - 40)::timestamp, ahora::date::timestamp, interval '1 day') g loop
    momento := d + time '18:30';
    continue when momento > ahora;
    continue when exists (select 1 from public.horas_turno_dias where fecha = d);
    tec := public.ot_turno_de(public.ot_turno_inicio(momento));
    continue when tec is null;
    insert into public.horas_turno_dias(fecha) values (d) on conflict (fecha) do nothing;
    get diagnostics c = row_count;
    continue when c = 0;
    libre := extract(isodow from d) >= 6 or exists (select 1 from public.feriados where fecha = d);
    insert into public.horas_extras(trabajador_id, fecha, horas, tipo, descripcion)
      values (tec, d, case when libre then 6 else 2 end, 'turno',
              case when libre then 'Turno de emergencia (fin de semana o feriado)' else 'Turno de emergencia (día de semana)' end);
    n := n + 1;
  end loop;
  return n;
end $$;

-- Horas extras entre dos fechas: el administrador ve las de todos; cada técnico, solo las suyas.
create or replace function public.ot_horas_listar(p_token text, p_desde date, p_hasta date) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare u public.usuarios; r jsonb;
begin
  u := public.ot_quien(p_token);
  perform public.ot_generar_horas_turno();
  select coalesce(jsonb_agg(jsonb_build_object('id', h.id, 'fecha', h.fecha, 'trabajador_id', h.trabajador_id, 'trabajador', t.nombre,
      'horas', h.horas, 'tipo', h.tipo, 'descripcion', h.descripcion, 'creado', h.creado)
      order by h.fecha, t.nombre, h.creado), '[]'::jsonb) into r
    from public.horas_extras h join public.usuarios t on t.id = h.trabajador_id
   where h.fecha between p_desde and p_hasta and (u.rol = 'admin' or h.trabajador_id = u.id);
  return r;
end $$;

-- El técnico agrega horas de trabajos fuera del horario hábil, con su descripción, dentro del período en curso.
-- El administrador puede agregarlas para cualquier técnico y fecha (por ejemplo, para corregir un período).
create or replace function public.ot_horas_agregar(p_token text, p_fecha date, p_horas numeric, p_descripcion text, p_trabajador uuid default null) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare u public.usuarios; hoy date := (now() at time zone 'America/Santiago')::date; quien uuid; d text := trim(coalesce(p_descripcion,''));
begin
  u := public.ot_quien(p_token);
  if u.rol = 'admin' then
    if not exists (select 1 from public.usuarios where id = p_trabajador and rol = 'trabajador') then raise exception 'Elige al técnico.'; end if;
    quien := p_trabajador;
  elsif u.rol = 'trabajador' then
    quien := u.id;
    if p_fecha < public.ot_periodo_inicio(hoy) then
      raise exception 'Ese día pertenece a un período de horas extras que ya cerró. Pide al administrador que lo agregue.';
    end if;
  else
    raise exception 'Solo los técnicos y el administrador pueden agregar horas extras.';
  end if;
  if p_fecha is null then raise exception 'Elige la fecha del trabajo.'; end if;
  if p_fecha > hoy then raise exception 'La fecha no puede ser futura.'; end if;
  if p_horas is null or p_horas <= 0 or p_horas > 24 then raise exception 'Escribe las horas trabajadas: un número mayor que 0 y hasta 24.'; end if;
  if length(d) = 0 then raise exception 'Describe el trabajo que hiciste.'; end if;
  insert into public.horas_extras(trabajador_id, fecha, horas, tipo, descripcion) values (quien, p_fecha, p_horas, 'manual', left(d, 1000));
end $$;

-- El administrador quita cualquier registro; el técnico, solo los que agregó a mano en el período en curso.
create or replace function public.ot_horas_quitar(p_token text, p_id uuid) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare u public.usuarios; hoy date := (now() at time zone 'America/Santiago')::date;
begin
  u := public.ot_quien(p_token);
  if u.rol = 'admin' then
    delete from public.horas_extras where id = p_id;
  else
    delete from public.horas_extras where id = p_id and trabajador_id = u.id and tipo = 'manual' and fecha >= public.ot_periodo_inicio(hoy);
  end if;
  if not found then raise exception 'No se puede quitar ese registro.'; end if;
end $$;

-- ---------- plan preventivo ----------

-- Convierte en órdenes de trabajo las filas del plan cuya fecha ya llegó (hora de Chile).
-- Se ejecuta sola cada vez que alguien abre o actualiza la página.
create or replace function public.ot_generar_plan() returns int
language plpgsql security definer set search_path = public, extensions as $$
declare p record; n int := 0; hoy date := (now() at time zone 'America/Santiago')::date; cant text;
begin
  for p in select pl.* from public.plan_preventivo pl join public.usuarios u on u.id = pl.trabajador_id
            where pl.generada is null and pl.fecha <= hoy and u.activo
            order by pl.fecha, pl.actividad
            for update of pl skip locked loop
    cant := case when p.cantidad = trunc(p.cantidad) then trunc(p.cantidad)::bigint::text else p.cantidad::text end;
    insert into public.ordenes(trabajador_id, actividad, titulo, detalle, prioridad, fecha_limite, cantidad, unidad, origen)
      values (p.trabajador_id, p.actividad, p.titulo,
        'Mantenimiento preventivo programado, semana ' || to_char(p.fecha, 'IW') ||
        '. Cantidad programada para este día: ' || cant || ' ' || p.unidad || '.',
        'Normal', p.fecha, p.cantidad, p.unidad, 'plan');
    update public.plan_preventivo set generada = now() where id = p.id;
    n := n + 1;
  end loop;
  return n;
end $$;

create or replace function public.ot_plan_cargar(p_token text, p_filas jsonb) returns int
language plpgsql security definer set search_path = public, extensions as $$
declare f jsonb; n int := 0;
begin
  perform public.ot_admin(p_token);
  if jsonb_typeof(p_filas) <> 'array' or jsonb_array_length(p_filas) = 0 then raise exception 'El calendario no trae actividades.'; end if;
  if jsonb_array_length(p_filas) > 1000 then raise exception 'El calendario trae demasiadas filas. Cárgalo por partes.'; end if;
  for f in select * from jsonb_array_elements(p_filas) loop
    if not exists (select 1 from public.usuarios where id = (f->>'trabajador_id')::uuid and rol = 'trabajador') then
      raise exception 'El calendario nombra a un técnico que no existe en Equipo.';
    end if;
    if coalesce((f->>'cantidad')::numeric, 0) <= 0 or length(trim(coalesce(f->>'actividad',''))) = 0 then
      raise exception 'Hay una fila del calendario sin actividad o sin cantidad.';
    end if;
    insert into public.plan_preventivo(fecha, trabajador_id, actividad, titulo, cantidad, unidad)
      values ((f->>'fecha')::date, (f->>'trabajador_id')::uuid, trim(f->>'actividad'),
              coalesce(nullif(trim(f->>'titulo'),''), trim(f->>'actividad')), (f->>'cantidad')::numeric,
              coalesce(nullif(trim(f->>'unidad'),''), 'UN'))
      on conflict (fecha, trabajador_id, actividad) do update
        set cantidad = excluded.cantidad, titulo = excluded.titulo, unidad = excluded.unidad
        where public.plan_preventivo.generada is null;
    n := n + 1;
  end loop;
  perform public.ot_generar_plan();
  return n;
end $$;

create or replace function public.ot_plan_eliminar(p_token text, p_id uuid) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform public.ot_admin(p_token);
  delete from public.plan_preventivo where id = p_id and generada is null;
  if not found then raise exception 'Esa actividad ya se convirtió en orden de trabajo o no existe.'; end if;
end $$;

-- ---------- órdenes ----------

-- 'turnos' trae 6 semanas (resumen) y 'turnos_calendario' 26 semanas con el técnico y si el turno se fijó a mano.
create or replace function public.ot_listar(p_token text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare u public.usuarios; ords jsonb; trabs jsonb := '[]'::jsonb; plan jsonb := '[]'::jsonb; fers jsonb := '[]'::jsonb;
  turnos jsonb := '[]'::jsonb; cal jsonb := '[]'::jsonb; fman jsonb := '[]'::jsonb; actual uuid := public.ot_turno_actual();
  inicio date := public.ot_turno_inicio((now() at time zone 'America/Santiago')::timestamp);
begin
  u := public.ot_quien(p_token);
  perform public.ot_generar_plan();
  perform public.ot_generar_rondas();
  perform public.ot_generar_flujometros();
  perform public.ot_generar_horas_turno();
  perform public.ot_limpiar_fotos();
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', o.id, 'numero', o.numero, 'tipo', o.tipo, 'creada_por', c.nombre,
      'trabajador_id', o.trabajador_id, 'trabajador', t.nombre,
      'telefono', case when u.rol in ('admin','control') and o.tipo = 'incidencia' then t.telefono end,
      'actividad', o.actividad, 'cantidad', o.cantidad, 'unidad', o.unidad, 'origen', o.origen, 'titulo', o.titulo, 'detalle', o.detalle, 'ubicacion', o.ubicacion, 'prioridad', o.prioridad,
      'fecha_limite', o.fecha_limite, 'estado', o.estado, 'creada', o.creada, 'aceptada', o.aceptada, 'orden_cola', o.orden_cola, 'medidor', o.medidor,
      'codigo_actividad', o.codigo_actividad, 'metros_cubicos', o.metros_cubicos, 'descripcion_realizada', o.descripcion_realizada,
      'tiene_foto', o.foto is not null, 'tiene_foto2', o.foto2 is not null, 'enviado', o.enviado, 'fotos_cambio', o.fotos_cambio, 'fotos_borradas', o.fotos_borradas,
      'fotos', to_jsonb(array_remove(array[case when o.foto is not null then 1 end, case when o.foto2 is not null then 2 end,
        case when o.foto3 is not null then 3 end, case when o.foto4 is not null then 4 end, case when o.foto5 is not null then 5 end], null)),
      'nota_devolucion', o.nota_devolucion, 'nota_cierre', o.nota_cierre, 'cerrada', o.cerrada, 'nota_reasignacion', o.nota_reasignacion)
    order by o.creada desc), '[]'::jsonb)
    into ords
    from public.ordenes o join public.usuarios t on t.id = o.trabajador_id
    left join public.usuarios c on c.id = o.creada_por
   where u.rol = 'admin' or (u.rol = 'control' and o.tipo = 'incidencia') or (u.rol = 'lector' and o.actividad = 'Flujómetro') or o.trabajador_id = u.id;
  if u.rol = 'admin' then
    select coalesce(jsonb_agg(jsonb_build_object('id', id, 'usuario', usuario, 'nombre', nombre, 'activo', activo,
      'rol', rol, 'de_turno', id = actual, 'en_turnos', turno_orden is not null, 'telefono', telefono, 'sin_horario', sin_horario, 'sin_clave', clave is null, 'debe_cambiar', debe_cambiar)
      order by rol desc, nombre), '[]'::jsonb) into trabs from public.usuarios where rol in ('trabajador','control');
    select coalesce(jsonb_agg(jsonb_build_object('id', pl.id, 'fecha', pl.fecha, 'tecnico', t.nombre,
      'actividad', pl.actividad, 'cantidad', pl.cantidad, 'unidad', pl.unidad)
      order by pl.fecha, t.nombre, pl.actividad), '[]'::jsonb) into plan
      from public.plan_preventivo pl join public.usuarios t on t.id = pl.trabajador_id where pl.generada is null;
    select coalesce(jsonb_agg(jsonb_build_object('desde', inicio + 7 * i, 'hasta', inicio + 7 * i + 7,
      'tecnico', (select nombre from public.usuarios where id = public.ot_turno_de(inicio + 7 * i))) order by i), '[]'::jsonb)
      into turnos from generate_series(0, 5) as i;
    select coalesce(jsonb_agg(jsonb_build_object('inicio', inicio + 7 * i, 'hasta', inicio + 7 * i + 7,
      'tecnico_id', public.ot_turno_de(inicio + 7 * i),
      'tecnico', (select nombre from public.usuarios where id = public.ot_turno_de(inicio + 7 * i)),
      'manual', exists (select 1 from public.turnos_manual tm join public.usuarios uu on uu.id = tm.trabajador_id
                         where tm.viernes = inicio + 7 * i and uu.activo and uu.rol = 'trabajador')) order by i), '[]'::jsonb)
      into cal from generate_series(0, 25) as i;
    select coalesce(jsonb_agg(jsonb_build_object('fecha', fecha, 'nombre', nombre) order by fecha), '[]'::jsonb) into fers
      from public.feriados where fecha >= (now() at time zone 'America/Santiago')::date;
    select coalesce(jsonb_agg(jsonb_build_object('fecha', fm.fecha, 'medidor', fm.medidor, 'm3', fm.m3, 'cargada', fm.cargada, 'cargada_por', cu.nombre)
      order by fm.medidor, fm.fecha), '[]'::jsonb) into fman
      from public.flujo_manual fm left join public.usuarios cu on cu.id = fm.cargada_por;
  elsif u.rol = 'lector' then
    -- Usuario de solo consulta de flujómetros: ve las lecturas cargadas a mano, sin poder editarlas.
    select coalesce(jsonb_agg(jsonb_build_object('fecha', fm.fecha, 'medidor', fm.medidor, 'm3', fm.m3, 'cargada', fm.cargada, 'cargada_por', cu.nombre)
      order by fm.medidor, fm.fecha), '[]'::jsonb) into fman
      from public.flujo_manual fm left join public.usuarios cu on cu.id = fm.cargada_por;
  elsif u.rol = 'control' then
    select coalesce(jsonb_agg(jsonb_build_object('id', id, 'nombre', nombre, 'activo', true, 'rol', rol, 'de_turno', id = actual, 'telefono', telefono)
      order by nombre), '[]'::jsonb) into trabs from public.usuarios
     where rol = 'trabajador' and activo and (turno_orden is not null or id = actual);
  end if;
  return jsonb_build_object('ordenes', ords, 'trabajadores', trabs, 'plan', plan, 'feriados', fers, 'turnos', turnos,
    'turnos_calendario', cal, 'flujo_manual', fman,
    -- Usuarios de control de cloro y flujómetros: van aparte de los técnicos porque no reciben OT ni turnos.
    'lectores', case when u.rol = 'admin' then (select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'usuario', l.usuario, 'nombre', l.nombre,
        'activo', l.activo, 'rol', l.rol, 'telefono', l.telefono, 'sin_clave', l.clave is null, 'debe_cambiar', l.debe_cambiar) order by l.nombre), '[]'::jsonb)
        from public.usuarios l where l.rol = 'lector') else '[]'::jsonb end,
    'fuera_horario', public.ot_fuera_horario() or (u.rol = 'control' and u.sin_horario), 'sin_horario', u.sin_horario);
end $$;

drop function if exists public.ot_foto(text, uuid);
create or replace function public.ot_foto(p_token text, p_ot uuid, p_n int default 1) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare u public.usuarios; f text;
begin
  u := public.ot_quien(p_token);
  select case p_n when 2 then foto2 when 3 then foto3 when 4 then foto4 when 5 then foto5 else foto end into f from public.ordenes
   where id = p_ot and (u.rol = 'admin' or trabajador_id = u.id or (u.rol = 'control' and tipo = 'incidencia') or (u.rol = 'lector' and actividad = 'Flujómetro'));
  return f;
end $$;

drop function if exists public.ot_crear(text, uuid, text, text, text, text, date);
drop function if exists public.ot_crear(text, uuid, text, text, text, text, text, date);
create or replace function public.ot_crear(p_token text, p_trabajador uuid, p_actividad text, p_titulo text, p_detalle text,
  p_ubicacion text, p_prioridad text, p_fecha date, p_medidor smallint default null) returns int
language plpgsql security definer set search_path = public, extensions as $$
declare n int;
begin
  perform public.ot_admin(p_token);
  if not exists (select 1 from public.usuarios where id = p_trabajador and rol = 'trabajador' and activo) then
    raise exception 'Elige un trabajador activo.';
  end if;
  if length(trim(coalesce(p_actividad,''))) = 0 then raise exception 'Elige el código de actividad.'; end if;
  if length(trim(coalesce(p_titulo,''))) = 0 or length(trim(coalesce(p_detalle,''))) = 0 then
    raise exception 'Completa el título y el detalle del trabajo.';
  end if;
  if trim(p_actividad) = 'Flujómetro' and coalesce(p_medidor, 1) not in (1, 2) then raise exception 'Elige el flujómetro 1 o 2.'; end if;
  insert into public.ordenes(trabajador_id, actividad, titulo, detalle, ubicacion, prioridad, fecha_limite, medidor)
    values (p_trabajador, trim(p_actividad), trim(p_titulo), trim(p_detalle), trim(coalesce(p_ubicacion,'')),
            case when p_prioridad in ('Normal','Alta','Urgente') then p_prioridad else 'Normal' end, p_fecha,
            case when trim(p_actividad) = 'Flujómetro' then coalesce(p_medidor, 1) end)
    returning numero into n;
  return n;
end $$;

-- ---------- cola de trabajo: las OT se hacen de a una ----------
-- Cada técnico tiene una cola con sus OT asignadas. Solo puede aceptar la primera de la cola y solo si no tiene
-- otra OT en ejecución o devuelta para corregir. El administrador cambia el orden. Las incidencias quedan fuera de la cola.
alter table public.ordenes add column if not exists orden_cola int; -- posición en la cola del técnico (la menor va primero)

-- Las OT nuevas entran al final de la cola; la ronda de luminarias y el flujómetro, que son diarios y con hora fija, entran al principio.
create or replace function public.ot_cola_nueva() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
begin
  if new.tipo = 'ot' and new.orden_cola is null then
    if new.origen in ('ronda','flujometro') then
      select coalesce(min(orden_cola), 1) - 1 into new.orden_cola from public.ordenes
       where trabajador_id = new.trabajador_id and tipo = 'ot' and estado = 'asignada';
    else
      select coalesce(max(orden_cola), 0) + 1 into new.orden_cola from public.ordenes
       where trabajador_id = new.trabajador_id and tipo = 'ot' and estado = 'asignada';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists ot_cola_nueva on public.ordenes;
create trigger ot_cola_nueva before insert on public.ordenes for each row execute function public.ot_cola_nueva();

-- Las OT que ya estaban asignadas sin posición se ordenan por fecha límite y luego por creación.
update public.ordenes o set orden_cola = x.n
  from (select id, row_number() over (partition by trabajador_id order by fecha_limite nulls last, creada) n
          from public.ordenes where tipo = 'ot' and estado = 'asignada' and orden_cola is null) x
 where o.id = x.id;

-- El técnico acepta la orden: queda en ejecución y se guarda la hora, para medir cuánto tarda en partir y en terminar.
create or replace function public.ot_aceptar(p_token text, p_ot uuid) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare u public.usuarios; o public.ordenes; otra public.ordenes; primera public.ordenes;
begin
  u := public.ot_quien(p_token);
  perform 1 from public.usuarios where id = u.id for update; -- dos clics seguidos no aceptan dos OT
  select * into o from public.ordenes where id = p_ot and trabajador_id = u.id and estado = 'asignada';
  if not found then raise exception 'Esta orden no está asignada a ti o ya fue aceptada.'; end if;
  if o.tipo = 'ot' then
    select * into otra from public.ordenes
     where trabajador_id = u.id and tipo = 'ot' and estado in ('ejecucion','devuelta') and id <> o.id
     order by aceptada nulls last limit 1;
    if found then
      raise exception 'Primero termina la OT-% y envía su reporte. Las OT se hacen de a una.', lpad(otra.numero::text, 4, '0');
    end if;
    select * into primera from public.ordenes where trabajador_id = u.id and tipo = 'ot' and estado = 'asignada'
     order by orden_cola nulls last, numero limit 1;
    if primera.id <> o.id then
      raise exception 'Te toca primero la OT-%. El administrador define el orden de tus OT.', lpad(primera.numero::text, 4, '0');
    end if;
  end if;
  update public.ordenes set estado = 'ejecucion', aceptada = now() where id = o.id;
end $$;

-- El administrador mueve una OT en la cola de su técnico: 'subir', 'bajar' o 'primero'.
create or replace function public.ot_cola_mover(p_token text, p_ot uuid, p_a text) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare o public.ordenes; ids uuid[]; i int; j int;
begin
  perform public.ot_admin(p_token);
  select * into o from public.ordenes where id = p_ot and tipo = 'ot' and estado = 'asignada';
  if not found then raise exception 'Solo se puede ordenar una OT que el técnico aún no acepta.'; end if;
  perform 1 from public.usuarios where id = o.trabajador_id for update;
  select array_agg(id order by orden_cola nulls last, numero) into ids from public.ordenes
   where trabajador_id = o.trabajador_id and tipo = 'ot' and estado = 'asignada';
  i := array_position(ids, p_ot);
  j := case p_a when 'subir' then greatest(i - 1, 1) when 'bajar' then least(i + 1, array_length(ids, 1)) when 'primero' then 1 else i end;
  if j <> i then
    ids := array_remove(ids, p_ot);
    ids := ids[1:j-1] || p_ot || ids[j:];
  end if;
  update public.ordenes x set orden_cola = t.n from unnest(ids) with ordinality as t(id, n) where x.id = t.id;
end $$;

-- Arma la lista final de fotos (hasta 5) a partir de lo que manda la página: cada elemento es una foto nueva
-- ("data:image/jpeg;base64,…") o {"n": k} para conservar la foto k que ya estaba guardada. Así el técnico puede
-- reemplazar, quitar o agregar fotos sin volver a subir las que no cambia. Las fotos quedan juntas desde la 1.
create or replace function public.ot_armar_fotos(o public.ordenes, p_fotos jsonb) returns text[]
language plpgsql stable set search_path = public, extensions as $$
declare r text[] := '{}'; e jsonb; viejas text[] := array[o.foto, o.foto2, o.foto3, o.foto4, o.foto5]; f text; k int;
begin
  if p_fotos is null or jsonb_typeof(p_fotos) <> 'array' then raise exception 'La lista de fotos no es válida.'; end if;
  if jsonb_array_length(p_fotos) > 5 then raise exception 'Puedes subir hasta 5 fotos.'; end if;
  for e in select value from jsonb_array_elements(p_fotos) loop
    if jsonb_typeof(e) = 'object' then
      k := case when (e->>'n') ~ '^[1-5]$' then (e->>'n')::int end;
      if k is null or viejas[k] is null then raise exception 'Una de las fotos guardadas ya no existe. Recarga la página.'; end if;
      f := viejas[k];
    elsif jsonb_typeof(e) = 'string' then
      f := e #>> '{}';
      if f !~ '^data:image/jpeg;base64,' or length(f) > 700000 then raise exception 'La foto no es válida o es demasiado grande.'; end if;
    else
      raise exception 'La lista de fotos no es válida.';
    end if;
    r := r || f;
  end loop;
  return r;
end $$;

drop function if exists public.ot_reportar(text, uuid, text, text, text);
drop function if exists public.ot_reportar(text, uuid, text, text, text, text);
create or replace function public.ot_reportar(p_token text, p_ot uuid, p_codigo text, p_descripcion text, p_foto text, p_foto2 text default null, p_m3 numeric default null) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare u public.usuarios; o public.ordenes;
begin
  u := public.ot_quien(p_token);
  select * into o from public.ordenes where id = p_ot and trabajador_id = u.id;
  if not found then raise exception 'Esta orden no está asignada a ti.'; end if;
  if o.estado = 'asignada' then raise exception 'Primero acepta la orden para ponerla en ejecución.'; end if;
  if o.estado not in ('ejecucion','devuelta') then raise exception 'Esta orden ya fue enviada o cerrada.'; end if;
  if (p_foto is not null and (p_foto !~ '^data:image/jpeg;base64,' or length(p_foto) > 700000))
     or (p_foto2 is not null and (p_foto2 !~ '^data:image/jpeg;base64,' or length(p_foto2) > 700000)) then
    raise exception 'La foto no es válida o es demasiado grande.';
  end if;
  if o.tipo = 'incidencia' then
    -- Una incidencia no lleva código de actividad ni exige foto: el reporte del técnico la cierra.
    if length(trim(coalesce(p_descripcion,''))) = 0 then raise exception 'Describe cómo se resolvió la incidencia.'; end if;
    update public.ordenes set descripcion_realizada = trim(p_descripcion), foto = coalesce(p_foto, foto), foto2 = coalesce(p_foto2, foto2),
      enviado = now(), estado = 'cerrada', cerrada = now(), nota_cierre = null where id = p_ot;
    return;
  end if;
  if o.actividad = 'Flujómetro' then
    -- El flujómetro solo lleva una foto del medidor y los metros cúbicos.
    if p_m3 is null or p_m3 < 0 then raise exception 'Escribe los metros cúbicos que marca el flujómetro.'; end if;
    if p_foto is null and o.foto is null then raise exception 'Agrega la foto del flujómetro antes de enviar.'; end if;
    update public.ordenes set codigo_actividad = 'Flujómetro', metros_cubicos = p_m3,
      descripcion_realizada = 'Lectura de flujómetro: ' || replace(trim(trailing '.' from trim(trailing '0' from to_char(p_m3, 'FM999999999990.000'))), '.', ',') || ' m³',
      foto = coalesce(p_foto, foto), enviado = now(), estado = 'revision' where id = p_ot;
    return;
  end if;
  if length(trim(coalesce(p_codigo,''))) = 0 or length(trim(coalesce(p_descripcion,''))) = 0 then
    raise exception 'Completa el código de actividad y la descripción.';
  end if;
  if p_foto is null and o.foto is null then raise exception 'Agrega una foto del trabajo antes de enviar.'; end if;
  update public.ordenes set codigo_actividad = trim(p_codigo), descripcion_realizada = trim(p_descripcion),
    foto = coalesce(p_foto, foto), foto2 = coalesce(p_foto2, foto2), enviado = now(), estado = 'revision' where id = p_ot;
end $$;

-- Reporte con hasta 5 fotos. p_fotos es la lista final: fotos nuevas ("data:image/jpeg;base64,…") o {"n": k}
-- para conservar la foto k ya guardada. Así el técnico reemplaza o quita fotos sin volver a subir las demás.
create or replace function public.ot_reportar_fotos(p_token text, p_ot uuid, p_codigo text, p_descripcion text, p_fotos jsonb, p_m3 numeric default null) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare u public.usuarios; o public.ordenes; fs text[];
begin
  u := public.ot_quien(p_token);
  select * into o from public.ordenes where id = p_ot and trabajador_id = u.id for update;
  if not found then raise exception 'Esta orden no está asignada a ti.'; end if;
  if o.estado = 'asignada' then raise exception 'Primero acepta la orden para ponerla en ejecución.'; end if;
  if o.estado not in ('ejecucion','devuelta') then raise exception 'Esta orden ya fue enviada o cerrada.'; end if;
  fs := public.ot_armar_fotos(o, coalesce(p_fotos, '[]'::jsonb));
  if o.tipo = 'incidencia' then
    -- Una incidencia no lleva código de actividad ni exige foto: el reporte del técnico la cierra.
    if length(trim(coalesce(p_descripcion,''))) = 0 then raise exception 'Describe cómo se resolvió la incidencia.'; end if;
    update public.ordenes set descripcion_realizada = trim(p_descripcion), foto = fs[1], foto2 = fs[2], foto3 = fs[3], foto4 = fs[4], foto5 = fs[5],
      enviado = now(), estado = 'cerrada', cerrada = now(), nota_cierre = null where id = p_ot;
    return;
  end if;
  if cardinality(fs) = 0 then raise exception 'Agrega al menos una foto del trabajo antes de enviar.'; end if;
  if o.actividad = 'Flujómetro' then
    if p_m3 is null or p_m3 < 0 then raise exception 'Escribe los metros cúbicos que marca el flujómetro.'; end if;
    update public.ordenes set codigo_actividad = 'Flujómetro', metros_cubicos = p_m3,
      descripcion_realizada = 'Lectura de flujómetro: ' || replace(trim(trailing '.' from trim(trailing '0' from to_char(p_m3, 'FM999999999990.000'))), '.', ',') || ' m³',
      foto = fs[1], foto2 = null, foto3 = null, foto4 = null, foto5 = null, enviado = now(), estado = 'revision' where id = p_ot;
    return;
  end if;
  if length(trim(coalesce(p_codigo,''))) = 0 or length(trim(coalesce(p_descripcion,''))) = 0 then
    raise exception 'Completa el código de actividad y la descripción.';
  end if;
  update public.ordenes set codigo_actividad = trim(p_codigo), descripcion_realizada = trim(p_descripcion),
    foto = fs[1], foto2 = fs[2], foto3 = fs[3], foto4 = fs[4], foto5 = fs[5], enviado = now(), estado = 'revision' where id = p_ot;
end $$;

-- El técnico corrige las fotos (reemplaza, quita o agrega) de una OT o autohallazgo ya enviado, mientras el administrador no lo cierre.
create or replace function public.ot_fotos_guardar(p_token text, p_ot uuid, p_fotos jsonb) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare u public.usuarios; o public.ordenes; fs text[];
begin
  u := public.ot_quien(p_token);
  select * into o from public.ordenes where id = p_ot and trabajador_id = u.id for update;
  if not found then raise exception 'Esta orden no está asignada a ti.'; end if;
  if o.tipo not in ('ot','hallazgo') or o.estado <> 'revision' then
    raise exception 'Solo puedes corregir las fotos de un reporte enviado que aún no se cierra.';
  end if;
  fs := public.ot_armar_fotos(o, p_fotos);
  if cardinality(fs) = 0 then raise exception 'Debe quedar al menos una foto.'; end if;
  if o.actividad = 'Flujómetro' and cardinality(fs) > 1 then raise exception 'El flujómetro lleva una sola foto.'; end if;
  update public.ordenes set foto = fs[1], foto2 = fs[2], foto3 = fs[3], foto4 = fs[4], foto5 = fs[5], fotos_cambio = now() where id = p_ot;
end $$;

create or replace function public.ot_cerrar(p_token text, p_ot uuid, p_nota text) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform public.ot_admin(p_token);
  update public.ordenes set estado = 'cerrada', cerrada = now(), nota_cierre = trim(coalesce(p_nota,''))
    where id = p_ot and estado = 'revision';
  if not found then raise exception 'Solo se puede cerrar una orden con reporte enviado.'; end if;
end $$;

create or replace function public.ot_devolver(p_token text, p_ot uuid, p_nota text) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform public.ot_admin(p_token);
  if length(trim(coalesce(p_nota,''))) = 0 then raise exception 'Escribe en la nota qué debe corregir el trabajador.'; end if;
  if exists (select 1 from public.ordenes where id = p_ot and tipo = 'hallazgo') then
    raise exception 'Los autohallazgos no se devuelven: márcalo como revisado con una nota, o elimínalo.';
  end if;
  update public.ordenes set estado = 'devuelta', nota_devolucion = trim(p_nota)
    where id = p_ot and estado = 'revision';
  if not found then raise exception 'Solo se puede devolver una orden con reporte enviado.'; end if;
end $$;

create or replace function public.ot_reabrir(p_token text, p_ot uuid) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform public.ot_admin(p_token);
  update public.ordenes set
      estado = case when tipo = 'incidencia' then 'devuelta' else 'revision' end,
      nota_devolucion = case when tipo = 'incidencia' then 'Reabierta por el administrador.' else nota_devolucion end,
      cerrada = null, nota_cierre = null
    where id = p_ot and estado = 'cerrada';
  if not found then raise exception 'La orden no está cerrada.'; end if;
end $$;

create or replace function public.ot_eliminar(p_token text, p_ot uuid) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform public.ot_admin(p_token);
  delete from public.ordenes where id = p_ot;
end $$;

-- El administrador pasa una orden a otro técnico.
-- OT: solo mientras nadie la acepta; entra al final de la cola del nuevo técnico.
-- Incidencia: mientras no esté cerrada (abierta, en ejecución o reabierta); vuelve a quedar abierta para que el nuevo técnico la acepte.
create or replace function public.ot_reasignar(p_token text, p_ot uuid, p_trabajador uuid) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare o public.ordenes; antes text; despues text;
begin
  perform public.ot_admin(p_token);
  select nombre into despues from public.usuarios where id = p_trabajador and rol = 'trabajador' and activo for update;
  if not found then raise exception 'Elige un técnico activo.'; end if;
  select * into o from public.ordenes where id = p_ot for update;
  if not found or o.tipo not in ('ot','incidencia') then raise exception 'Solo se pueden mover órdenes de trabajo e incidencias.'; end if;
  if o.trabajador_id = p_trabajador then raise exception 'Ya está asignada a ese técnico.'; end if;
  select nombre into antes from public.usuarios where id = o.trabajador_id;
  if o.tipo = 'incidencia' then
    if o.estado not in ('asignada','ejecucion','devuelta') then raise exception 'Solo se puede reasignar una incidencia que no esté cerrada.'; end if;
    update public.ordenes set trabajador_id = p_trabajador, estado = 'asignada', aceptada = null, orden_cola = null,
      nota_reasignacion = concat_ws(E'\n', nota_reasignacion, 'Reasignada de ' || antes || ' a ' || despues || ' el '
        || to_char(now() at time zone 'America/Santiago', 'DD-MM-YYYY HH24:MI') || '.')
     where id = p_ot;
    return;
  end if;
  if o.estado <> 'asignada' then raise exception 'Solo se puede mover una OT que el técnico aún no acepta.'; end if;
  update public.ordenes set trabajador_id = p_trabajador,
    orden_cola = (select coalesce(max(orden_cola), 0) + 1 from public.ordenes
                   where trabajador_id = p_trabajador and tipo = 'ot' and estado = 'asignada'),
    nota_reasignacion = concat_ws(E'\n', nota_reasignacion, 'Movida de ' || antes || ' a ' || despues || ' el '
        || to_char(now() at time zone 'America/Santiago', 'DD-MM-YYYY HH24:MI') || '.')
   where id = p_ot;
end $$;

-- ---------- autohallazgos ----------
-- El técnico informa algo que encontró en terreno. No es OT ni incidencia: lleva su propia numeración (AH-0001)
-- y queda "por revisar" hasta que el administrador lo marca como revisado.
create sequence if not exists public.ordenes_hallazgo_seq;
create or replace function public.ot_hallazgo_crear(p_token text, p_titulo text, p_detalle text, p_ubicacion text,
  p_actividad text, p_realizado text, p_foto text, p_foto2 text default null) returns int
language plpgsql security definer set search_path = public, extensions as $$
declare u public.usuarios; n int;
begin
  u := public.ot_quien(p_token);
  if u.rol <> 'trabajador' then raise exception 'Solo los técnicos informan autohallazgos.'; end if;
  if length(trim(coalesce(p_titulo,''))) = 0 then raise exception 'Escribe qué encontraste.'; end if;
  if length(trim(coalesce(p_ubicacion,''))) = 0 then raise exception 'Escribe dónde lo encontraste.'; end if;
  if length(trim(coalesce(p_detalle,''))) = 0 then raise exception 'Describe el hallazgo.'; end if;
  if p_foto is null then raise exception 'Agrega una foto del hallazgo.'; end if;
  if (p_foto !~ '^data:image/jpeg;base64,' or length(p_foto) > 700000)
     or (p_foto2 is not null and (p_foto2 !~ '^data:image/jpeg;base64,' or length(p_foto2) > 700000)) then
    raise exception 'La foto no es válida o es demasiado grande.';
  end if;
  n := nextval('public.ordenes_hallazgo_seq');
  insert into public.ordenes(numero, tipo, origen, trabajador_id, creada_por, titulo, detalle, ubicacion, actividad, codigo_actividad,
                             descripcion_realizada, foto, foto2, estado, enviado)
  values (n, 'hallazgo', 'hallazgo', u.id, u.id, left(trim(p_titulo), 120), left(trim(p_detalle), 4000), left(trim(p_ubicacion), 120),
          nullif(trim(coalesce(p_actividad,'')), ''), nullif(trim(coalesce(p_actividad,'')), ''),
          nullif(left(trim(coalesce(p_realizado,'')), 4000), ''), p_foto, p_foto2, 'revision', now());
  return n;
end $$;

-- Autohallazgo con hasta 5 fotos (al menos 1).
create or replace function public.ot_hallazgo_enviar(p_token text, p_titulo text, p_detalle text, p_ubicacion text,
  p_actividad text, p_realizado text, p_fotos jsonb) returns int
language plpgsql security definer set search_path = public, extensions as $$
declare u public.usuarios; n int; fs text[]; vacia public.ordenes;
begin
  u := public.ot_quien(p_token);
  if u.rol <> 'trabajador' then raise exception 'Solo los técnicos informan autohallazgos.'; end if;
  if length(trim(coalesce(p_titulo,''))) = 0 then raise exception 'Escribe qué encontraste.'; end if;
  if length(trim(coalesce(p_ubicacion,''))) = 0 then raise exception 'Escribe dónde lo encontraste.'; end if;
  if length(trim(coalesce(p_detalle,''))) = 0 then raise exception 'Describe el hallazgo.'; end if;
  fs := public.ot_armar_fotos(vacia, coalesce(p_fotos, '[]'::jsonb));
  if cardinality(fs) = 0 then raise exception 'Agrega al menos una foto del hallazgo.'; end if;
  n := nextval('public.ordenes_hallazgo_seq');
  insert into public.ordenes(numero, tipo, origen, trabajador_id, creada_por, titulo, detalle, ubicacion, actividad, codigo_actividad,
                             descripcion_realizada, foto, foto2, foto3, foto4, foto5, estado, enviado)
  values (n, 'hallazgo', 'hallazgo', u.id, u.id, left(trim(p_titulo), 120), left(trim(p_detalle), 4000), left(trim(p_ubicacion), 120),
          nullif(trim(coalesce(p_actividad,'')), ''), nullif(trim(coalesce(p_actividad,'')), ''),
          nullif(left(trim(coalesce(p_realizado,'')), 4000), ''), fs[1], fs[2], fs[3], fs[4], fs[5], 'revision', now());
  return n;
end $$;

-- ---------- espacio y limpieza de fotos ----------
-- Cada vez que el administrador abre o descarga un informe con todas sus fotos, queda anotado el período que cubre.
-- Las fotos de un trabajo cerrado hace más de 'fotos_semanas' semanas se eliminan solas, pero solo si el trabajo
-- aparece en un informe descargado después de su última foto. El texto del trabajo no se borra nunca.
create table if not exists public.informes_descargados (
  id uuid primary key default gen_random_uuid(),
  desde date not null,
  hasta date not null,
  fotos int not null default 0,
  por uuid references public.usuarios(id) on delete set null,
  generado timestamptz not null default now()
);
alter table public.informes_descargados enable row level security;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on public.informes_descargados from anon, authenticated;
  end if;
end $$;
insert into public.ajustes(clave, valor) values ('fotos_semanas', '4') on conflict (clave) do nothing;
insert into public.ajustes(clave, valor) values ('limite_mb', '500') on conflict (clave) do nothing; -- plan gratuito de Supabase

create or replace function public.ot_dia(t timestamptz) returns date
language sql immutable as $$ select (t at time zone 'America/Santiago')::date $$;

-- ¿Las fotos actuales de este trabajo están en algún informe descargado? Usa el mismo criterio del informe:
-- día programado o de creación, o día en que se realizó (autohallazgos: día en que se informó).
-- Recibe solo los datos que usa, no la fila completa: pasar la fila obliga a leer todas sus fotos y vuelve lenta la consulta.
drop function if exists public.ot_fotos_respaldadas(public.ordenes);
create or replace function public.ot_fotos_respaldadas(p_tipo text, p_creada timestamptz, p_enviado timestamptz, p_cerrada timestamptz,
  p_fotos_cambio timestamptz, p_fecha_limite date) returns boolean
language sql stable set search_path = public, extensions as $$
  select exists (select 1 from public.informes_descargados r
    where r.generado >= greatest(p_creada, coalesce(p_enviado, p_creada), coalesce(p_fotos_cambio, p_creada))
      and case when p_tipo = 'hallazgo' then public.ot_dia(p_creada) between r.desde and r.hasta
          else coalesce(p_fecha_limite, public.ot_dia(p_creada)) between r.desde and r.hasta
            or coalesce(public.ot_dia(case when p_tipo = 'incidencia' then p_cerrada else p_enviado end) between r.desde and r.hasta, false) end)
$$;

create or replace function public.ot_limpiar_fotos() returns void
language plpgsql security definer set search_path = public, extensions as $$
declare sem int := coalesce((select valor::int from public.ajustes where clave = 'fotos_semanas'), 4);
begin
  update public.ordenes o set foto = null, foto2 = null, foto3 = null, foto4 = null, foto5 = null, fotos_borradas = now()
   where o.estado = 'cerrada' and o.fotos_borradas is null
     and (o.foto is not null or o.foto2 is not null or o.foto3 is not null or o.foto4 is not null or o.foto5 is not null)
     and o.cerrada < now() - make_interval(weeks => sem)
     and public.ot_fotos_respaldadas(o.tipo, o.creada, o.enviado, o.cerrada, o.fotos_cambio, o.fecha_limite);
end $$;

-- La página avisa que el administrador abrió o descargó un informe con todas sus fotos.
create or replace function public.ot_informe_registrar(p_token text, p_desde date, p_hasta date, p_fotos int) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare u public.usuarios;
begin
  u := public.ot_admin(p_token);
  if p_desde is null or p_hasta is null or p_hasta < p_desde or p_hasta - p_desde > 31 then raise exception 'Período de informe no válido.'; end if;
  insert into public.informes_descargados(desde, hasta, fotos, por) values (p_desde, p_hasta, greatest(coalesce(p_fotos, 0), 0), u.id);
end $$;

-- Cuánto ocupa la base de datos y cuántas fotos esperan un informe descargado para poder eliminarse.
create or replace function public.ot_espacio(p_token text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare sem int := coalesce((select valor::int from public.ajustes where clave = 'fotos_semanas'), 4);
  lim int := coalesce((select valor::int from public.ajustes where clave = 'limite_mb'), 500); r jsonb;
begin
  perform public.ot_admin(p_token);
  select jsonb_build_object(
    'usado', pg_database_size(current_database()),
    'limite', lim::bigint * 1024 * 1024,
    'semanas', sem,
    'fotos', coalesce(sum((foto is not null)::int + (foto2 is not null)::int + (foto3 is not null)::int + (foto4 is not null)::int + (foto5 is not null)::int), 0)
      + (select count(c.foto) from public.cloro_registros c),
    -- octet_length y no length: length abre cada foto para contar sus letras y la consulta superaba los 3 segundos permitidos.
    'bytes_fotos', coalesce(sum(coalesce(octet_length(foto),0) + coalesce(octet_length(foto2),0) + coalesce(octet_length(foto3),0) + coalesce(octet_length(foto4),0) + coalesce(octet_length(foto5),0)), 0)
      + (select coalesce(sum(octet_length(c.foto)), 0) from public.cloro_registros c),
    'borradas', count(*) filter (where fotos_borradas is not null),
    'sin_respaldo', count(*) filter (where estado = 'cerrada' and fotos_borradas is null and cerrada < now() - make_interval(weeks => sem)
        and (foto is not null or foto2 is not null or foto3 is not null or foto4 is not null or foto5 is not null) and not public.ot_fotos_respaldadas(o.tipo, o.creada, o.enviado, o.cerrada, o.fotos_cambio, o.fecha_limite)),
    'sin_respaldo_desde', min(public.ot_dia(cerrada)) filter (where estado = 'cerrada' and fotos_borradas is null and cerrada < now() - make_interval(weeks => sem)
        and (foto is not null or foto2 is not null or foto3 is not null or foto4 is not null or foto5 is not null) and not public.ot_fotos_respaldadas(o.tipo, o.creada, o.enviado, o.cerrada, o.fotos_cambio, o.fecha_limite)),
    'ultimo_informe', (select max(generado) from public.informes_descargados))
    into r from public.ordenes o;
  return r;
end $$;

-- ---------- permisos de las funciones ----------
do $$
declare f record; internas text[] := array['ot_armar_fotos','ot_dia','ot_fotos_respaldadas','ot_limpiar_fotos','ot_medidor_nombre','ot_cola_nueva','ot_sesion','ot_quien','ot_admin','ot_abrir_sesion','ot_validar','ot_generar_plan','ot_generar_rondas','ot_generar_flujometros','ot_generar_horas_turno','ot_periodo_inicio','ot_turno_inicio','ot_turno_de','ot_turno_actual'];
begin
  for f in select p.oid::regprocedure as firma, p.proname from pg_proc p
            join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname like 'ot\_%' loop
    execute format('revoke all on function %s from public', f.firma);
    if exists (select 1 from pg_roles where rolname = 'anon') then
      if f.proname = any(internas) then
        execute format('revoke all on function %s from anon, authenticated', f.firma);
      else
        execute format('grant execute on function %s to anon, authenticated', f.firma);
      end if;
    end if;
  end loop;
end $$;

-- ---------- generación a la hora exacta (opcional) ----------
-- Con pg_cron la ronda de luminarias, el flujómetro y el plan preventivo se generan aunque nadie tenga la página abierta.
-- Si el proyecto no permite pg_cron, no pasa nada: se generan al abrir la página.
do $$
begin
  create extension if not exists pg_cron;
  perform cron.schedule('ot-generar', '*/5 * * * *', 'select public.ot_generar_rondas(), public.ot_generar_flujometros(), public.ot_generar_horas_turno(), public.ot_generar_plan()');
exception when others then
  raise notice 'pg_cron no está disponible (%): las OT automáticas se generan al abrir la página.', sqlerrm;
end $$;

-- ---------- plan preventivo inicial: semanas 47 y 48 (16 al 27 de noviembre de 2026) ----------
-- La cantidad programada de cada actividad se repartió en partes enteras entre los días asignados.
insert into public.plan_preventivo(fecha, trabajador_id, actividad, titulo, cantidad)
select v.fecha::date, u.id, v.actividad, v.titulo, v.cantidad
  from (values
  ('2026-11-16', 'luis.jimenez', 'DMV 01 · Mantención Plantas de Tratamiento de Aguas Servidas', 'Mantención Plantas de Tratamiento de Aguas Servidas', 1),
  ('2026-11-17', 'luis.jimenez', 'DMV 01 · Mantención Plantas de Tratamiento de Aguas Servidas', 'Mantención Plantas de Tratamiento de Aguas Servidas', 1),
  ('2026-11-18', 'luis.jimenez', 'DMV 01 · Mantención Plantas de Tratamiento de Aguas Servidas', 'Mantención Plantas de Tratamiento de Aguas Servidas', 1),
  ('2026-11-19', 'luis.jimenez', 'DMV 01 · Mantención Plantas de Tratamiento de Aguas Servidas', 'Mantención Plantas de Tratamiento de Aguas Servidas', 1),
  ('2026-11-20', 'luis.jimenez', 'DMV 01 · Mantención Plantas de Tratamiento de Aguas Servidas', 'Mantención Plantas de Tratamiento de Aguas Servidas', 1),
  ('2026-11-16', 'ricardo.diaz', 'DMV 04 · Mantención de Subestaciones y Empalmes', 'Mantención de Subestaciones y Empalmes', 3),
  ('2026-11-17', 'ricardo.diaz', 'DMV 04 · Mantención de Subestaciones y Empalmes', 'Mantención de Subestaciones y Empalmes', 3),
  ('2026-11-18', 'ricardo.diaz', 'DMV 04 · Mantención de Subestaciones y Empalmes', 'Mantención de Subestaciones y Empalmes', 2),
  ('2026-11-19', 'ricardo.diaz', 'DMV 04 · Mantención de Subestaciones y Empalmes', 'Mantención de Subestaciones y Empalmes', 2),
  ('2026-11-20', 'ricardo.diaz', 'DMV 04 · Mantención de Subestaciones y Empalmes', 'Mantención de Subestaciones y Empalmes', 2),
  ('2026-11-17', 'manuel.pacheco', 'DMV 06 · Mantención de Iluminación Interior Edificios', 'Mantención de Iluminación Interior Edificios', 1),
  ('2026-11-18', 'manuel.pacheco', 'DMV 06 · Mantención de Iluminación Interior Edificios', 'Mantención de Iluminación Interior Edificios', 1),
  ('2026-11-19', 'ricardo.diaz', 'DMV 18 · Mantención de Estaciones y Servidores de Video', 'Mantención de Estaciones y Servidores de Video', 1),
  ('2026-11-16', 'luis.jimenez', 'DMV 17 · Mantención Cámaras de Seguridad', 'Mantención Cámaras de Seguridad', 1),
  ('2026-11-17', 'luis.jimenez', 'DMV 17 · Mantención Cámaras de Seguridad', 'Mantención Cámaras de Seguridad', 1),
  ('2026-11-18', 'luis.jimenez', 'DMV 17 · Mantención Cámaras de Seguridad', 'Mantención Cámaras de Seguridad', 1),
  ('2026-11-19', 'luis.jimenez', 'DMV 17 · Mantención Cámaras de Seguridad', 'Mantención Cámaras de Seguridad', 1),
  ('2026-11-16', 'ricardo.diaz', 'DMV 20 · Mantención de Iluminación Exterior de Calzadas', 'Mantención de Iluminación Exterior de Calzadas', 4),
  ('2026-11-17', 'ricardo.diaz', 'DMV 20 · Mantención de Iluminación Exterior de Calzadas', 'Mantención de Iluminación Exterior de Calzadas', 3),
  ('2026-11-18', 'ricardo.diaz', 'DMV 20 · Mantención de Iluminación Exterior de Calzadas', 'Mantención de Iluminación Exterior de Calzadas', 3),
  ('2026-11-19', 'ricardo.diaz', 'DMV 20 · Mantención de Iluminación Exterior de Calzadas', 'Mantención de Iluminación Exterior de Calzadas', 3),
  ('2026-11-20', 'ricardo.diaz', 'DMV 20 · Mantención de Iluminación Exterior de Calzadas', 'Mantención de Iluminación Exterior de Calzadas', 3),
  ('2026-11-16', 'manuel.pacheco', 'DMV 21 · Mantención de Citófonos de Emergencia (Postes SOS)', 'Mantención de Citófonos de Emergencia (Postes SOS)', 2),
  ('2026-11-17', 'manuel.pacheco', 'DMV 21 · Mantención de Citófonos de Emergencia (Postes SOS)', 'Mantención de Citófonos de Emergencia (Postes SOS)', 2),
  ('2026-11-18', 'manuel.pacheco', 'DMV 21 · Mantención de Citófonos de Emergencia (Postes SOS)', 'Mantención de Citófonos de Emergencia (Postes SOS)', 1),
  ('2026-11-19', 'manuel.pacheco', 'DMV 21 · Mantención de Citófonos de Emergencia (Postes SOS)', 'Mantención de Citófonos de Emergencia (Postes SOS)', 1),
  ('2026-11-20', 'manuel.pacheco', 'DMV 21 · Mantención de Citófonos de Emergencia (Postes SOS)', 'Mantención de Citófonos de Emergencia (Postes SOS)', 1),
  ('2026-11-17', 'luis.jimenez', 'DMV 22 · Mantención de Letreros Dinámicos', 'Mantención de Letreros Dinámicos', 1),
  ('2026-11-18', 'luis.jimenez', 'DMV 22 · Mantención de Letreros Dinámicos', 'Mantención de Letreros Dinámicos', 1),
  ('2026-11-23', 'ricardo.diaz', 'DMV 01 · Mantención Plantas de Tratamiento de Aguas Servidas', 'Mantención Plantas de Tratamiento de Aguas Servidas', 1),
  ('2026-11-24', 'ricardo.diaz', 'DMV 01 · Mantención Plantas de Tratamiento de Aguas Servidas', 'Mantención Plantas de Tratamiento de Aguas Servidas', 1),
  ('2026-11-25', 'ricardo.diaz', 'DMV 01 · Mantención Plantas de Tratamiento de Aguas Servidas', 'Mantención Plantas de Tratamiento de Aguas Servidas', 1),
  ('2026-11-26', 'ricardo.diaz', 'DMV 01 · Mantención Plantas de Tratamiento de Aguas Servidas', 'Mantención Plantas de Tratamiento de Aguas Servidas', 1),
  ('2026-11-27', 'ricardo.diaz', 'DMV 01 · Mantención Plantas de Tratamiento de Aguas Servidas', 'Mantención Plantas de Tratamiento de Aguas Servidas', 1),
  ('2026-11-23', 'manuel.pacheco', 'DMV 03 · Mantención Grupos Generadores', 'Mantención Grupos Generadores', 1),
  ('2026-11-24', 'manuel.pacheco', 'DMV 03 · Mantención Grupos Generadores', 'Mantención Grupos Generadores', 1),
  ('2026-11-25', 'manuel.pacheco', 'DMV 03 · Mantención Grupos Generadores', 'Mantención Grupos Generadores', 1),
  ('2026-11-23', 'luis.jimenez', 'DMV 04 · Mantención de Subestaciones y Empalmes', 'Mantención de Subestaciones y Empalmes', 3),
  ('2026-11-24', 'luis.jimenez', 'DMV 04 · Mantención de Subestaciones y Empalmes', 'Mantención de Subestaciones y Empalmes', 3),
  ('2026-11-25', 'luis.jimenez', 'DMV 04 · Mantención de Subestaciones y Empalmes', 'Mantención de Subestaciones y Empalmes', 2),
  ('2026-11-26', 'luis.jimenez', 'DMV 04 · Mantención de Subestaciones y Empalmes', 'Mantención de Subestaciones y Empalmes', 2),
  ('2026-11-27', 'luis.jimenez', 'DMV 04 · Mantención de Subestaciones y Empalmes', 'Mantención de Subestaciones y Empalmes', 2),
  ('2026-11-25', 'ricardo.diaz', 'DMV 15 · Mantención Transmisión de Voz, Datos y Video', 'Mantención Transmisión de Voz, Datos y Video', 3),
  ('2026-11-25', 'manuel.pacheco', 'DMV 16 · Mantención Rack de Comunicaciones', 'Mantención Rack de Comunicaciones', 3),
  ('2026-11-23', 'luis.jimenez', 'DMV 17 · Mantención Cámaras de Seguridad', 'Mantención Cámaras de Seguridad', 1),
  ('2026-11-24', 'luis.jimenez', 'DMV 17 · Mantención Cámaras de Seguridad', 'Mantención Cámaras de Seguridad', 1),
  ('2026-11-25', 'luis.jimenez', 'DMV 17 · Mantención Cámaras de Seguridad', 'Mantención Cámaras de Seguridad', 1),
  ('2026-11-26', 'luis.jimenez', 'DMV 17 · Mantención Cámaras de Seguridad', 'Mantención Cámaras de Seguridad', 1),
  ('2026-11-27', 'luis.jimenez', 'DMV 17 · Mantención Cámaras de Seguridad', 'Mantención Cámaras de Seguridad', 1),
  ('2026-11-23', 'ricardo.diaz', 'DMV 21 · Mantención de Citófonos de Emergencia (Postes SOS)', 'Mantención de Citófonos de Emergencia (Postes SOS)', 3),
  ('2026-11-24', 'ricardo.diaz', 'DMV 21 · Mantención de Citófonos de Emergencia (Postes SOS)', 'Mantención de Citófonos de Emergencia (Postes SOS)', 3),
  ('2026-11-25', 'ricardo.diaz', 'DMV 21 · Mantención de Citófonos de Emergencia (Postes SOS)', 'Mantención de Citófonos de Emergencia (Postes SOS)', 3),
  ('2026-11-26', 'ricardo.diaz', 'DMV 21 · Mantención de Citófonos de Emergencia (Postes SOS)', 'Mantención de Citófonos de Emergencia (Postes SOS)', 2),
  ('2026-11-27', 'ricardo.diaz', 'DMV 21 · Mantención de Citófonos de Emergencia (Postes SOS)', 'Mantención de Citófonos de Emergencia (Postes SOS)', 2),
  ('2026-11-24', 'luis.jimenez', 'DMV 22 · Mantención de Letreros Dinámicos', 'Mantención de Letreros Dinámicos', 1)
  ) as v(fecha, usuario, actividad, titulo, cantidad)
  join public.usuarios u on u.usuario = v.usuario
on conflict (fecha, trabajador_id, actividad) do nothing;

-- ============================================================
-- Control de cloro residual (menú "Control de cloro")
-- Lo ven el administrador y los usuarios con rol lector.
-- El lector registra la medición del día (solo hoy); el administrador puede cargar, corregir o borrar cualquier día.
-- Un registro por día.
-- ============================================================
create table if not exists public.cloro_registros (
  fecha date primary key,
  hora time,
  responsable text,
  cloro numeric(5,2) check (cloro is null or (cloro >= 0 and cloro <= 10)),
  apariencia text,
  observaciones text,
  cargado_por uuid references public.usuarios(id) on delete set null,
  cargado timestamptz not null default now(),
  actualizado timestamptz
);
alter table public.cloro_registros enable row level security;
alter table public.cloro_registros add column if not exists foto text; -- foto de la medición (opcional, JPG reducido)

create or replace function public.ot_cloro_usuario(p_token text) returns public.usuarios
language plpgsql security definer set search_path = public, extensions as $$
declare u public.usuarios;
begin
  u := public.ot_quien(p_token);
  if u.rol not in ('admin','lector') then raise exception 'No tienes acceso al control de cloro.'; end if;
  return u;
end $$;

create or replace function public.ot_cloro_listar(p_token text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare u public.usuarios; r jsonb;
begin
  u := public.ot_cloro_usuario(p_token);
  select coalesce(jsonb_agg(jsonb_build_object('fecha', c.fecha, 'hora', to_char(c.hora, 'HH24:MI'), 'responsable', c.responsable,
      'cloro', c.cloro, 'apariencia', c.apariencia, 'observaciones', c.observaciones,
      'cargado', c.cargado, 'actualizado', c.actualizado, 'cargado_por', cu.nombre, 'tiene_foto', c.foto is not null) order by c.fecha), '[]'::jsonb)
    into r from public.cloro_registros c left join public.usuarios cu on cu.id = c.cargado_por;
  return jsonb_build_object('rol', u.rol, 'nombre', u.nombre, 'hoy', (now() at time zone 'America/Santiago')::date, 'registros', r);
end $$;

-- La foto se pide aparte, solo cuando alguien la abre.
create or replace function public.ot_cloro_foto(p_token text, p_fecha date) returns text
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform public.ot_cloro_usuario(p_token);
  return (select foto from public.cloro_registros where fecha = p_fecha);
end $$;

-- p_foto: null conserva la foto guardada, '' la quita y "data:image/jpeg;base64,…" la agrega o reemplaza.
drop function if exists public.ot_cloro_guardar(text, date, text, numeric, text, text, text);
create or replace function public.ot_cloro_guardar(p_token text, p_fecha date, p_hora text, p_cloro numeric,
  p_apariencia text, p_observaciones text, p_responsable text default null, p_foto text default null) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare u public.usuarios; hoy date := (now() at time zone 'America/Santiago')::date; hr time; resp text;
begin
  u := public.ot_cloro_usuario(p_token);
  if p_fecha is null then raise exception 'Elige la fecha de la medición.'; end if;
  if p_fecha > hoy then raise exception 'La fecha no puede ser futura.'; end if;
  if u.rol = 'lector' and p_fecha <> hoy then
    raise exception 'Solo puedes registrar la medición de hoy. Para otro día, pide al administrador que la cargue.';
  end if;
  if nullif(trim(coalesce(p_hora,'')), '') is not null then
    if trim(p_hora) !~ '^([01]?[0-9]|2[0-3]):[0-5][0-9]$' then raise exception 'Escribe la hora en formato 24 horas, por ejemplo 09:30.'; end if;
    hr := trim(p_hora)::time;
  end if;
  if p_cloro is not null and (p_cloro < 0 or p_cloro > 10) then raise exception 'El nivel de cloro debe estar entre 0 y 10 ppm.'; end if;
  if coalesce(p_foto, '') <> '' and (p_foto !~ '^data:image/jpeg;base64,' or length(p_foto) > 700000) then
    raise exception 'La foto no es válida o es demasiado grande.';
  end if;
  if u.rol = 'lector' then
    if hr is null then raise exception 'Escribe la hora de la medición.'; end if;
    if p_cloro is null then raise exception 'Escribe el nivel de cloro libre.'; end if;
    if length(trim(coalesce(p_apariencia,''))) = 0 then raise exception 'Indica la apariencia del agua.'; end if;
    resp := u.nombre;
  else
    resp := coalesce(nullif(trim(coalesce(p_responsable,'')), ''), (select responsable from public.cloro_registros where fecha = p_fecha), u.nombre);
  end if;
  insert into public.cloro_registros(fecha, hora, responsable, cloro, apariencia, observaciones, cargado_por, foto)
    values (p_fecha, hr, left(resp, 120), p_cloro, left(nullif(trim(coalesce(p_apariencia,'')), ''), 60),
            left(nullif(trim(coalesce(p_observaciones,'')), ''), 300), u.id, nullif(p_foto, ''))
    on conflict (fecha) do update set hora = excluded.hora, responsable = excluded.responsable, cloro = excluded.cloro,
      apariencia = excluded.apariencia, observaciones = excluded.observaciones, cargado_por = excluded.cargado_por, actualizado = now(),
      foto = case when p_foto is null then cloro_registros.foto else excluded.foto end;
end $$;

create or replace function public.ot_cloro_eliminar(p_token text, p_fecha date) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform public.ot_admin(p_token);
  delete from public.cloro_registros where fecha = p_fecha;
  if not found then raise exception 'Ese registro ya no existe.'; end if;
end $$;

-- ============================================================
-- Empalmes eléctricos CGE y Chilquinta (menú "Empalmes")
-- Solo consulta: lo ven el administrador y los técnicos. Los datos se cargan por SQL.
-- ============================================================
create table if not exists public.empalmes (
  id serial primary key,
  orden integer not null,
  compania text not null,
  tarifa text,
  ubicacion text not null,
  km numeric,
  potencia_kw numeric,
  descripcion text,
  tipo text,
  medidor text,
  cliente text,
  estado text,
  actualizado timestamptz not null default now()
);
alter table public.empalmes enable row level security;

create or replace function public.ot_empalmes_listar(p_token text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare u public.usuarios; r jsonb;
begin
  u := public.ot_quien(p_token);
  if u.rol not in ('admin','trabajador') then raise exception 'No tienes acceso a los empalmes.'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'compania', compania, 'tarifa', tarifa, 'ubicacion', ubicacion, 'km', km,
      'potencia_kw', potencia_kw, 'descripcion', descripcion, 'tipo', tipo, 'medidor', medidor, 'cliente', cliente, 'estado', estado)
      order by orden), '[]'::jsonb) into r from public.empalmes;
  return jsonb_build_object('rol', u.rol, 'empalmes', r, 'actualizado', (select max(actualizado) from public.empalmes));
end $$;
-- Datos iniciales (planilla "Detalle Empalmes CGE y CHILQUINTA"). Solo se cargan si la tabla está vacía.
do $e$ begin if not exists (select 1 from public.empalmes) then
insert into public.empalmes(orden, compania, tarifa, ubicacion, km, potencia_kw, descripcion, tipo, medidor, cliente, estado) values
(1,'CGE','Tarifa BT1','Ruta 66 Camino la Fruta DM 64+760',64.760,3.5,'CCTV','CCTV','240062619','6804739','Conectado'),
(2,'CGE','Tarifa BT1','Ruta 66 Camino la Fruta DM 65+180',65.180,null,'Iluminación E2','Iluminación','240097870',null,'Conectado, pero no enrolado por CGE'),
(3,'CGE','Tarifa BT1','Ruta 66 Camino la Fruta DM 66+250',66.250,4.79,'Iluminación E3A','Iluminación','240062547','6805664','Conectado'),
(4,'CGE','Tarifa BT1','Ruta 66 Camino la Fruta DM 66+790',66.790,4.84,'Iluminación E3B','Iluminación','240062548',null,'Conectado, pero no enrolado por CGE'),
(5,'CGE','Tarifa BT1','Ruta 66 Camino la Fruta DM 67+460',67.460,2.48,'Iluminación E3C','Iluminación','240062549','6778317','Conectado'),
(6,'CGE','Tarifa BT1','Ruta 66 Camino la Fruta DM 68+090',68.090,9.8,'Iluminación E4','Iluminación','240062550','6778225','Conectado'),
(7,'CGE','Tarifa BT1','Ruta 66 Camino la Fruta DM 68+900',68.900,5.1,'Iluminación E5','Iluminación','240062551',null,'Conectado'),
(8,'CGE','Tarifa BT1','Ruta 66 Camino la Fruta DM 69+800',69.800,6.32,'Iluminación E6A','Iluminación','240062552','6807708','Conectado'),
(9,'CGE','Tarifa BT1','Ruta 66 Camino la Fruta DM 70+480',70.480,6.2,'Iluminación E6','Iluminación','240062553','6778505','Conectado'),
(10,'CGE','Tarifa BT1','Ruta 66 Camino la Fruta DM 71+560',71.560,3.5,'PMV 71+660','PMV','240059345','6780993','Conectado'),
(11,'CGE','Tarifa BT1','Ruta 66 Camino la Fruta DM 71+220',71.220,5.6,'Iluminación E7','Iluminación','240062554',null,'Conectado, pero no enrolado por CGE'),
(12,'CGE','Tarifa BT1','Ruta 66 Camino la Fruta DM 72+080',72.080,1.92,'Iluminación E8A','Iluminación','240062555','6785216','Conectado'),
(13,'CGE','Tarifa BT1','Ruta 66 Camino la Fruta DM 76+050',76.050,0.15,'SOS','SOS','240062617','6777445','Conectado'),
(14,'CGE','Tarifa BT1','Ruta 66 Camino la Fruta DM 76+760',76.760,3.66,'Iluminación E9','Iluminación','240062563','6779767','Conectado'),
(15,'CGE','Tarifa BT1','Ruta 66 Camino la Fruta DM 76+700',76.700,1.82,'Iluminación E9A','Iluminación','240062556','6778188','Conectado'),
(16,'CGE','Tarifa BT1','Ruta 66 Camino la Fruta DM 78+400',78.400,0.15,'SOS + PMV','SOS','240062621','6777552','Conectado'),
(17,'CGE','Tarifa BT1','Ruta 66 Camino la Fruta DM 81+180',81.180,0.15,'SOS','SOS','240062564','6777765','Conectado'),
(18,'CGE','Tarifa BT1','Ruta 66 Camino la Fruta DM 82+480',82.480,2.2,'Iluminación E10','Iluminación','240059341','6777863','Conectado'),
(19,'CGE','Tarifa BT1','Ruta 66 Camino la Fruta DM 83+560',83.560,0.15,'SOS','SOS','240062614',null,'Conectado, pero no enrolado por CGE'),
(20,'CGE','Tarifa BT1','Ruta 66 Camino la Fruta DM 84+140',84.140,1.24,'Iluminación E11','Iluminación','240062613','6781000','Conectado'),
(21,'CGE','Tarifa BT1','Ruta 66 Camino la Fruta DM 85+240',85.240,3.55,'Iluminación E12','Iluminación','240059339','6781718','Conectado'),
(22,'CGE','Tarifa BT1','Ruta 66 Camino la Fruta DM 86+100',86.100,0.15,'SOS','SOS','240077673','6779906','Conectado'),
(23,'CGE','Tarifa BT1','Ruta 66 Camino la Fruta DM 87+480',87.480,0.98,'Iluminación E13','Iluminación','240059338','6776478','Conectado'),
(24,'CGE','Tarifa AT-3','Ruta 66 Camino la Fruta DM 91.700',91.700,8,'Iluminación E14A-E14-E14B','Iluminación','21000331','6804660','Conectado'),
(25,'CGE','Tarifa BT1','Ruta 66 Camino la Fruta DM 92+350',92.350,2.6,'Iluminación E1','Iluminación','240088578','6778300','Conectado'),
(26,'CGE','Tarifa BT1','Ruta 66 Camino la Fruta DM 92+370',92.370,4.16,'Iluminación E2','Iluminación','240062546','6776466','Conectado'),
(27,'CGE','Tarifa BT1','Ruta 66 Camino la Fruta DM 92+900',92.900,1.26,'Iluminación E3A','Iluminación','240062620',null,'Pendiente de conexión'),
(28,'CGE','Tarifa BT1','Ruta 66 Camino la Fruta DM 92+940',92.940,4.3,'Iluminación E3 Enlace Las Arañas','Iluminación','240062545','6785217','Conectado'),
(29,'CGE','Tarifa BT1','Ruta 66 Camino la Fruta DM 93+300',93.300,2.74,'Iluminación E4','Iluminación','240062557','6778306','Conectado'),
(30,'CGE','Tarifa BT1','Ruta 66 Camino la Fruta DM 94+700',94.700,5.94,'Iluminación E5','Iluminación','240062558','6778354','Conectado'),
(31,'CGE','Tarifa BT1','Ruta 66 Camino la Fruta DM 96+340',96.340,2.55,'Iluminación E7','Iluminación','240062559','6776653','Conectado'),
(32,'CGE','Tarifa BT1','Ruta 66 Camino la Fruta DM 96+530',96.530,2.52,'Iluminación E6','Iluminación','240062631','6783382','Conectado'),
(33,'CGE','Tarifa BT1','Ruta 66 Camino la Fruta DM 96+750',96.750,2.96,'Iluminación E8','Iluminación','240062560','6776712','Conectado'),
(34,'CGE','Tarifa BT1','Variante Culenes PMV 31+100',31.100,2,'PMV 31+100','Los Culenes','240088577',null,'Conectado, pero no enrolado por CGE'),
(35,'CGE','Tarifa BT1','Variante Culenes 30+730',30.730,2.82,'Iluminación E22','Los Culenes','240062542',null,'Conectado, pero no enrolado por CGE'),
(36,'CGE','Tarifa BT1','G60 eje 42',null,2.12,'Iluminación E23','Iluminación','240062562','6778301','Conectado'),
(37,'CGE','Tarifa BT1','Ruta 66 Camino la Fruta DM 98+100',98.100,6.12,'Iluminación E9','Iluminación','240062544','6777565','Conectado'),
(38,'CGE','Tarifa BT1','Ruta 66 Camino la Fruta DM 99+101',99.101,1.23,'Iluminación E10','Iluminación','240062561','6778352','Conectado'),
(39,'CGE','Tarifa BT1','Ruta 66 Camino la Fruta DM 100+630',100.630,4,'PMV','PMV','240062616','6784119','Conectado'),
(40,'CGE','Tarifa BT1','Ruta 66 Camino la Fruta DM 101+250',101.250,4.58,'Iluminación E11','Iluminación','240062543','6777679','Conectado'),
(41,'CGE','Tarifa BT1','Ruta 66 Camino la Fruta DM 101+920',101.920,3.8,'Iluminación E12','Iluminación','240062615','6786049','Conectado'),
(42,'CGE','Tarifa BT1','Ruta 66 Camino la Fruta DM 102+800',102.800,3.12,'Iluminación E13','Iluminación','240062541','6777678','Conectado'),
(43,'CGE','Tarifa BT1','Ruta 66 Camino la Fruta DM 106+530',106.530,0.15,'SOS','SOS','240062618','6779537','Conectado'),
(44,'CGE','Tarifa AT-3','Ruta 66 Camino la Fruta DM 107.840',107.840,18,'E14 - Shelter B4','Shelter','21000330','6805272','Conectado'),
(45,'Chilquinta','Tarifa AT-3','Ruta 66 Camino la Fruta DM 110.8400',110.840,2.49,'Iluminación E16','Iluminación','24001740','1115193','Conectado'),
(46,'Chilquinta','Tarifa AT-3','Ruta 66 Camino la Fruta DM 112.680',112.680,12.15,'Iluminación E02-E03-E17-E16-E18-E04','Iluminación','21000329','1115203','Conectado'),
(47,'Chilquinta','Tarifa AT-3','Ruta 66 Camino la Fruta DM 120.960',120.960,3.09,'Iluminación E19','Iluminación','24001733','1115197','Conectado'),
(48,'Chilquinta','Tarifa AT-3','Ruta 66 Camino la Fruta DM 123.480',123.480,9.94,'Iluminación E20','Iluminación','23180378','1115199','Conectado'),
(49,'Chilquinta','Tarifa AT-3','Ruta 66 Camino la Fruta DM 124.480',124.480,9.88,'Iluminación E21','Iluminación','23180379','1115200','Conectado'),
(50,'CGE','Tarifa AT-4.3','Ruta 66 Camino la Fruta DM 101.600',101.600,197.45,'ASAE','ASAE','68670962','6772864','Conectado')
;
end if; end $e$;
