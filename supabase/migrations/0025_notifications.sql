-- «Mis avisos»: cada aviso (push o email) queda guardado para el alumno, para leerlo después.

create table if not exists notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  studio_id uuid references studios(id) on delete cascade,
  title text not null,
  body text,
  url text,
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index if not exists notifications_user_idx on notifications (user_id, created_at desc);

alter table notifications enable row level security;
drop policy if exists "own notifications" on notifications;
create policy "own notifications" on notifications for select using (user_id = auth.uid());
drop policy if exists "own notifications update" on notifications;
create policy "own notifications update" on notifications for update using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "own notifications insert" on notifications;
create policy "own notifications insert" on notifications for insert with check (user_id = auth.uid());
drop policy if exists "own notifications delete" on notifications;
create policy "own notifications delete" on notifications for delete using (user_id = auth.uid());
grant select, insert, update, delete on notifications to authenticated;

-- Aviso a todos los apuntados a una clase ese día (personal de la escuela)
create or replace function notify_class(p_series uuid, p_date date, p_title text, p_body text, p_url text)
returns int language plpgsql security definer set search_path = public as $$
declare
  v_studio uuid;
  n int;
begin
  select studio_id into v_studio from class_series where id = p_series;
  if v_studio is null or not is_studio_staff(v_studio) then
    raise exception 'Sin permiso';
  end if;
  insert into notifications (user_id, studio_id, title, body, url)
  select u, v_studio, p_title, p_body, p_url from (
    select m.user_id u from memberships m
    join membership_series ms on ms.membership_id = m.id and ms.series_id = p_series
    where m.status = 'active' and m.user_id is not null
      and m.starts_on <= p_date and (m.ends_on is null or m.ends_on >= p_date)
    union
    select tb.user_id from trial_bookings tb
    where tb.series_id = p_series and tb.class_date = p_date and tb.status <> 'cancelled'
  ) x;
  get diagnostics n = row_count;
  return n;
end;
$$;
grant execute on function notify_class(uuid, date, text, text, text) to authenticated;

-- Aviso al alumno de un abono (personal de la escuela), p. ej. «Ya tienes tu plaza»
create or replace function notify_membership(p_membership uuid, p_title text, p_body text, p_url text)
returns void language plpgsql security definer set search_path = public as $$
declare
  m memberships;
begin
  select * into m from memberships where id = p_membership;
  if m.id is null or not is_studio_staff(m.studio_id) then
    raise exception 'Sin permiso';
  end if;
  if m.user_id is not null then
    insert into notifications (user_id, studio_id, title, body, url) values (m.user_id, m.studio_id, p_title, p_body, p_url);
  end if;
end;
$$;
grant execute on function notify_membership(uuid, text, text, text) to authenticated;

-- Avisos de los recordatorios diarios (con la clave del cron)
create or replace function cron_notify_membership(p_secret text, p_membership uuid, p_title text, p_body text, p_url text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_secret is null or p_secret <> (select x.value from app_secrets x where x.name = 'cron') then
    raise exception 'Sin permiso';
  end if;
  insert into notifications (user_id, studio_id, title, body, url)
  select m.user_id, m.studio_id, p_title, p_body, p_url from memberships m
  where m.id = p_membership and m.user_id is not null;
end;
$$;
grant execute on function cron_notify_membership(text, uuid, text, text, text) to anon, authenticated;
