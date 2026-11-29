-- 0032 · Cabinet del profesor
--  · La escuela indica en cada clase quién la da (class_series.teacher_ids → teachers).
--  · Da acceso a un profesor con su email (teacher_access). Al entrar con ese email,
--    ve solo SUS clases: lista del día, quién viene, quién recupera… y marca asistencia.
--    No ve contactos, pagos ni ajustes.
--  · Importante: is_studio_staff deja de incluir a los profesores (antes, cualquier fila de
--    studio_staff daba acceso a todo).
-- Se puede ejecutar varias veces.

alter table class_series add column if not exists teacher_ids uuid[] not null default '{}';

-- Email de acceso del profesor: tabla aparte (la tabla teachers es pública)
create table if not exists teacher_access (
  teacher_id uuid primary key references teachers(id) on delete cascade,
  studio_id  uuid not null references studios(id) on delete cascade,
  email      text not null,
  user_id    uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists teacher_access_email on teacher_access (lower(email));
alter table teacher_access enable row level security;
drop policy if exists "staff teacher access" on teacher_access;
create policy "staff teacher access" on teacher_access for all
  using (is_studio_staff(studio_id)) with check (is_studio_staff(studio_id));
drop policy if exists "own teacher access" on teacher_access;
create policy "own teacher access" on teacher_access for select using (user_id = auth.uid());
grant select, insert, update, delete on teacher_access to authenticated;

-- El equipo de la escuela = dueños y administradores (los profesores, no)
create or replace function is_studio_staff(sid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select is_platform_admin()
      or exists (select 1 from studio_staff where studio_id = sid and user_id = auth.uid() and role <> 'teacher');
$$;

-- Al entrar: enlaza las invitaciones de profesor que coinciden con el email de la cuenta
create or replace function claim_teacher() returns int
language plpgsql security definer set search_path = public as $$
declare
  v_email text;
  v_n int;
begin
  select lower(email) into v_email from auth.users where id = auth.uid();
  if v_email is null then
    return 0;
  end if;
  update teacher_access set user_id = auth.uid()
  where lower(email) = v_email and (user_id is null or user_id <> auth.uid());
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

-- Ids de profesor de quien llama en esa escuela
create or replace function my_teacher_ids(p_studio uuid) returns uuid[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(ta.teacher_id), '{}')
  from teacher_access ta join teachers t on t.id = ta.teacher_id and t.active
  where ta.studio_id = p_studio and ta.user_id = auth.uid();
$$;

create or replace function is_studio_teacher(p_studio uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select cardinality(my_teacher_ids(p_studio)) > 0;
$$;

-- Lista del día de las clases del profesor (sin emails ni teléfonos).
-- p_teacher: la escuela puede ver la pantalla de un profe («Ver como profe»).
drop function if exists teacher_day(uuid, date);
create or replace function teacher_day(p_studio uuid, p_date date, p_teacher uuid default null)
returns table (
  series_id uuid, class_name text, level text, start_time time, room text, uses_roles boolean,
  cancelled boolean, user_id uuid, attendance_id uuid, person text, role dance_role, both_roles boolean,
  kind text, going boolean, absent boolean, present boolean
)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare
  v_mine uuid[] := my_teacher_ids(p_studio);
begin
  if p_teacher is not null and is_studio_staff(p_studio) then
    v_mine := array[p_teacher];
  end if;
  if cardinality(v_mine) = 0 then
    raise exception 'Sin permiso';
  end if;
  return query
  with s as (
    select cs.* from class_series cs
    where cs.studio_id = p_studio and cs.active
      and cs.weekday = extract(isodow from p_date)
      and cs.starts_on <= p_date and (cs.ends_on is null or cs.ends_on >= p_date)
      and cs.teacher_ids && v_mine
  ),
  mem as (
    select distinct on (x.sid, m.user_id) x.sid, m.user_id, x.role, m.both_roles, m.id as mid, 'abono'::text as kind
    from memberships m
    cross join lateral (
      select ms.series_id as sid, ms.role from membership_series ms
      where ms.membership_id = m.id and (m.change_from is null or p_date < m.change_from)
      union all
      select n.sid, coalesce(m.next_role, 'follower'::dance_role)
      from unnest(m.next_series) as n(sid)
      where m.change_from is not null and p_date >= m.change_from
    ) x
    where m.studio_id = p_studio and m.status = 'active' and m.user_id is not null
      and m.starts_on <= p_date and (m.ends_on is null or m.ends_on >= p_date)
      and x.sid in (select id from s)
    order by x.sid, m.user_id, m.created_at desc
  ),
  people as (
    select mem.sid, mem.user_id,
           case when (select uses_roles from s where s.id = mem.sid) then mem.role else 'none'::dance_role end as role,
           mem.both_roles, mem.kind,
           exists (select 1 from class_absences a where a.membership_id = mem.mid and a.series_id = mem.sid and a.class_date = p_date) as absent
    from mem
    union all
    select t.series_id, t.user_id, t.role, false, 'prueba', false
    from trial_bookings t
    where t.studio_id = p_studio and t.class_date = p_date and t.status <> 'cancelled' and t.series_id in (select id from s)
    union all
    select a.used_series, a.user_id, a.role, false, 'recupera', false
    from class_absences a
    where a.used_date = p_date and a.used_series in (select id from s)
  )
  select s.id, s.name, s.level, s.start_time, r.name, s.uses_roles,
         exists (select 1 from class_cancellations cc where cc.studio_id = p_studio
                 and (cc.series_id = s.id or cc.series_id is null) and p_date between cc.date_from and cc.date_to),
         p.user_id, a.id, coalesce(nullif(pr.full_name, ''), split_part(pr.email, '@', 1), 'Alumno'),
         p.role, coalesce(p.both_roles, false), p.kind,
         (select rv.going from class_rsvp rv where rv.series_id = s.id and rv.class_date = p_date and rv.user_id = p.user_id),
         p.absent, a.present
  from s
  left join rooms r on r.id = s.room_id
  left join people p on p.sid = s.id
  left join profiles pr on pr.user_id = p.user_id
  left join class_attendance a on a.series_id = s.id and a.class_date = p_date and a.user_id = p.user_id
  order by s.start_time, s.name, 10;
end;
$$;

create or replace function teacher_set_attendance(p_series uuid, p_date date, p_user uuid, p_present boolean)
returns void
language plpgsql security definer set search_path = public as $$
declare
  cs class_series;
begin
  select * into cs from class_series where id = p_series;
  if cs.id is null or not (cs.teacher_ids && my_teacher_ids(cs.studio_id)) then
    raise exception 'Sin permiso';
  end if;
  if p_present is null then
    delete from class_attendance where series_id = p_series and class_date = p_date and user_id = p_user;
  else
    insert into class_attendance (studio_id, series_id, class_date, user_id, present, marked_by)
    values (cs.studio_id, p_series, p_date, p_user, p_present, auth.uid())
    on conflict (series_id, class_date, user_id)
    do update set present = excluded.present, marked_by = excluded.marked_by, marked_at = now();
  end if;
  update trial_bookings set status = case when p_present then 'attended' else 'booked' end
  where series_id = p_series and class_date = p_date and user_id = p_user and status <> 'cancelled';
end;
$$;

revoke execute on function claim_teacher() from public, anon;
revoke execute on function my_teacher_ids(uuid) from public, anon;
revoke execute on function is_studio_teacher(uuid) from public, anon;
revoke execute on function teacher_day(uuid, date, uuid) from public, anon;
revoke execute on function teacher_set_attendance(uuid, date, uuid, boolean) from public, anon;
grant execute on function claim_teacher() to authenticated;
grant execute on function my_teacher_ids(uuid) to authenticated;
grant execute on function is_studio_teacher(uuid) to authenticated;
grant execute on function teacher_day(uuid, date, uuid) to authenticated;
grant execute on function teacher_set_attendance(uuid, date, uuid, boolean) to authenticated;
