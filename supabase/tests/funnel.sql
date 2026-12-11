-- The Report's Funnel section (public.calculator_funnel): seeded in March 2020 so nothing real is
-- in range. Each no reason, left their details, booked anyway, a calculation with no campaign, a
-- booking without a calculation, a booking after the period, the Dublin midnight boundary, an
-- empty period, staff only, and the booked totals reconciling with funnel_report. Rolled back.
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

create function pg_temp.calc(p_id text, p_at timestamptz, p_campaign text, p_outcome text, p_reason text)
returns void language sql as $$
  insert into public.calculations (id, created_at, rate_version, job, answers, lines, industry_low_eur,
    industry_high_eur, q3_low_eur, q3_high_eur, shown_low_eur, shown_high_eur, utm_campaign,
    qualify_answers, qualify_outcome, qualify_reason, qualified_at)
  values (p_id::uuid, p_at, 1, 'one_room', '{}', '[]', 1, 2, 1, 2, 1, 2, p_campaign,
    case when p_outcome is null then null else '[]'::jsonb end, p_outcome, p_reason,
    case when p_outcome is null then null else p_at end)
$$;
create function pg_temp.enquiry(p_id text, p_at timestamptz, p_calc text, p_campaign text) returns void
language sql as $$
  insert into public.enquiries (id, reference, idempotency_key, form_id, form_version, answers, submitted_at, calculation_id)
  values (p_id::uuid, 'Q3-' || upper(substr(md5(p_id), 1, 6)), gen_random_uuid(), 'enquiry', 3,
    '{"name": "Funnel Test", "email": "funnel@example.invalid", "phone": "087 000 0000"}', p_at, p_calc::uuid);
  insert into public.enquiry_attribution (enquiry_id, tracking, utm_campaign)
  values (p_id::uuid, case when p_campaign is null then 'unknown' else 'tagged' end, p_campaign);
$$;
create function pg_temp.booking(p_enquiry text, p_type text, p_at timestamptz) returns void language sql as $$
  insert into public.bookings (enquiry_id, staff_user_id, appointment_type_id, starts_at, ends_at, blocked,
    idempotency_key, calendar_event_id, state, confirmed_at)
  values (p_enquiry::uuid, public.bookable_staff(), p_type, p_at, p_at + interval '20 minutes',
    tstzrange(p_at, p_at + interval '20 minutes'), gen_random_uuid(), 'q3' || md5(p_enquiry || p_type),
    'confirmed', p_at - interval '1 day')
$$;

-- March 2020 (Dublin). Campaign "spring" and no campaign.
select pg_temp.calc('00000000-0000-4000-8000-00000000f001', '2020-03-05 10:00+00', 'spring', 'yes', null);
select pg_temp.calc('00000000-0000-4000-8000-00000000f002', '2020-03-06 10:00+00', 'spring', 'no', 'area');
select pg_temp.calc('00000000-0000-4000-8000-00000000f003', '2020-03-07 10:00+00', 'spring', 'no', 'rent');
select pg_temp.calc('00000000-0000-4000-8000-00000000f004', '2020-03-08 10:00+00', null, 'no', 'timing');
select pg_temp.calc('00000000-0000-4000-8000-00000000f005', '2020-03-09 10:00+00', '', 'no', 'budget');
select pg_temp.calc('00000000-0000-4000-8000-00000000f006', '2020-03-10 10:00+00', null, null, null);
select pg_temp.calc('00000000-0000-4000-8000-00000000f007', '2020-03-30 10:00+00', 'spring', 'yes', null);
-- 00:10 on 1 March in Dublin (GMT): March. 23:30 UTC on 31 March is 00:30 on 1 April (IST): April.
select pg_temp.calc('00000000-0000-4000-8000-00000000f008', '2020-03-01 00:10+00', 'spring', null, null);
select pg_temp.calc('00000000-0000-4000-8000-00000000f009', '2020-03-31 23:30+00', 'spring', 'yes', null);
insert into public.calculation_follow_ups (calculation_id, name, email, get_in_touch)
values ('00000000-0000-4000-8000-00000000f004', 'Funnel Test', 'funnel@example.invalid', '6m');

