-- The shared daily capacity (vault brief q3-lead-generation-brief, section 7, "Required capacity
-- acceptance tests"): a visit uses 2 units, a call 1, a day holds 6 (3 visits x 2) over live
-- bookings on its Europe/Dublin day. Exercised through private.reserve_booking,
-- private.reschedule_booking and private.cancel_booking, as the functions call them. The real
-- two-session race for the last unit is in race.sh. One transaction, always rolled back.
begin;

create function pg_temp.expect(p_ok boolean, p_what text) returns void
language plpgsql as $$
begin
  if not coalesce(p_ok, false) then
    raise exception 'expectation failed: %', p_what;
  end if;
end;
$$;

select pg_temp.expect(public.bookable_staff() is not null, 'a bookable staff member exists');
-- The rule as set: 3 visits a day, each worth 2 calls.
update public.staff_availability set daily_visit_limit = 3, calls_per_visit = 2
where staff_user_id = public.bookable_staff();

-- One enquiry per booking (one live booking per enquiry), straight into the table: no alerts.
create function pg_temp.enquiry() returns uuid language sql as $$
  insert into public.enquiries (reference, idempotency_key, form_id, form_version, answers, site_details)
  values ('Q3-' || upper(substr(md5(random()::text), 1, 6)), gen_random_uuid(), 'enquiry', 3,
    '{"appointment_preference": "on_site", "project_type": "kitchen", "location": "Dublin 7", "name": "Capacity Test", "email": "capacity@example.invalid", "phone": "087 000 0000"}',
    '{"site_address": "1 Test Road, Dublin 7"}')
  returning id
$$;
-- A local Dublin time: day offset from today and the hour (two hours apart never overlap).
create function pg_temp.at(p_day integer, p_hour numeric) returns timestamptz language sql as $$
  select ((current_date + p_day)::timestamp + make_interval(mins => (p_hour * 60)::integer)) at time zone 'Europe/Dublin'
$$;
create function pg_temp.book(p_mode text, p_at timestamptz) returns jsonb language sql as $$
  select private.reserve_booking(pg_temp.enquiry(),
    case p_mode when 'visit' then 'site_visit' else 'phone_consultation' end, p_at, gen_random_uuid())
$$;
-- Books v visits then c calls on one day, two hours apart from 05:00; the statuses in order.
create function pg_temp.fill(p_day integer, p_visits integer, p_calls integer) returns text[]
language plpgsql as $$
declare
  v_out text[] := '{}';
  v_hour numeric := 5;
begin
  for i in 1..p_visits loop
    v_out := v_out || coalesce(pg_temp.book('visit', pg_temp.at(p_day, v_hour)) ->> 'reason', 'reserved');
    v_hour := v_hour + 2;
  end loop;
  for i in 1..p_calls loop
    v_out := v_out || coalesce(pg_temp.book('call', pg_temp.at(p_day, v_hour)) ->> 'reason', 'reserved');
    v_hour := v_hour + 1;
  end loop;
  return v_out;
end;
$$;
create function pg_temp.room(p_day integer, p_mode text) returns boolean language sql as $$
  select private.day_has_room(public.bookable_staff(), current_date + p_day,
    case p_mode when 'visit' then 'on_site' else 'phone' end, null)
$$;

-- Clear days far ahead so nothing real is in the way (rolled back).
create temp table days (d integer);
insert into days values (300), (301), (302), (303), (304), (305), (306), (307), (308), (309), (310);
update public.bookings set state = 'cancelled'
where staff_user_id = public.bookable_staff()
  and (starts_at at time zone 'Europe/Dublin')::date in (select current_date + d from days);

-- The four full days in the table pass, and one more of either kind is refused.
select pg_temp.expect(pg_temp.fill(300, 3, 0) = '{reserved,reserved,reserved}', '3 visits, 0 calls');
select pg_temp.expect(not pg_temp.room(300, 'visit') and not pg_temp.room(300, 'call'), '(3,1) refused');
select pg_temp.expect(pg_temp.book('call', pg_temp.at(300, 20)) ->> 'reason' = 'daily_limit', 'the 7th unit is refused');

select pg_temp.expect(pg_temp.fill(301, 2, 2) = '{reserved,reserved,reserved,reserved}', '2 visits, 2 calls');
select pg_temp.expect(pg_temp.book('call', pg_temp.at(301, 21)) ->> 'reason' = 'daily_limit', '(2,3) refused');

select pg_temp.expect(pg_temp.fill(302, 1, 4) = '{reserved,reserved,reserved,reserved,reserved}', '1 visit, 4 calls');
select pg_temp.expect(pg_temp.book('call', pg_temp.at(302, 21)) ->> 'reason' = 'daily_limit', '(1,5) refused');

select pg_temp.expect(pg_temp.fill(303, 0, 6) = '{reserved,reserved,reserved,reserved,reserved,reserved}', '0 visits, 6 calls');
select pg_temp.expect(pg_temp.book('call', pg_temp.at(303, 21)) ->> 'reason' = 'daily_limit', '(0,7) refused');
select pg_temp.expect(pg_temp.book('visit', pg_temp.at(303, 22)) ->> 'reason' = 'daily_limit', 'no visit on a day of 6 calls');

-- (2,1) leaves one call but no visit; (1,2) leaves one visit or two calls, not both.
select pg_temp.fill(304, 2, 1);
select pg_temp.expect(pg_temp.room(304, 'call') and not pg_temp.room(304, 'visit'), '(2,1): a call, no visit');
select pg_temp.fill(305, 1, 2);
select pg_temp.expect(pg_temp.room(305, 'visit') and pg_temp.room(305, 'call'), '(1,2): either is open');
select pg_temp.expect(pg_temp.book('visit', pg_temp.at(305, 20)) ->> 'status' = 'reserved', '(1,2): the visit');
select pg_temp.expect(not pg_temp.room(305, 'call'), '(1,2): then no call');
select pg_temp.fill(306, 1, 2);
-- (SQL does not promise the order of an AND, so each booking is its own statement.)
select pg_temp.expect(pg_temp.book('call', pg_temp.at(306, 20)) ->> 'status' = 'reserved', '(1,2): a call');
select pg_temp.expect(pg_temp.book('call', pg_temp.at(306, 21)) ->> 'status' = 'reserved', '(1,2): two calls');
select pg_temp.expect(not pg_temp.room(306, 'visit') and not pg_temp.room(306, 'call'), '(1,2): then nothing');

-- An overlapping time is refused even with units left; a retry with the same key is no duplicate.
create temp table k (key uuid, enquiry uuid);
insert into k values (gen_random_uuid(), pg_temp.enquiry());
select pg_temp.expect(private.reserve_booking((select enquiry from k), 'phone_consultation',
  pg_temp.at(307, 10), (select key from k)) ->> 'status' = 'reserved', 'a call');
select pg_temp.expect(private.reserve_booking((select enquiry from k), 'phone_consultation',
  pg_temp.at(307, 10), (select key from k)) ->> 'status' = 'existing', 'the retry is the same booking');
select pg_temp.expect(pg_temp.book('call', pg_temp.at(307, 10)) ->> 'reason' = 'taken', 'the same time is taken');

-- Cancelling frees exactly its units; moving frees the old day and needs room on the new one.
select pg_temp.fill(308, 3, 0);
select pg_temp.expect(not pg_temp.room(308, 'call'), 'day 308 full');
select private.cancel_booking((select b.id from public.bookings b
  where (b.starts_at at time zone 'Europe/Dublin')::date = current_date + 308 and b.state <> 'cancelled'
  order by b.starts_at limit 1), 'staff', 'Capacity test');
select pg_temp.expect(pg_temp.room(308, 'visit') and pg_temp.room(308, 'call'), 'a cancelled visit frees 2 units');
select pg_temp.expect(pg_temp.book('call', pg_temp.at(308, 20)) ->> 'status' = 'reserved', 'freed: one call');
select pg_temp.expect(pg_temp.book('call', pg_temp.at(308, 21)) ->> 'status' = 'reserved', 'freed: two calls');
select pg_temp.expect(not pg_temp.room(308, 'call'), 'exactly 2 units: then full');

select pg_temp.fill(309, 0, 1);
-- Day 300 is full (3 visits): moving the call there is refused and the call stays where it was.
create temp table mv (id uuid);
insert into mv select b.id from public.bookings b
  where (b.starts_at at time zone 'Europe/Dublin')::date = current_date + 309 and b.state <> 'cancelled';
select pg_temp.expect(private.reschedule_booking((select id from mv), pg_temp.at(300, 21), 'staff') ->> 'reason'
  = 'daily_limit', 'a move onto a full day is refused');
select pg_temp.expect((select (starts_at at time zone 'Europe/Dublin')::date = current_date + 309
  from public.bookings where id = (select id from mv)), 'the refused move keeps the original');
-- Onto day 310 it goes, and day 309 is empty again.
select pg_temp.fill(310, 2, 1);
select pg_temp.expect(private.reschedule_booking((select id from mv), pg_temp.at(310, 21), 'staff') ->> 'status'
  = 'rescheduled', 'a move onto the last unit');
select pg_temp.expect(not pg_temp.room(310, 'call'), 'day 310 now full');
select pg_temp.expect(pg_temp.fill(309, 3, 0) = '{reserved,reserved,reserved}', 'day 309 freed');
-- A booking moved within its own full day does not count against itself.
select pg_temp.expect(private.reschedule_booking((select id from mv), pg_temp.at(310, 22), 'staff') ->> 'status'
  = 'rescheduled', 'moving within its own full day');

-- Day boundaries in Europe/Dublin, across both clock changes of 2027.
create function pg_temp.dublin(p text) returns timestamptz language sql as $$
  select p::timestamp at time zone 'Europe/Dublin'
$$;
update public.bookings set state = 'cancelled'
where staff_user_id = public.bookable_staff()
  and (starts_at at time zone 'Europe/Dublin')::date between date '2027-03-27' and date '2027-03-28'
   or staff_user_id = public.bookable_staff()
  and (starts_at at time zone 'Europe/Dublin')::date between date '2027-10-30' and date '2027-10-31';
-- Spring forward (28 March 2027, 01:00 GMT becomes 02:00 IST): 23:40 on the 27th and 00:30 on the
-- 28th are different days.
select private.reserve_booking(pg_temp.enquiry(), 'site_visit', pg_temp.dublin(h), gen_random_uuid())
from unnest(array['2027-03-27 09:00', '2027-03-27 12:00', '2027-03-27 15:00']) h;
select pg_temp.expect(private.reserve_booking(pg_temp.enquiry(), 'phone_consultation',
  pg_temp.dublin('2027-03-27 23:40'), gen_random_uuid()) ->> 'reason' = 'daily_limit', '23:40 is the full day');
select pg_temp.expect(private.reserve_booking(pg_temp.enquiry(), 'phone_consultation',
  pg_temp.dublin('2027-03-28 00:30'), gen_random_uuid()) ->> 'status' = 'reserved', '00:30 is the next day');
-- Fall back (31 October 2027, 02:00 IST becomes 01:00 GMT): the repeated hour belongs to the 31st.
select private.reserve_booking(pg_temp.enquiry(), 'site_visit', pg_temp.dublin(h), gen_random_uuid())
from unnest(array['2027-10-31 06:00', '2027-10-31 09:00', '2027-10-31 12:00']) h;
select pg_temp.expect(private.reserve_booking(pg_temp.enquiry(), 'phone_consultation',
  timestamptz '2027-10-31 01:30:00+00', gen_random_uuid()) ->> 'reason' = 'daily_limit',
  '01:30 GMT on the 31st (the second 01:30) is that full day');
select pg_temp.expect(private.reserve_booking(pg_temp.enquiry(), 'phone_consultation',
  pg_temp.dublin('2027-10-30 23:30'), gen_random_uuid()) ->> 'status' = 'reserved', '23:30 on the 30th is the day before');

-- A lower setting holds: 2 visits a day, each worth 3 calls (6 units, visits use 3).
update public.staff_availability set daily_visit_limit = 2, calls_per_visit = 3
where staff_user_id = public.bookable_staff();
select pg_temp.expect(not pg_temp.room(301, 'visit') and not pg_temp.room(301, 'call'),
  'day 301 (2 visits, 2 calls = 8 units at 3 per visit) is over the new rule: closed, not broken');

rollback;
