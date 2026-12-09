-- =====================================================================
-- TIME CONTROL — Esquema do banco (Supabase / PostgreSQL)
-- Execute no SQL Editor do Supabase. Todas as tabelas usam RLS:
-- cada usuário só enxerga e altera os próprios dados.
--
-- Entidades:
--  1. profiles              (usuários)            8. overtime_payments   (view sobre hour_movements)
--  2. work_settings         (config. jornada)     9. finance_settings
--  3. time_entries          (registros de ponto) 10. advances            (view sobre monthly_payments)
--  4. calendar_days         (view calendário)    11. monthly_payments
--  5. day_overrides         (feriados/folgas)    12. month_closings
--  6. hour_movements        (banco de horas)     13. notification_logs
--  7. compensations         (view sobre hour_movements)
-- =====================================================================

create extension if not exists "pgcrypto";

-- 1. Usuários ----------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text,
  created_at timestamptz not null default now()
);

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id) values (new.id) on conflict do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- 2. Configurações de jornada / escala / tolerâncias / alarmes ------------
create table if not exists public.work_settings (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  user_name text,
  schedule jsonb not null,    -- entrada, almoço, saída, dailyMinutes, workDays (5x2), perWeekday, startDate
  tolerance jsonb not null,   -- perMarkMinutes, dailyMinutes, rounding, roundingStep
  alarms jsonb not null,      -- enabled, beforeMinutes, afterMinutes, perWeekdayExit, days
  ui jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  constraint schedule_daily_minutes check ((schedule->>'dailyMinutes')::int between 1 and 1440)
);

-- 9. Configurações financeiras -------------------------------------------
create table if not exists public.finance_settings (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  gross_salary numeric(12,2) not null default 3200 check (gross_salary >= 0),
  divisor numeric(8,2) not null default 220 check (divisor > 0),
  overtime_percent numeric(6,2) not null default 50 check (overtime_percent >= 0),
  advance_percent numeric(5,2) not null default 40 check (advance_percent between 0 and 100),
  include_overtime_in_advance boolean not null default false,
  advance_day int not null default 15 check (advance_day between 1 and 31),
  payment_day int not null default 0 check (payment_day between 0 and 31),
  updated_at timestamptz not null default now()
);

-- 3. Registros de ponto (um por dia) --------------------------------------
create table if not exists public.time_entries (
  id uuid primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  date date not null,
  entry text check (entry ~ '^([01]\d|2[0-3]):[0-5]\d$'),
  lunch_out text check (lunch_out ~ '^([01]\d|2[0-3]):[0-5]\d$'),
  lunch_in text check (lunch_in ~ '^([01]\d|2[0-3]):[0-5]\d$'),
  exit text check (exit ~ '^([01]\d|2[0-3]):[0-5]\d$'),
  notes text not null default '',
  debit_as_compensation boolean not null default false,
  corrections jsonb not null default '[]'::jsonb,   -- auditoria: {at, field, from, to, reason}
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted boolean not null default false,
  unique (user_id, date)                            -- impede registros duplicados
);

-- 5. Feriados, férias, afastamentos e folgas -----------------------------
create table if not exists public.day_overrides (
  id uuid primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  date date not null,
  type text not null check (type in ('holiday','vacation','leave','dayoff','compensation','workday')),
  description text not null default '',
  expected_minutes int check (expected_minutes between 0 and 1440),
  recurring boolean default false,
  updated_at timestamptz not null default now(),
  deleted boolean not null default false,
  unique (user_id, date)
);

