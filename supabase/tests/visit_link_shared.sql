-- The visit link shared from Dad's phone (slice 3 of the call-now brief) against the real
-- database, in one transaction that is always rolled back: who may get and record a link, the
-- token it carries, the history line, and what a phone enquiry's customer may change.
begin;

create function pg_temp.expect_error(p_sql text, p_code text) returns void
language plpgsql as $$
begin
  execute p_sql;
  raise exception 'expected error % from: %', p_code, p_sql;
exception when others then
  if sqlstate <> p_code then
    raise exception 'expected error % but got % (%) from: %', p_code, sqlstate, sqlerrm, p_sql;
  end if;
end;
$$;
create function pg_temp.expect(p_ok boolean, p_what text) returns void
language plpgsql as $$
begin
  if not coalesce(p_ok, false) then
    raise exception 'expectation failed: %', p_what;
  end if;
end;
$$;
create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_id, 'role', 'authenticated')::text, true)
$$;

insert into auth.users (id, aud, role, email) values
  ('00000000-0000-4000-8000-0000000c5001', 'authenticated', 'authenticated', 'staffvl@example.invalid'),
  ('00000000-0000-4000-8000-0000000c5003', 'authenticated', 'authenticated', 'outsidervl@example.invalid');
select private.add_staff('00000000-0000-4000-8000-0000000c5001', 'staffvl@example.invalid', 'Pat Test', 'staff');

-- A phone enquiry, made as the console makes it.
set local role authenticated;
select pg_temp.as_user('00000000-0000-4000-8000-0000000c5001');
create temp table made as
select (public.create_phone_enquiry('00000000-0000-4000-8000-0000000c5101',
  '{"name":"Test Aoife Visit","phone":"089 900 0412","project_type":"several_rooms","rooms_involved":"Kitchen and hall","location":"Dublin 7"}'::jsonb)
  ->> 'id')::uuid as id;
reset role;
grant select on made to authenticated, anon;

-- Anon and an outsider may not get or record a link.
set local role anon;
select pg_temp.expect_error(format('select public.share_visit_link(%L)', (select id from made)), '42501');
select pg_temp.expect_error(format('select public.record_visit_link_shared(%L, ''shared'')', (select id from made)), '42501');
reset role;
set local role authenticated;
select pg_temp.as_user('00000000-0000-4000-8000-0000000c5003');
select pg_temp.expect_error(format('select public.share_visit_link(%L)', (select id from made)), '42501');

-- Staff: a fresh link carries a working 30-day token and the two first names; nothing recorded yet.
select pg_temp.as_user('00000000-0000-4000-8000-0000000c5001');
create temp table link as select public.share_visit_link((select id from made)) as j;
reset role;
select pg_temp.expect((select (j ->> 'first_name') = 'Test' and (j ->> 'staff_first_name') = 'Pat'
  and char_length(j ->> 'access_token') >= 40 from link), 'a token and the first names');
select pg_temp.expect((select t.enquiry_id = (select id from made)
    and t.expires_at between now() + interval '29 days' and now() + interval '31 days'
  from private.enquiry_access_tokens t
  where t.token_hash = private.hash_token((select j ->> 'access_token' from link))),
  'the token opens this enquiry for 30 days');
select pg_temp.expect((select visit_link_shared_at is null from public.enquiries where id = (select id from made)),
  'nothing recorded before it is shared');

-- Recorded once shared: the enquiry waits on them, and the history says so.
set local role authenticated;
select pg_temp.as_user('00000000-0000-4000-8000-0000000c5001');
select pg_temp.expect_error(format('select public.record_visit_link_shared(%L, ''faxed'')', (select id from made)), '22023');
select public.record_visit_link_shared((select id from made), 'shared');
reset role;
select pg_temp.expect((select visit_link_shared_at is not null and visit_link_sent_at is not null
  from public.enquiries where id = (select id from made)), 'shared and waiting');
select pg_temp.expect((select detail = 'Shared from the phone' and actor_name = 'Pat Test'
  from public.enquiry_events where enquiry_id = (select id from made) and kind = 'visit_link_shared'),
  'history: Visit link shared, by Pat');

-- The customer completes it (as public-booking update_details does): email, address,
-- corrections and anything else; the follow-up no longer asked is dropped.
select private.update_enquiry_details((select id from made), jsonb_build_object(
  'email', 'test.aoife@example.com', 'site_street', '12 Sample Road', 'project_type', 'bathroom',
  'rooms_involved', '', 'location', 'D07 X123', 'description', 'Leak under the bath.'));
select pg_temp.expect((select answers ->> 'email' = 'test.aoife@example.com'
    and answers ->> 'project_type' = 'bathroom' and not answers ? 'rooms_involved'
    and answers ->> 'location' = 'D07 X123' and answers ->> 'description' = 'Leak under the bath.'
    and site_details ->> 'site_address' = '12 Sample Road, D07 X123'
  from public.enquiries where id = (select id from made)), 'completed and corrected');
select pg_temp.expect((select author = 'customer' from public.enquiry_revisions
  where enquiry_id = (select id from made) order by revision desc limit 1), 'a customer revision');
select pg_temp.expect_error(format('select private.update_enquiry_details(%L, %L::jsonb)',
  (select id from made), '{"email":"not an email"}'), '22023');
select pg_temp.expect_error(format('select private.update_enquiry_details(%L, %L::jsonb)',
  (select id from made), '{"name":"Someone Else"}'), '22023');

-- A customer's own enquiry takes only the four keys it always took.
insert into public.enquiries (id, reference, idempotency_key, form_id, form_version, answers)
values ('00000000-0000-4000-8000-0000000c5201', 'Q3-TVL001', gen_random_uuid(), 'enquiry', 3,
  '{"appointment_preference":"phone","project_type":"kitchen","location":"Dublin 8","name":"Test Web","email":"web@example.com","phone":"089 900 0413"}');
select pg_temp.expect_error($$select private.update_enquiry_details('00000000-0000-4000-8000-0000000c5201', '{"email":"x@example.com"}')$$, '22023');
select pg_temp.expect_error($$select private.update_enquiry_details('00000000-0000-4000-8000-0000000c5201', '{"location":"Cork"}')$$, '22023');
select private.update_enquiry_details('00000000-0000-4000-8000-0000000c5201', '{"phone":"089 900 0414"}');

-- A visit to come: no new link.
insert into public.bookings (id, enquiry_id, appointment_type_id, staff_user_id, starts_at, ends_at,
  blocked, state, idempotency_key, calendar_event_id)
select '00000000-0000-4000-8000-0000000c5301', (select id from made), t.id,
  '00000000-0000-4000-8000-0000000c5001', now() + interval '300 days', now() + interval '300 days 1 hour',
  tstzrange(now() + interval '300 days', now() + interval '300 days 1 hour'), 'reserved',
  gen_random_uuid(), 'q3testvisitlink'
from public.appointment_types t where t.mode = 'on_site' limit 1;
set local role authenticated;
select pg_temp.as_user('00000000-0000-4000-8000-0000000c5001');
select pg_temp.expect_error(format('select public.share_visit_link(%L)', (select id from made)), '22023');
reset role;

-- Anon still runs only the five.
select pg_temp.expect((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'private') and has_function_privilege('anon', p.oid, 'execute')) = 5,
  'anon may run only the five public functions');

rollback;
