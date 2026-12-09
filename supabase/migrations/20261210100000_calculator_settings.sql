-- The price calculator's settings (slice 2, 2026-12-10; contract docs/calculator.md, "Settings
-- (admins)"). Admins read the current rate table in full, read the version history, and save a
-- change, which always adds the next version: calculations keep the version they were made with.
-- Only the figures and switches may change (part figures and default_on, q3_percent, size m²,
-- level figures, the checked month, the comparison switch); the shape (keys, labels, order,
-- bounds, rounding) comes with a release. Nothing for anon (still five).

-- The rates document with every editable value taken out: two documents with the same shape
-- differ only in figures and switches.
create function private.calculator_rates_shape(p jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select (p - 'room_types' - 'whole_home') || jsonb_build_object(
    'room_types', coalesce((
      select jsonb_agg(
        (t - 'q3_percent' - 'sizes' - 'parts') || jsonb_build_object(
          'sizes', coalesce((
            select jsonb_agg(s - 'm2' order by si)
            from jsonb_array_elements(t -> 'sizes') with ordinality x (s, si)), '[]'::jsonb),
          'parts', coalesce((
            select jsonb_agg(pt - 'default_on' - 'fixed_low_eur' - 'fixed_high_eur'
                             - 'per_m2_low_eur' - 'per_m2_high_eur' order by pi)
            from jsonb_array_elements(t -> 'parts') with ordinality y (pt, pi)), '[]'::jsonb))
        order by ti)
      from jsonb_array_elements(p -> 'room_types') with ordinality z (t, ti)), '[]'::jsonb),
    'whole_home', ((p -> 'whole_home') - 'q3_percent' - 'levels') || jsonb_build_object(
      'levels', coalesce((
        select jsonb_agg(l - 'per_m2_low_eur' - 'per_m2_high_eur' order by li)
        from jsonb_array_elements(p -> 'whole_home' -> 'levels') with ordinality w (l, li)),
        '[]'::jsonb)))
$$;
revoke all on function private.calculator_rates_shape(jsonb) from public, anon, authenticated;

-- A figure in euro: absent is 0; otherwise a whole number from 0 to 1,000,000.
create function private.calculator_euro(p_value jsonb, p_place text)
returns numeric
language plpgsql
immutable
set search_path = ''
as $$
declare
  v numeric;
begin
  if p_value is null or p_value = 'null'::jsonb then
    return 0;
  end if;
  if jsonb_typeof(p_value) <> 'number' then
    raise exception '%: enter a figure in euro.', p_place using errcode = '22023';
  end if;
  v := (p_value #>> '{}')::numeric;
  if v < 0 then
    raise exception '%: a figure cannot be below zero.', p_place using errcode = '22023';
  end if;
  if v <> trunc(v) then
    raise exception '%: use whole euro.', p_place using errcode = '22023';
  end if;
  if v > 1000000 then
    raise exception '%: a figure cannot be above €1,000,000.', p_place using errcode = '22023';
  end if;
  return v;
end;
$$;
revoke all on function private.calculator_euro(jsonb, text) from public, anon, authenticated;

-- Q3's percentage against the industry figure: a whole or half percent from -30 to +30.
create function private.calculator_percent(p_value jsonb, p_place text)
returns void
language plpgsql
immutable
set search_path = ''
as $$
declare
  v numeric;
begin
  if p_value is null or jsonb_typeof(p_value) <> 'number' then
    raise exception '%: enter Q3''s percentage.', p_place using errcode = '22023';
  end if;
  v := (p_value #>> '{}')::numeric;
  if v < -30 or v > 30 or v * 2 <> trunc(v * 2) then
    raise exception '%: Q3''s percentage must be a whole or half percent from -30 to +30.', p_place
      using errcode = '22023';
  end if;
end;
$$;
revoke all on function private.calculator_percent(jsonb, text) from public, anon, authenticated;

-- Every rule on the figures; raises 22023 naming the place.
create function private.calculator_check_figures(p jsonb)
returns void
language plpgsql
immutable
set search_path = ''
as $$
declare
  t jsonb;
  s jsonb;
  pt jsonb;
  l jsonb;
  v_place text;
  v_on integer;
  v_m2 numeric;
begin
  for t in select value from jsonb_array_elements(p -> 'room_types') loop
    perform private.calculator_percent(t -> 'q3_percent', t ->> 'label');
    for s in select value from jsonb_array_elements(t -> 'sizes') loop
      v_place := format('%s, %s size', t ->> 'label', s ->> 'label');
      if jsonb_typeof(s -> 'm2') is distinct from 'number' then
        raise exception '%: enter the square metres.', v_place using errcode = '22023';
      end if;
      v_m2 := (s ->> 'm2')::numeric;
      if v_m2 <= 0 or v_m2 <> round(v_m2, 1)
         or v_m2 < (t ->> 'min_m2')::numeric or v_m2 > (t ->> 'max_m2')::numeric then
        raise exception '%: the square metres must be from % to %, to one decimal place.',
          v_place, t ->> 'min_m2', t ->> 'max_m2' using errcode = '22023';
      end if;
    end loop;
    v_on := 0;
    for pt in select value from jsonb_array_elements(t -> 'parts') loop
      v_place := format('%s, %s', t ->> 'label', pt ->> 'label');
      if jsonb_typeof(pt -> 'default_on') is distinct from 'boolean' then
        raise exception '%: say whether it is on to start.', v_place using errcode = '22023';
      end if;
      if (pt ->> 'default_on')::boolean then
        v_on := v_on + 1;
      end if;
      if private.calculator_euro(pt -> 'fixed_low_eur', v_place)
         > private.calculator_euro(pt -> 'fixed_high_eur', v_place)
         or private.calculator_euro(pt -> 'per_m2_low_eur', v_place)
         > private.calculator_euro(pt -> 'per_m2_high_eur', v_place) then
        raise exception '%: the low figure is above the high one.', v_place using errcode = '22023';
      end if;
    end loop;
    if v_on = 0 then
      raise exception '%: at least one part must be on to start.', t ->> 'label' using errcode = '22023';
    end if;
  end loop;
  perform private.calculator_percent(p -> 'whole_home' -> 'q3_percent', p -> 'whole_home' ->> 'label');
  for l in select value from jsonb_array_elements(p -> 'whole_home' -> 'levels') loop
    v_place := format('%s, %s', p -> 'whole_home' ->> 'label', l ->> 'label');
    if jsonb_typeof(l -> 'per_m2_low_eur') is distinct from 'number'
       or jsonb_typeof(l -> 'per_m2_high_eur') is distinct from 'number' then
      raise exception '%: enter both figures.', v_place using errcode = '22023';
    end if;
    if private.calculator_euro(l -> 'per_m2_low_eur', v_place)
       > private.calculator_euro(l -> 'per_m2_high_eur', v_place) then
      raise exception '%: the low figure is above the high one.', v_place using errcode = '22023';
    end if;
  end loop;
end;
$$;
revoke all on function private.calculator_check_figures(jsonb) from public, anon, authenticated;

create function public.calculator_rates_admin()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v jsonb;
begin
  if not public.is_admin() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select jsonb_build_object(
    'version', version,
    'checked_month', to_char(checked_month, 'YYYY-MM'),
    'show_industry', show_industry,
    'rates', rates,
    'created_at', created_at,
    'created_by_name', created_by_name,
    'note', note)
  into v
  from public.calculator_rate_versions order by version desc limit 1;
  return v;
end;
$$;
revoke all on function public.calculator_rates_admin() from public, anon, authenticated;
grant execute on function public.calculator_rates_admin() to authenticated;

create function public.calculator_rate_history()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'version', version,
      'checked_month', to_char(checked_month, 'YYYY-MM'),
      'show_industry', show_industry,
      'created_at', created_at,
      'created_by_name', created_by_name,
      'note', note) order by version desc)
    from public.calculator_rate_versions), '[]'::jsonb);
