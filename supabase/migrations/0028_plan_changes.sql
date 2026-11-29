-- 0028 · Cambiar el abono a mitad de mes
--  · Quitar clases: siempre desde el periodo siguiente (lo pagado, pagado: sigues yendo hasta fin de mes).
--  · Añadir clases, según la escuela (studios.change_mode):
--      'next'      → también desde el periodo siguiente (la plaza queda reservada desde ya)
--      'now_extra' → las clases nuevas empiezan ya y se paga la diferencia por las que quedan este mes
--  · El cambio queda programado en el abono (next_series / next_role / change_from) y se aplica
--    solo cada noche (pg_cron) cuando llega la fecha.
-- Se puede ejecutar varias veces.

alter table studios add column if not exists change_mode text not null default 'next';
alter table studios drop constraint if exists studios_change_mode_check;
alter table studios add constraint studios_change_mode_check check (change_mode in ('next', 'now_extra'));

alter table memberships add column if not exists next_series uuid[];
alter table memberships add column if not exists next_role dance_role;
alter table memberships add column if not exists change_from date;

-- ── Inicio del periodo siguiente de un abono ──
create or replace function membership_next_start(p_membership uuid) returns date
language plpgsql stable security definer set search_path = public as $$
declare
  m memberships;
  s studios;
  v_today date;
  v_months int;
begin
  select * into m from memberships where id = p_membership;
  select * into s from studios where id = m.studio_id;
  v_today := (now() at time zone coalesce(s.timezone, 'Europe/Madrid'))::date;
  if m.ends_on is not null then
    return m.ends_on + 1;
  end if;
  if s.abono_period = 'calendar' then
    return (date_trunc('month', v_today) + interval '1 month')::date;
  end if;
  v_months := (extract(year from age(v_today, m.starts_on)) * 12 + extract(month from age(v_today, m.starts_on)))::int + 1;
  return (m.starts_on + make_interval(months => v_months))::date;
end;
$$;

-- ── Qué pasaría si cambio mis clases (para enseñarlo antes de guardar) ──
create or replace function quote_change(p_studio uuid, p_series uuid[])
returns table (
  is_change boolean,       -- false = no hay abono que cambiar (compra normal)
  change_from date,        -- desde cuándo vale el nuevo conjunto de clases
  mode text,
  added uuid[],
  removed uuid[],
  added_now boolean,       -- las clases nuevas empiezan ya
  extra_cents int,         -- diferencia a pagar por este mes
  extra_sessions int,
  next_plan_name text,
  next_cents int
)
language plpgsql stable security definer set search_path = public as $$
declare
  s studios;
  m memberships;
  v_today date;
  v_old uuid[];
  v_from date;
  v_pstart date;
  v_now_n int;
  v_diff int;
  v_left int := 0;
  v_total int := 0;
  v_plan plans;
  x uuid;
begin
  select * into s from studios where id = p_studio;
  v_today := (now() at time zone coalesce(s.timezone, 'Europe/Madrid'))::date;
  select * into m from memberships
  where studio_id = p_studio and user_id = auth.uid() and status = 'active'
  limit 1;

  select * into v_plan from plans where id = pick_plan(p_studio, coalesce(array_length(p_series, 1), 0));
  next_plan_name := v_plan.name;
  next_cents := coalesce(v_plan.price_cents, 0);
  mode := s.change_mode;

  -- Sin abono, o abono que empieza hoy o más adelante: se sustituye sin más (como hasta ahora)
  if m.id is null or m.starts_on >= v_today then
    is_change := false;
    return next;
    return;
  end if;

  is_change := true;
  v_old := array(select series_id from membership_series where membership_id = m.id);
  added := array(select unnest(p_series) except select unnest(v_old));
  removed := array(select unnest(v_old) except select unnest(p_series));
  v_from := membership_next_start(m.id);
  change_from := v_from;
  added_now := s.change_mode = 'now_extra' and cardinality(added) > 0;
  extra_cents := 0;
  extra_sessions := 0;

  if added_now then
    -- Este mes tendrá sus clases de siempre + las nuevas
    v_now_n := cardinality(v_old) + cardinality(added);
    v_diff := coalesce((select price_cents from plans where id = pick_plan(p_studio, v_now_n)), 0)
            - coalesce((select price_cents from plans where id = pick_plan(p_studio, cardinality(v_old))), 0);
    v_pstart := case when s.abono_period = 'calendar' then date_trunc('month', v_from - 1)::date
                     else (v_from - interval '1 month')::date end;
    foreach x in array added loop
      v_total := v_total + series_sessions(x, v_pstart, v_from - 1);
      v_left := v_left + series_sessions(x, v_today, v_from - 1);
    end loop;
    extra_sessions := v_left;
    if v_diff > 0 and v_left > 0 then
      if s.prorate_mode = 'per_class' and s.single_class_cents > 0 then
        extra_cents := least(v_diff, s.single_class_cents * v_left);
      elsif v_total > 0 then
        extra_cents := round(v_diff::numeric * v_left / v_total)::int;
      end if;
    end if;
  end if;
  return next;
