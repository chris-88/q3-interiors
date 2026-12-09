-- The price calculator's settings: admins only, each save a new version that old calculations do
-- not follow, the figure rules, a stale save refused, the history. Always rolled back.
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
create temp table st (base integer, rates jsonb, month date);
insert into st select version, rates, checked_month from public.calculator_rate_versions order by version desc limit 1;
-- A save with one change: rates with the value at a path replaced.
create function pg_temp.save_with(p_path text[], p_value jsonb) returns jsonb language sql as $$
  select public.save_calculator_rates((select base from st),
    jsonb_set((select rates from st), p_path, p_value), (select month from st), false, 'test')
$$;
grant all on st to authenticated;
grant execute on all functions in schema pg_temp to anon, authenticated;

insert into auth.users (id, aud, role, email) values
  ('00000000-0000-4000-8000-0000000ca5a1', 'authenticated', 'authenticated', 'rateadmin@example.invalid'),
  ('00000000-0000-4000-8000-0000000ca5b1', 'authenticated', 'authenticated', 'ratestaff@example.invalid');
select private.add_staff('00000000-0000-4000-8000-0000000ca5a1', 'rateadmin@example.invalid', 'Rate Admin', 'admin');
select private.add_staff('00000000-0000-4000-8000-0000000ca5b1', 'ratestaff@example.invalid', 'Rate Staff', 'staff');

-- A calculation on the current version, to prove it keeps it.
insert into public.calculations (id, rate_version, job, answers, lines, industry_low_eur,
  industry_high_eur, q3_low_eur, q3_high_eur, shown_low_eur, shown_high_eur)
values ('00000000-0000-4000-8000-0000000ca5c1', (select base from st), 'one_room', '{}', '[]',
  9500, 13500, 9000, 13000, 9000, 13000);

-- Anon: none of the three.
set local role anon;
select pg_temp.expect_error('select public.calculator_rates_admin()', '42501');
select pg_temp.expect_error('select public.calculator_rate_history()', '42501');
select pg_temp.expect_error($q$select pg_temp.save_with('{whole_home,q3_percent}', '-4')$q$, '42501');
reset role;

-- Staff who are not admins: refused.
set local role authenticated;
select pg_temp.as_user('00000000-0000-4000-8000-0000000ca5b1');
select pg_temp.expect_error('select public.calculator_rates_admin()', '42501');
select pg_temp.expect_error('select public.calculator_rate_history()', '42501');
select pg_temp.expect_error($q$select pg_temp.save_with('{whole_home,q3_percent}', '-4')$q$, '42501');

-- An admin reads the whole table, and saves: a new version, by name, the old one untouched.
select pg_temp.as_user('00000000-0000-4000-8000-0000000ca5a1');
select pg_temp.expect((select (public.calculator_rates_admin() ->> 'version')::integer = base
  and public.calculator_rates_admin() -> 'rates' = rates from st), 'admin reads the current table');
select pg_temp.expect((pg_temp.save_with('{room_types,0,parts,1,fixed_high_eur}', '2100') ->> 'version')::integer
  = (select base + 1 from st), 'a save makes the next version');