end;
$$;
revoke all on function public.calculator_rate_history() from public, anon, authenticated;
grant execute on function public.calculator_rate_history() to authenticated;

create function public.save_calculator_rates(
  p_base_version integer,
  p_rates jsonb,
  p_checked_month date,
  p_show_industry boolean,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_current public.calculator_rate_versions;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_this_month date := date_trunc('month', now() at time zone 'Europe/Dublin')::date;
begin
  if not public.is_admin() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  -- One save at a time; the base must still be the current version.
  lock table public.calculator_rate_versions in share row exclusive mode;
  select * into v_current from public.calculator_rate_versions order by version desc limit 1;
  if v_current.version is null or p_base_version is distinct from v_current.version then
    raise exception 'Someone saved the rates since you opened them. Reload and make the change again.'
      using errcode = '40001';
  end if;

  if p_rates is null or jsonb_typeof(p_rates) <> 'object'
     or jsonb_typeof(p_rates -> 'room_types') is distinct from 'array'
     or jsonb_typeof(p_rates -> 'whole_home') is distinct from 'object'
     or jsonb_typeof(p_rates -> 'whole_home' -> 'levels') is distinct from 'array'
     or exists (select 1 from jsonb_array_elements(p_rates -> 'room_types') t
                where jsonb_typeof(t -> 'sizes') is distinct from 'array'
                   or jsonb_typeof(t -> 'parts') is distinct from 'array')
     or private.calculator_rates_shape(p_rates) <> private.calculator_rates_shape(v_current.rates) then
    raise exception 'Only the figures can change here.' using errcode = '22023';
  end if;
  perform private.calculator_check_figures(p_rates);

  if p_checked_month is null or extract(day from p_checked_month) <> 1
     or p_checked_month < date '2026-01-01' or p_checked_month > v_this_month then
    raise exception 'Checked month: choose a month from January 2026 to this month.' using errcode = '22023';
  end if;
  if p_show_industry is null then
    raise exception 'Say whether customers see the industry comparison.' using errcode = '22023';
  end if;
  if v_note is not null and char_length(v_note) > 1000 then
    raise exception 'Keep the note under 1,000 characters.' using errcode = '22023';
  end if;

  insert into public.calculator_rate_versions
    (version, checked_month, show_industry, rates, note, created_by_name)
  values (v_current.version + 1, p_checked_month, p_show_industry, p_rates, v_note,
    (select display_name from public.staff where user_id = (select auth.uid())));
  return jsonb_build_object('version', v_current.version + 1);
end;
$$;
revoke all on function public.save_calculator_rates(integer, jsonb, date, boolean, text) from public, anon, authenticated;
grant execute on function public.save_calculator_rates(integer, jsonb, date, boolean, text) to authenticated;
