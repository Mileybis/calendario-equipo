-- =====================================================================
--  Hybrid Work Planner — horas de Evento y Voluntariado
--  Supabase → SQL Editor → New query → pegar todo → Run
-- =====================================================================
--  Solo agrega una columna: ningún día guardado cambia.
--    horas_actividad = horas del evento o voluntariado (1 a 8).
--    Vacío = día completo (8 horas), como los días guardados hasta ahora.
--  Si el resto del día es en remoto, esas horas van en horas_remoto;
--  si no, el resto es oficina.

create table if not exists respaldos.schedule_20261207b as table public.schedule;
alter table public.schedule add column if not exists horas_actividad smallint;
alter table public.schedule drop constraint if exists schedule_actividad_check;
alter table public.schedule add constraint schedule_actividad_check
  check (horas_actividad between 1 and 8);
