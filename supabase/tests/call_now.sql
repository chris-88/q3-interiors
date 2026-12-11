-- "Call now" taps (docs/call-now.md) against the real database, in one transaction that is always
-- rolled back: exactly the columns the contract allows, the path and tag checks, who can read,
-- the limit bucket, and the 13-month purge.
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

-- Exactly these columns: a personal field added fails here.
select pg_temp.expect((select string_agg(column_name, ',' order by ordinal_position)
  from information_schema.columns where table_schema = 'public' and table_name = 'call_now_taps')
  = 'id,tapped_at,path,utm_source,utm_medium,utm_campaign,utm_content,utm_term',
  'call_now_taps holds only the path, the time and the tags');
select pg_temp.expect((select relrowsecurity from pg_class where oid = 'public.call_now_taps'::regclass),
  'RLS is on');

-- What the function writes (as postgres); the checks refuse what the contract refuses.
insert into public.call_now_taps (id, path, utm_source, utm_campaign)
values ('00000000-0000-4000-8000-0000000ca001', '/our-work/kitchen/', 'instagram', 'spring');
select pg_temp.expect_error($$insert into public.call_now_taps (path) values ('our-work')$$, '23514');
select pg_temp.expect_error($$insert into public.call_now_taps (path) values ('/a b')$$, '23514');
select pg_temp.expect_error($$insert into public.call_now_taps (path) values ('/a?b=1')$$, '23514');
select pg_temp.expect_error(format('insert into public.call_now_taps (path) values (%L)', '/' || repeat('a', 200)), '23514');
select pg_temp.expect_error($$insert into public.call_now_taps (path, utm_source) values ('/', '')$$, '23514');

-- The limit has its own bucket and setting.
select pg_temp.expect((select call_now_tap_limit_per_hour = 30 from public.booking_settings), 'tap limit 30 by default');
select pg_temp.expect(private.rate_limit_take('call_now', 'test-hash-call-now', null, 30), 'the call_now bucket takes');

-- Anon: nothing.
set local role anon;
select pg_temp.expect_error('select * from public.call_now_taps', '42501');
select pg_temp.expect_error($$insert into public.call_now_taps (path) values ('/')$$, '42501');
reset role;

-- Staff read; someone who is not staff sees no rows; nobody writes through the API.
insert into auth.users (id, aud, role, email) values
  ('00000000-0000-4000-8000-0000000ca101', 'authenticated', 'authenticated', 'staffcn@example.invalid'),
  ('00000000-0000-4000-8000-0000000ca102', 'authenticated', 'authenticated', 'outsidercn@example.invalid');
select private.add_staff('00000000-0000-4000-8000-0000000ca101', 'staffcn@example.invalid', 'Staff CN', 'staff');
set local role authenticated;
select pg_temp.as_user('00000000-0000-4000-8000-0000000ca101');
select pg_temp.expect((select count(*) = 1 from public.call_now_taps where id = '00000000-0000-4000-8000-0000000ca001'),
  'staff read taps');
select pg_temp.expect_error($$insert into public.call_now_taps (path) values ('/')$$, '42501');
select pg_temp.expect_error($$delete from public.call_now_taps$$, '42501');
select pg_temp.as_user('00000000-0000-4000-8000-0000000ca102');
select pg_temp.expect((select count(*) = 0 from public.call_now_taps), 'not staff: no rows');
reset role;

-- 13 months, with the landing sessions.
update public.call_now_taps set tapped_at = now() - interval '14 months'
where id = '00000000-0000-4000-8000-0000000ca001';
insert into public.call_now_taps (id, path) values ('00000000-0000-4000-8000-0000000ca002', '/');
select private.purge_landing_sessions();
select pg_temp.expect(not exists (select 1 from public.call_now_taps where id = '00000000-0000-4000-8000-0000000ca001'),
  'old taps deleted');
select pg_temp.expect(exists (select 1 from public.call_now_taps where id = '00000000-0000-4000-8000-0000000ca002'),
  'recent taps kept');

rollback;