end;
$$;

-- ── Plazas ocupadas: también cuenta las plazas reservadas para el mes siguiente ──
create or replace function series_availability(p_studio uuid)
returns table (series_id uuid, taken_total int, taken_leaders int, taken_followers int)
language sql stable security definer set search_path = public as $$
  with seats as (
    select ms.series_id as sid, m.id as mid, ms.role
    from membership_series ms join memberships m on m.id = ms.membership_id
    where m.status = 'active' and m.studio_id = p_studio
    union
    select x.sid, m.id, case when cs.uses_roles then coalesce(m.next_role, 'follower'::dance_role) else 'none'::dance_role end
    from memberships m
    cross join lateral unnest(m.next_series) as x(sid)
    join class_series cs on cs.id = x.sid
    where m.status = 'active' and m.studio_id = p_studio and m.next_series is not null
  )
  select cs.id,
         count(distinct s.mid)::int,
         count(distinct s.mid) filter (where s.role = 'leader')::int,
         count(distinct s.mid) filter (where s.role = 'follower')::int
  from class_series cs
  left join seats s on s.sid = cs.id
  where cs.studio_id = p_studio
  group by cs.id;
$$;
grant execute on function series_availability(uuid) to anon, authenticated;

-- Ocupación de un día concreto: desde change_from cuenta el conjunto nuevo
create or replace function date_taken(p_series uuid, p_date date)
returns table (total int, leaders int, followers int)
language sql stable security definer set search_path = public as $$
  with people as (
    select ms.role from membership_series ms join memberships m on m.id = ms.membership_id
    where ms.series_id = p_series and m.status = 'active'
      and m.starts_on <= p_date and (m.ends_on is null or m.ends_on >= p_date)
      and (m.change_from is null or p_date < m.change_from)
      and not exists (select 1 from class_absences a
                      where a.membership_id = m.id and a.series_id = p_series and a.class_date = p_date)
    union all
    select case when cs.uses_roles then coalesce(m.next_role, 'follower'::dance_role) else 'none'::dance_role end
    from memberships m join class_series cs on cs.id = p_series
    where m.status = 'active' and m.change_from is not null and p_date >= m.change_from
      and p_series = any(m.next_series)
      and (m.ends_on is null or m.ends_on >= p_date)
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

-- ── Comprar o cambiar el abono ──
create or replace function create_membership(p_studio uuid, p_series uuid[], p_role dance_role, p_auto_renew boolean, p_start date default null)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := auth.uid();
  v_n int := coalesce(array_length(p_series, 1), 0);
  s studios;
  v_fee int;
  v_auto boolean;
  v_old uuid;
  v_plan uuid;
  v_membership uuid;
  v_role dance_role;
  v_taken int;
  v_cap int;
  r record;
  v_q record;
  v_c record;
  v_same boolean;
begin
  if v_user is null then
    raise exception 'Necesitas iniciar sesión';
  end if;
  if v_n = 0 then
    raise exception 'Elige al menos una clase';
  end if;
  if p_role not in ('leader', 'follower') then
    raise exception 'Rol no válido';
  end if;

  select * into s from studios where id = p_studio;
  if s.id is null then
    raise exception 'Estudio no encontrado';
  end if;
  v_auto := case s.renewal_mode when 'auto' then true when 'manual' then false else coalesce(p_auto_renew, false) end;
  v_fee := case when enrollment_due_for(p_studio, v_user) then s.enrollment_fee_cents else 0 end;

  if (select count(*) from class_series where id = any(p_series) and studio_id = p_studio and active) <> v_n then
    raise exception 'Alguna clase ya no está disponible';
  end if;

  select id into v_old
  from memberships
  where studio_id = p_studio and user_id = v_user and status = 'active'
  limit 1;

  for r in
    select * from class_series
    where id = any(p_series) and studio_id = p_studio
    order by id
    for update
  loop
    v_role := case when r.uses_roles then p_role else 'none'::dance_role end;

    -- Plazas de otros: las de ahora y las reservadas para el mes siguiente
    select count(distinct t.mid) into v_taken from (
      select m.id as mid
      from membership_series ms join memberships m on m.id = ms.membership_id
      where ms.series_id = r.id and m.status = 'active'
        and (v_old is null or m.id <> v_old)
        and (not r.uses_roles or ms.role = v_role)
      union
      select m.id
      from memberships m
      where m.status = 'active' and r.id = any(m.next_series)
        and (v_old is null or m.id <> v_old)
        and (not r.uses_roles or coalesce(m.next_role, 'follower'::dance_role) = v_role)
    ) t;

    v_cap := case
      when not r.uses_roles then r.capacity
      when v_role = 'leader' then r.capacity_leaders
      else r.capacity_followers
    end;

    if v_taken >= v_cap then
      raise exception 'La clase «%» ya no tiene plazas', r.name;
    end if;
  end loop;

  v_plan := pick_plan(p_studio, v_n);
  if v_plan is null then
    raise exception 'El estudio todavía no tiene abonos configurados';
  end if;

  -- ¿Es un cambio a mitad de periodo?
  select * into v_c from quote_change(p_studio, p_series);
  if v_old is not null and v_c.is_change then
    v_same := cardinality(v_c.added) = 0 and cardinality(v_c.removed) = 0
              and p_role = coalesce((select ms.role from membership_series ms
                                     where ms.membership_id = v_old and ms.role <> 'none' limit 1), p_role);
    if v_same then
      -- Vuelve a lo que ya tenía: se anula el cambio programado
      update memberships set next_series = null, next_role = null, change_from = null, auto_renew = v_auto
      where id = v_old;
      return v_old;
    end if;

    if v_c.added_now then
      insert into membership_series (membership_id, series_id, role)
      select v_old, cs.id, case when cs.uses_roles then p_role else 'none'::dance_role end
      from class_series cs
      where cs.id = any(v_c.added)
      on conflict do nothing;
      if v_c.extra_cents > 0 then
        insert into membership_payments (membership_id, studio_id, period_start, period_end, amount_cents, method, status)
        values (v_old, p_studio, (now() at time zone coalesce(s.timezone, 'Europe/Madrid'))::date,
                v_c.change_from - 1, v_c.extra_cents, 'school', 'pending');
      end if;
    end if;

    update memberships
    set next_series = p_series, next_role = p_role, change_from = v_c.change_from, auto_renew = v_auto
    where id = v_old;
    update studio_students set default_role = p_role where studio_id = p_studio and user_id = v_user;
    return v_old;
  end if;

  -- Compra nueva (o corrección del abono que empieza hoy / más adelante)
  select * into v_q from quote_membership(p_studio, p_series, p_start);

  if v_old is not null then
    update memberships set status = 'cancelled', ends_on = current_date where id = v_old;
  end if;

  insert into profiles (user_id) values (v_user) on conflict do nothing;
  insert into studio_students (studio_id, user_id, default_role)
  values (p_studio, v_user, p_role)
  on conflict (studio_id, user_id) do update set default_role = excluded.default_role;

  insert into memberships (studio_id, user_id, plan_id, status, starts_on, ends_on, auto_renew, enrollment_fee_cents,
                           period_cents, period_sessions)
  values (
    p_studio, v_user, v_plan, 'active', v_q.start_on,
    case when v_auto then null else v_q.period_end end,
    v_auto, v_fee,
    case when v_old is null then v_q.first_cents end,
    v_q.sessions_left
  )
  returning id into v_membership;

  insert into membership_series (membership_id, series_id, role)
  select v_membership, cs.id, case when cs.uses_roles then p_role else 'none'::dance_role end
  from class_series cs
  where cs.id = any(p_series);

  return v_membership;
end;
$$;

-- ── Cada noche: aplicar los cambios que tocan ──
create or replace function apply_membership_changes() returns int
language plpgsql security definer set search_path = public as $$
declare
  m record;
  v_count int := 0;
begin
  for m in
    select mb.*, coalesce(st.timezone, 'Europe/Madrid') as tz
    from memberships mb join studios st on st.id = mb.studio_id
    where mb.status = 'active' and mb.change_from is not null
      and mb.change_from <= (now() at time zone coalesce(st.timezone, 'Europe/Madrid'))::date
  loop
    delete from membership_series where membership_id = m.id;
    insert into membership_series (membership_id, series_id, role)
    select m.id, cs.id, case when cs.uses_roles then coalesce(m.next_role, 'follower'::dance_role) else 'none'::dance_role end
    from class_series cs
    where cs.id = any(m.next_series);
    update memberships
    set plan_id = coalesce(pick_plan(m.studio_id, cardinality(m.next_series)), plan_id),
        next_series = null, next_role = null, change_from = null
    where id = m.id;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;
revoke execute on function apply_membership_changes() from public, anon, authenticated;

do $$
begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'apply-plan-changes';
  perform cron.schedule('apply-plan-changes', '1 * * * *', 'select public.apply_membership_changes()');
exception when others then
  raise notice 'pg_cron no disponible (%): ejecuta select apply_membership_changes() cada día.', sqlerrm;
end $$;

-- ── Renovar a mano: el mes siguiente se cobra con las clases nuevas ──
create or replace function renew_my_membership(p_studio uuid) returns date
language plpgsql security definer set search_path = public as $$
declare
  m memberships;
  s studios;
  v_n int;
  v_plan plans;
  v_start date;
  v_end date;
begin
  select * into s from studios where id = p_studio;
  select * into m from memberships
  where studio_id = p_studio and user_id = auth.uid() and status = 'active'
  limit 1;
  if m.id is null then
    raise exception 'No tienes un abono activo';
  end if;
  if m.ends_on is null then
    raise exception 'Tu abono ya se renueva solo';
  end if;
  if m.ends_on > current_date + 15 then
    raise exception 'Todavía es pronto para renovar';
  end if;

  v_n := coalesce(cardinality(m.next_series), (select count(*) from membership_series where membership_id = m.id));
  select * into v_plan from plans where id = pick_plan(p_studio, v_n);
  v_start := m.ends_on + 1;
  v_end := case when s.abono_period = 'calendar'
    then (date_trunc('month', v_start) + interval '1 month' - interval '1 day')::date
    else (v_start + interval '1 month')::date end;

  update memberships set ends_on = v_end where id = m.id;
  insert into membership_payments (membership_id, studio_id, period_start, period_end, amount_cents, method, status)
  values (m.id, p_studio, v_start, v_end, coalesce(v_plan.price_cents, 0), 'school', 'pending');
  return v_end;
end;
$$;

revoke execute on function membership_next_start(uuid) from public, anon;
grant execute on function membership_next_start(uuid) to authenticated;
grant execute on function quote_change(uuid, uuid[]) to authenticated;
grant execute on function create_membership(uuid, uuid[], dance_role, boolean, date) to authenticated;
grant execute on function renew_my_membership(uuid) to authenticated;
