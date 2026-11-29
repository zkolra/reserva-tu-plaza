-- 0027 · Alquiler de salas por horas + degradados de color en Apariencia
-- Se puede ejecutar varias veces.

-- ── Apariencia: degradado opcional (el color principal sigue siendo la base) ──
alter table studios add column if not exists accent_gradient text;
alter table studios drop constraint if exists studios_accent_gradient_check;
alter table studios add constraint studios_accent_gradient_check
  check (accent_gradient is null or accent_gradient in ('arcoiris', 'atardecer', 'oceano', 'aurora'));

-- ── Salas que se alquilan ──
alter table rooms add column if not exists rentable boolean not null default false;
alter table rooms add column if not exists rent_price_cents int not null default 0;
alter table rooms add column if not exists description text;
alter table rooms add column if not exists sort int not null default 0;

-- Reglas del alquiler (una vez por escuela)
alter table studios add column if not exists rent_open time not null default '09:00';
alter table studios add column if not exists rent_close time not null default '23:00';
alter table studios add column if not exists rent_min_minutes int not null default 60;
alter table studios add column if not exists rent_requires_confirmation boolean not null default true;
alter table studios add column if not exists rent_rules text;
alter table studios drop constraint if exists studios_rent_min_check;
alter table studios add constraint studios_rent_min_check check (rent_min_minutes between 30 and 480);

create table if not exists room_bookings (
  id           uuid primary key default gen_random_uuid(),
  studio_id    uuid not null references studios(id) on delete cascade,
  room_id      uuid references rooms(id) on delete set null,
  room_name    text not null,
  starts_at    timestamptz not null,
  ends_at      timestamptz not null,
  user_id      uuid references auth.users(id) on delete set null,   -- null si la apuntó la escuela
  guest_name   text,
  guest_email  text,
  guest_phone  text,
  purpose      text,                                                -- «ensayo», «clase propia»…
  status       text not null default 'pending' check (status in ('pending', 'confirmed', 'cancelled')),
  price_cents  int not null default 0,
  notes        text,
  created_by   uuid references auth.users(id) on delete set null,
  created_at   timestamptz not null default now(),
  check (ends_at > starts_at)
);
create index if not exists room_bookings_room_idx on room_bookings (room_id, starts_at);

alter table room_bookings enable row level security;
drop policy if exists "own room bookings" on room_bookings;
create policy "own room bookings" on room_bookings for select using (user_id = auth.uid());
drop policy if exists "staff room bookings" on room_bookings;
create policy "staff room bookings" on room_bookings for all using (is_studio_staff(studio_id)) with check (is_studio_staff(studio_id));
grant select, insert, update, delete on room_bookings to authenticated;

-- ── Ocupación de una sala: clases en grupo + alquileres (solo horas, sin nombres) ──
-- Una clase sin sala ocupa la sala si la escuela solo tiene una.
create or replace function room_busy(p_room uuid, p_from date, p_days int default 1)
returns table (starts_at timestamptz, ends_at timestamptz, kind text)
language plpgsql stable security definer set search_path = public as $$
declare
  r record;
  v_tz text;
  v_single boolean;
begin
  select * into r from rooms where id = p_room;
  if r.id is null then
    return;
  end if;
  select coalesce(timezone, 'Europe/Madrid') into v_tz from studios where id = r.studio_id;
  select count(*) = 1 into v_single from rooms where studio_id = r.studio_id;

  return query
  with days as (
    select (p_from + i)::date as d from generate_series(0, least(greatest(p_days, 1), 62) - 1) i
  )
  select ((dd.d + cs.start_time)::timestamp at time zone v_tz),
         ((dd.d + cs.start_time)::timestamp at time zone v_tz) + make_interval(mins => cs.duration_min),
         'clase'::text
  from days dd
  join class_series cs
    on cs.studio_id = r.studio_id
   and cs.active
   and cs.weekday = extract(isodow from dd.d)
   and cs.starts_on <= dd.d
   and (cs.ends_on is null or cs.ends_on >= dd.d)
   and (cs.room_id = r.id or (cs.room_id is null and v_single))
  where not exists (
    select 1 from class_cancellations cc
    where cc.studio_id = r.studio_id
      and (cc.series_id = cs.id or cc.series_id is null)
      and dd.d between cc.date_from and cc.date_to
  )
  union all
  select b.starts_at, b.ends_at, 'reserva'::text
  from room_bookings b
  where b.room_id = r.id
    and b.status <> 'cancelled'
    and b.ends_at > (p_from::timestamp at time zone v_tz)
    and b.starts_at < ((p_from + least(greatest(p_days, 1), 62))::timestamp at time zone v_tz)
  order by 1;
