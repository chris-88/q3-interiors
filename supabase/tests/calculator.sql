-- The price calculator (slice 1): the rate table, the calculations table (no anon access, staff
-- read), calc=<id> carried to the enquiry only when it exists, the 13-month rule, the limit
-- bucket, and anon still runs exactly five functions. One transaction, always rolled back.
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
update public.booking_settings set enquiry_limit_per_hour = 100;

-- Version 1 is the approved card: three room types, three levels, 5% under, switch off.
select pg_temp.expect((select show_industry = false and checked_month = date '2026-12-01'
  and jsonb_path_query_array(rates, '$.room_types[*].key') = '["bathroom", "kitchen", "other_room"]'
  and jsonb_path_query_array(rates, '$.room_types[*].q3_percent') = '[-5, -5, -5]'
  and jsonb_path_query_array(rates, '$.whole_home.levels[*].key') = '["light", "mid", "full"]'
  from public.calculator_rate_versions where version = 1), 'version 1 as approved');

-- Extension, attic and garage conversion (migration 20261211100000): added to the version before
-- as the next version, everything else unchanged; each one part per m², on to start.
select pg_temp.expect((
  select a.version = b.version + 1
    and a.checked_month = b.checked_month and a.show_industry = b.show_industry
    and a.rates - 'room_types' = b.rates - 'room_types'
    and (select jsonb_agg(t order by i) from jsonb_array_elements(a.rates -> 'room_types') with ordinality x (t, i)
         where t ->> 'key' not in ('extension', 'attic', 'garage')) = b.rates -> 'room_types'
    and (select jsonb_agg(t ->> 'key' order by i) from jsonb_array_elements(a.rates -> 'room_types') with ordinality x (t, i)
         where t ->> 'key' in ('extension', 'attic', 'garage')) = '["extension", "attic", "garage"]'
  from public.calculator_rate_versions a
  join public.calculator_rate_versions b on b.version = a.version - 1
  where a.note like 'Added extension, attic conversion and garage conversion%'),
  'the three jobs were added to the version before, nothing else changed');
