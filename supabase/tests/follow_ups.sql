-- "Leave your number" (calculation_follow_ups): checks, staff read, mark contacted, delete,
-- anon nothing, and deleted with its calculation under the 13-month rule. Always rolled back.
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
grant execute on all functions in schema pg_temp to anon, authenticated;

insert into public.calculations (id, rate_version, job, answers, lines, industry_low_eur,
  industry_high_eur, q3_low_eur, q3_high_eur, shown_low_eur, shown_high_eur,
  qualify_answers, qualify_outcome, qualify_reason, qualified_at)
values
  ('00000000-0000-4000-8000-0000000f0c01', 1, 'one_room', '{}', '[]', 9500, 13500, 9000, 13000, 9000, 13000,
   '[]', 'no', 'timing', now()),
  ('00000000-0000-4000-8000-0000000f0c02', 1, 'one_room', '{}', '[]', 9500, 13500, 9000, 13000, 9000, 13000,
   '[]', 'no', 'budget', now());

-- As the function writes it (postgres), then replaced.
insert into public.calculation_follow_ups (calculation_id, name, phone, email, get_in_touch, note)
values ('00000000-0000-4000-8000-0000000f0c01', 'Test Follow-up', '087 123 4567', null, '6m', 'Kitchen first.');
insert into public.calculation_follow_ups (calculation_id, name, phone, email, get_in_touch, note)
values ('00000000-0000-4000-8000-0000000f0c01', 'Test Follow-up', null, 'f@example.com', '12m', null)
on conflict (calculation_id) do update set phone = excluded.phone, email = excluded.email,
  get_in_touch = excluded.get_in_touch, note = excluded.note;
select pg_temp.expect((select count(*) = 1 and bool_and(email = 'f@example.com' and phone is null and get_in_touch = '12m')
  from public.calculation_follow_ups where calculation_id = '00000000-0000-4000-8000-0000000f0c01'),
  'one per calculation, replaced');

-- The checks.
select pg_temp.expect_error($q$insert into public.calculation_follow_ups (calculation_id, name, get_in_touch)
  values ('00000000-0000-4000-8000-0000000f0c02', 'No contact', '3m')$q$, '23514');
select pg_temp.expect_error($q$insert into public.calculation_follow_ups (calculation_id, name, phone, get_in_touch)
  values ('00000000-0000-4000-8000-0000000f0c02', '', '0871234567', '3m')$q$, '23514');
select pg_temp.expect_error($q$insert into public.calculation_follow_ups (calculation_id, name, phone, get_in_touch)
  values ('00000000-0000-4000-8000-0000000f0c02', 'A', 'call me', '3m')$q$, '23514');
select pg_temp.expect_error($q$insert into public.calculation_follow_ups (calculation_id, name, phone, get_in_touch)
  values ('00000000-0000-4000-8000-0000000f0c02', 'A', '12', '3m')$q$, '23514');
select pg_temp.expect_error($q$insert into public.calculation_follow_ups (calculation_id, name, email, get_in_touch)
  values ('00000000-0000-4000-8000-0000000f0c02', 'A', 'not an email', '3m')$q$, '23514');
select pg_temp.expect_error($q$insert into public.calculation_follow_ups (calculation_id, name, phone, get_in_touch)
  values ('00000000-0000-4000-8000-0000000f0c02', 'A', '0871234567', '2y')$q$, '23514');
select pg_temp.expect_error($q$insert into public.calculation_follow_ups (calculation_id, name, phone, get_in_touch, note)
  values ('00000000-0000-4000-8000-0000000f0c02', 'A', '0871234567', '3m', repeat('n', 501))$q$, '23514');
select pg_temp.expect_error($q$insert into public.calculation_follow_ups (calculation_id, name, phone, get_in_touch)
  values ('00000000-0000-4000-8000-0000000f0c02', 'Two' || chr(10) || 'lines', '0871234567', '3m')$q$, '23514');
insert into public.calculation_follow_ups (calculation_id, name, phone, get_in_touch)
values ('00000000-0000-4000-8000-0000000f0c02', 'Second', '+353 (87) 765-4321', '3m');