end;
$$;

create or replace function room_is_free(p_room uuid, p_start timestamptz, p_end timestamptz)
returns boolean
language sql stable security definer set search_path = public as $$
  select not exists (
    select 1
    from room_busy(p_room, (p_start at time zone 'UTC')::date - 1, 3) x
    where x.starts_at < p_end and x.ends_at > p_start
  );
$$;

-- ── Reserva hecha por el alumno / cliente desde la web ──
create or replace function book_room(
  p_room uuid, p_start timestamptz, p_minutes int, p_name text, p_phone text, p_purpose text
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := auth.uid();
  r record;
  s record;
  v_tz text;
  v_ls timestamp;
  v_le timestamp;
  v_id uuid;
begin
  if v_user is null then
    raise exception 'Necesitas iniciar sesión';
  end if;
  select * into r from rooms where id = p_room and rentable;
  if r.id is null then
    raise exception 'Esta sala no se alquila';
  end if;
  select * into s from studios where id = r.studio_id;
  if not exists (select 1 from studio_modules where studio_id = s.id and module = 'room_rental' and enabled) then
    raise exception 'Esta escuela no alquila salas';
  end if;
  v_tz := coalesce(s.timezone, 'Europe/Madrid');
  v_ls := p_start at time zone v_tz;
  v_le := v_ls + make_interval(mins => p_minutes);

  if p_minutes is null or p_minutes < s.rent_min_minutes or p_minutes > 720 or p_minutes % 30 <> 0 then
    raise exception 'Duración no válida (mínimo % min, en tramos de 30 min)', s.rent_min_minutes;
  end if;
  if p_start < now() + interval '1 hour' then
    raise exception 'Reserva con al menos una hora de antelación';
  end if;
  if extract(minute from v_ls)::int % 30 <> 0 or v_ls::time < s.rent_open
     or v_le::date <> v_ls::date or v_le::time > s.rent_close then
    raise exception 'La sala se alquila de % a %', to_char(s.rent_open, 'HH24:MI'), to_char(s.rent_close, 'HH24:MI');
  end if;

  perform pg_advisory_xact_lock(hashtext('room:' || r.id::text));
  if not room_is_free(r.id, p_start, p_start + make_interval(mins => p_minutes)) then
    raise exception 'Esa hora ya no está libre. Elige otra.';
  end if;

  insert into profiles (user_id) values (v_user) on conflict do nothing;
  if coalesce(trim(p_name), '') <> '' then
    update profiles set full_name = coalesce(full_name, trim(p_name)) where user_id = v_user;
  end if;
  if coalesce(trim(p_phone), '') <> '' then
    update profiles set phone = trim(p_phone) where user_id = v_user;
  end if;

  insert into room_bookings (
    studio_id, room_id, room_name, starts_at, ends_at, user_id, guest_name, guest_email, guest_phone,
    purpose, status, price_cents, created_by
  ) values (
    s.id, r.id, r.name, p_start, p_start + make_interval(mins => p_minutes), v_user,
    nullif(trim(p_name), ''), (select email from auth.users where id = v_user), nullif(trim(p_phone), ''),
    nullif(trim(p_purpose), ''),
    case when s.rent_requires_confirmation then 'pending' else 'confirmed' end,
    round(r.rent_price_cents * p_minutes / 60.0)::int,
    v_user
  ) returning id into v_id;
  return v_id;
end;
$$;

-- ── Reserva apuntada por la escuela (por teléfono, WhatsApp…): cualquier hora, sin pisar nada ──
create or replace function admin_book_room(
  p_room uuid, p_start timestamptz, p_minutes int, p_name text, p_phone text, p_email text,
  p_purpose text, p_price_cents int
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  r record;
  v_id uuid;
begin
  select * into r from rooms where id = p_room;
  if r.id is null or not is_studio_staff(r.studio_id) then
    raise exception 'Sin permiso';
  end if;
  if p_minutes is null or p_minutes < 15 or p_minutes > 1440 then
    raise exception 'Duración no válida';
  end if;
  perform pg_advisory_xact_lock(hashtext('room:' || r.id::text));
  if not room_is_free(r.id, p_start, p_start + make_interval(mins => p_minutes)) then
    raise exception 'La sala está ocupada a esa hora (clase u otra reserva).';
  end if;
  insert into room_bookings (
    studio_id, room_id, room_name, starts_at, ends_at, guest_name, guest_email, guest_phone,
    purpose, status, price_cents, created_by
  ) values (
    r.studio_id, r.id, r.name, p_start, p_start + make_interval(mins => p_minutes),
    nullif(trim(p_name), ''), nullif(trim(p_email), ''), nullif(trim(p_phone), ''),
    nullif(trim(p_purpose), ''), 'confirmed',
    coalesce(p_price_cents, round(r.rent_price_cents * p_minutes / 60.0)::int),
    auth.uid()
  ) returning id into v_id;
  return v_id;
end;
$$;

-- ── La escuela confirma / rechaza / cancela; el cliente recibe un aviso en «Mis avisos» ──
create or replace function staff_set_room_booking(p_id uuid, p_status text)
returns void
language plpgsql security definer set search_path = public as $$
declare
  b record;
  v_tz text;
  v_slug text;
begin
  select * into b from room_bookings where id = p_id;
  if b.id is null or not is_studio_staff(b.studio_id) then
    raise exception 'Sin permiso';
  end if;
  if p_status not in ('confirmed', 'cancelled') then
    raise exception 'Estado no válido';
  end if;
  update room_bookings set status = p_status where id = p_id;
  select coalesce(timezone, 'Europe/Madrid'), slug into v_tz, v_slug from studios where id = b.studio_id;
  if b.user_id is not null then
    insert into notifications (user_id, studio_id, title, body, url)
    values (
      b.user_id, b.studio_id,
      case when p_status = 'confirmed' then 'Alquiler de sala confirmado' else 'Alquiler de sala cancelado' end,
      b.room_name || ' · ' || to_char(b.starts_at at time zone v_tz, 'DD/MM HH24:MI') || '–' ||
        to_char(b.ends_at at time zone v_tz, 'HH24:MI'),
      '/' || v_slug || '/salas'
    );
  end if;
end;
$$;

-- ── El cliente cancela su reserva (antes de que empiece) ──
create or replace function cancel_my_room_booking(p_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
begin
  update room_bookings set status = 'cancelled'
  where id = p_id and user_id = auth.uid() and status <> 'cancelled' and starts_at > now();
  if not found then
    raise exception 'No se puede cancelar esta reserva';
  end if;
end;
$$;

revoke execute on function book_room(uuid, timestamptz, int, text, text, text) from public, anon;
revoke execute on function admin_book_room(uuid, timestamptz, int, text, text, text, text, int) from public, anon;
revoke execute on function staff_set_room_booking(uuid, text) from public, anon;
revoke execute on function cancel_my_room_booking(uuid) from public, anon;
grant execute on function room_busy(uuid, date, int) to anon, authenticated;
grant execute on function room_is_free(uuid, timestamptz, timestamptz) to anon, authenticated;
grant execute on function book_room(uuid, timestamptz, int, text, text, text) to authenticated;
grant execute on function admin_book_room(uuid, timestamptz, int, text, text, text, text, int) to authenticated;
grant execute on function staff_set_room_booking(uuid, text) to authenticated;
grant execute on function cancel_my_room_booking(uuid) to authenticated;
