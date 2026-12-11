-- The visit link Dad shares from his own phone (2026-12-11, vault brief
-- q3-call-now-and-phone-enquiries-brief, slice 3). The link is the existing booking link (the
-- enquiry access token behind "Send a booking link": 30 days, the customer's booking page with
-- ?visit=1); what is new is that staff get it to share with the phone's share sheet (or copy),
-- the enquiry records that it was shared, and on a phone enquiry the customer can add what was
-- missing (email, address, anything else about the job) and correct what was noted on the call.
-- Active staff only; anon still five.

alter table public.enquiries add column visit_link_shared_at timestamptz;
comment on column public.enquiries.visit_link_shared_at is
  'When staff last shared the site visit booking link themselves (share sheet or copy).';

-- History: every kind in use (as of 20261203100000_estimates_bridge) plus visit_link_shared.
alter table public.enquiry_events drop constraint enquiry_events_kind_check;
alter table public.enquiry_events add constraint enquiry_events_kind_check check (kind in (
  'submitted', 'status_changed', 'site_details_added', 'contact_requested', 'booking_requested',
  'booking_confirmed', 'booking_failed', 'booking_retrying', 'email_sent', 'email_failed',
  'booking_cancelled', 'booking_rescheduled', 'calendar_updated', 'calendar_update_failed',
  'attendance_recorded', 'outcome_recorded', 'outcome_cleared', 'details_updated',
  'prepare_updated', 'photo_added', 'photo_removed', 'chase_flagged', 'chase_updated',
  'chase_cleared', 'note_added', 'estimate_sent', 'quote_requested', 'call_held_early',
  'visit_link_sent', 'visit_booked_by_staff', 'quote_sent', 'quote_change_requested',
  'call_booked_by_staff', 'plan_started', 'stage_done', 'estimate_viewed', 'estimate_withdrawn',
  'visit_link_shared'));

