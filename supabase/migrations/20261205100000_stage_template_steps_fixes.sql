-- Corrections to the DRAFT usual steps (UX review 5 grade, 2026-12-01). Still a draft for Dad.
-- Strip out no longer repeats "Water and power off" (each first fix has its own isolation step),
-- and the few that were not plain verb-first steps, or were a wait rather than a task, are
-- reworded. Only the template rows change; steps already on a job are never touched.
update public.stage_templates
set steps = array_remove(steps, 'Water and power off')
where name = 'Strip out';

update public.stage_templates t
set steps = array_replace(t.steps, f.old, f.new)
from (values
  ('Silicone', 'Seal round the bath and basin'),
  ('Skim', 'Skim the walls and ceiling'),
  ('Tile or membrane', 'Tile the roof, or lay the membrane'),
  ('Building control inspection', 'Inspection before the pour'),
  ('Leave to dry before painting', 'Check the plaster is dry')
) f(old, new)
where f.old = any (t.steps);
