-- The estimates bridge's SQL: staff by email, prefill only for staff, and the estimate events
-- (sent, a repeat, a revision, an older version, viewed, withdrawn), with no email queued and the
-- stage moving as a console estimate does. Nothing for anon. One transaction, always rolled back.
begin;

create function pg_temp.expect(p_ok boolean, p_what text) returns void
language plpgsql as $$
begin
  if not coalesce(p_ok, false) then
    raise exception 'expectation failed: %', p_what;
  end if;
end;
$$;
create temp table r (name text primary key, value jsonb);
create function pg_temp.id(p text) returns uuid language sql as $$
  select (value #>> '{}')::uuid from r where name = p
$$;
update public.booking_settings set enquiry_limit_per_hour = 100;

insert into auth.users (id, aud, role, email) values
  ('00000000-0000-4000-8000-000000000fd1', 'authenticated', 'authenticated', 'BridgeStaff@example.invalid'),
  ('00000000-0000-4000-8000-000000000fd2', 'authenticated', 'authenticated', 'bridgeoff@example.invalid'),
  ('00000000-0000-4000-8000-000000000fd3', 'authenticated', 'authenticated', 'bridgeout@example.invalid');
select private.add_staff('00000000-0000-4000-8000-000000000fd1', 'BridgeStaff@example.invalid', 'Bridge Staff', 'staff');
select private.add_staff('00000000-0000-4000-8000-000000000fd2', 'bridgeoff@example.invalid', 'Bridge Off', 'staff');
select private.set_staff_active('00000000-0000-4000-8000-000000000fd2', false);

do $$
declare v jsonb;
begin
  v := public.submit_enquiry_with_access('00000000-0000-4000-8000-000000000fe1'::uuid, 'enquiry', 2,
    jsonb_build_object('appointment_preference', 'on_site', 'project_type', 'kitchen', 'kitchen_layout', 'changing',
      'location', 'Dublin 8', 'name', 'Bridge Person', 'email', 'bridgecustomer@example.invalid',
      'phone', '087 123 4567', 'site_street', '1 Test Street'));
  insert into r select 'e', to_jsonb(id) from public.enquiries where reference = v ->> 'reference';
end;
$$;

-- Anon and signed-in callers can run none of it; the anon list is still the five.
select pg_temp.expect(not has_function_privilege('anon', 'private.bridge_staff(text)', 'execute')
  and not has_function_privilege('authenticated', 'private.bridge_estimate_event(uuid, text, text, text, integer, bigint, bigint, text, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'private.bridge_prefill(uuid, text)', 'execute'),
  'bridge functions are not callable from the API');
select pg_temp.expect(
  (select array_agg(p.proname::text order by p.proname)
   from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname in ('public', 'private') and has_function_privilege('anon', p.oid, 'execute'))
  = array['public_appointment_types', 'public_business_details', 'public_wording',
          'record_visit', 'submit_enquiry_with_access'],
  'anon may run only the five public functions');

-- Staff by email: active only, any case.
select pg_temp.expect((select display_name = 'Bridge Staff' from private.bridge_staff('  bridgestaff@EXAMPLE.invalid ')), 'staff, any case');
select pg_temp.expect(not exists (select 1 from private.bridge_staff('bridgeoff@example.invalid')), 'switched off is not staff');
select pg_temp.expect(not exists (select 1 from private.bridge_staff('bridgeout@example.invalid')), 'a user who is not staff');
select pg_temp.expect(not exists (select 1 from private.bridge_staff('')), 'empty');

-- Prefill: only for staff and a real enquiry.
select pg_temp.expect(private.bridge_prefill(pg_temp.id('e'), 'bridgeout@example.invalid') is null, 'no prefill for non-staff');
select pg_temp.expect(private.bridge_prefill('00000000-0000-4000-8000-00000000dead', 'bridgestaff@example.invalid') is null, 'unknown enquiry');
select pg_temp.expect((select (v -> 'answers' ->> 'kitchen_layout') = 'changing' and v -> 'form_schema' is not null
  from (select private.bridge_prefill(pg_temp.id('e'), 'bridgestaff@example.invalid') v) x), 'prefill for staff');

create function pg_temp.ev(p_kind text, p_version integer, p_low bigint default 950000, p_high bigint default 1050000,
  p_email text default 'bridgestaff@example.invalid', p_enquiry uuid default null, p_ext text default 'est_abc123')
returns jsonb language sql as $$
  select private.bridge_estimate_event(coalesce(p_enquiry, pg_temp.id('e')), p_email, p_kind, p_ext, p_version,
    p_low, p_high, 'VAT included', now())
$$;

-- Refused: not staff, unknown enquiry, viewed before any sent, a nonsense range.
select pg_temp.expect(pg_temp.ev('sent', 1, p_email => 'bridgeout@example.invalid') ->> 'status' = 'not_found', 'non-staff');
select pg_temp.expect(pg_temp.ev('sent', 1, p_enquiry => '00000000-0000-4000-8000-00000000dead') ->> 'status' = 'not_found', 'unknown enquiry');
select pg_temp.expect(pg_temp.ev('viewed', 1) ->> 'status' = 'not_found', 'viewed before sent');
select pg_temp.expect(pg_temp.ev('sent', 1, 200, 100) ->> 'status' = 'bad_range', 'high below low');
select pg_temp.expect(pg_temp.ev('sent', 1, 1000, 5000) ->> 'status' = 'bad_range', 'under €100');

-- Sent: an estimates row like the console's, no email, the stage's data.
insert into r select 'sent', pg_temp.ev('sent', 1);
select pg_temp.expect((select value ->> 'status' = 'accepted' from r where name = 'sent'), 'accepted');
select pg_temp.expect((select low_eur = 9500 and high_eur = 10500 and price_eur = 10000 and plus_minus_percent = 5
  and source = 'q3-estimates' and external_id = 'est_abc123' and external_version = 1
  and valid_until = sent_at + interval '10 days' and created_by_name = 'Bridge Staff' and quote_requested_at is null
  from public.estimates where enquiry_id = pg_temp.id('e')), 'the range stored where the console reads it');
select pg_temp.expect(not exists (select 1 from public.communications where enquiry_id = pg_temp.id('e') and template = 'estimate'),
  'no email to the customer');
select pg_temp.expect((select count(*) = 1 from public.enquiry_events where enquiry_id = pg_temp.id('e')
  and kind = 'estimate_sent' and detail = '€9,500 to €10,500 (from Q3 Estimates)'), 'history');

-- A repeat changes nothing; an older or equal version is stale.
select pg_temp.expect(pg_temp.ev('sent', 1) ->> 'status' = 'duplicate', 'repeat');
select pg_temp.expect((select count(*) = 1 from public.estimates where enquiry_id = pg_temp.id('e')), 'still one row');

-- A revision: the same row, the new range, a fresh 10 days, one more history line.
select pg_temp.expect(pg_temp.ev('sent', 2, 1100000, 1300000) ->> 'status' = 'accepted', 'revision accepted');
select pg_temp.expect((select low_eur = 11000 and high_eur = 13000 and external_version = 2
  from public.estimates where external_id = 'est_abc123'), 'range updated');
select pg_temp.expect((select count(*) = 1 from public.enquiry_events where enquiry_id = pg_temp.id('e')
  and detail = 'Revised to €11,000 to €13,000 (version 2, from Q3 Estimates)'), 'revision history');
select pg_temp.expect(pg_temp.ev('sent', 1, 1, 2) ->> 'status' in ('duplicate', 'stale'), 'an older version changes nothing');

-- Viewed (once per version), withdrawn (the estimate stays, the stage does not move back).
select pg_temp.expect(pg_temp.ev('viewed', 2) ->> 'status' = 'accepted', 'viewed');
select pg_temp.expect(pg_temp.ev('viewed', 2) ->> 'status' = 'duplicate', 'viewed again');
select pg_temp.expect((select viewed_at is not null from public.estimates where external_id = 'est_abc123'), 'viewed mark');
select pg_temp.expect((select count(*) = 1 from public.enquiry_events where enquiry_id = pg_temp.id('e')
  and kind = 'estimate_viewed' and detail = 'Customer opened the estimate'), 'viewed history');
select pg_temp.expect(pg_temp.ev('withdrawn', 2) ->> 'status' = 'accepted', 'withdrawn');
select pg_temp.expect((select withdrawn_at is not null from public.estimates where external_id = 'est_abc123'), 'withdrawn mark');
select pg_temp.expect((select count(*) = 1 from public.estimates where enquiry_id = pg_temp.id('e')), 'estimate kept');

-- Another enquiry cannot claim the same estimate id.
do $$
declare v jsonb;
begin
  v := public.submit_enquiry_with_access('00000000-0000-4000-8000-000000000fe2'::uuid, 'enquiry', 2,
    jsonb_build_object('appointment_preference', 'phone', 'project_type', 'bathroom', 'location', 'Cork',
      'name', 'Other Person', 'email', 'bridgeother@example.invalid', 'phone', '087 765 4321'));
  insert into r select 'o', to_jsonb(id) from public.enquiries where reference = v ->> 'reference';
end;
$$;
select pg_temp.expect(pg_temp.ev('sent', 3, p_enquiry => pg_temp.id('o')) ->> 'status' = 'not_found', 'another enquiry');

-- The rate-limit bucket exists.
select pg_temp.expect(private.rate_limit_take('bridge', 'bridge-test', null, 1), 'bridge bucket');

select 'bridge checks passed';
rollback;
