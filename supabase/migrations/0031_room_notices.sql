-- 0031 · Alquiler de salas: cómo se paga y avisos al cliente
-- Se puede ejecutar varias veces.

-- Instrucciones de pago que salen en el email de confirmación (hasta que haya pago online)
alter table studios add column if not exists rent_payment_info text;

-- Móviles con avisos activados del cliente de una reserva (solo el equipo de la escuela)
create or replace function room_booking_push_subs(p_booking uuid)
returns table (endpoint text, p256dh text, auth text)
language plpgsql stable security definer set search_path = public as $$
declare
  b room_bookings;
begin
  select * into b from room_bookings where id = p_booking;
  if b.id is null or not is_studio_staff(b.studio_id) then
    raise exception 'Sin permiso';
  end if;
  return query
  select ps.endpoint, ps.p256dh, ps.auth from push_subscriptions ps where ps.user_id = b.user_id;
end;
$$;
revoke execute on function room_booking_push_subs(uuid) from public, anon;
grant execute on function room_booking_push_subs(uuid) to authenticated;
