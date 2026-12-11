-- The Report's "Funnel" section (2026-12-11; vault brief q3-funnel-report-brief; docs/funnel.md).
-- Built only from what is already stored; no new tracking. Cohort-style: a calculation is counted
-- in the period (Irish dates) it was made, and its later steps follow it wherever they happened.
-- One row per campaign tag (the calculation's utm_campaign; '(unknown)' for none, as the Report
-- names it), additive, so the total is the sum of the rows:
--   saw_price        calculations made in the period
--   answered         ... with all four questions answered
--   qualified        ... with outcome yes; not_area/not_rent/not_timing/not_budget for the no's
--   left_details     ... no's who left their details on the no page (a follow-up)
--   booked           enquiries holding one of those calculations with an appointment confirmed
--                    (even if later cancelled: the Report's own rule); booked_call, booked_visit
--                    by type; booked_qualified, booked_anyway (outcome no), booked_unanswered
--   call_held        ... a call held (marked attended, or "we already spoke")
--   estimate_sent, quote_sent (a quote sent or recorded), won
--   booked_other     bookings not through this period's calculations: enquiries sent in the
--                    period, confirmed, with no calculation or one from another period (campaign
--                    from the enquiry's own tag, as the Report)
--   booked_after     calculator bookings counted above whose enquiry was sent after the period
-- So booked + booked_other - booked_after = the Report's booked for the same period.
-- "Arrived" is not counted: the website (q3interiors.ie) records no visits; landing sessions are
-- booking-site arrivals only. Staff only, like funnel_report.

create function public.calculator_funnel(p_from date, p_to date)
returns table (
  campaign text, name text,
  saw_price bigint, answered bigint, qualified bigint,
  not_area bigint, not_rent bigint, not_timing bigint, not_budget bigint, left_details bigint,
  booked bigint, booked_call bigint, booked_visit bigint,
  booked_qualified bigint, booked_anyway bigint, booked_unanswered bigint,
  call_held bigint, estimate_sent bigint, quote_sent bigint, won bigint,
  booked_other bigint, booked_after bigint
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
    select en.id, en.calculation_id, en.submitted_at, en.outcome,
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
    select coalesce(nullif(a.utm_campaign, ''), '(unknown)') as campaign, count(*) as booked_other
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
    coalesce(oth.booked_other, 0)::bigint, coalesce(enq.booked_after, 0)::bigint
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
