-- The shared daily capacity (2026-12-10; vault brief q3-lead-generation-brief, section 7). One
-- person takes every appointment. A site visit uses `calls_per_visit` units (2), a call uses 1,
-- and a day holds `daily_visit_limit * calls_per_visit` units (3 x 2 = 6): 2 x visits + calls <= 6
-- over live bookings (reserved, confirming, confirmed) on that Europe/Dublin day. Before this,
-- only visits had a daily limit and calls were limited by free time alone.
--
-- Enforced where the visit limit was: private.reserve_booking (customers, and staff booking a call
-- or a visit through it) and private.reschedule_booking (customers and staff: the new day is
-- checked without the moved booking, so its old day is freed), under the same per-person, per-day
-- advisory lock, now taken for calls too, so two requests for the last units cannot both commit.
-- A cancelled booking is not live, so its units are free at once. The slot lists apply the same
-- rule (supabase/functions/_shared/slots.ts). Staff have no override, as before.
--
-- The setting sits beside daily_visit_limit on staff_availability (Settings > booking hours).

alter table public.staff_availability
  add column calls_per_visit integer not null default 2 check (calls_per_visit between 1 and 6);
-- Changed in Settings beside the visits per day, by the same people (column grant + RLS).
grant update (calls_per_visit) on public.staff_availability to authenticated;
comment on column public.staff_availability.calls_per_visit is
  'Each unused site visit on a day is worth this many calls (the day holds daily_visit_limit x this units; a visit uses this many, a call 1).';

