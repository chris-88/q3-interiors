-- Phone enquiries (2026-12-11, vault brief q3-call-now-and-phone-enquiries-brief, slice 2): Dad
-- adds an enquiry he took on the phone in the staff console. It is a normal enquiry (reference,
-- revision, attribution, history, stage, report, retention), marked `origin = 'phone'`, made with
-- the published form phone_enquiry@1 (supabase/forms/published.sql), with the call recorded as
-- held at that moment by the person who adds it. No email is needed: every customer email is
-- queued only when there is an address, and sending an estimate, a quote or an emailed visit
-- link already refuses one without (22023 "no email address").
--
-- Staff only (active staff, security definer); anon gets nothing (the five stay five).

alter table public.enquiries
  add column origin text not null default 'web' check (origin in ('web', 'phone'));
comment on column public.enquiries.origin is
  'web: the customer''s own form (default); phone: added in the staff console after a phone call.';

-- An Irish phone number reduced to its digits in national form, for matching only:
-- "+353 87 239 2436", "00353872392436" and "087 239 2436" all give "0872392436".
create function private.phone_key(p_phone text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when d is null or d = '' then null
    when d like '00353%' then '0' || substr(d, 6)
    when d like '353%' and char_length(d) >= 11 then '0' || substr(d, 4)
    else d
  end
  from (select regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g') as d) x
$$;
revoke all on function private.phone_key(text) from public;

-- Open enquiries (not won, lost or closed as not suitable) with the same number, newest first.
create function public.find_open_enquiries_by_phone(p_phone text)
returns table (id uuid, reference text, name text, submitted_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_key text := private.phone_key(p_phone);
begin
  if not public.is_staff() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_key is null or char_length(v_key) < 7 then
    return;
  end if;
  return query
    select e.id, e.reference, e.answers ->> 'name', e.submitted_at
    from public.enquiries e
    where private.phone_key(e.answers ->> 'phone') = v_key
      and e.outcome is distinct from 'won' and e.outcome is distinct from 'lost'
      and e.status <> 'unsuitable'
    order by e.submitted_at desc
    limit 5;
end;
$$;
revoke all on function public.find_open_enquiries_by_phone(text) from public, anon;
grant execute on function public.find_open_enquiries_by_phone(text) to authenticated;

-- Creates the enquiry. A retry with the same key returns the same enquiry. With an open enquiry
-- on the same number it refuses (23505, the matches in the detail) unless p_allow_duplicate.
create function public.create_phone_enquiry(
  p_idempotency_key uuid,
  p_answers jsonb,
  p_notes text default null,
  p_allow_duplicate boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  v_uid uuid := (select auth.uid());
  v_name text;
  v_schema jsonb;
  v_clean jsonb;
  v_notes text := nullif(btrim(coalesce(p_notes, ''), E' \t\r\n'), '');
  v_id uuid;
  v_reference text;
  v_attempt integer := 0;
  v_matches jsonb;
begin
  if not public.is_staff() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_idempotency_key is null then
    raise exception 'idempotency key is required' using errcode = '22023';
  end if;
  select e.id, e.reference into v_id, v_reference
  from public.enquiries e where e.idempotency_key = p_idempotency_key;
  if found then
    return jsonb_build_object('id', v_id, 'reference', v_reference);
  end if;
  if v_notes is not null and char_length(v_notes) > 1000 then
    raise exception 'write notes of up to 1,000 characters' using errcode = '22023';
  end if;
  if jsonb_typeof(p_answers) is distinct from 'object' then
    raise exception 'answers must be an object' using errcode = '22023';
  end if;
  select display_name into v_name from public.staff where user_id = v_uid;
  select schema into v_schema from public.form_versions where form_id = 'phone_enquiry' and version = 1;
  if not found then
    raise exception 'the phone enquiry form is not published' using errcode = '22023';
  end if;
  -- The next step is a site visit; what the customer adds later comes through the visit link.
  v_clean := private.clean_answers(v_schema,
    (p_answers - 'email' - 'site_street' - 'site_unit' - 'description')
      || jsonb_build_object('appointment_preference', 'on_site'));

  if not coalesce(p_allow_duplicate, false) then
    select jsonb_agg(jsonb_build_object('id', m.id, 'reference', m.reference, 'name', m.name))
    into v_matches
    from public.find_open_enquiries_by_phone(v_clean ->> 'phone') m;
    if v_matches is not null then
      raise exception 'open enquiry with this phone number' using errcode = '23505',
        detail = v_matches::text;
    end if;
  end if;

  loop
    v_reference := 'Q3-' || (
      select string_agg(substr(c_alphabet, 1 + floor(random() * length(c_alphabet))::integer, 1), '')
      from generate_series(1, 6));
    begin
      insert into public.enquiries (reference, idempotency_key, form_id, form_version, answers,
                                    origin, call_held_at)
      values (v_reference, p_idempotency_key, 'phone_enquiry', 1, v_clean, 'phone', now())
      returning id into v_id;
      exit;
    exception when unique_violation then
      select e.id, e.reference into v_id, v_reference
      from public.enquiries e where e.idempotency_key = p_idempotency_key;
      if found then
        return jsonb_build_object('id', v_id, 'reference', v_reference);
      end if;
      v_attempt := v_attempt + 1;
      if v_attempt >= 5 then
        raise;
      end if;
    end;
  end loop;

  insert into public.enquiry_revisions (enquiry_id, revision, form_id, form_version, answers, author)
  values (v_id, 1, 'phone_enquiry', 1, v_clean, 'staff');
  insert into public.enquiry_attribution (enquiry_id, tracking) values (v_id, 'unknown');
  perform private.sync_site_details_from_answers(v_id);

  insert into public.enquiry_events (enquiry_id, kind, to_status, detail, actor_user_id, actor_name)
  values (v_id, 'submitted', 'new', 'Added from a phone call', v_uid, v_name);
  insert into public.enquiry_events (enquiry_id, kind, detail, actor_user_id, actor_name)
  values (v_id, 'call_held_early', 'Spoke with the customer on the phone', v_uid, v_name);
  if v_notes is not null then
    insert into public.enquiry_events (enquiry_id, kind, detail, actor_user_id, actor_name)
    values (v_id, 'note_added', v_notes, v_uid, v_name);
  end if;
  return jsonb_build_object('id', v_id, 'reference', v_reference);
end;
$$;
revoke all on function public.create_phone_enquiry(uuid, jsonb, text, boolean) from public, anon;
grant execute on function public.create_phone_enquiry(uuid, jsonb, text, boolean) to authenticated;
