-- "Call now" on the website (2026-12-11, vault brief q3-call-now-and-phone-enquiries-brief, slice
-- 1; contract docs/call-now.md). Each tap on the button is counted: the page path, the server's
-- time and the five campaign tags. No address, device or session id, nothing personal. Written
-- only by the call-now function (as postgres); staff read; anon nothing (the five stay five).
-- Deleted after 13 months with the landing sessions.

create table public.call_now_taps (
  id uuid primary key default gen_random_uuid(),
  tapped_at timestamptz not null default now(),
  path text not null check (char_length(path) between 1 and 200 and path ~ '^/'
    and path !~ '[[:space:][:cntrl:]?#]'),
  utm_source text check (char_length(utm_source) between 1 and 200),
  utm_medium text check (char_length(utm_medium) between 1 and 200),
  utm_campaign text check (char_length(utm_campaign) between 1 and 200),
  utm_content text check (char_length(utm_content) between 1 and 200),
  utm_term text check (char_length(utm_term) between 1 and 200)
);
create index call_now_taps_tapped_at on public.call_now_taps (tapped_at);
comment on table public.call_now_taps is
  'Taps on the website''s Call now button: page path, time, campaign tags. Nothing personal. Kept 13 months.';

revoke all on table public.call_now_taps from public, anon, authenticated;
grant select on table public.call_now_taps to authenticated;
grant select, insert, delete on table public.call_now_taps to service_role;
alter table public.call_now_taps enable row level security;
create policy "staff read call now taps" on public.call_now_taps
  for select to authenticated using ((select public.is_staff()));

-- The tap limit per address per hour (its own bucket).
alter table public.booking_settings
  add column call_now_tap_limit_per_hour integer not null default 30
    check (call_now_tap_limit_per_hour between 5 and 500);
alter table private.rate_limit_hits drop constraint rate_limit_hits_bucket_check;
alter table private.rate_limit_hits add constraint rate_limit_hits_bucket_check
  check (bucket in ('enquiry', 'booking_write', 'booking_read', 'password_reset', 'visit', 'bridge',
    'calculator', 'call_now'));

-- 13 months, with the landing sessions and the calculations (run daily by private.run_retention).
create or replace function private.purge_landing_sessions()
returns integer
language sql
set search_path = ''
as $$
  with gone_calcs as (
    delete from public.calculations c
    where c.created_at < now() - interval '13 months'
      and not exists (select 1 from public.enquiries e where e.calculation_id = c.id)
    returning 1),
  gone_taps as (
    delete from public.call_now_taps where tapped_at < now() - interval '13 months' returning 1),
  gone as (
    delete from public.landing_sessions where started_at < now() - interval '13 months' returning 1)
  select ((select count(*) from gone) + (select count(*) from gone_calcs)
    + (select count(*) from gone_taps))::integer;
$$;
revoke all on function private.purge_landing_sessions() from public;
