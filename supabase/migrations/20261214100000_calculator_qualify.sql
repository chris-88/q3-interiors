-- The four questions after a price calculation (2026-12-13; vault brief
-- q3-qualifying-funnel-brief; contract docs/calculator.md, "qualify"). The `calculator` function's
-- `qualify` action stores the answers (with the labels as shown), the outcome and the reason on the
-- calculation; answering again overwrites. "Booked anyway" is derived: an enquiry holds a
-- calculation whose outcome is no. Staff read these columns with the rest of the row (RLS
-- unchanged); anon still has no access. Retention unchanged: they go with the calculation.

alter table public.calculations
  add column qualify_answers jsonb check (qualify_answers is null or jsonb_typeof(qualify_answers) = 'array'),
  add column qualify_outcome text check (qualify_outcome is null or qualify_outcome in ('yes', 'no')),
  add column qualify_reason text check (qualify_reason is null or qualify_reason in ('area', 'rent', 'timing', 'budget')),
  add column qualified_at timestamptz,
  -- A whole set or nothing (written so that no branch can be NULL, which a check would let pass).
  add constraint calculations_qualify_shape check (
    (qualify_outcome is null and qualify_answers is null and qualify_reason is null and qualified_at is null)
    or (qualify_outcome is not distinct from 'yes' and qualify_answers is not null and qualify_reason is null
        and qualified_at is not null)
    or (qualify_outcome is not distinct from 'no' and qualify_answers is not null and qualify_reason is not null
        and qualified_at is not null));

comment on column public.calculations.qualify_answers is
  'The four answers after the result, in question order, with the labels as shown: [{question, question_label, answer, answer_label}].';
comment on column public.calculations.qualify_outcome is
  'yes or no from the qualifying rule; an enquiry holding a calculation with no booked anyway.';