-- Booked: a qualified call that went all the way; booked anyway (a visit after a budget no);
-- a qualified one whose enquiry came in April; one with no calculation; one not booked.
select pg_temp.enquiry('00000000-0000-4000-8000-00000000e001', '2020-03-05 11:00+00', '00000000-0000-4000-8000-00000000f001', 'spring');
select pg_temp.booking('00000000-0000-4000-8000-00000000e001', 'phone_consultation', '2020-03-06 10:00+00');
update public.enquiries set call_held_at = '2020-03-06 10:20+00', quote_amount = 12000, quote_date = '2020-03-20',
  outcome = 'won', outcome_value = 12000, won_date = '2020-03-25', outcome_at = '2020-03-25 10:00+00'
where id = '00000000-0000-4000-8000-00000000e001';
insert into public.estimates (enquiry_id, price_eur, plus_minus_percent, low_eur, high_eur, caveats, sent_at,
  valid_until, work_looked_at, after)
values ('00000000-0000-4000-8000-00000000e001', 10000, 10, 9000, 11000, 'Test.', '2020-03-10 10:00+00',
  '2020-03-20 10:00+00', 'Kitchen', 'call');
select pg_temp.enquiry('00000000-0000-4000-8000-00000000e005', '2020-03-09 11:00+00', '00000000-0000-4000-8000-00000000f005', null);
select pg_temp.booking('00000000-0000-4000-8000-00000000e005', 'site_visit', '2020-03-12 10:00+00');
select pg_temp.enquiry('00000000-0000-4000-8000-00000000e007', '2020-04-02 11:00+00', '00000000-0000-4000-8000-00000000f007', 'spring');
select pg_temp.booking('00000000-0000-4000-8000-00000000e007', 'phone_consultation', '2020-04-03 10:00+00');
select pg_temp.enquiry('00000000-0000-4000-8000-00000000e009', '2020-03-15 11:00+00', null, 'spring');
select pg_temp.booking('00000000-0000-4000-8000-00000000e009', 'phone_consultation', '2020-03-16 12:00+00');
select pg_temp.enquiry('00000000-0000-4000-8000-00000000e010', '2020-03-16 11:00+00', null, null);

-- A phone enquiry (added by staff after a call: form phone_enquiry@1, untagged, call held at once)
-- with a site visit booked, and two Call now taps.
select pg_temp.enquiry('00000000-0000-4000-8000-00000000e011', '2020-03-20 11:00+00', null, null);
update public.enquiries set origin = 'phone', form_id = 'phone_enquiry', form_version = 1,
  call_held_at = submitted_at where id = '00000000-0000-4000-8000-00000000e011';
select pg_temp.booking('00000000-0000-4000-8000-00000000e011', 'site_visit', '2020-03-25 10:00+00');
insert into public.call_now_taps (tapped_at, path, utm_campaign) values
  ('2020-03-20 10:55+00', '/', 'spring'), ('2020-03-21 10:00+00', '/our-work/fairview/', null),
  ('2020-04-01 09:00+00', '/', null);

-- Staff only.
insert into auth.users (id, aud, role, email) values
  ('00000000-0000-4000-8000-00000000fa01', 'authenticated', 'authenticated', 'funnelstaff@example.invalid');
select private.add_staff('00000000-0000-4000-8000-00000000fa01', 'funnelstaff@example.invalid', 'Funnel Staff', 'staff');
set local role anon;
select pg_temp.expect_error($q$select * from public.calculator_funnel('2020-03-01', '2020-03-31')$q$, '42501');
reset role;
set local role authenticated;
select pg_temp.as_user('00000000-0000-4000-8000-00000000fa01');
select pg_temp.expect_error($q$select * from public.calculator_funnel('2020-03-31', '2020-03-01')$q$, '22023');

