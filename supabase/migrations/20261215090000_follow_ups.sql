-- "Leave your number" on the calculator's no page (2026-12-11; vault brief
-- q3-qualifying-funnel-brief, "Added 2026-12-11"; contract docs/calculator.md, "follow_up").
-- One follow-up per calculation, written only by the `calculator` function (as postgres) and
-- replaced when sent again. Staff read them under RLS and, through two functions, mark one
-- contacted (who, when) or delete it. It goes with its calculation: a calculation no enquiry holds
-- is deleted after 13 months by private.purge_landing_sessions, and the follow-up with it
-- (cascade); nothing purges a calculation with a follow-up earlier. Nothing is sent to the
-- customer. Anon: nothing.

create table public.calculation_follow_ups (
  calculation_id uuid primary key references public.calculations (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80 and name !~ '[[:cntrl:]]'),
  phone text check (phone is null or (char_length(phone) between 5 and 30
    and phone ~ '^[0-9 +().-]+$' and char_length(regexp_replace(phone, '[^0-9]', '', 'g')) >= 5)),
  email text check (email is null or (char_length(email) <= 254 and email ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$')),
  get_in_touch text not null check (get_in_touch in ('3m', '6m', '12m')),
  note text check (note is null or char_length(note) <= 500),
  created_at timestamptz not null default now(),
  contacted_at timestamptz,
  contacted_by uuid,
  contacted_by_name text,
  check (phone is not null or email is not null)
);
create index calculation_follow_ups_open on public.calculation_follow_ups (created_at) where contacted_at is null;
comment on table public.calculation_follow_ups is
  'Asked on the calculator''s no page to be contacted later. Personal data: deleted with the calculation (13 months) or by staff.';

revoke all on table public.calculation_follow_ups from public, anon, authenticated;
grant select on table public.calculation_follow_ups to authenticated;
grant select, insert, update, delete on table public.calculation_follow_ups to service_role;
alter table public.calculation_follow_ups enable row level security;
create policy "staff read follow-ups" on public.calculation_follow_ups
  for select to authenticated using ((select public.is_staff()));

-- Mark one contacted (or not, to undo a slip).
create function public.mark_follow_up_contacted(p_calculation_id uuid, p_contacted boolean default true)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_staff() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  update public.calculation_follow_ups
  set contacted_at = case when p_contacted then now() end,
      contacted_by = case when p_contacted then (select auth.uid()) end,
      contacted_by_name = case when p_contacted
        then (select display_name from public.staff where user_id = (select auth.uid())) end
  where calculation_id = p_calculation_id;
  if not found then
    raise exception 'follow-up not found' using errcode = 'P0002';
  end if;
end;
$$;
revoke all on function public.mark_follow_up_contacted(uuid, boolean) from public, anon, authenticated;
grant execute on function public.mark_follow_up_contacted(uuid, boolean) to authenticated;

-- Delete one (the calculation stays).
create function public.delete_follow_up(p_calculation_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_staff() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  delete from public.calculation_follow_ups where calculation_id = p_calculation_id;
  if not found then
    raise exception 'follow-up not found' using errcode = 'P0002';
  end if;
end;
$$;
revoke all on function public.delete_follow_up(uuid) from public, anon, authenticated;
grant execute on function public.delete_follow_up(uuid) to authenticated;