-- 6. Movimentações do banco de horas --------------------------------------
create table if not exists public.hour_movements (
  id uuid primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  date date not null,
  type text not null check (type in ('adjust_credit','adjust_debit','compensation','payment')),
  minutes int not null check (minutes > 0),
  justification text not null,
  status text not null check (status in ('pending','approved','paid','cancelled','applied')),
  competence text check (competence ~ '^\d{4}-\d{2}$'),
  percent numeric(6,2),
  target text check (target in ('advance','final')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted boolean not null default false,
  constraint payment_requires_competence check (type <> 'payment' or competence is not null)
);
create index if not exists hour_movements_user_competence on public.hour_movements(user_id, competence);

-- Horas pagas são imutáveis (não podem voltar a "aprovadas" nem ser excluídas)
create or replace function public.protect_paid_movements() returns trigger language plpgsql as $$
begin
  if old.status = 'paid' and (new.status <> 'paid' or new.minutes <> old.minutes or new.deleted) then
    raise exception 'Horas já pagas não podem ser alteradas';
  end if;
  return new;
end $$;
drop trigger if exists trg_protect_paid on public.hour_movements;
create trigger trg_protect_paid before update on public.hour_movements
  for each row execute function public.protect_paid_movements();

-- 7. Compensações / 8. Pagamentos de horas extras (views) -----------------
create or replace view public.compensations with (security_invoker = true) as
  select * from public.hour_movements where type = 'compensation' and not deleted;
create or replace view public.overtime_payments with (security_invoker = true) as
  select * from public.hour_movements where type = 'payment' and not deleted;

-- 11. Pagamentos mensais (competência) ------------------------------------
create table if not exists public.monthly_payments (
  id uuid primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  month text not null check (month ~ '^\d{4}-\d{2}$'),
  gross_salary numeric(12,2) not null check (gross_salary >= 0),
  divisor numeric(8,2) not null check (divisor > 0),
  advance_percent numeric(5,2) not null check (advance_percent between 0 and 100),
  include_overtime_in_advance boolean not null default false,
  advance_discounts jsonb not null default '[]'::jsonb,
  advance_received numeric(12,2),
  advance_received_at timestamptz,
  inss numeric(12,2) not null default 0,
  irrf numeric(12,2) not null default 0,
  other_discounts jsonb not null default '[]'::jsonb,
  benefits jsonb not null default '[]'::jsonb,
  adjustments jsonb not null default '[]'::jsonb,
  final_received numeric(12,2),
  final_received_at timestamptz,
  notes text not null default '',
  updated_at timestamptz not null default now(),
  deleted boolean not null default false,
  unique (user_id, month)
);

-- 10. Adiantamentos (view) -------------------------------------------------
create or replace view public.advances with (security_invoker = true) as
  select id, user_id, month, gross_salary, advance_percent,
         round(gross_salary * advance_percent / 100, 2) as base_amount,
         include_overtime_in_advance, advance_discounts, advance_received, advance_received_at
  from public.monthly_payments where not deleted;

-- 12. Fechamentos mensais ---------------------------------------------------
create table if not exists public.month_closings (
  id uuid primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  month text not null check (month ~ '^\d{4}-\d{2}$'),
  status text not null check (status in ('closed','reopened')),
  closed_at timestamptz not null,
  summary jsonb not null,      -- snapshot dos totais (saldo anterior, créditos, débitos, compensações, pagas, saldo final)
  rows jsonb not null,         -- snapshot das linhas do relatório
  history jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now(),
  deleted boolean not null default false,
  unique (user_id, month)
);

-- 13. Histórico de notificações --------------------------------------------
create table if not exists public.notification_logs (
  id uuid primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  key text not null,
  date date not null,
  kind text not null check (kind in ('before','after')),
  scheduled_for text,
  fired_at timestamptz not null,
  channel text not null,
  updated_at timestamptz not null default now(),
  deleted boolean not null default false,
  unique (user_id, key)                         -- impede notificações duplicadas
);

-- 4. Calendário (view: dias com registro ou exceção) ----------------------
create or replace view public.calendar_days with (security_invoker = true) as
  select coalesce(e.user_id, o.user_id) as user_id,
         coalesce(e.date, o.date) as date,
         o.type as override_type, o.description,
         (e.id is not null and not e.deleted) as has_entry
  from public.time_entries e
  full outer join public.day_overrides o on o.user_id = e.user_id and o.date = e.date and not o.deleted;

-- RLS -------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['work_settings','finance_settings','time_entries','day_overrides','hour_movements',
                           'monthly_payments','month_closings','notification_logs'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists own_rows on public.%I', t);
    execute format('create policy own_rows on public.%I for all using (auth.uid() = user_id) with check (auth.uid() = user_id)', t);
  end loop;
end $$;

alter table public.profiles enable row level security;
drop policy if exists own_profile on public.profiles;
create policy own_profile on public.profiles for all using (auth.uid() = id) with check (auth.uid() = id);
