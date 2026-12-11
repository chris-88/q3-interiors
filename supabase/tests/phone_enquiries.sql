-- Phone enquiries (slice 2 of the call-now brief) against the real database, in one transaction
-- that is always rolled back: who may add one, the stored shape (form, origin, call held, history,
-- notes kept as a staff note), the duplicate check on the number, idempotency, no email anywhere,
-- and the refusals of the email-only sends.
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

-- The number as matched.
select pg_temp.expect(private.phone_key('+353 87 239 2436') = '0872392436', '+353 form');
select pg_temp.expect(private.phone_key('00353 87 239 2436') = '0872392436', '00353 form');
select pg_temp.expect(private.phone_key('087-239 2436') = '0872392436', 'national form');
select pg_temp.expect(private.phone_key('') is null, 'empty');

insert into auth.users (id, aud, role, email) values
  ('00000000-0000-4000-8000-0000000fe001', 'authenticated', 'authenticated', 'staffph@example.invalid'),
  ('00000000-0000-4000-8000-0000000fe002', 'authenticated', 'authenticated', 'offph@example.invalid'),
  ('00000000-0000-4000-8000-0000000fe003', 'authenticated', 'authenticated', 'outsiderph@example.invalid');
select private.add_staff('00000000-0000-4000-8000-0000000fe001', 'staffph@example.invalid', 'Pat Test', 'staff');
select private.add_staff('00000000-0000-4000-8000-0000000fe002', 'offph@example.invalid', 'Off Test', 'staff');
select private.set_staff_active('00000000-0000-4000-8000-0000000fe002', false);

-- Anon, an outsider and an inactive person may not.
set local role anon;
select pg_temp.expect_error($$select public.create_phone_enquiry(gen_random_uuid(), '{}'::jsonb)$$, '42501');
select pg_temp.expect_error($$select * from public.find_open_enquiries_by_phone('0899000411')$$, '42501');
reset role;
set local role authenticated;
select pg_temp.as_user('00000000-0000-4000-8000-0000000fe003');
select pg_temp.expect_error($$select public.create_phone_enquiry(gen_random_uuid(), '{"name":"Test A","phone":"0899000411","project_type":"bathroom"}'::jsonb)$$, '42501');
select pg_temp.as_user('00000000-0000-4000-8000-0000000fe002');
select pg_temp.expect_error($$select public.create_phone_enquiry(gen_random_uuid(), '{"name":"Test A","phone":"0899000411","project_type":"bathroom"}'::jsonb)$$, '42501');

-- Staff: validation against the phone form (name, phone and type required; unknown keys refused).
select pg_temp.as_user('00000000-0000-4000-8000-0000000fe001');
select pg_temp.expect_error($$select public.create_phone_enquiry(gen_random_uuid(), '{"phone":"0899000411","project_type":"bathroom"}'::jsonb)$$, '22023');
select pg_temp.expect_error($$select public.create_phone_enquiry(gen_random_uuid(), '{"name":"Test A","project_type":"bathroom"}'::jsonb)$$, '22023');
select pg_temp.expect_error($$select public.create_phone_enquiry(gen_random_uuid(), '{"name":"Test A","phone":"0899000411","project_type":"pool"}'::jsonb)$$, '22023');
select pg_temp.expect_error($$select public.create_phone_enquiry(gen_random_uuid(), '{"name":"Test A","phone":"0899000411","project_type":"bathroom","shoe_size":"9"}'::jsonb)$$, '22023');
select pg_temp.expect_error($$select public.create_phone_enquiry(gen_random_uuid(), '{"name":"Test A","phone":"0899000411","project_type":"other"}'::jsonb)$$, '22023');
select pg_temp.expect_error(format('select public.create_phone_enquiry(gen_random_uuid(), %L::jsonb, %L)',
  '{"name":"Test A","phone":"0899000411","project_type":"bathroom"}', repeat('x', 1001)), '22023');

-- Created: a normal enquiry, marked phone, call held now by the person who added it.
create temp table made as
select public.create_phone_enquiry('00000000-0000-4000-8000-0000000fe101',
  '{"name":"Test Aoife Phone","phone":"089 900 0411","project_type":"bathroom","location":"Dublin 7","email":"x@example.com"}'::jsonb,
  'Wants it before Easter. Dog in the house.') as r;
