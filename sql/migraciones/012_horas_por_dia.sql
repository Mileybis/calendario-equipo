-- =====================================================================
--  Hybrid Work Planner — días variados: horas en oficina y en remoto
--  Supabase → SQL Editor → New query → pegar todo → Run
-- =====================================================================
--  Solo agrega: ningún día guardado cambia.
--    X = Variado. horas_remoto guarda las horas en remoto (1 a 7);
--        el resto de las 8 horas es oficina.
--  Antes de cambiar, guarda una copia del calendario en el esquema
--  "respaldos", que la aplicación no puede leer.

create schema if not exists respaldos;
revoke all on schema respaldos from public, anon, authenticated;
create table if not exists respaldos.schedule_20261207 as table public.schedule;

alter table public.schedule add column if not exists horas_remoto smallint;
alter table public.schedule drop constraint if exists schedule_status_check;
alter table public.schedule add constraint schedule_status_check
  check (status in ('R','O','X','V','I','E','P','VL'));
alter table public.schedule drop constraint if exists schedule_horas_check;
alter table public.schedule add constraint schedule_horas_check
  check (status <> 'X' or coalesce(horas_remoto, 0) between 1 and 7);
