-- The Report's phone line (2026-12-12; vault brief q3-call-now-and-phone-enquiries-brief,
-- "Analytics"; docs/funnel.md). Built from what is stored; nothing new tracked.
--
-- 1. public.phone_funnel(from, to), staff only: Call now taps in the range (with a split by page
--    and by campaign tag), and the phone enquiries added in the range (origin = 'phone') followed
--    through: call held, visit link shared (from slice C's enquiries.visit_link_shared_at when that
--    column exists, else null: read through to_jsonb so this works before and after it), site
--    visit booked (an appointment confirmed), estimate sent, quote sent, won. Taps and phone
--    enquiries cannot be matched person to person; the screen shows them side by side.
-- 2. pilot_report: phone enquiries (form phone_enquiry@1, untagged, call held at once) are not
--    web-form figures. The all, route and campaign splits leave them out; the version split
--    gives them their own key 'phone' (they no longer count as "Form v1").
-- 3. calculator_funnel gains booked_other_phone: how many of "Booked, not through the
--    calculator" were phone enquiries. funnel_report is unchanged, so the reconciliation holds.

create function public.phone_funnel(p_from date, p_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_shared_known boolean := exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'enquiries' and column_name = 'visit_link_shared_at');
  v jsonb;
begin
  if not public.is_staff() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 3660 then
    raise exception 'invalid date range' using errcode = '22023';
  end if;
  with t as (
    select ct.path, coalesce(nullif(ct.utm_campaign, ''), '(unknown)') as campaign
    from public.call_now_taps ct
    where (ct.tapped_at at time zone 'Europe/Dublin')::date between p_from and p_to
  ),
  p as (
    select en.id, en.call_held_at, en.outcome, en.quote_amount,
           to_jsonb(en) ->> 'visit_link_shared_at' as shared_at,
           exists (select 1 from public.enquiry_events ev
                   where ev.enquiry_id = en.id and ev.kind = 'visit_link_shared') as shared_event
    from public.enquiries en
    where en.origin = 'phone'
      and (en.submitted_at at time zone 'Europe/Dublin')::date between p_from and p_to
  )
  select jsonb_build_object(
    'taps', (select count(*) from t),
    'taps_by_page', coalesce((
      select jsonb_agg(jsonb_build_object('path', path, 'count', n) order by n desc, path)
      from (select path, count(*) as n from t group by path) x), '[]'::jsonb),
    'taps_by_campaign', coalesce((
      select jsonb_agg(jsonb_build_object('campaign', campaign, 'count', n) order by n desc, campaign)
      from (select campaign, count(*) as n from t group by campaign) x), '[]'::jsonb),
    'enquiries', (select count(*) from p),
    'call_held', (select count(*) from p where p.call_held_at is not null or exists (
      select 1 from public.bookings b join public.appointment_types ty on ty.id = b.appointment_type_id
      where b.enquiry_id = p.id and ty.mode = 'phone' and b.attendance = 'attended')),
    'visit_links_shared', case when v_shared_known
      then (select count(*) from p where p.shared_at is not null or p.shared_event) end,
    'visits_booked', (select count(*) from p where exists (
      select 1 from public.bookings b join public.appointment_types ty on ty.id = b.appointment_type_id
      where b.enquiry_id = p.id and ty.mode = 'on_site' and b.confirmed_at is not null)),
    'estimate_sent', (select count(*) from p where exists (
      select 1 from public.estimates s where s.enquiry_id = p.id and s.sent_at is not null)),
    'quote_sent', (select count(*) from p where p.quote_amount is not null or exists (
      select 1 from public.quotes q where q.enquiry_id = p.id and q.sent_at is not null)),
    'won', (select count(*) from p where p.outcome = 'won')
  ) into v;
  return v;
end;
$$;
revoke all on function public.phone_funnel(date, date) from public, anon, authenticated;
grant execute on function public.phone_funnel(date, date) to authenticated;