create temp table e as
select en.* from public.enquiries en where en.id = ((select r from made) ->> 'id')::uuid;
select pg_temp.expect((select origin = 'phone' and form_id = 'phone_enquiry' and form_version = 1
  and status = 'new' and call_held_at is not null and call_held_at > now() - interval '1 minute' from e),
  'marked phone, form phone_enquiry@1, call held now');
select pg_temp.expect((select reference ~ '^Q3-[A-Z0-9]{6}$' from e), 'a reference');
select pg_temp.expect((select answers = '{"name":"Test Aoife Phone","phone":"089 900 0411","project_type":"bathroom","location":"Dublin 7","appointment_preference":"on_site"}'::jsonb from e),
  'answers as given, a site visit next, no email taken from staff');
select pg_temp.expect((select answers ->> 'email' is null from e), 'no email');
select pg_temp.expect((select count(*) = 1 from public.enquiry_revisions r where r.enquiry_id = (select id from e) and r.author = 'staff'),
  'revision 1 by staff');
select pg_temp.expect((select tracking = 'unknown' from public.enquiry_attribution a where a.enquiry_id = (select id from e)),
  'attribution row, untagged');
select pg_temp.expect((select string_agg(kind || ':' || coalesce(actor_name, ''), ',' order by id)
  from public.enquiry_events ev where ev.enquiry_id = (select id from e))
  = 'submitted:Pat Test,call_held_early:Pat Test,note_added:Pat Test', 'history: added, call held, note, by Pat');
select pg_temp.expect((select detail from public.enquiry_events ev where ev.enquiry_id = (select id from e) and kind = 'note_added')
  = 'Wants it before Easter. Dog in the house.', 'notes kept as a staff note');
select pg_temp.expect(not exists (select 1 from public.communications c where c.enquiry_id = (select id from e)),
  'nothing queued: no customer email, no staff alert');
-- The same key again: the same enquiry.
select pg_temp.expect((select public.create_phone_enquiry('00000000-0000-4000-8000-0000000fe101',
  '{"name":"Someone else","phone":"0870000000","project_type":"kitchen"}'::jsonb) ->> 'id') = (select id::text from e),
  'a retry returns the same enquiry');

-- The duplicate check: the same number in another form is found and refused, unless allowed.
select pg_temp.expect((select count(*) = 1 from public.find_open_enquiries_by_phone('+353 89 900 0411')),
  'found by number in any form');
select pg_temp.expect_error($$select public.create_phone_enquiry(gen_random_uuid(), '{"name":"Test Again","phone":"+353899000411","project_type":"kitchen"}'::jsonb)$$, '23505');
select pg_temp.expect((select (public.create_phone_enquiry(gen_random_uuid(),
  '{"name":"Test Again","phone":"+353899000411","project_type":"kitchen"}'::jsonb, null, true)) ? 'id'),
  'allowed when asked');
-- A finished enquiry is not open.
reset role;
update public.enquiries set status = 'unsuitable', status_reason = 'test' where answers ->> 'name' = 'Test Again';
update public.enquiries set outcome = 'lost', outcome_reason = 'price', outcome_at = now() where id = (select id from e);
set local role authenticated;
select pg_temp.as_user('00000000-0000-4000-8000-0000000fe001');
select pg_temp.expect((select count(*) = 0 from public.find_open_enquiries_by_phone('0899000411')),
  'won, lost and not suitable are not open');
reset role;
update public.enquiries set outcome = null, outcome_reason = null, outcome_at = null where id = (select id from e);

-- No email: the email-only sends refuse, and booking emails are not queued.
set local role authenticated;
select pg_temp.as_user('00000000-0000-4000-8000-0000000fe001');
select pg_temp.expect_error(format('select public.send_visit_link(%L)', (select id from e)), '22023');
select pg_temp.expect_error(format('select public.send_quote(%L, 1000, array[''Tiling''], array[]::text[], null, null)', (select id from e)), '22023');
reset role;

-- Anon still runs only the five.
select pg_temp.expect((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'private') and has_function_privilege('anon', p.oid, 'execute')) = 5,
  'anon may run only the five public functions');

rollback;