select pg_temp.expect(not exists (
  select 1 from jsonb_array_elements((select rates -> 'room_types' from public.calculator_rate_versions
                                      order by version desc limit 1)) t
  where t ->> 'key' in ('extension', 'attic', 'garage')
    and (jsonb_array_length(t -> 'parts') <> 1 or t #>> '{parts,0,fixed_low_eur}' is not null
         or (t #>> '{max_m2}')::numeric < case t ->> 'key' when 'extension' then 60 else 25 end)),
  'each is one per m² part, and an extension may be 60 m² or more');
select pg_temp.expect((select count(*) = 3 from jsonb_array_elements((select rates -> 'room_types'
  from public.calculator_rate_versions order by version desc limit 1)) t
  where t ->> 'key' in ('extension', 'attic', 'garage')), 'the current version has all three');

-- The table refuses nonsense.
select pg_temp.expect_error($q$insert into public.calculator_rate_versions (version, checked_month, rates)
  values (999, date '2026-12-15', '{"room_types": [], "whole_home": {}, "rounding": {}}')$q$, '23514');
select pg_temp.expect_error($q$insert into public.calculator_rate_versions (version, checked_month, rates)
  values (999, date '2026-12-01', '[]')$q$, '23514');

-- Calculations: written as postgres (the function), with checks.
insert into public.calculations (id, rate_version, job, answers, lines, industry_low_eur,
  industry_high_eur, q3_low_eur, q3_high_eur, shown_low_eur, shown_high_eur, source, utm_source)
values
  ('00000000-0000-4000-8000-0000000ca1c1', 1, 'one_room', '{"job": "one_room"}', '[]',
   9500, 13500, 9000, 13000, 9000, 13000, 'blog:bathroom-costs', 'q3website'),
  ('00000000-0000-4000-8000-0000000ca1c2', 1, 'whole_home', '{"job": "whole_home"}', '[]',
   160000, 250000, 152000, 238000, 152000, 238000, 'calculator', null);
select pg_temp.expect_error($q$insert into public.calculations (id, rate_version, job, answers, lines,
  industry_low_eur, industry_high_eur, q3_low_eur, q3_high_eur, shown_low_eur, shown_high_eur, source)
  values (gen_random_uuid(), 1, 'one_room', '{}', '[]', 1, 2, 1, 2, 1, 2, 'blog:Not A Slug')$q$, '23514');
select pg_temp.expect_error($q$insert into public.calculations (id, rate_version, job, answers, lines,
  industry_low_eur, industry_high_eur, q3_low_eur, q3_high_eur, shown_low_eur, shown_high_eur)
  values (gen_random_uuid(), 1, 'garage', '{}', '[]', 1, 2, 1, 2, 1, 2)$q$, '23514');
select pg_temp.expect_error($q$insert into public.calculations (id, rate_version, job, answers, lines,
  industry_low_eur, industry_high_eur, q3_low_eur, q3_high_eur, shown_low_eur, shown_high_eur)
  values (gen_random_uuid(), 1, 'one_room', '{}', '[]', 5, 2, 1, 2, 1, 2)$q$, '23514');

-- No personal column has crept in.
select pg_temp.expect(
  (select array_agg(column_name::text order by ordinal_position) from information_schema.columns
   where table_schema = 'public' and table_name = 'calculations')
  = array['id', 'created_at', 'rate_version', 'job', 'answers', 'lines', 'industry_low_eur',
          'industry_high_eur', 'q3_low_eur', 'q3_high_eur', 'shown_low_eur', 'shown_high_eur',
          'source', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term',
          'qualify_answers', 'qualify_outcome', 'qualify_reason', 'qualified_at'],
  'calculations holds exactly these columns');

-- The four questions (as the function's qualify stores them): a whole set, or nothing.
update public.calculations set qualify_answers = '[{"question": "where", "answer": "elsewhere"}]',
  qualify_outcome = 'no', qualify_reason = 'area', qualified_at = now()
where id = '00000000-0000-4000-8000-0000000ca1c2';
select pg_temp.expect((select qualify_reason = 'area' from public.calculations
  where id = '00000000-0000-4000-8000-0000000ca1c2'), 'a no with its reason is stored');
select pg_temp.expect_error($q$update public.calculations set qualify_outcome = 'yes'
  where id = '00000000-0000-4000-8000-0000000ca1c2'$q$, '23514');
select pg_temp.expect_error($q$update public.calculations set qualify_reason = 'colour'
  where id = '00000000-0000-4000-8000-0000000ca1c2'$q$, '23514');
select pg_temp.expect_error($q$update public.calculations set qualify_outcome = 'maybe'
  where id = '00000000-0000-4000-8000-0000000ca1c2'$q$, '23514');
select pg_temp.expect_error($q$update public.calculations set qualify_answers = '{}'
  where id = '00000000-0000-4000-8000-0000000ca1c2'$q$, '23514');
select pg_temp.expect_error($q$update public.calculations set qualify_outcome = null
  where id = '00000000-0000-4000-8000-0000000ca1c2'$q$, '23514');

create temp table res (name text primary key, value jsonb);
grant all on res to anon;
grant execute on all functions in schema pg_temp to anon, authenticated;
create function pg_temp.answers() returns jsonb language sql as $$
  select jsonb_build_object('appointment_preference', 'phone', 'project_type', 'bathroom',
    'location', 'Dublin 7', 'name', 'Calc Person', 'email', 'calc@example.invalid', 'phone', '087 123 4567')
$$;

-- As anon: no read of either table; calc=<id> links only an existing calculation.
set local role anon;
select pg_temp.expect_error('select count(*) from public.calculations', '42501');
select pg_temp.expect_error('select count(*) from public.calculator_rate_versions', '42501');
insert into res values ('known', public.submit_enquiry_with_access(
  '00000000-0000-4000-8000-0000000ca1e1', 'enquiry', 3, pg_temp.answers(),
  p_calculation_id => '00000000-0000-4000-8000-0000000ca1c1'));
insert into res values ('unknown', public.submit_enquiry_with_access(
  '00000000-0000-4000-8000-0000000ca1e2', 'enquiry', 3, pg_temp.answers(),
  p_calculation_id => '00000000-0000-4000-8000-0000000ca1ff'));
insert into res values ('older', public.submit_enquiry_with_access(
  '00000000-0000-4000-8000-0000000ca1e3', 'enquiry', 3, pg_temp.answers(), false, null, null, null, null));
reset role;

select pg_temp.expect((select calculation_id = '00000000-0000-4000-8000-0000000ca1c1'
  from public.enquiries where idempotency_key = '00000000-0000-4000-8000-0000000ca1e1'), 'a known calc is linked');
select pg_temp.expect((select calculation_id is null
  from public.enquiries where idempotency_key = '00000000-0000-4000-8000-0000000ca1e2'), 'an unknown calc is ignored');
select pg_temp.expect((select calculation_id is null
  from public.enquiries where idempotency_key = '00000000-0000-4000-8000-0000000ca1e3'), 'an older page still submits');

-- Staff read the calculation on the enquiry; a non-staff user reads nothing.
insert into auth.users (id, aud, role, email) values
  ('00000000-0000-4000-8000-0000000ca1a1', 'authenticated', 'authenticated', 'calcstaff@example.invalid'),
  ('00000000-0000-4000-8000-0000000ca1a2', 'authenticated', 'authenticated', 'calcnobody@example.invalid');
select private.add_staff('00000000-0000-4000-8000-0000000ca1a1', 'calcstaff@example.invalid', 'Calc Staff', 'staff');
set local role authenticated;
select pg_temp.as_user('00000000-0000-4000-8000-0000000ca1a1');
select pg_temp.expect((select c.shown_low_eur = 9000 and c.source = 'blog:bathroom-costs'
  from public.enquiries e join public.calculations c on c.id = e.calculation_id
  where e.idempotency_key = '00000000-0000-4000-8000-0000000ca1e1'), 'staff read it through the enquiry');
select pg_temp.expect((select count(*) = 1 from public.calculator_rate_versions where version = 1),
  'staff read the rates');
-- The four answers and "booked anyway" (an enquiry holding a calculation whose outcome is no).
reset role;
update public.calculations set qualify_outcome = 'no', qualify_reason = 'timing', qualified_at = now(),
  qualify_answers = '[{"question": "start", "question_label": "When would you like the work to start?", "answer": "looking", "answer_label": "I''m only looking at prices for now"}]'
where id = '00000000-0000-4000-8000-0000000ca1c1';
set local role authenticated;
select pg_temp.as_user('00000000-0000-4000-8000-0000000ca1a1');
select pg_temp.expect((select c.qualify_outcome = 'no' and c.qualify_reason = 'timing'
  and c.qualify_answers -> 0 ->> 'answer_label' = 'I''m only looking at prices for now'
  from public.enquiries e join public.calculations c on c.id = e.calculation_id
  where e.idempotency_key = '00000000-0000-4000-8000-0000000ca1e1'), 'staff read the answers: booked anyway');
select pg_temp.expect_error($q$update public.calculator_rate_versions set show_industry = true$q$, '42501');
select pg_temp.as_user('00000000-0000-4000-8000-0000000ca1a2');
select pg_temp.expect((select count(*) = 0 from public.calculations), 'a non-staff user reads none');
reset role;

-- 13 months: an old calculation goes unless an enquiry holds it.
update public.calculations set created_at = now() - interval '14 months';
select private.purge_landing_sessions();
select pg_temp.expect(exists (select 1 from public.calculations where id = '00000000-0000-4000-8000-0000000ca1c1'),
  'the one an enquiry holds stays');
select pg_temp.expect(not exists (select 1 from public.calculations where id = '00000000-0000-4000-8000-0000000ca1c2'),
  'the old unheld one is deleted');

-- The limit bucket exists.
select pg_temp.expect(private.rate_limit_take('calculator', 'calc-test-hash', null, 1), 'first is allowed');
select pg_temp.expect(not private.rate_limit_take('calculator', 'calc-test-hash', null, 1), 'second is refused');

select pg_temp.expect(
  (select array_agg(p.proname::text order by p.proname)
   from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname in ('public', 'private') and has_function_privilege('anon', p.oid, 'execute'))
  = array['public_appointment_types', 'public_business_details', 'public_wording',
          'record_visit', 'submit_enquiry_with_access'],
  'anon may run only the five public functions');

rollback;
