-- Three more jobs in the price calculator (2026-12-11): extension (single storey), attic conversion
-- and garage conversion. Rates card q3-price-calculator-rates v0.2.0, "Added 2026-12-09",
-- approved by Chris: one price per m² of new or converted floor area each, on to start, Q3 5%
-- under. The table may have been changed in Settings since version 1, so this reads the current
-- version and adds the three room types to it as the next version, keeping every other figure,
-- percentage, the switch and the checked month exactly as they are. Calculations are not touched.
-- Idempotent: nothing happens when the current version already has these keys.

insert into public.calculator_rate_versions (version, checked_month, show_industry, rates, note, created_by_name)
select v.version + 1, v.checked_month, v.show_industry,
  jsonb_set(v.rates, '{room_types}', (v.rates -> 'room_types') || $types$
[
  {
    "key": "extension",
    "label": "Extension",
    "hint": "Single storey",
    "project_type_label": "Extension",
    "q3_percent": -5,
    "min_m2": 5,
    "max_m2": 80,
    "sizes": [
      { "key": "small", "label": "Small", "m2": 15 },
      { "key": "typical", "label": "Typical", "m2": 25 },
      { "key": "large", "label": "Large", "m2": 40 }
    ],
    "parts": [
      {
        "key": "build",
        "label": "Building the extension, finished inside",
        "default_on": true,
        "per_m2_low_eur": 2700,
        "per_m2_high_eur": 3400
      }
    ],
    "always_left_out": [
      "Professional fees, planning and design",
      "A kitchen or bathroom fitted inside (priced as its own room)"
    ],
    "call_note": "Ask whether they have planning or need it, and what goes in it; a kitchen or bathroom inside is priced as its own room."
  },
  {
    "key": "attic",
    "label": "Attic conversion",
    "hint": null,
    "project_type_label": "Attic conversion",
    "q3_percent": -5,
    "min_m2": 8,
    "max_m2": 80,
    "sizes": [
      { "key": "small", "label": "Small", "m2": 15 },
      { "key": "typical", "label": "Typical", "m2": 25 },
      { "key": "large", "label": "Large", "m2": 40 }
    ],
    "parts": [
      {
        "key": "convert",
        "label": "Converting the attic, finished inside",
        "default_on": true,
        "per_m2_low_eur": 1400,
        "per_m2_high_eur": 1900
      }
    ],
    "always_left_out": [
      "Professional fees, planning and design",
      "A kitchen or bathroom fitted inside (priced as its own room)"
    ],
    "call_note": "Ask about head height, the stairs and what the room is for; the figure is thin, from per-job prices."
  },
  {
    "key": "garage",
    "label": "Garage conversion",
    "hint": null,
    "project_type_label": "Something else",
    "q3_percent": -5,
    "min_m2": 8,
    "max_m2": 50,
    "sizes": [
      { "key": "small", "label": "Small", "m2": 15 },
      { "key": "typical", "label": "Typical", "m2": 18 },
      { "key": "large", "label": "Large", "m2": 25 }
    ],
    "parts": [
      {
        "key": "convert",
        "label": "Converting the garage, finished inside",
        "default_on": true,
        "per_m2_low_eur": 1100,
        "per_m2_high_eur": 1700
      }
    ],
    "always_left_out": [
      "Professional fees, planning and design",
      "A kitchen or bathroom fitted inside (priced as its own room)"
    ],
    "call_note": "Ask whether the garage is attached, what the walls and floor are like, and what the room is for; the figure is thin."
  }
]
$types$::jsonb),
  'Added extension, attic conversion and garage conversion (rates card v0.2.0, approved by Chris 2026-12-09); everything else as in version ' || v.version || '.',
  'Migration'
from (select * from public.calculator_rate_versions order by version desc limit 1) v
where not exists (
  select 1 from jsonb_array_elements(v.rates -> 'room_types') t
  where t ->> 'key' in ('extension', 'attic', 'garage'));
