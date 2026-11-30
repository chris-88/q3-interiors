-- The bridge to the Q3 estimating tool (2026-11-30; vault brief q3-estimates-house-mode-brief).
-- The estimating tool's backend calls the Edge Function `estimates-bridge` with a shared secret;
-- the function runs these private functions as postgres. Nothing here is granted to anon or
-- authenticated (the five public functions stay five).
--
-- An estimate sent from the estimating tool becomes an ordinary `estimates` row (so the stage,
-- the follow-up timing, "Get my quote" and every console screen work as they do today), marked
-- source 'q3-estimates' with the tool's estimate id and version. No email is queued: staff share
-- the tool's link themselves. A later version updates the same row (a fresh 10 days, as an updated
-- estimate gets); "viewed" and "withdrawn" add history and marks, never moving the stage back.
--
-- The kind list repeats every kind up to 20261201100000_job_plan and adds two.

alter table public.enquiry_events drop constraint enquiry_events_kind_check;
alter table public.enquiry_events
  add constraint enquiry_events_kind_check check (kind in (
    'submitted', 'status_changed', 'site_details_added', 'contact_requested',
    'booking_requested', 'booking_confirmed', 'booking_failed', 'booking_retrying',
    'email_sent', 'email_failed',
    'booking_cancelled', 'booking_rescheduled', 'calendar_updated', 'calendar_update_failed',
    'attendance_recorded', 'outcome_recorded', 'outcome_cleared',
    'details_updated', 'prepare_updated', 'photo_added', 'photo_removed',
    'chase_flagged', 'chase_updated', 'chase_cleared',
    'note_added',
    'estimate_sent', 'quote_requested',
    'call_held_early', 'visit_link_sent', 'visit_booked_by_staff',
    'quote_sent', 'quote_change_requested',
    'call_booked_by_staff',
    'plan_started', 'stage_done',
    'estimate_viewed', 'estimate_withdrawn'
  ));

