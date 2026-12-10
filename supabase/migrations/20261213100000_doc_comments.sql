-- Comments Chris pins on his project documentation pages (https://chrisquinn.ie/projects/q3/,
-- built elsewhere; 2026-12-10). Contract: docs/doc-comments.md. Signed-in admins read every
-- comment, add one (status open, no reply) and delete their own while it is open; the assistant
-- sets status and reply over the database connection. Nothing for anon. At most 500 comments a
-- day (Europe/Dublin), so a bug cannot flood the table.

create table public.doc_comments (
  id uuid primary key default gen_random_uuid(),
  project text not null check (project ~ '^[a-z0-9-]{1,40}$'),
  doc text not null check (doc ~ '^[a-z0-9-]{1,40}$'),
  target text not null check (char_length(target) between 1 and 200),
  x numeric check (x is null or (x >= 0 and x <= 1)),
  y numeric check (y is null or (y >= 0 and y <= 1)),
  body text not null check (char_length(body) between 1 and 2000),
  status text not null default 'open' check (status in ('open', 'picked_up', 'done')),
  reply text check (reply is null or char_length(reply) <= 4000),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index doc_comments_open on public.doc_comments (project, doc, created_at) where status = 'open';
create index doc_comments_created on public.doc_comments (created_at);
comment on table public.doc_comments is
  'Comments pinned on the project documentation pages; status and reply are set by the assistant.';

revoke all on table public.doc_comments from public, anon, authenticated;
grant select, insert, delete on table public.doc_comments to authenticated;
grant select, insert, update, delete on table public.doc_comments to service_role;
alter table public.doc_comments enable row level security;

create policy "admins read doc comments" on public.doc_comments
  for select to authenticated using ((select public.is_admin()));
create policy "admins add open doc comments" on public.doc_comments
  for insert to authenticated
  with check ((select public.is_admin()) and status = 'open' and reply is null
              and created_by = (select auth.uid()));
create policy "admins delete their own open doc comments" on public.doc_comments
  for delete to authenticated
  using ((select public.is_admin()) and status = 'open' and created_by = (select auth.uid()));

-- The server's clock, not the browser's; and the daily cap.
create function private.doc_comments_before()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Europe/Dublin')::date;
begin
  if tg_op = 'INSERT' then
    new.created_at := now();
    new.updated_at := now();
    perform pg_advisory_xact_lock(hashtextextended('doc_comments_daily', 0));
    if (select count(*) from public.doc_comments
        where (created_at at time zone 'Europe/Dublin')::date = v_today) >= 500 then
      raise exception 'too many comments today (500)' using errcode = '53400';
    end if;
  else
    new.updated_at := now();
  end if;
  return new;
end;
$$;
revoke all on function private.doc_comments_before() from public, anon, authenticated;

create trigger doc_comments_before
  before insert or update on public.doc_comments
  for each row execute function private.doc_comments_before();