-- Anon: nothing.
set local role anon;
select pg_temp.expect_error('select count(*) from public.calculation_follow_ups', '42501');
select pg_temp.expect_error($q$select public.mark_follow_up_contacted('00000000-0000-4000-8000-0000000f0c01')$q$, '42501');
select pg_temp.expect_error($q$select public.delete_follow_up('00000000-0000-4000-8000-0000000f0c01')$q$, '42501');
reset role;

-- Staff read them, mark one contacted (who and when), undo, and delete one; no direct writes.
insert into auth.users (id, aud, role, email) values
  ('00000000-0000-4000-8000-0000000f0ca1', 'authenticated', 'authenticated', 'followstaff@example.invalid'),
  ('00000000-0000-4000-8000-0000000f0ca2', 'authenticated', 'authenticated', 'notstaff@example.invalid');
select private.add_staff('00000000-0000-4000-8000-0000000f0ca1', 'followstaff@example.invalid', 'Follow Staff', 'staff');
set local role authenticated;
select pg_temp.as_user('00000000-0000-4000-8000-0000000f0ca2');
select pg_temp.expect((select count(*) = 0 from public.calculation_follow_ups), 'a non-staff user reads none');
select pg_temp.expect_error($q$select public.mark_follow_up_contacted('00000000-0000-4000-8000-0000000f0c01')$q$, '42501');
select pg_temp.as_user('00000000-0000-4000-8000-0000000f0ca1');
select pg_temp.expect((select count(*) = 2 from public.calculation_follow_ups
  where calculation_id in ('00000000-0000-4000-8000-0000000f0c01', '00000000-0000-4000-8000-0000000f0c02')),
  'staff read them');
select pg_temp.expect_error($q$update public.calculation_follow_ups set contacted_at = now()$q$, '42501');
select pg_temp.expect_error($q$delete from public.calculation_follow_ups$q$, '42501');
select public.mark_follow_up_contacted('00000000-0000-4000-8000-0000000f0c01');
select pg_temp.expect((select contacted_at is not null and contacted_by_name = 'Follow Staff'
  from public.calculation_follow_ups where calculation_id = '00000000-0000-4000-8000-0000000f0c01'), 'contacted, by whom');
select public.mark_follow_up_contacted('00000000-0000-4000-8000-0000000f0c01', false);
select pg_temp.expect((select contacted_at is null and contacted_by_name is null
  from public.calculation_follow_ups where calculation_id = '00000000-0000-4000-8000-0000000f0c01'), 'undone');
select public.delete_follow_up('00000000-0000-4000-8000-0000000f0c02');
select pg_temp.expect(not exists (select 1 from public.calculation_follow_ups
  where calculation_id = '00000000-0000-4000-8000-0000000f0c02'), 'deleted');
select pg_temp.expect(exists (select 1 from public.calculations
  where id = '00000000-0000-4000-8000-0000000f0c02'), 'the calculation stays');
select pg_temp.expect_error($q$select public.delete_follow_up('00000000-0000-4000-8000-0000000f0c02')$q$, 'P0002');
reset role;

-- The 13-month rule: kept before it, deleted with its calculation after it.
select private.purge_landing_sessions();
select pg_temp.expect(exists (select 1 from public.calculation_follow_ups
  where calculation_id = '00000000-0000-4000-8000-0000000f0c01'), 'not purged early');
update public.calculations set created_at = now() - interval '14 months'
where id = '00000000-0000-4000-8000-0000000f0c01';
select private.purge_landing_sessions();
select pg_temp.expect(not exists (select 1 from public.calculation_follow_ups
  where calculation_id = '00000000-0000-4000-8000-0000000f0c01'), 'gone with its calculation at 13 months');

select pg_temp.expect(
  (select array_agg(p.proname::text order by p.proname)
   from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname in ('public', 'private') and has_function_privilege('anon', p.oid, 'execute'))
  = array['public_appointment_types', 'public_business_details', 'public_wording',
          'record_visit', 'submit_enquiry_with_access'],
  'anon may run only the five public functions');

rollback;