-- True when one more booking of this mode fits the day (p_exclude: a booking being moved).
create function private.day_has_room(p_staff uuid, p_day date, p_mode text, p_exclude uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  with a as (
    select
      coalesce((select daily_visit_limit from public.staff_availability where staff_user_id = p_staff), 3) as visits,
      coalesce((select calls_per_visit from public.staff_availability where staff_user_id = p_staff), 2) as per
  ),
  used as (
    select coalesce(sum(case when t.mode = 'on_site' then (select per from a) else 1 end), 0) as units,
           count(*) filter (where t.mode = 'on_site') as visits
    from public.bookings b
    join public.appointment_types t on t.id = b.appointment_type_id
    where b.staff_user_id = p_staff
      and b.state in ('reserved', 'calendar_pending', 'confirmed')
      and (b.starts_at at time zone 'Europe/Dublin')::date = p_day
      and (p_exclude is null or b.id <> p_exclude)
  )
  select case when p_mode = 'on_site'
              then used.visits < a.visits
                   and used.units + a.per <= a.visits * a.per
              else used.units + 1 <= a.visits * a.per end
  from used, a
$$;
revoke all on function private.day_has_room(uuid, date, text, uuid) from public, anon, authenticated;

create or replace function private.reserve_booking(
  p_enquiry_id uuid,
  p_type_id text,
  p_starts_at timestamptz,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_type public.appointment_types;
  v_staff uuid := public.bookable_staff();
  v_avail public.staff_availability;
  v_existing public.bookings;
  v_id uuid := gen_random_uuid();
  v_ends timestamptz;
  v_day date;
  v_eligibility text;
begin
  select * into v_existing from public.bookings where idempotency_key = p_idempotency_key;
  if found then
    if v_existing.enquiry_id <> p_enquiry_id then
      raise exception 'idempotency key belongs to another enquiry' using errcode = '42501';
    end if;
    return jsonb_build_object('status', 'existing', 'booking_id', v_existing.id);
  end if;

  v_eligibility := public.enquiry_booking_eligibility(p_enquiry_id, p_type_id);
  if v_eligibility <> 'eligible' then
    return jsonb_build_object('status', 'ineligible', 'reason', v_eligibility);
  end if;
  if v_staff is null then
    return jsonb_build_object('status', 'no_staff');
  end if;

  select * into v_type from public.appointment_types where id = p_type_id;
  select * into v_avail from public.staff_availability where staff_user_id = v_staff;
  v_ends := p_starts_at + make_interval(mins => v_type.duration_minutes);

  if p_starts_at < now() + make_interval(mins => v_avail.min_notice_minutes) then
    return jsonb_build_object('status', 'slot_unavailable', 'reason', 'notice');
  end if;

  -- The shared daily capacity (calls and visits alike), under one lock per person and day.
  v_day := (p_starts_at at time zone 'Europe/Dublin')::date;
  perform pg_advisory_xact_lock(hashtextextended(v_staff::text || v_day::text, 0));
  if not private.day_has_room(v_staff, v_day, v_type.mode, null) then
    return jsonb_build_object('status', 'slot_unavailable', 'reason', 'daily_limit');
  end if;

  begin
    insert into public.bookings (
      id, enquiry_id, staff_user_id, appointment_type_id, starts_at, ends_at, blocked,
      idempotency_key, calendar_event_id
    ) values (
      v_id, p_enquiry_id, v_staff, p_type_id, p_starts_at, v_ends,
      tstzrange(
        p_starts_at - make_interval(mins => v_type.buffer_before_minutes),
        v_ends + make_interval(mins => v_type.buffer_after_minutes)
      ),
      p_idempotency_key,
      'q3' || replace(v_id::text, '-', '')
    );
  exception
    when exclusion_violation then
      return jsonb_build_object('status', 'slot_unavailable', 'reason', 'taken');
    when unique_violation then
      -- Either a concurrent request with this key won, or the enquiry already has a live booking.
      select * into v_existing from public.bookings where idempotency_key = p_idempotency_key;
      if found then
        return jsonb_build_object('status', 'existing', 'booking_id', v_existing.id);
      end if;
      select * into v_existing from public.bookings
      where enquiry_id = p_enquiry_id and state in ('reserved', 'calendar_pending', 'confirmed');
      return jsonb_build_object('status', 'already_booked', 'booking_id', v_existing.id);
  end;

  insert into public.integration_jobs (kind, booking_id) values ('create_calendar_event', v_id);
  insert into public.enquiry_events (enquiry_id, kind, booking_id, detail)
  values (p_enquiry_id, 'booking_requested', v_id,
          v_type.label || ' at ' || to_char(p_starts_at at time zone 'Europe/Dublin', 'Dy DD Mon YYYY HH24:MI'));
  return jsonb_build_object('status', 'reserved', 'booking_id', v_id);
end;
$$;

create or replace function private.reschedule_booking(
  p_booking_id uuid, p_starts_at timestamptz, p_actor text, p_actor_user_id uuid default null
)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v public.bookings;
  v_type public.appointment_types;
  v_avail public.staff_availability;
  v_ends timestamptz;
  v_day date;
  v_actor_name text;
begin
  select * into v from public.bookings where id = p_booking_id for update;
  if not found then
    raise exception 'booking not found' using errcode = 'P0002';
  end if;
  if v.state not in ('reserved', 'calendar_pending', 'confirmed') then
    return jsonb_build_object('status', 'not_live');
  end if;
  if v.starts_at = p_starts_at then
    -- A repeated request (double tap): already there.
    return jsonb_build_object('status', 'rescheduled', 'changed', false);
  end if;

  select * into v_type from public.appointment_types where id = v.appointment_type_id;
  select * into v_avail from public.staff_availability where staff_user_id = v.staff_user_id;
  if p_starts_at < now() + make_interval(mins => coalesce(v_avail.min_notice_minutes, 0)) then
    return jsonb_build_object('status', 'slot_unavailable', 'reason', 'notice');
  end if;
  v_ends := p_starts_at + make_interval(mins => v_type.duration_minutes);

  -- The new day must have room without this booking; its old day is freed by the move.
  v_day := (p_starts_at at time zone 'Europe/Dublin')::date;
  perform pg_advisory_xact_lock(hashtextextended(v.staff_user_id::text || v_day::text, 0));
  if not private.day_has_room(v.staff_user_id, v_day, v_type.mode, v.id) then
    return jsonb_build_object('status', 'slot_unavailable', 'reason', 'daily_limit');
  end if;

  begin
    update public.bookings
    set starts_at = p_starts_at,
        ends_at = v_ends,
        blocked = tstzrange(
          p_starts_at - make_interval(mins => v_type.buffer_before_minutes),
          v_ends + make_interval(mins => v_type.buffer_after_minutes)),
        reschedule_count = reschedule_count + 1,
        calendar_mismatch = null,
        calendar_mismatch_at = null,
        updated_at = now()
    where id = p_booking_id;
  exception when exclusion_violation then
    return jsonb_build_object('status', 'slot_unavailable', 'reason', 'taken');
  end;

  perform private.enqueue_calendar_job('update_calendar_event', p_booking_id);
  perform private.skip_open_reminders(p_booking_id, 'Booking moved');

  insert into public.communications (enquiry_id, booking_id, template, recipient, dedupe_key, about_start)
  select v.enquiry_id, v.id, 'booking_rescheduled', e.answers ->> 'email',
         'booking_rescheduled:' || v.id || ':' || extract(epoch from p_starts_at)::bigint, p_starts_at
  from public.enquiries e
  where e.id = v.enquiry_id and e.answers ->> 'email' is not null
  on conflict (dedupe_key) do nothing;

  select display_name into v_actor_name from public.staff where user_id = p_actor_user_id;
  insert into public.enquiry_events (enquiry_id, kind, booking_id, detail, actor_user_id, actor_name)
  values (v.enquiry_id, 'booking_rescheduled', v.id,
          'Moved by ' || p_actor || ' from '
            || to_char(v.starts_at at time zone 'Europe/Dublin', 'Dy DD Mon HH24:MI') || ' to '
            || to_char(p_starts_at at time zone 'Europe/Dublin', 'Dy DD Mon HH24:MI'),
          p_actor_user_id, v_actor_name);
  return jsonb_build_object('status', 'rescheduled', 'changed', true);
end;
$$;