create or replace function public.pilot_report(p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_counted_from timestamptz;
  v_rows jsonb;
  v_headline jsonb;
begin
  if not public.is_staff() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 3660 then
    raise exception 'invalid date range' using errcode = '22023';
  end if;
  select sessions_counted_from into v_counted_from from public.booking_settings limit 1;

  with s as (
    select ls.form_version, ls.chosen_route,
           coalesce(nullif(ls.utm_campaign, ''), '(unknown)') as campaign,
           lower(coalesce(ls.utm_source, '')) in ('instagram', 'ig') as instagram
    from public.landing_sessions ls
    where (ls.started_at at time zone 'Europe/Dublin')::date between p_from and p_to
  ),
  e as (
    select en.id, en.form_version, en.origin = 'phone' as phone, en.status, en.submitted_at, en.chase_flagged_at,
           en.landing_session_id, en.outcome, en.outcome_value, en.quote_amount,
           coalesce(nullif(a.utm_campaign, ''), '(unknown)') as campaign,
           lower(coalesce(a.utm_source, '')) in ('instagram', 'ig') as instagram,
           case when en.answers ->> 'appointment_preference' in ('phone', 'on_site')
                then en.answers ->> 'appointment_preference' end as preference
    from public.enquiries en
    left join public.enquiry_attribution a on a.enquiry_id = en.id
    where (en.submitted_at at time zone 'Europe/Dublin')::date between p_from and p_to
  ),
  b as (
    select bk.enquiry_id,
           min(bk.confirmed_at) as confirmed_at,
           bool_or(bk.attendance = 'attended') as attended,
           (array_agg(t.mode order by bk.created_at))[1] as booked_mode
    from public.bookings bk
    join public.appointment_types t on t.id = bk.appointment_type_id
    where bk.enquiry_id in (select id from e) and bk.confirmed_at is not null
    group by bk.enquiry_id
  ),
  eb as (
    select e.*, coalesce(e.preference, b.booked_mode, 'unknown') as route, b.confirmed_at,
           coalesce(b.attended, false) as attended, ls.started_at as session_started
    from e
    left join b on b.enquiry_id = e.id
    left join public.landing_sessions ls on ls.id = e.landing_session_id
  ),
  sess as (
    select dim, key, count(*) as sessions, count(*) filter (where chosen_route is not null) as chose
    from (
      select 'all' as dim, 'all' as key, chosen_route from s
      union all select 'version', form_version::text, chosen_route from s
      union all select 'route', coalesce(chosen_route, 'none'), chosen_route from s
      union all select 'campaign', campaign, chosen_route from s
    ) x
    group by dim, key
  ),
  enq as (
    select dim, key,
           count(*) as saved,
           count(*) filter (where confirmed_at is not null) as booked,
           count(*) filter (where attended) as attended,
           count(*) filter (where attended and status <> 'unsuitable') as suitable_attended,
           count(*) filter (where confirmed_at is not null and chase_flagged_at is not null) as chased,
           count(*) filter (where quote_amount is not null or outcome = 'won') as quoted,
           count(*) filter (where outcome = 'won') as won,
           coalesce(sum(outcome_value) filter (where outcome = 'won'), 0) as won_value,
           percentile_cont(0.5) within group (order by extract(epoch from submitted_at - session_started))
             filter (where session_started is not null) as median_to_saved_seconds,
           percentile_cont(0.5) within group (order by extract(epoch from confirmed_at - session_started))
             filter (where session_started is not null and confirmed_at is not null) as median_to_booked_seconds
    from (
      -- Web-form figures leave phone enquiries out; they have their own line under the version.
      select 'all' as dim, 'all' as key, eb.* from eb where not eb.phone
      union all select 'version', case when eb.phone then 'phone' else eb.form_version::text end, eb.* from eb
      union all select 'route', eb.route, eb.* from eb where not eb.phone
      union all select 'campaign', eb.campaign, eb.* from eb where not eb.phone
    ) x
    group by dim, key
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'dim', coalesce(sess.dim, enq.dim),
           'key', coalesce(sess.key, enq.key),
           'sessions', sess.sessions,
           'chose', sess.chose,
           'saved', coalesce(enq.saved, 0),
           'booked', coalesce(enq.booked, 0),
           'attended', coalesce(enq.attended, 0),
           'suitable_attended', coalesce(enq.suitable_attended, 0),
           'chased', coalesce(enq.chased, 0),
           'quoted', coalesce(enq.quoted, 0),
           'won', coalesce(enq.won, 0),
           'won_value', coalesce(enq.won_value, 0),
           'median_to_saved_seconds', round(enq.median_to_saved_seconds::numeric),
           'median_to_booked_seconds', round(enq.median_to_booked_seconds::numeric))
         order by coalesce(sess.dim, enq.dim), coalesce(enq.saved, 0) desc, coalesce(sess.key, enq.key)), '[]'::jsonb)
  into v_rows
  from sess full join enq on enq.dim = sess.dim and enq.key = sess.key;

  select jsonb_build_object(
    'instagram_sessions', (select count(*) from public.landing_sessions ls
       where (ls.started_at at time zone 'Europe/Dublin')::date between p_from and p_to
         and lower(coalesce(ls.utm_source, '')) in ('instagram', 'ig')),
    'instagram_suitable_attended', (
       select count(*) from public.enquiries en
       join public.enquiry_attribution a on a.enquiry_id = en.id
       where (en.submitted_at at time zone 'Europe/Dublin')::date between p_from and p_to
         and en.submitted_at >= v_counted_from
         and lower(coalesce(a.utm_source, '')) in ('instagram', 'ig')
         and en.status <> 'unsuitable'
         and exists (select 1 from public.bookings bk where bk.enquiry_id = en.id
                     and bk.confirmed_at is not null and bk.attendance = 'attended'))
  ) into v_headline;

  return jsonb_build_object(
    'counted_from', v_counted_from,
    'rows', v_rows,
    'headline', v_headline);