alter table public.estimates
  add column source text not null default 'console' check (source in ('console', 'q3-estimates')),
  add column external_id text check (external_id is null or external_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  add column external_version integer check (external_version is null or external_version between 1 and 100000),
  add column vat_label text check (vat_label is null or char_length(vat_label) between 1 and 60),
  add column viewed_at timestamptz,
  add column withdrawn_at timestamptz,
  add constraint estimates_external_check check ((source = 'q3-estimates') = (external_id is not null));
create unique index estimates_external_id on public.estimates (external_id) where external_id is not null;
comment on column public.estimates.external_id is
  'The estimate''s id in Q3 Estimates (https://est.q3interiors.ie/#/estimates/<id>), when sent from there.';

-- One row per (estimate, version, kind) received, so a repeat changes nothing.
create table private.estimate_bridge_events (
  external_id text not null,
  version integer not null,
  kind text not null check (kind in ('sent', 'viewed', 'withdrawn')),
  enquiry_id uuid not null references public.enquiries (id) on delete cascade,
  received_at timestamptz not null default now(),
  primary key (external_id, version, kind)
);
alter table private.estimate_bridge_events enable row level security;
revoke all on table private.estimate_bridge_events from public, anon, authenticated;

-- The bridge's own rate-limit bucket.
alter table private.rate_limit_hits drop constraint rate_limit_hits_bucket_check;
alter table private.rate_limit_hits add constraint rate_limit_hits_bucket_check
  check (bucket in ('enquiry', 'booking_write', 'booking_read', 'password_reset', 'visit', 'bridge'));

-- An active staff member by sign-in email (any case), or no row.
create function private.bridge_staff(p_email text)
returns table (user_id uuid, display_name text)
language sql
stable
set search_path = ''
as $$
  select s.user_id, s.display_name
  from public.staff s
  join auth.users u on u.id = s.user_id
  where s.active and lower(u.email) = lower(btrim(coalesce(p_email, '')))
    and btrim(coalesce(p_email, '')) <> ''
  limit 1
$$;

-- What the estimating tool prefills, for an active staff member and an enquiry that exists; null
-- otherwise. Labels come from the enquiry's own form version (the function composes the summary).
create function private.bridge_prefill(p_enquiry_id uuid, p_staff_email text)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v jsonb;
begin
  if not exists (select 1 from private.bridge_staff(p_staff_email)) then
    return null;
  end if;
  select jsonb_build_object(
    'answers', e.answers,
    'site_address', e.site_details ->> 'site_address',
    'access_notes', e.site_details ->> 'access_notes',
    'prepare_details', e.prepare_details,
    'form_schema', (select f.schema from public.form_versions f
                    where f.form_id = e.form_id and f.version = e.form_version),
    'prepare_schema', (select f.schema from public.form_versions f
                       where f.form_id = 'prepare' and f.version = coalesce(e.prepare_form_version, 1))
  ) into v
  from public.enquiries e where e.id = p_enquiry_id;
  return v;
end;
$$;

-- An event from the estimating tool. Returns {status, estimate_row_id}: status is 'accepted',
-- 'duplicate' (this estimate, version and kind were already received), 'stale' (an older version
-- than the one recorded), 'not_found' (not active staff, no such enquiry, or no such estimate for
-- viewed / withdrawn), or 'bad_range'.
create function private.bridge_estimate_event(
  p_enquiry_id uuid,
  p_staff_email text,
  p_kind text,
  p_external_id text,
  p_version integer,
  p_low_cents bigint,
  p_high_cents bigint,
  p_vat_label text,
  p_at timestamptz
)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_staff record;
  v_row public.estimates;
  v_at timestamptz := least(coalesce(p_at, now()), now());
  v_low integer;
  v_high integer;
  v_price integer;
  v_percent numeric;
  v_label text := nullif(btrim(coalesce(p_vat_label, '')), '');
  v_visit uuid;
  v_after text := 'call';
  v_new boolean;
begin
  select * into v_staff from private.bridge_staff(p_staff_email);
  if not found or p_kind not in ('sent', 'viewed', 'withdrawn')
     or p_external_id is null or p_external_id !~ '^[A-Za-z0-9_-]{1,64}$'
     or p_version is null or p_version not between 1 and 100000 then
    return jsonb_build_object('status', 'not_found');
  end if;
  perform 1 from public.enquiries where id = p_enquiry_id for update;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  select * into v_row from public.estimates where external_id = p_external_id for update;
  if found and v_row.enquiry_id <> p_enquiry_id then
    return jsonb_build_object('status', 'not_found');
  end if;
  if p_kind in ('viewed', 'withdrawn') and v_row.id is null then
    return jsonb_build_object('status', 'not_found');
  end if;

  insert into private.estimate_bridge_events (external_id, version, kind, enquiry_id)
  values (p_external_id, p_version, p_kind, p_enquiry_id)
  on conflict do nothing;
  get diagnostics v_new = row_count;
  if not v_new then
    return jsonb_build_object('status', 'duplicate', 'estimate_row_id', v_row.id);
  end if;

  if p_kind = 'viewed' then
    update public.estimates set viewed_at = coalesce(viewed_at, v_at) where id = v_row.id;
    insert into public.enquiry_events (enquiry_id, kind, detail, actor_name)
    values (p_enquiry_id, 'estimate_viewed', 'Customer opened the estimate', 'Q3 Estimates');
    update public.enquiries set updated_at = now() where id = p_enquiry_id;
    return jsonb_build_object('status', 'accepted', 'estimate_row_id', v_row.id);
  end if;
  if p_kind = 'withdrawn' then
    update public.estimates set withdrawn_at = coalesce(withdrawn_at, v_at) where id = v_row.id;
    insert into public.enquiry_events (enquiry_id, kind, detail, actor_user_id, actor_name)
    values (p_enquiry_id, 'estimate_withdrawn', 'Estimate withdrawn in Q3 Estimates',
      v_staff.user_id, v_staff.display_name);
    update public.enquiries set updated_at = now() where id = p_enquiry_id;
    return jsonb_build_object('status', 'accepted', 'estimate_row_id', v_row.id);
  end if;

  -- sent: the range in whole euro (VAT included, as every Q3 estimate), the middle as the price.
  if p_low_cents is null or p_high_cents is null or p_low_cents < 0 or p_high_cents < p_low_cents then
    delete from private.estimate_bridge_events where external_id = p_external_id and version = p_version and kind = p_kind;
    return jsonb_build_object('status', 'bad_range');
  end if;
  v_low := round(p_low_cents / 100.0);
  v_high := round(p_high_cents / 100.0);
  v_price := round((v_low + v_high) / 2.0);
  if v_price not between 100 and 10000000 then
    delete from private.estimate_bridge_events where external_id = p_external_id and version = p_version and kind = p_kind;
    return jsonb_build_object('status', 'bad_range');
  end if;
  v_percent := least(30, round(((v_high - v_low) / 2.0 / v_price * 100) * 2) / 2);

  if v_row.id is not null then
    if p_version <= v_row.external_version then
      return jsonb_build_object('status', 'stale', 'estimate_row_id', v_row.id);
    end if;
    update public.estimates
    set price_eur = v_price, plus_minus_percent = v_percent, low_eur = v_low, high_eur = v_high,
        external_version = p_version, vat_label = v_label, sent_at = v_at,
        valid_until = v_at + interval '10 days', withdrawn_at = null
    where id = v_row.id;
    insert into public.enquiry_events (enquiry_id, kind, booking_id, detail, actor_user_id, actor_name)
    values (p_enquiry_id, 'estimate_sent', v_row.booking_id,
      format('Revised to €%s to €%s (version %s, from Q3 Estimates)',
        to_char(v_low, 'FM999,999,999'), to_char(v_high, 'FM999,999,999'), p_version),
      v_staff.user_id, v_staff.display_name);
    update public.enquiries set updated_at = now() where id = p_enquiry_id;
    return jsonb_build_object('status', 'accepted', 'estimate_row_id', v_row.id);
  end if;

  -- What it follows: the latest confirmed site visit that has started, else a call.
  select b.id into v_visit
  from public.bookings b join public.appointment_types t on t.id = b.appointment_type_id
  where b.enquiry_id = p_enquiry_id and b.state = 'confirmed' and t.mode = 'on_site' and b.starts_at <= now()
  order by b.starts_at desc limit 1;
  if v_visit is not null then
    v_after := 'visit';
  end if;

  insert into public.estimates (enquiry_id, booking_id, price_eur, plus_minus_percent, low_eur, high_eur,
    work_items, work_looked_at, caveats, sent_at, valid_until, created_by, created_by_name, after,
    source, external_id, external_version, vat_label)
  values (p_enquiry_id, v_visit, v_price, v_percent, v_low, v_high,
    '{}', 'As set out in your estimate.', coalesce(v_label, 'VAT included'), v_at, v_at + interval '10 days',
    v_staff.user_id, v_staff.display_name, v_after,
    'q3-estimates', p_external_id, p_version, v_label)
  returning * into v_row;
  insert into public.enquiry_events (enquiry_id, kind, booking_id, detail, actor_user_id, actor_name)
  values (p_enquiry_id, 'estimate_sent', v_visit,
    format('€%s to €%s (from Q3 Estimates)', to_char(v_low, 'FM999,999,999'), to_char(v_high, 'FM999,999,999')),
    v_staff.user_id, v_staff.display_name);
  update public.enquiries set updated_at = now() where id = p_enquiry_id;
  return jsonb_build_object('status', 'accepted', 'estimate_row_id', v_row.id);
end;
$$;

revoke all on function private.bridge_staff(text), private.bridge_prefill(uuid, text),
  private.bridge_estimate_event(uuid, text, text, text, integer, bigint, bigint, text, timestamptz)
  from public, anon, authenticated;