create temp table f as select * from public.calculator_funnel('2020-03-01', '2020-03-31');
select pg_temp.expect((select array_agg(campaign order by campaign) from f) = array['(unknown)', 'spring'],
  'one row per campaign, with no campaign as the Report names it');
select pg_temp.expect((select saw_price = 5 and answered = 4 and qualified = 2 and not_area = 1 and not_rent = 1
  and not_timing = 0 and not_budget = 0 and left_details = 0 and booked = 2 and booked_call = 2
  and booked_qualified = 2 and booked_anyway = 0 and call_held = 1 and estimate_sent = 1 and quote_sent = 1
  and won = 1 and booked_other = 1 and booked_after = 1
  from f where campaign = 'spring'), 'spring: 5 (boundary in, April out), reasons, booked, after, other');
select pg_temp.expect((select saw_price = 3 and answered = 2 and qualified = 0 and not_timing = 1 and not_budget = 1
  and left_details = 1 and booked = 1 and booked_visit = 1 and booked_anyway = 1 and booked_other = 1
  and booked_other_phone = 1
  from f where campaign = '(unknown)'), 'no campaign: timing, budget, left details, booked anyway, the phone one');
select pg_temp.expect((select booked_other_phone = 0 from f where campaign = 'spring'), 'no phone booking in spring');

-- The phone line.
create temp table ph as select public.phone_funnel('2020-03-01', '2020-03-31') as v;
select pg_temp.expect((select (v ->> 'taps')::int = 2 and (v ->> 'enquiries')::int = 1
  and (v ->> 'call_held')::int = 1 and (v ->> 'visits_booked')::int = 1 and (v ->> 'won')::int = 0
  and jsonb_array_length(v -> 'taps_by_page') = 2
  and v -> 'taps_by_campaign' @> '[{"campaign": "spring", "count": 1}]'
  and ((v -> 'visit_links_shared') = 'null'::jsonb) = not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'enquiries' and column_name = 'visit_link_shared_at')
  from ph), 'taps by page and campaign; phone enquiries followed through');

-- The pilot report keeps phone enquiries out of the web-form figures, on their own line.
create temp table pr as select public.pilot_report('2020-03-01', '2020-03-31') as v;
select pg_temp.expect((select (r ->> 'saved')::int = 1 and (r ->> 'booked')::int = 1
  from pr, jsonb_array_elements(v -> 'rows') r where r ->> 'dim' = 'version' and r ->> 'key' = 'phone'),
  'phone enquiries on their own line');
select pg_temp.expect((select (r ->> 'saved')::int = (select count(*) from public.enquiries
    where submitted_at >= '2020-03-01' and submitted_at < '2020-04-01' and origin <> 'phone')
  from pr, jsonb_array_elements(v -> 'rows') r where r ->> 'dim' = 'all'),
  'the web total leaves phone enquiries out');
select pg_temp.expect(not exists (select 1 from pr, jsonb_array_elements(v -> 'rows') r
  where r ->> 'dim' = 'route' and (r ->> 'saved')::int > (select count(*) from public.enquiries
    where submitted_at >= '2020-03-01' and submitted_at < '2020-04-01' and origin <> 'phone')),
  'no route split counts phone enquiries');

-- Reconciles with the Report's booked for the same period.
select pg_temp.expect((select sum(booked) + sum(booked_other) - sum(booked_after) from f)
  = (select sum(booked) from public.funnel_report('2020-03-01', '2020-03-31')),
  'booked + not through the calculator - booked after the period = the Report''s booked');

-- April holds the boundary calculation; an empty period returns nothing.
select pg_temp.expect((select saw_price = 1 from public.calculator_funnel('2020-04-01', '2020-04-01')
  where campaign = 'spring'), '00:30 on 1 April in Dublin is April');
select pg_temp.expect((select count(*) = 0 from public.calculator_funnel('2020-06-01', '2020-06-30')), 'empty period');
reset role;

rollback;
