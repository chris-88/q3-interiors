-- The homeowner price calculator, slice 1 (2026-12-09; vault brief q3-price-calculator-brief,
-- rates q3-price-calculator-rates v0.1.1, contract docs/calculator.md).
--
-- 1. public.calculator_rate_versions: the rate table, one row per version (the whole table as one
--    document, checked by the function's Zod schema; the checked month; the "show the industry
--    comparison" switch, off). A change makes a new row; a calculation keeps its version. Version 1
--    is the rates card as approved by Chris, VAT included, Q3 5% under on every room type.
-- 2. public.calculations: one row per `calculate` from the website, written only by the
--    `calculator` function (as postgres). Answers, lines, the industry and Q3 ranges, the range
--    shown, the version, the time, the page and the campaign tags. No name, contact, address, IP
--    or device id.
-- 3. enquiries.calculation_id: the calculation the customer arrived with (`calc=<id>` on the
--    booking link), set by submit_enquiry_with_access's new defaulted last parameter only when
--    that calculation exists. Anon still runs exactly five functions.
-- 4. Retention: a calculation no enquiry holds is deleted after 13 months, with the landing
--    sessions (private.purge_landing_sessions, run first by the daily retention job).
-- 5. Limits: bucket `calculator`, booking_settings.calculator_limit_per_hour (default 60).
-- Staff read both tables under RLS (the console's "What they saw on the calculator", slice 2).

create table public.calculator_rate_versions (
  version integer primary key check (version >= 1),
  checked_month date not null check (extract(day from checked_month) = 1),
  show_industry boolean not null default false,
  rates jsonb not null check (jsonb_typeof(rates) = 'object'
    and rates ? 'room_types' and rates ? 'whole_home' and rates ? 'rounding'),
  note text check (note is null or char_length(note) <= 1000),
  created_at timestamptz not null default now(),
  created_by_name text
);
comment on table public.calculator_rate_versions is
  'The price calculator''s rate table, one row per version; the highest version is current. Figures in euro, VAT included.';

revoke all on table public.calculator_rate_versions from public, anon, authenticated;
grant select on table public.calculator_rate_versions to authenticated;
grant select, insert, update, delete on table public.calculator_rate_versions to service_role;
alter table public.calculator_rate_versions enable row level security;
create policy "staff read calculator rates" on public.calculator_rate_versions
  for select to authenticated using ((select public.is_staff()));

create table public.calculations (
  id uuid primary key,
  created_at timestamptz not null default now(),
  rate_version integer not null references public.calculator_rate_versions (version),
  job text not null check (job in ('one_room', 'several_rooms', 'whole_home')),
  answers jsonb not null check (jsonb_typeof(answers) = 'object'),
  lines jsonb not null check (jsonb_typeof(lines) = 'array'),
  industry_low_eur integer not null check (industry_low_eur >= 0),
  industry_high_eur integer not null check (industry_high_eur >= industry_low_eur),
  q3_low_eur integer not null check (q3_low_eur >= 0),
  q3_high_eur integer not null check (q3_high_eur >= q3_low_eur),
  shown_low_eur integer not null check (shown_low_eur >= 0),
  shown_high_eur integer not null check (shown_high_eur >= shown_low_eur),
  source text not null default 'calculator' check (
    source = 'calculator'
    or (char_length(source) <= 65 and source ~ '^blog:[a-z0-9]+(-[a-z0-9]+)*$')),
  utm_source text check (utm_source is null or char_length(utm_source) <= 200),
  utm_medium text check (utm_medium is null or char_length(utm_medium) <= 200),
  utm_campaign text check (utm_campaign is null or char_length(utm_campaign) <= 200),
  utm_content text check (utm_content is null or char_length(utm_content) <= 200),
  utm_term text check (utm_term is null or char_length(utm_term) <= 200)
);
create index calculations_created on public.calculations (created_at);
comment on table public.calculations is
  'One row per price calculation on q3interiors.ie: the answers and the ranges worked out. No personal data. Deleted after 13 months unless an enquiry holds it.';

revoke all on table public.calculations from public, anon, authenticated;
grant select on table public.calculations to authenticated;
grant select, insert, update, delete on table public.calculations to service_role;
alter table public.calculations enable row level security;
create policy "staff read calculations" on public.calculations
  for select to authenticated using ((select public.is_staff()));

alter table public.enquiries
  add column calculation_id uuid references public.calculations (id) on delete set null;
create index enquiries_calculation on public.enquiries (calculation_id);
comment on column public.enquiries.calculation_id is
  'The price calculation the customer arrived with (calc=<id> on the booking link), if any.';

-- Limits.
alter table public.booking_settings
  add column calculator_limit_per_hour integer not null default 60
    check (calculator_limit_per_hour between 5 and 5000);
alter table private.rate_limit_hits drop constraint rate_limit_hits_bucket_check;
alter table private.rate_limit_hits add constraint rate_limit_hits_bucket_check
  check (bucket in ('enquiry', 'booking_write', 'booking_read', 'password_reset', 'visit', 'bridge', 'calculator'));

-- Retention: calculations no enquiry holds go after 13 months, with the landing sessions.
create or replace function private.purge_landing_sessions()
returns integer
language sql
set search_path = ''
as $$
  with gone_calcs as (
    delete from public.calculations c
    where c.created_at < now() - interval '13 months'
      and not exists (select 1 from public.enquiries e where e.calculation_id = c.id)
    returning 1),
  gone as (
    delete from public.landing_sessions where started_at < now() - interval '13 months' returning 1)
  select ((select count(*) from gone) + (select count(*) from gone_calcs))::integer;
$$;
revoke all on function private.purge_landing_sessions() from public;

-- The booking link's calc=<id>, carried to the enquiry.
drop function public.submit_enquiry_with_access(uuid, text, integer, jsonb, boolean, jsonb, text, uuid, text);

create function public.submit_enquiry_with_access(
  p_idempotency_key uuid,
  p_form_id text,
  p_form_version integer,
  p_answers jsonb,
  p_marketing_opt_in boolean default false,
  p_attribution jsonb default null,
  -- A field people never see. Anything in it means a bot: answer normally, store nothing.
  p_trap text default null,
  -- The landing session (random per tab); linked only if that session was recorded.
  p_session_id uuid default null,
  -- The website project slug the visitor came from (?inspiration=), or null.
  p_inspiration text default null,
  -- The price calculation the visitor came from (?calc=); linked only if it exists.
  p_calculation_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reference text;
  v_id uuid;
  v_limit integer;
  v_inspiration text := nullif(btrim(coalesce(p_inspiration, '')), '');
  c_alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
begin
  -- A retry of a saved enquiry is not a new submission: no limit, same reference.
  select id, reference into v_id, v_reference from public.enquiries where idempotency_key = p_idempotency_key;
  if found then
    return jsonb_build_object('reference', v_reference) || private.mint_enquiry_token(v_id);
  end if;

  if v_inspiration is not null
     and (char_length(v_inspiration) > 60 or v_inspiration !~ '^[a-z0-9]+(-[a-z0-9]+)*$') then
    raise exception 'inspiration must be a project slug' using errcode = '22023';
  end if;

  select enquiry_limit_per_hour into v_limit from public.booking_settings limit 1;
  if not private.rate_limit_take('enquiry', private.address_hash(private.request_address()),
                                 p_idempotency_key::text, coalesce(v_limit, 5)) then
    raise sqlstate 'PT429' using message = 'rate_limited',
      hint = 'Too many enquiries from this address. Please try again later.';
  end if;

  if nullif(btrim(coalesce(p_trap, '')), '') is not null then
    return jsonb_build_object(
      'reference', 'Q3-' || (
        select string_agg(substr(c_alphabet, 1 + floor(random() * length(c_alphabet))::integer, 1), '')
        from generate_series(1, 6)),
      'access_token', null,
      'expires_at', null);
  end if;

  v_reference := public.submit_enquiry(
    p_idempotency_key, p_form_id, p_form_version, p_answers, p_marketing_opt_in, p_attribution);
  select id into v_id from public.enquiries where idempotency_key = p_idempotency_key;
  perform private.sync_site_details_from_answers(v_id);
  if p_session_id is not null then
    update public.enquiries set landing_session_id = p_session_id
    where id = v_id and exists (select 1 from public.landing_sessions where id = p_session_id);
  end if;
  if v_inspiration is not null then
    update public.enquiries set inspiration = v_inspiration where id = v_id;
  end if;
  -- An unknown calculation is ignored, never an error.
  if p_calculation_id is not null then
    update public.enquiries set calculation_id = p_calculation_id
    where id = v_id and exists (select 1 from public.calculations where id = p_calculation_id);
  end if;
  perform private.queue_staff_alert(v_id, 'staff_new_enquiry');
  return jsonb_build_object('reference', v_reference) || private.mint_enquiry_token(v_id);
end;
$$;

revoke all on function public.submit_enquiry_with_access(uuid, text, integer, jsonb, boolean, jsonb, text, uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.submit_enquiry_with_access(uuid, text, integer, jsonb, boolean, jsonb, text, uuid, text, uuid) to anon, authenticated;

-- Version 1: the rates card v0.1.1 as approved by Chris on 2026-12-09 (checked December 2026).
insert into public.calculator_rate_versions (version, checked_month, show_industry, rates, note, created_by_name)
values (1, date '2026-12-01', false, $rates$
{
  "rounding": {
    "small_step_eur": 500,
    "large_step_eur": 1000,
    "threshold_eur": 20000
  },
  "one_room_label": "One room",
  "room_types": [
    {
      "key": "bathroom",
      "label": "Bathroom",
      "hint": "Also an en suite or a downstairs toilet",
      "project_type_label": "Bathroom",
      "q3_percent": -5,
      "min_m2": 1,
      "max_m2": 30,
      "sizes": [
        {
          "key": "small",
          "label": "Small",
          "m2": 3
        },
        {
          "key": "typical",
          "label": "Typical",
          "m2": 5
        },
        {
          "key": "large",
          "label": "Large",
          "m2": 8
        }
      ],
      "parts": [
        {
          "key": "strip_out",
          "label": "Strip out the old room",
          "default_on": true,
          "fixed_low_eur": 700,
          "fixed_high_eur": 900
        },
        {
          "key": "plumbing",
          "label": "Plumbing",
          "default_on": true,
          "fixed_low_eur": 1400,
          "fixed_high_eur": 2000
        },
        {
          "key": "suite",
          "label": "New suite and fittings",
          "default_on": true,
          "fixed_low_eur": 3300,
          "fixed_high_eur": 3600
        },
        {
          "key": "electrics",
          "label": "Electrics and lighting",
          "default_on": true,
          "fixed_low_eur": 700,
          "fixed_high_eur": 1000
        },
        {
          "key": "wall_tiles",
          "label": "Wall tiles",
          "default_on": true,
          "per_m2_low_eur": 340,
          "per_m2_high_eur": 570
        },
        {
          "key": "floor",
          "label": "Floor",
          "default_on": true,
          "per_m2_low_eur": 75,
          "per_m2_high_eur": 120
        },
        {
          "key": "plaster_paint",
          "label": "Plaster, paint and making good",
          "default_on": true,
          "per_m2_low_eur": 285,
          "per_m2_high_eur": 460
        }
      ],
      "always_left_out": [],
      "call_note": "Ask what fittings they have in mind; the range assumes mid-range fittings."
    },
    {
      "key": "kitchen",
      "label": "Kitchen",
      "hint": null,
      "project_type_label": "Kitchen",
      "q3_percent": -5,
      "min_m2": 3,
      "max_m2": 60,
      "sizes": [
        {
          "key": "small",
          "label": "Small",
          "m2": 7
        },
        {
          "key": "typical",
          "label": "Typical",
          "m2": 12
        },
        {
          "key": "large",
          "label": "Large",
          "m2": 20
        }
      ],
      "parts": [
        {
          "key": "strip_out",
          "label": "Strip out the old kitchen",
          "default_on": true,
          "per_m2_low_eur": 100,
          "per_m2_high_eur": 150
        },
        {
          "key": "units",
          "label": "Units, worktops and fitting",
          "default_on": true,
          "per_m2_low_eur": 850,
          "per_m2_high_eur": 1450
        },
        {
          "key": "plumbing_electrics",
          "label": "Plumbing and electrics",
          "default_on": true,
          "per_m2_low_eur": 200,
          "per_m2_high_eur": 350
        },
        {
          "key": "splashback",
          "label": "Splashback and wall tiles",
          "default_on": true,
          "per_m2_low_eur": 50,
          "per_m2_high_eur": 100
        },
        {
          "key": "floor",
          "label": "Floor",
          "default_on": true,
          "per_m2_low_eur": 100,
          "per_m2_high_eur": 180
        },
        {
          "key": "plaster_paint",
          "label": "Plaster and paint",
          "default_on": true,
          "per_m2_low_eur": 100,
          "per_m2_high_eur": 170
        }
      ],
      "always_left_out": [
        "Appliances"
      ],
      "call_note": null
    },
    {
      "key": "other_room",
      "label": "Another room",
      "hint": "Bedroom, living room, utility, hall and stairs",
      "project_type_label": "Something else",
      "q3_percent": -5,
      "min_m2": 3,
      "max_m2": 80,
      "sizes": [
        {
          "key": "small",
          "label": "Small",
          "m2": 9
        },
        {
          "key": "typical",
          "label": "Typical",
          "m2": 14
        },
        {
          "key": "large",
          "label": "Large",
          "m2": 22
        }
      ],
      "parts": [
        {
          "key": "plaster",
          "label": "Plaster skim",
          "default_on": true,
          "per_m2_low_eur": 25,
          "per_m2_high_eur": 50
        },
        {
          "key": "paint",
          "label": "Paint",
          "default_on": true,
          "per_m2_low_eur": 25,
          "per_m2_high_eur": 45
        },
        {
          "key": "floor",
          "label": "Floor",
          "default_on": true,
          "per_m2_low_eur": 50,
          "per_m2_high_eur": 115
        }
      ],
      "always_left_out": [
        "Fitted wardrobes and other fitted furniture"
      ],
      "call_note": null
    }
  ],
  "whole_home": {
    "label": "Whole home renovation",
    "project_type_label": "Whole home renovation",
    "q3_percent": -5,
    "min_m2": 20,
    "max_m2": 600,
    "levels": [
      {
        "key": "light",
        "label": "Light refresh",
        "hint": "Paint, floors, small repairs",
        "per_m2_low_eur": 550,
        "per_m2_high_eur": 950
      },
      {
        "key": "mid",
        "label": "Mid",
        "hint": "New kitchen and bathrooms, floors, decoration",
        "per_m2_low_eur": 950,
        "per_m2_high_eur": 1600
      },
      {
        "key": "full",
        "label": "Full",
        "hint": "Rewire, replumb, insulation, windows as well",
        "per_m2_low_eur": 1600,
        "per_m2_high_eur": 2500
      }
    ],
    "call_note": null
  },
  "several_rooms": {
    "label": "Several rooms",
    "project_type_label": "Several rooms",
    "max_rooms": 8
  }
}
$rates$::jsonb,
  'Rates card q3-price-calculator-rates v0.1.1, approved by Chris 2026-12-09 as the baseline; industry figures from published Irish sources checked 9 December 2026; Q3 5% under.',
  'Migration');
