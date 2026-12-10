-- Comments on the project documentation pages (docs/doc-comments.md): admins only, open on insert,
-- no updates from the browser, delete own while open, checks, the daily cap. Always rolled back.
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
create function pg_temp.add(p_body text, p_x numeric default 0.5) returns uuid language sql as $$
  insert into public.doc_comments (project, doc, target, x, y, body)
  values ('q3', 'design', 'screen-ads-list', p_x, 0.25, p_body) returning id
$$;
create temp table ids (name text primary key, id uuid);
grant all on ids to anon, authenticated;
grant execute on all functions in schema pg_temp to anon, authenticated;

insert into auth.users (id, aud, role, email) values
  ('00000000-0000-4000-8000-0000000dc0a1', 'authenticated', 'authenticated', 'docadmin@example.invalid'),
  ('00000000-0000-4000-8000-0000000dc0a2', 'authenticated', 'authenticated', 'docadmin2@example.invalid'),
  ('00000000-0000-4000-8000-0000000dc0b1', 'authenticated', 'authenticated', 'docstaff@example.invalid');
select private.add_staff('00000000-0000-4000-8000-0000000dc0a1', 'docadmin@example.invalid', 'Doc Admin', 'admin');
select private.add_staff('00000000-0000-4000-8000-0000000dc0a2', 'docadmin2@example.invalid', 'Doc Admin Two', 'admin');
select private.add_staff('00000000-0000-4000-8000-0000000dc0b1', 'docstaff@example.invalid', 'Doc Staff', 'staff');

-- anon: nothing.
set local role anon;
select pg_temp.expect_error('select count(*) from public.doc_comments', '42501');
select pg_temp.expect_error($q$select pg_temp.add('From anon')$q$, '42501');
reset role;

-- Staff who are not admins: see nothing, add nothing.
set local role authenticated;
select pg_temp.as_user('00000000-0000-4000-8000-0000000dc0b1');
select pg_temp.expect_error($q$select pg_temp.add('From staff')$q$, '42501');

-- An admin adds, lists and deletes their own open comment.
select pg_temp.as_user('00000000-0000-4000-8000-0000000dc0a1');
insert into ids values ('a', pg_temp.add('Make the chips one row.'));
insert into ids values ('b', pg_temp.add('Keep this one.', null));
select pg_temp.expect((select status = 'open' and reply is null and created_by = '00000000-0000-4000-8000-0000000dc0a1'
  from public.doc_comments where id = (select id from ids where name = 'a')), 'open, no reply, mine');
select pg_temp.expect((select count(*) = 2 from public.doc_comments
  where id in (select id from ids)), 'the admin lists them');
-- Not as picked up, not with a reply, not as someone else, and no update at all.
select pg_temp.expect_error($q$insert into public.doc_comments (project, doc, target, body, status)
  values ('q3', 'design', 't', 'x', 'done')$q$, '42501');
select pg_temp.expect_error($q$insert into public.doc_comments (project, doc, target, body, reply)
  values ('q3', 'design', 't', 'x', 'my own reply')$q$, '42501');
select pg_temp.expect_error($q$insert into public.doc_comments (project, doc, target, body, created_by)
  values ('q3', 'design', 't', 'x', '00000000-0000-4000-8000-0000000dc0a2')$q$, '42501');
select pg_temp.expect_error($q$update public.doc_comments set status = 'done'$q$, '42501');
select pg_temp.expect_error($q$update public.doc_comments set reply = 'x'$q$, '42501');
-- Checks: patterns, lengths, ranges.
select pg_temp.expect_error($q$insert into public.doc_comments (project, doc, target, body)
  values ('Q3 Site', 'design', 't', 'x')$q$, '23514');
select pg_temp.expect_error($q$insert into public.doc_comments (project, doc, target, body)
  values ('q3', 'design/2', 't', 'x')$q$, '23514');
select pg_temp.expect_error($q$insert into public.doc_comments (project, doc, target, body)
  values ('q3', 'design', '', 'x')$q$, '23514');
select pg_temp.expect_error($q$insert into public.doc_comments (project, doc, target, body)
  values ('q3', 'design', repeat('t', 201), 'x')$q$, '23514');
select pg_temp.expect_error($q$insert into public.doc_comments (project, doc, target, body)
  values ('q3', 'design', 't', '')$q$, '23514');
select pg_temp.expect_error($q$insert into public.doc_comments (project, doc, target, body)
  values ('q3', 'design', 't', repeat('b', 2001))$q$, '23514');
select pg_temp.expect_error($q$select pg_temp.add('x', 1.5)$q$, '23514');
select pg_temp.expect_error($q$select pg_temp.add('x', -0.1)$q$, '23514');
-- A browser cannot backdate a comment.
with x as (insert into public.doc_comments (project, doc, target, body, created_at)
  values ('q3', 'plan', 't', 'Backdated?', '2020-01-01') returning id)
insert into ids select 'c', id from x;
select pg_temp.expect((select created_at > now() - interval '1 minute' from public.doc_comments
  where id = (select id from ids where name = 'c')), 'the server sets the time');

-- Another admin sees it but cannot delete it; its author can, while it is open.
select pg_temp.as_user('00000000-0000-4000-8000-0000000dc0a2');
delete from public.doc_comments where id = (select id from ids where name = 'a');
select pg_temp.expect((select count(*) = 1 from public.doc_comments where id = (select id from ids where name = 'a')),
  'not someone else''s');
select pg_temp.as_user('00000000-0000-4000-8000-0000000dc0a1');
delete from public.doc_comments where id = (select id from ids where name = 'a');
select pg_temp.expect((select count(*) = 0 from public.doc_comments where id = (select id from ids where name = 'a')),
  'own open comment deleted');
reset role;

-- The assistant picks one up over the database connection; then the author cannot delete it.
update public.doc_comments set status = 'picked_up', reply = 'On it.'
where id = (select id from ids where name = 'b');
set local role authenticated;
select pg_temp.as_user('00000000-0000-4000-8000-0000000dc0a1');
delete from public.doc_comments where id = (select id from ids where name = 'b');
select pg_temp.expect((select status = 'picked_up' and reply = 'On it.' and updated_at >= created_at
  from public.doc_comments where id = (select id from ids where name = 'b')), 'picked up stays');
reset role;

-- The daily cap: 500 a day (Dublin), the 501st refused.
insert into public.doc_comments (project, doc, target, body, created_by)
select 'q3', 'design', 'bulk', 'n' || g, '00000000-0000-4000-8000-0000000dc0a1'
from generate_series(1, 500 - (select count(*)::integer from public.doc_comments
  where (created_at at time zone 'Europe/Dublin')::date = (now() at time zone 'Europe/Dublin')::date)) g;
set local role authenticated;
select pg_temp.as_user('00000000-0000-4000-8000-0000000dc0a1');
select pg_temp.expect_error($q$select pg_temp.add('One too many')$q$, '53400');
reset role;

rollback;