end;
$function$;

drop function public.calculator_funnel(date, date);

create function public.calculator_funnel(p_from date, p_to date)
returns table (
  campaign text, name text,
  saw_price bigint, answered bigint, qualified bigint,
  not_area bigint, not_rent bigint, not_timing bigint, not_budget bigint, left_details bigint,
  booked bigint, booked_call bigint, booked_visit bigint,
  booked_qualified bigint, booked_anyway bigint, booked_unanswered bigint,
  call_held bigint, estimate_sent bigint, quote_sent bigint, won bigint,
  booked_other bigint, booked_after bigint, booked_other_phone bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_staff() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 3660 then
    raise exception 'invalid date range' using errcode = '22023';
  end if;
  return query
  with c as (
    select cl.id, cl.qualify_outcome, cl.qualify_reason,
           coalesce(nullif(cl.utm_campaign, ''), '(unknown)') as campaign
    from public.calculations cl
    where (cl.created_at at time zone 'Europe/Dublin')::date between p_from and p_to
  ),
  -- Each enquiry's progress (counts are of enquiries, so one person is one row).
  prog as (
    select en.id, en.calculation_id, en.submitted_at, en.outcome, en.origin = 'phone' as phone,
      exists (select 1 from public.bookings b where b.enquiry_id = en.id and b.confirmed_at is not null) as booked,
      exists (select 1 from public.bookings b join public.appointment_types t on t.id = b.appointment_type_id
              where b.enquiry_id = en.id and b.confirmed_at is not null and t.mode = 'phone') as booked_call,
      exists (select 1 from public.bookings b join public.appointment_types t on t.id = b.appointment_type_id
              where b.enquiry_id = en.id and b.confirmed_at is not null and t.mode = 'on_site') as booked_visit,
      (en.call_held_at is not null or exists (
        select 1 from public.bookings b join public.appointment_types t on t.id = b.appointment_type_id
        where b.enquiry_id = en.id and t.mode = 'phone' and b.attendance = 'attended')) as call_held,
      exists (select 1 from public.estimates s where s.enquiry_id = en.id and s.sent_at is not null) as estimate_sent,
      (en.quote_amount is not null or exists (
        select 1 from public.quotes q where q.enquiry_id = en.id and q.sent_at is not null)) as quote_sent
    from public.enquiries en
  ),
  calc as (
    select c.campaign,
      count(*) as saw_price,
      count(*) filter (where c.qualify_outcome is not null) as answered,
      count(*) filter (where c.qualify_outcome = 'yes') as qualified,
      count(*) filter (where c.qualify_reason = 'area') as not_area,
      count(*) filter (where c.qualify_reason = 'rent') as not_rent,
      count(*) filter (where c.qualify_reason = 'timing') as not_timing,
      count(*) filter (where c.qualify_reason = 'budget') as not_budget,
      count(*) filter (where c.qualify_outcome = 'no' and exists (
        select 1 from public.calculation_follow_ups f where f.calculation_id = c.id)) as left_details
    from c group by c.campaign
  ),
  -- Enquiries holding this period's calculations.
  ce as (
    select c.campaign, c.qualify_outcome, p.*
    from c join prog p on p.calculation_id = c.id
  ),
  enq as (
    select ce.campaign,
      count(*) filter (where ce.booked) as booked,
      count(*) filter (where ce.booked_call) as booked_call,
      count(*) filter (where ce.booked_visit) as booked_visit,
      count(*) filter (where ce.booked and ce.qualify_outcome = 'yes') as booked_qualified,
      count(*) filter (where ce.booked and ce.qualify_outcome = 'no') as booked_anyway,
      count(*) filter (where ce.booked and ce.qualify_outcome is null) as booked_unanswered,
      count(*) filter (where ce.call_held) as call_held,
      count(*) filter (where ce.estimate_sent) as estimate_sent,
      count(*) filter (where ce.quote_sent) as quote_sent,
      count(*) filter (where ce.outcome = 'won') as won,
      count(*) filter (where ce.booked
        and (ce.submitted_at at time zone 'Europe/Dublin')::date > p_to) as booked_after
    from ce group by ce.campaign
  ),
  -- Bookings that did not come through this period's calculations.
  oth as (
    select coalesce(nullif(a.utm_campaign, ''), '(unknown)') as campaign, count(*) as booked_other,
           count(*) filter (where p.phone) as booked_other_phone
    from prog p
    left join public.enquiry_attribution a on a.enquiry_id = p.id
    where (p.submitted_at at time zone 'Europe/Dublin')::date between p_from and p_to
      and p.booked
      and (p.calculation_id is null or p.calculation_id not in (select id from c))
    group by 1
  ),
  keys as (
    select calc.campaign from calc union select oth.campaign from oth
  )
  select k.campaign, k2.name,
    coalesce(calc.saw_price, 0)::bigint, coalesce(calc.answered, 0)::bigint,
    coalesce(calc.qualified, 0)::bigint,
    coalesce(calc.not_area, 0)::bigint, coalesce(calc.not_rent, 0)::bigint,
    coalesce(calc.not_timing, 0)::bigint, coalesce(calc.not_budget, 0)::bigint,
    coalesce(calc.left_details, 0)::bigint,
    coalesce(enq.booked, 0)::bigint, coalesce(enq.booked_call, 0)::bigint,
    coalesce(enq.booked_visit, 0)::bigint, coalesce(enq.booked_qualified, 0)::bigint,
    coalesce(enq.booked_anyway, 0)::bigint, coalesce(enq.booked_unanswered, 0)::bigint,
    coalesce(enq.call_held, 0)::bigint, coalesce(enq.estimate_sent, 0)::bigint,
    coalesce(enq.quote_sent, 0)::bigint, coalesce(enq.won, 0)::bigint,
    coalesce(oth.booked_other, 0)::bigint, coalesce(enq.booked_after, 0)::bigint,
    coalesce(oth.booked_other_phone, 0)::bigint
  from keys k
  left join calc on calc.campaign = k.campaign
  left join enq on enq.campaign = k.campaign
  left join oth on oth.campaign = k.campaign
  left join public.campaigns k2 on k2.slug = k.campaign
  order by coalesce(calc.saw_price, 0) desc, k.campaign;
end;
$$;
revoke all on function public.calculator_funnel(date, date) from public, anon, authenticated;
grant execute on function public.calculator_funnel(date, date) to authenticated;
