-- Steps within a job plan stage (UX review 5, release 2; Chris: a stage such as strip-out should
-- hold the sub-steps of what has to be done, not only products and owners). A step is a short
-- line of work with a tick: no owner (the stage's tradesperson owns its steps), no date, no price.
-- A stage can be marked done with steps unticked; the screen only offers it when all are ticked.
-- Staff read under RLS; every write is one of the security-definer functions below, active staff
-- only. Nothing for anon (the five stay five).

create table public.job_steps (
  id uuid primary key default gen_random_uuid(),
  enquiry_id uuid not null references public.enquiries (id) on delete cascade,
  stage_id uuid not null references public.job_stages (id) on delete cascade,
  text text not null check (char_length(text) between 2 and 120 and text = btrim(text)),
  position integer not null,
  done_at timestamptz,
  done_by_name text,
  created_at timestamptz not null default now()
);
create index job_steps_stage on public.job_steps (stage_id, position);
create index job_steps_enquiry on public.job_steps (enquiry_id);
comment on table public.job_steps is
  'The steps of a job plan stage: a line of work and a tick. Staff read; written by functions.';

revoke all on table public.job_steps from public, anon, authenticated;
grant select on table public.job_steps to authenticated;
grant select, insert, update, delete on table public.job_steps to service_role;
alter table public.job_steps enable row level security;
create policy "staff read" on public.job_steps for select to authenticated
  using ((select public.is_staff()));

-- The usual steps of each template stage, offered as suggestions (never added until tapped).
-- Seeded in 20261204110000_stage_template_steps_seed.sql.
alter table public.stage_templates
  add column steps text[] not null default '{}'
    check (cardinality(steps) <= 20 and array_position(steps, null) is null);

-- A step's text: tidied, 2 to 120 characters.
create function private.step_text(p text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare v text := private.tidy(p);
begin
  if v is null or char_length(v) < 2 or char_length(v) > 120 then
    raise exception 'step text' using errcode = '22023';
  end if;
  return v;
end;
$$;
revoke all on function private.step_text(text) from public, anon, authenticated;

-- Add steps at the end of a stage, in the order given (one for "+ Add a step", several for
-- "Add all"). Returns the new ids in order.
create function public.add_job_steps(p_stage_id uuid, p_texts text[])
returns uuid[]
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_stage public.job_stages;
  v_next integer;
  v_text text;
  v_id uuid;
  v_ids uuid[] := '{}';
begin
  perform private.plan_actor();
  if p_texts is null or cardinality(p_texts) = 0 or cardinality(p_texts) > 40 then
    raise exception 'steps' using errcode = '22023';
  end if;
  select * into v_stage from public.job_stages where id = p_stage_id for update;
  if not found then
    raise exception 'stage not found' using errcode = 'P0002';
  end if;
  select coalesce(max(position), 0) into v_next from public.job_steps where stage_id = p_stage_id;
  foreach v_text in array p_texts loop
    v_next := v_next + 1;
    insert into public.job_steps (enquiry_id, stage_id, text, position)
    values (v_stage.enquiry_id, p_stage_id, private.step_text(v_text), v_next)
    returning id into v_id;
    v_ids := v_ids || v_id;
  end loop;
  return v_ids;
end;
$$;

create function public.add_job_step(p_stage_id uuid, p_text text)
returns uuid
language sql
security definer
set search_path = ''
as $$
  select (public.add_job_steps(p_stage_id, array[p_text]))[1]
$$;

create function public.rename_job_step(p_step_id uuid, p_text text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_text text;
begin
  perform private.plan_actor();
  v_text := private.step_text(p_text);
  update public.job_steps set text = v_text where id = p_step_id;
  if not found then
    raise exception 'step not found' using errcode = 'P0002';
  end if;
end;
$$;

-- Move a step one place up (-1) or down (1) within its stage; at either end nothing moves.
create function public.move_job_step(p_step_id uuid, p_by integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_step public.job_steps;
  v_other public.job_steps;
begin
  perform private.plan_actor();
  if p_by is null or p_by not in (-1, 1) then
    raise exception 'move' using errcode = '22023';
  end if;
  select * into v_step from public.job_steps where id = p_step_id for update;
  if not found then
    raise exception 'step not found' using errcode = 'P0002';
  end if;
  select * into v_other from public.job_steps
  where stage_id = v_step.stage_id
    and (case when p_by < 0 then position < v_step.position else position > v_step.position end)
  order by case when p_by < 0 then -position else position end
  limit 1
  for update;
  if not found then
    return;
  end if;
  update public.job_steps set position = v_other.position where id = v_step.id;
  update public.job_steps set position = v_step.position where id = v_other.id;
end;
$$;

-- Tick or untick a step; the tick keeps who ticked it. No history event (a tick is too small).
create function public.set_job_step_done(p_step_id uuid, p_done boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_name text := private.plan_actor();
begin
  if p_done is null then
    raise exception 'done' using errcode = '22023';
  end if;
  update public.job_steps
  set done_at = case when p_done then coalesce(done_at, now()) end,
      done_by_name = case when p_done then coalesce(done_by_name, v_name) end
  where id = p_step_id;
  if not found then
    raise exception 'step not found' using errcode = 'P0002';
  end if;
end;
$$;

create function public.remove_job_step(p_step_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.plan_actor();
  delete from public.job_steps where id = p_step_id;
  if not found then
    raise exception 'step not found' using errcode = 'P0002';
  end if;
end;
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'public.add_job_steps(uuid, text[])', 'public.add_job_step(uuid, text)',
    'public.rename_job_step(uuid, text)', 'public.move_job_step(uuid, integer)',
    'public.set_job_step_done(uuid, boolean)', 'public.remove_job_step(uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end;
$$;