-- A fresh link for staff to share: the same token the emailed booking link carries. Nothing is
-- recorded until the share or copy has happened (record_visit_link_shared).
create function public.share_visit_link(p_enquiry_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_enquiry public.enquiries;
  v_staff text;
begin
  if not public.is_staff() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select * into v_enquiry from public.enquiries where id = p_enquiry_id for update;
  if not found then
    raise exception 'enquiry not found' using errcode = 'P0002';
  end if;
  if exists (
    select 1 from public.bookings b join public.appointment_types t on t.id = b.appointment_type_id
    where b.enquiry_id = p_enquiry_id and t.mode = 'on_site' and b.starts_at > now()
      and b.state in ('reserved', 'calendar_pending', 'confirmed')
  ) then
    raise exception 'site visit booked' using errcode = '22023';
  end if;
  select display_name into v_staff from public.staff where user_id = (select auth.uid());
  return private.mint_enquiry_token(p_enquiry_id) || jsonb_build_object(
    'first_name', split_part(btrim(coalesce(v_enquiry.answers ->> 'name', '')), ' ', 1),
    'staff_first_name', split_part(btrim(coalesce(v_staff, '')), ' ', 1));
end;
$$;
revoke all on function public.share_visit_link(uuid) from public, anon;
grant execute on function public.share_visit_link(uuid) to authenticated;

-- The link was shared (the share sheet finished) or copied. The enquiry then waits on them, as
-- after an emailed link (visit_link_sent_at), and the history says so.
create function public.record_visit_link_shared(p_enquiry_id uuid, p_how text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text;
begin
  if not public.is_staff() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_how is null or p_how not in ('shared', 'copied') then
    raise exception 'how must be shared or copied' using errcode = '22023';
  end if;
  select display_name into v_name from public.staff where user_id = (select auth.uid());
  update public.enquiries
  set visit_link_shared_at = now(), visit_link_sent_at = now(), updated_at = now()
  where id = p_enquiry_id;
  if not found then
    raise exception 'enquiry not found' using errcode = 'P0002';
  end if;
  insert into public.enquiry_events (enquiry_id, kind, detail, actor_user_id, actor_name)
  values (p_enquiry_id, 'visit_link_shared',
          case p_how when 'shared' then 'Shared from the phone' else 'Copied to send' end,
          (select auth.uid()), v_name);
end;
$$;
revoke all on function public.record_visit_link_shared(uuid, text) from public, anon;
grant execute on function public.record_visit_link_shared(uuid, text) to authenticated;

-- What the customer may change before booking. As before for every enquiry (number, call or
-- visit, street, unit); on a phone enquiry also what Dad noted (type of job and its follow-ups,
-- town or Eircode) and what he could not ask (email, anything else about the job). Each key is
-- re-validated against the enquiry's own form version, as before.
create or replace function private.update_enquiry_details(p_enquiry_id uuid, p_patch jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_enquiry public.enquiries;
  v_schema jsonb;
  v_known text[];
  v_merge jsonb;
  v_clean jsonb;
  v_changed text;
  v_site jsonb;
  c_always constant text[] := array['phone', 'appointment_preference', 'site_street', 'site_unit'];
  c_phone constant text[] := array['email', 'location', 'description', 'project_type',
    'project_type_other', 'rooms_involved', 'kitchen_layout'];
begin
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' or p_patch = '{}'::jsonb then
    raise exception 'details must be a non-empty object' using errcode = '22023';
  end if;

  select * into v_enquiry from public.enquiries where id = p_enquiry_id for update;
  if not found then
    raise exception 'enquiry not found' using errcode = 'P0002';
  end if;
  if exists (
    select 1 from jsonb_each(p_patch) as e
    where not (e.key = any (c_always)
               or (v_enquiry.origin = 'phone' and e.key = any (c_phone)))
       or jsonb_typeof(e.value) <> 'string'
  ) then
    raise exception 'unknown or invalid detail' using errcode = '22023';
  end if;
  select schema into v_schema
  from public.form_versions
  where form_id = v_enquiry.form_id and version = v_enquiry.form_version;
  select coalesce(array_agg(f ->> 'id'), '{}') into v_known
  from jsonb_array_elements(v_schema -> 'steps') as s, jsonb_array_elements(s -> 'fields') as f;

  select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) into v_merge
  from jsonb_each(p_patch) as e
  where e.key = any (v_known);
  v_clean := private.clean_answers(v_schema, v_enquiry.answers || v_merge);

  if v_clean is distinct from v_enquiry.answers then
    select string_agg(f ->> 'label', ', ') into v_changed
    from jsonb_array_elements(v_schema -> 'steps') as s, jsonb_array_elements(s -> 'fields') as f
    where (v_clean -> (f ->> 'id')) is distinct from (v_enquiry.answers -> (f ->> 'id'));

    insert into public.enquiry_revisions (enquiry_id, revision, form_id, form_version, answers, author)
    select p_enquiry_id, coalesce(max(revision), 0) + 1, v_enquiry.form_id, v_enquiry.form_version,
           v_clean, 'customer'
    from public.enquiry_revisions where enquiry_id = p_enquiry_id;

    update public.enquiries set answers = v_clean, updated_at = now() where id = p_enquiry_id;

    insert into public.enquiry_events (enquiry_id, kind, detail)
    values (p_enquiry_id, 'details_updated', left(v_changed, 300));
  end if;

  if 'site_street' = any (v_known) then
    perform private.sync_site_details_from_answers(p_enquiry_id);
  elsif coalesce(btrim(p_patch ->> 'site_street'), '') <> '' then
    v_site := v_enquiry.site_details;
    perform private.save_site_details(
      p_enquiry_id,
      jsonb_build_object('site_address', private.site_address_from_answers(jsonb_build_object(
        'site_street', p_patch ->> 'site_street',
        'site_unit', p_patch ->> 'site_unit',
        'location', v_enquiry.answers ->> 'location')))
        || case when v_site ? 'access_notes'
                then jsonb_build_object('access_notes', v_site -> 'access_notes')
                else '{}'::jsonb end);
  end if;

  return jsonb_build_object(
    'answers', (select answers from public.enquiries where id = p_enquiry_id),
    'site_address', (select site_details ->> 'site_address' from public.enquiries where id = p_enquiry_id));
end;
$$;
revoke all on function private.update_enquiry_details(uuid, jsonb) from public;
