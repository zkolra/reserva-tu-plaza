-- 1) Rol «Ambos»: el alumno baila los dos roles; su plaza cuenta en el rol preferido.
-- 2) Recuperaciones: quien avisa a tiempo de que no viene puede recuperar la clase otro día.
--    Reglas (por escuela): avisar con N horas (23), recuperar en los D días siguientes (7),
--    misma clase (estilo) y nivel igual o inferior, si hay plaza.

alter table studio_modules drop constraint if exists studio_modules_module_check;
alter table studio_modules add constraint studio_modules_module_check
  check (module in ('classes', 'payments', 'roles', 'waitlist', 'room_rental', 'online', 'private',
                    'recoveries', 'roles_both'));

-- ── Ambos ──
alter table memberships add column if not exists both_roles boolean not null default false;

create or replace function set_my_both_roles(p_studio uuid, p_both boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  update memberships set both_roles = p_both
  where studio_id = p_studio and user_id = auth.uid() and status = 'active';
end;
$$;
revoke execute on function set_my_both_roles(uuid, boolean) from public, anon;
grant execute on function set_my_both_roles(uuid, boolean) to authenticated;

-- ── Recuperaciones ──
alter table studios add column if not exists recover_notice_hours int not null default 23
  check (recover_notice_hours between 0 and 168);
alter table studios add column if not exists recover_window_days int not null default 7
  check (recover_window_days between 1 and 60);

create table if not exists class_absences (
  id uuid primary key default gen_random_uuid(),
  studio_id uuid not null references studios(id) on delete cascade,
  membership_id uuid not null references memberships(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  series_id uuid not null references class_series(id) on delete cascade,
  class_date date not null,
  role dance_role not null default 'none',
  recoverable boolean not null default false,
  recover_until date,
  used_series uuid references class_series(id) on delete set null,
  used_date date,
  created_at timestamptz not null default now(),
  unique (membership_id, series_id, class_date)
);
create index if not exists class_absences_date_idx on class_absences (studio_id, class_date);
create index if not exists class_absences_used_idx on class_absences (used_series, used_date);

alter table class_absences enable row level security;
drop policy if exists "own absences" on class_absences;
create policy "own absences" on class_absences for select using (user_id = auth.uid());
drop policy if exists "staff absences" on class_absences;
create policy "staff absences" on class_absences for all using (is_studio_staff(studio_id)) with check (is_studio_staff(studio_id));
grant select on class_absences to authenticated;
grant insert, update, delete on class_absences to authenticated;

-- Inicio real de una clase (fecha + hora en la zona de la escuela)
create or replace function class_starts_at(p_series uuid, p_date date) returns timestamptz
language sql stable security definer set search_path = public as $$
  select (p_date + cs.start_time) at time zone coalesce(s.timezone, 'Europe/Madrid')
  from class_series cs join studios s on s.id = cs.studio_id where cs.id = p_series;
$$;

-- Plazas ocupadas en una clase un día concreto (abonos − ausencias + recuperaciones + pruebas)
create or replace function date_taken(p_series uuid, p_date date)
returns table (total int, leaders int, followers int)
language sql stable security definer set search_path = public as $$
  with people as (
    select ms.role from membership_series ms join memberships m on m.id = ms.membership_id
    where ms.series_id = p_series and m.status = 'active'
      and m.starts_on <= p_date and (m.ends_on is null or m.ends_on >= p_date)
      and not exists (select 1 from class_absences a
                      where a.membership_id = m.id and a.series_id = p_series and a.class_date = p_date)
    union all
    select a.role from class_absences a where a.used_series = p_series and a.used_date = p_date
    union all
    select tb.role from trial_bookings tb
    where tb.series_id = p_series and tb.class_date = p_date and tb.status <> 'cancelled'
  )
  select count(*)::int, count(*) filter (where role = 'leader')::int, count(*) filter (where role = 'follower')::int
  from people;
$$;

-- «No voy»: queda apuntado como ausencia; si avisa a tiempo, puede recuperarla
create or replace function cancel_my_class(p_series uuid, p_date date)
returns table (recoverable boolean, recover_until date)
language plpgsql security definer set search_path = public as $$
declare
  v_m record;
  v_s studios;
  v_on boolean;
  v_starts timestamptz;
  v_rec boolean;
begin
  select m.id, m.studio_id, ms.role into v_m
  from memberships m join membership_series ms on ms.membership_id = m.id and ms.series_id = p_series
  where m.user_id = auth.uid() and m.status = 'active'
    and m.starts_on <= p_date and (m.ends_on is null or m.ends_on >= p_date)
  limit 1;
  if v_m.id is null then
    raise exception 'Esta clase no está en tu abono';
  end if;
  select * into v_s from studios where id = v_m.studio_id;
  v_starts := class_starts_at(p_series, p_date);
  if v_starts < now() then
    raise exception 'Esa clase ya empezó';
  end if;
  select coalesce(bool_or(enabled), false) into v_on from studio_modules where studio_id = v_s.id and module = 'recoveries';
  v_rec := v_on and now() <= v_starts - make_interval(hours => v_s.recover_notice_hours);

  insert into class_absences (studio_id, membership_id, user_id, series_id, class_date, role, recoverable, recover_until)
  values (v_s.id, v_m.id, auth.uid(), p_series, p_date, v_m.role, v_rec,
          case when v_rec then p_date + v_s.recover_window_days end)
  on conflict (membership_id, series_id, class_date) do nothing;

  insert into class_rsvp (studio_id, series_id, class_date, user_id, going)
  values (v_s.id, p_series, p_date, auth.uid(), false)
  on conflict (series_id, class_date, user_id) do update set going = false, updated_at = now();

  return query select a.recoverable, a.recover_until from class_absences a
    where a.membership_id = v_m.id and a.series_id = p_series and a.class_date = p_date;
end;
$$;
revoke execute on function cancel_my_class(uuid, date) from public, anon;
grant execute on function cancel_my_class(uuid, date) to authenticated;

-- Deshacer el «No voy» (si la clase no ha empezado y no se ha usado la recuperación)
create or replace function undo_my_cancel(p_series uuid, p_date date) returns void
language plpgsql security definer set search_path = public as $$
begin
  if class_starts_at(p_series, p_date) < now() then
    raise exception 'Esa clase ya empezó';
  end if;
  delete from class_absences
  where user_id = auth.uid() and series_id = p_series and class_date = p_date and used_series is null;
  update class_rsvp set going = true, updated_at = now()
  where user_id = auth.uid() and series_id = p_series and class_date = p_date;
end;
$$;
revoke execute on function undo_my_cancel(uuid, date) from public, anon;
grant execute on function undo_my_cancel(uuid, date) to authenticated;

-- Clases donde se puede recuperar una ausencia
create or replace function recovery_options(p_absence uuid)
returns table (series_id uuid, class_date date, name text, level text, start_time time, room text, free int)
language plpgsql stable security definer set search_path = public as $$
declare
  a class_absences;
  orig class_series;
begin
  select * into a from class_absences where id = p_absence and user_id = auth.uid();
  if a.id is null or not a.recoverable or a.used_series is not null then
    return;
  end if;
  select * into orig from class_series where id = a.series_id;
  return query
  select cs.id, d::date, cs.name, cs.level, cs.start_time, r.name,
         (case
            when cs.uses_roles and a.role = 'leader' then coalesce(cs.capacity_leaders, 0) - t.leaders
            when cs.uses_roles and a.role = 'follower' then coalesce(cs.capacity_followers, 0) - t.followers
            else coalesce(cs.capacity, coalesce(cs.capacity_leaders, 0) + coalesce(cs.capacity_followers, 0)) - t.total
          end)::int
  from class_series cs
  left join rooms r on r.id = cs.room_id
  cross join generate_series(greatest(a.class_date + 1, current_date), a.recover_until, interval '1 day') d
  cross join lateral date_taken(cs.id, d::date) t
  where cs.studio_id = a.studio_id and cs.active
    and extract(isodow from d) = cs.weekday
    and d::date >= cs.starts_on and (cs.ends_on is null or d::date <= cs.ends_on)
    and lower(cs.name) = lower(orig.name)
    and (
      (orig.level ~ '^[0-9]+([.,][0-9]+)?$' and cs.level ~ '^[0-9]+([.,][0-9]+)?$'
        and replace(cs.level, ',', '.')::numeric <= replace(orig.level, ',', '.')::numeric)
      or coalesce(cs.level, '') = coalesce(orig.level, '')
    )
    and class_starts_at(cs.id, d::date) > now()
    and not is_class_cancelled(cs.id, d::date)
    -- no en clases que ya tiene en su abono ese día
    and not exists (select 1 from membership_series ms where ms.membership_id = a.membership_id and ms.series_id = cs.id)
  order by d, cs.start_time;
end;
$$;
revoke execute on function recovery_options(uuid) from public, anon;
grant execute on function recovery_options(uuid) to authenticated;

create or replace function book_recovery(p_absence uuid, p_series uuid, p_date date) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform pg_advisory_xact_lock(hashtext(p_series::text || p_date::text));
  if not exists (select 1 from recovery_options(p_absence) o
                 where o.series_id = p_series and o.class_date = p_date and o.free > 0) then
    raise exception 'Esa clase ya no está disponible para recuperar';
  end if;
  update class_absences set used_series = p_series, used_date = p_date
  where id = p_absence and user_id = auth.uid();
end;
$$;
revoke execute on function book_recovery(uuid, uuid, date) from public, anon;
grant execute on function book_recovery(uuid, uuid, date) to authenticated;

create or replace function cancel_my_recovery(p_absence uuid) returns void
language plpgsql security definer set search_path = public as $$
declare a class_absences;
begin
  select * into a from class_absences where id = p_absence and user_id = auth.uid();
  if a.used_series is null then return; end if;
  if class_starts_at(a.used_series, a.used_date) < now() then
    raise exception 'Esa clase ya empezó';
  end if;
  update class_absences set used_series = null, used_date = null where id = p_absence;
end;
$$;
revoke execute on function cancel_my_recovery(uuid) from public, anon;
grant execute on function cancel_my_recovery(uuid) to authenticated;
