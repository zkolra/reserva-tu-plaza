-- 0030 · Horario semanal de alquiler de cada sala, distinto por días
--   rooms.rent_hours = [{"d":[1,3],"from":"09:00","to":"19:00"}, {"d":[2,4,5,6,7],"from":"09:00","to":"16:00"}]
--   (1 = lunes … 7 = domingo). Vacío = el horario general de la escuela, todos los días.
-- Sustituye a rent_open / rent_close / rent_days de 0029 (se copian aquí).
-- Se puede ejecutar varias veces.

alter table rooms add column if not exists rent_hours jsonb;

update rooms
set rent_hours = jsonb_build_array(jsonb_build_object(
      'd', to_jsonb(coalesce(nullif(rent_days, '{}'), '{1,2,3,4,5,6,7}'::smallint[])),
      'from', to_char(coalesce(rent_open, (select s.rent_open from studios s where s.id = rooms.studio_id)), 'HH24:MI'),
      'to', to_char(coalesce(rent_close, (select s.rent_close from studios s where s.id = rooms.studio_id)), 'HH24:MI')))
where rent_hours is null and (rent_open is not null or rent_close is not null or rent_days is not null);

-- ¿Se puede alquilar la sala en ese tramo (hora local)?
create or replace function room_open_at(p_room uuid, p_start timestamp, p_end timestamp)
returns boolean
language plpgsql stable security definer set search_path = public as $$
declare
  r rooms;
  s studios;
  v_dow int := extract(isodow from p_start)::int;
begin
  select * into r from rooms where id = p_room;
  select * into s from studios where id = r.studio_id;
  if r.rent_hours is null or jsonb_array_length(r.rent_hours) = 0 then
    return p_start::time >= s.rent_open and (p_end::time <= s.rent_close and p_end::date = p_start::date);
  end if;
  return exists (
    select 1 from jsonb_array_elements(r.rent_hours) e
    where e->'d' @> to_jsonb(v_dow)
      and p_start::time >= (e->>'from')::time
      and p_end::date = p_start::date
      and p_end::time <= (e->>'to')::time
  );
end;
$$;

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
  if extract(minute from v_ls)::int % 30 <> 0 or not room_open_at(r.id, v_ls, v_le) then
    raise exception 'La sala no se alquila a esa hora. Elige otra.';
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
grant execute on function room_open_at(uuid, timestamp, timestamp) to anon, authenticated;
