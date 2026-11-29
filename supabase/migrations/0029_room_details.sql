-- 0029 · Salas de alquiler: fotos, plano, metros y horario propio de cada sala
-- Se puede ejecutar varias veces.

alter table rooms add column if not exists photos text[] not null default '{}';
alter table rooms add column if not exists plan_url text;          -- plano / esquema de la sala (imagen o PDF)
alter table rooms add column if not exists size_m2 numeric(6, 1);
alter table rooms add column if not exists rent_open time;          -- vacío = el horario general de la escuela
alter table rooms add column if not exists rent_close time;
alter table rooms add column if not exists rent_days smallint[];    -- 1 = lunes … 7 = domingo; vacío = todos

-- Fotos y planos: carpeta por escuela, lectura pública, solo el equipo sube y borra
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('rooms', 'rooms', true, 5242880, array['image/png', 'image/jpeg', 'image/webp', 'application/pdf'])
on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "rooms public read" on storage.objects;
create policy "rooms public read" on storage.objects
  for select using (bucket_id = 'rooms');
drop policy if exists "rooms staff insert" on storage.objects;
create policy "rooms staff insert" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'rooms' and public.is_studio_staff(((storage.foldername(name))[1])::uuid));
drop policy if exists "rooms staff update" on storage.objects;
create policy "rooms staff update" on storage.objects
  for update to authenticated
  using (bucket_id = 'rooms' and public.is_studio_staff(((storage.foldername(name))[1])::uuid));
drop policy if exists "rooms staff delete" on storage.objects;
create policy "rooms staff delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'rooms' and public.is_studio_staff(((storage.foldername(name))[1])::uuid));

-- Reservar: ahora con el horario y los días de cada sala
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
  v_open time;
  v_close time;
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
  v_open := coalesce(r.rent_open, s.rent_open);
  v_close := coalesce(r.rent_close, s.rent_close);

  if p_minutes is null or p_minutes < s.rent_min_minutes or p_minutes > 720 or p_minutes % 30 <> 0 then
    raise exception 'Duración no válida (mínimo % min, en tramos de 30 min)', s.rent_min_minutes;
  end if;
  if p_start < now() + interval '1 hour' then
    raise exception 'Reserva con al menos una hora de antelación';
  end if;
  if r.rent_days is not null and cardinality(r.rent_days) > 0
     and not (extract(isodow from v_ls)::smallint = any(r.rent_days)) then
    raise exception 'Esta sala no se alquila ese día';
  end if;
  if extract(minute from v_ls)::int % 30 <> 0 or v_ls::time < v_open
     or v_le::date <> v_ls::date or v_le::time > v_close then
    raise exception 'Esta sala se alquila de % a %', to_char(v_open, 'HH24:MI'), to_char(v_close, 'HH24:MI');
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
revoke execute on function book_room(uuid, timestamptz, int, text, text, text) from public, anon;
grant execute on function book_room(uuid, timestamptz, int, text, text, text) to authenticated;