select pg_temp.expect((select (public.calculator_rates_admin() #>> '{rates,room_types,0,parts,1,fixed_high_eur}')::integer = 2100),
  'the change is current');
select pg_temp.expect((select created_by_name = 'Rate Admin' and note = 'test'
  from public.calculator_rate_versions order by version desc limit 1), 'who and why are kept');
select pg_temp.expect((select v.rates = st.rates from public.calculator_rate_versions v, st where v.version = st.base),
  'the old version is unchanged');
select pg_temp.expect((select rate_version = st.base from public.calculations, st
  where id = '00000000-0000-4000-8000-0000000ca5c1'), 'an old calculation keeps its version');
select pg_temp.expect((select (public.calculator_rate_history() -> 0 ->> 'version')::integer = base + 1
  and public.calculator_rate_history() -> 0 ->> 'created_by_name' = 'Rate Admin'
  and not (public.calculator_rate_history() -> 0 ? 'rates') from st), 'history: newest first, who, no rates');

-- A save from the old base is refused: someone saved since.
select pg_temp.expect_error($q$select pg_temp.save_with('{whole_home,q3_percent}', '-4')$q$, '40001');
update st set base = base + 1,
  rates = (select rates from public.calculator_rate_versions order by version desc limit 1);

-- The rules.
select pg_temp.expect_error($q$select pg_temp.save_with('{room_types,0,parts,1,fixed_low_eur}', '2500')$q$, '22023');
select pg_temp.expect_error($q$select pg_temp.save_with('{room_types,1,parts,0,per_m2_low_eur}', '-1')$q$, '22023');
select pg_temp.expect_error($q$select pg_temp.save_with('{room_types,1,parts,0,per_m2_low_eur}', '100.5')$q$, '22023');
select pg_temp.expect_error($q$select pg_temp.save_with('{room_types,0,q3_percent}', '31')$q$, '22023');
select pg_temp.expect_error($q$select pg_temp.save_with('{room_types,0,q3_percent}', '-5.25')$q$, '22023');
select pg_temp.expect_error($q$select pg_temp.save_with('{whole_home,levels,2,per_m2_low_eur}', '3000')$q$, '22023');
select pg_temp.expect_error($q$select pg_temp.save_with('{room_types,0,sizes,0,m2}', '0')$q$, '22023');
select pg_temp.expect_error($q$select pg_temp.save_with('{room_types,0,sizes,0,m2}', '31')$q$, '22023');
-- No part on to start.
select pg_temp.expect_error($q$select public.save_calculator_rates((select base from st),
  jsonb_set((select rates from st), '{room_types,2,parts}',
    (select jsonb_agg(p || '{"default_on": false}') from jsonb_array_elements((select rates from st) #> '{room_types,2,parts}') p)),
  (select month from st), false)$q$, '22023');
-- The shape is not editable here.
select pg_temp.expect_error($q$select pg_temp.save_with('{room_types,0,label}', '"Bathrooms"')$q$, '22023');
select pg_temp.expect_error($q$select pg_temp.save_with('{room_types,0,parts}', '[]')$q$, '22023');
select pg_temp.expect_error($q$select pg_temp.save_with('{rounding,small_step_eur}', '100')$q$, '22023');
-- The checked month: the first of a month, not in the future.
select pg_temp.expect_error($q$select public.save_calculator_rates((select base from st), (select rates from st),
  date '2026-12-15', false)$q$, '22023');
select pg_temp.expect_error($q$select public.save_calculator_rates((select base from st), (select rates from st),
  (date_trunc('month', now()) + interval '1 month')::date, false)$q$, '22023');

-- Allowed: percentages, a part off, sizes, levels, the month and the switch, in one save.
select pg_temp.expect((public.save_calculator_rates((select base from st),
  jsonb_set(jsonb_set(jsonb_set(jsonb_set((select rates from st),
    '{room_types,0,q3_percent}', '-7.5'), '{room_types,0,parts,3,default_on}', 'false'),
    '{room_types,1,sizes,1,m2}', '12.5'), '{whole_home,levels,0,per_m2_high_eur}', '1000'),
  date '2026-11-01', true) ->> 'version')::integer = (select base + 1 from st), 'a valid save');
select pg_temp.expect((select show_industry and checked_month = date '2026-11-01'
  from public.calculator_rate_versions order by version desc limit 1), 'switch and month saved');
reset role;

select pg_temp.expect(
  (select array_agg(p.proname::text order by p.proname)
   from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname in ('public', 'private') and has_function_privilege('anon', p.oid, 'execute'))
  = array['public_appointment_types', 'public_business_details', 'public_wording',
          'record_visit', 'submit_enquiry_with_access'],
  'anon may run only the five public functions');

rollback;
