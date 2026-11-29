-- Qué migraciones faltan por ejecutar en Supabase.
-- Pégalo en SQL Editor → Run. Sale una fila por migración: «falta» = hay que ejecutarla.
select m.n as migracion, case when m.ok then 'ok' else 'FALTA' end as estado
from (values
  ('0008_trial_class',      to_regclass('public.trial_bookings') is not null),
  ('0009_branding',         exists (select 1 from information_schema.columns where table_name = 'studios' and column_name = 'accent_color')),
  ('0010_superadmin',       to_regclass('public.platform_admins') is not null),
  ('0011_private_lessons',  to_regclass('public.private_bookings') is not null),
  ('0012_student_account',  to_regprocedure('public.expire_memberships()') is not null),
  ('0013_attendance',       to_regclass('public.class_attendance') is not null),
  ('0014_private_slot_step',exists (select 1 from information_schema.columns where table_name = 'studios' and column_name = 'private_slot_step')),
  ('0015_manual_students',  exists (select 1 from information_schema.columns where table_name = 'memberships' and column_name = 'guest_name')),
  ('0016_full_pass',        exists (select 1 from pg_proc where proname = 'pick_plan')),
  ('0017_contact_email',    exists (select 1 from information_schema.columns where table_name = 'studios' and column_name = 'contact_email')),
  ('0018_my_attendance',    exists (select 1 from pg_policies where tablename = 'class_attendance' and policyname = 'own attendance via membership')),
  ('0019_cancellations',    to_regclass('public.class_cancellations') is not null),
  ('0020_paid_at_school',   exists (select 1 from pg_proc where proname = 'set_my_next_payment')),
  ('0021_calendar_month',   exists (select 1 from information_schema.columns where table_name = 'studios' and column_name = 'abono_period')),
  ('0022_renewals',         to_regclass('public.membership_payments') is not null),
  ('0023_rsvp_test_mode',   to_regclass('public.class_rsvp') is not null),
  ('0024_push',             to_regclass('public.push_subscriptions') is not null),
  ('0025_notifications',    to_regclass('public.notifications') is not null),
  ('0026_recoveries_both',  to_regclass('public.class_absences') is not null),
  ('0027_room_rental',      to_regclass('public.room_bookings') is not null),
  ('0028_plan_changes',     exists (select 1 from information_schema.columns where table_name = 'studios' and column_name = 'change_mode')),
  ('0029_room_details',     exists (select 1 from information_schema.columns where table_name = 'rooms' and column_name = 'photos')),
  ('0030_room_hours',       exists (select 1 from information_schema.columns where table_name = 'rooms' and column_name = 'rent_hours')),
  ('0031_room_notices',     exists (select 1 from information_schema.columns where table_name = 'studios' and column_name = 'rent_payment_info')),
  ('0032_teachers',         to_regclass('public.teacher_access') is not null)
) as m(n, ok)
order by m.n;
