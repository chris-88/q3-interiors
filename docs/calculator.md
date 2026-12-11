# The price calculator: contract (v1)

The homeowner price calculator on `https://q3interiors.ie` (the website repo draws the page) asks the booking backend (this repo) for everything: the page never holds a rate. This file is the contract between the two. It follows contract v1 in the vault brief `q3-price-calculator-brief` (approved by Chris, 2026-12-09); details the brief left open are decided here and marked **Decided**.

The figure is a guide price, never an estimate or a quote. The customer is shown one range: Q3's figure. Staff see both Q3's figure and the industry figure.

## The endpoint

```text
POST https://api.chrisquinn.ie/q3-interiors/functions/v1/calculator
Content-Type: application/json
apikey: <the booking site's public anon key>
Authorization: Bearer <the same anon key>
```

- **Decided:** one function, two actions, chosen by `action` in the body (the same shape as `public-booking`).
- **Anon key:** the stack's functions router checks for a JWT, and the anon key satisfies it. It is the same public key the booking site already ships; it grants nothing else (anon has no table access). The website reads it from its own build-time config.
- **CORS:** the gateway answers the preflight for any origin. The function itself refuses a request whose `Origin` header is present and not allowed, with `403 {"error":"origin_not_allowed"}`. **Decided:** allowed origins are `https://q3interiors.ie` and any `http://127.0.0.1:<port>` or `http://localhost:<port>` (the website's `astro preview` on 4321, moved by `E2E_PORT`). A request with no `Origin` header (a server, `curl`, the uptime check) is allowed and rate limited like any other.
- **Body size:** at most 16 KB, else `413 {"error":"too_large"}`.
- **Limits** (per address per hour; the address is never stored, only its keyed hash, as for the booking functions): `config` counts against the booking read limit (`booking_read_limit_per_hour`, 300); `calculate` has its own bucket, `calculator_limit_per_hour`, default 60 per caller (**Decided**; each address has its own 60, never one shared 60). Over the limit: `429 {"error":"rate_limited"}`; the page should say "Please try again in a while."
- **Nothing is stored on the visitor's device** by this exchange.

## `config`

Request: `{"action": "config"}`

Response `200`:

```json
{
  "version": 1,
  "checked_month": "2026-12",
  "checked_label": "December 2026",
  "jobs": [
    { "key": "one_room", "label": "One room" },
    { "key": "several_rooms", "label": "Several rooms", "max_rooms": 8 },
    { "key": "whole_home", "label": "Whole home renovation" }
  ],
  "room_types": [
    {
      "key": "bathroom",
      "label": "Bathroom",
      "hint": "Also an en suite or a downstairs toilet",
      "project_type_label": "Bathroom",
      "min_m2": 1,
      "max_m2": 30,
      "sizes": [
        { "key": "small", "label": "Small", "m2": 3 },
        { "key": "typical", "label": "Typical", "m2": 5 },
        { "key": "large", "label": "Large", "m2": 8 }
      ],
      "parts": [{ "key": "strip_out", "label": "Strip out the old room", "default_on": true }],
      "always_left_out": []
    }
  ],
  "whole_home": {
    "label": "Whole home renovation",
    "project_type_label": "Whole home renovation",
    "min_m2": 20,
    "max_m2": 600,
    "levels": [
      { "key": "light", "label": "Light refresh", "hint": "Paint, floors, small repairs" },
      { "key": "mid", "label": "Mid", "hint": "New kitchen and bathrooms, floors, decoration" },
      { "key": "full", "label": "Full", "hint": "Rewire, replumb, insulation, windows as well" }
    ]
  },
  "several_rooms_project_type_label": "Several rooms"
}
```

- No rates, no percentages and no switch are ever in `config`.
- Room types, in order: `bathroom`, `kitchen`, `other_room` ("Another room": bedroom, living room, utility, hall and stairs; `project_type_label` "Something else"), and from 2026-12-11 (rates card v0.2.0) three jobs priced by new or converted floor area:

  | `key`       | `label`           | `hint`        | `project_type_label` | Sizes (small, typical, large) | `min_m2` to `max_m2` | The one part (`key`)                              |
  | ----------- | ----------------- | ------------- | -------------------- | ----------------------------- | -------------------- | ------------------------------------------------- |
  | `extension` | Extension         | Single storey | Extension            | 15, 25, 40 m²                 | 5 to 80              | `build`: Building the extension, finished inside  |
  | `attic`     | Attic conversion  | (none)        | Attic conversion     | 15, 25, 40 m²                 | 8 to 80              | `convert`: Converting the attic, finished inside  |
  | `garage`    | Garage conversion | (none)        | Something else       | 15, 18, 25 m²                 | 8 to 50              | `convert`: Converting the garage, finished inside |

  Each has `always_left_out` "Professional fees, planning and design" and "A kitchen or bathroom fitted inside (priced as its own room)". Their one part is on to start and is the only part, so the page may show no parts step for them (send `parts: ["build"]` or `["convert"]`, the part list from `config`). The booking form has no garage option, so a garage conversion books as "Something else".

- `project_type_label` is the exact label to put in the booking link's `project_type`.
- `always_left_out` lists what the room's figure never covers ("Appliances" for a kitchen; "Fitted wardrobes and other fitted furniture" for another room), to say under the result.
- **Forward compatibility (the page must hold to this):**
  - Draw room types, sizes, parts and levels from the lists, in their order. Never hard-code a list of keys.
  - Ignore any field you do not know, at every level.
  - A job key, room type, part or level you do not know: leave it out of the page rather than fail.
  - `version` is an integer that only goes up. `checked_month` is `YYYY-MM`; show `checked_label`.

## `calculate`

Request:

```json
{
  "action": "calculate",
  "version": 1,
  "job": "one_room",
  "rooms": [
    {
      "type": "bathroom",
      "size": { "preset": "typical" },
      "parts": ["strip_out", "plumbing", "suite", "wall_tiles", "floor", "plaster_paint"]
    }
  ],
  "from": "calculator",
  "utm": {
    "source": "q3website",
    "medium": "referral",
    "campaign": null,
    "content": "calculator",
    "term": null
  }
}
```

- `job`: `one_room` (exactly one room), `several_rooms` (one to 8 rooms of any room type, extension and conversions included (**Decided**), e.g. an extension with a new kitchen; the sum, no discount) or `whole_home` (then `home` in place of `rooms`: `{"level": "full", "m2": 100}`).
- `size`: `{"preset": "<size key>"}` or `{"m2": <number>}` within the room type's `min_m2` to `max_m2`, at most one decimal place.
- `parts`: the keys switched on, at least one. Parts not listed are off and are said under "left out".
- `version`: the `version` from `config` (optional). **Decided:** the sum always uses the current table; if `version` is given and is no longer current, the response still succeeds and its own `version` tells the page to refresh `config` before the next ask.
- `from` (optional): `calculator`, or `blog:<post-slug>` (slug: lower-case letters, digits and single hyphens, at most 60). Anything else is stored as `calculator`.
- `utm` (optional): the page URL's campaign tags, each a string of at most 200 characters or null. Extra keys are ignored.

Response `200`:

```json
{
  "id": "6f1c2a8e-3b4d-4e5f-8a9b-0c1d2e3f4a5b",
  "version": 1,
  "checked_month": "2026-12",
  "checked_label": "December 2026",
  "shown": { "low_eur": 9000, "high_eur": 13000 },
  "rooms": [
    {
      "type": "bathroom",
      "label": "Bathroom",
      "m2": 5,
      "size": "typical",
      "shown": { "low_eur": 9000, "high_eur": 13000 },
      "parts": [
        { "key": "strip_out", "label": "Strip out the old room", "low_eur": 650, "high_eur": 850 }
      ],
      "left_out": ["Electrics and lighting"]
    }
  ],
  "industry": { "low_eur": 9500, "high_eur": 14000 }
}
```

- `id` is a random UUID: the only thing the booking link carries (`calc=<id>`).
- `shown` is the range to show: Q3's figure (see "The sum").
- `rooms[].parts` are Q3's figure per part, each rounded to the nearest €50, as a guide to what drives the price. **Decided:** they are not rounded outward, so they need not add up to `shown`; never present them as a sum.
- `rooms[].left_out`: the labels of the parts switched off, then the room type's `always_left_out`.
- For `whole_home`, `rooms` holds one entry with `type` `whole_home`, `level`, `m2` and no `parts`.
- `industry` is present only while the comparison switch is on (it starts off). Treat a missing `industry` as "do not show a comparison".
- The same forward-compatibility rules apply: ignore fields you do not know.

## `qualify`

After the result the website asks four questions (vault brief `q3-qualifying-funnel-brief`, "The four questions"); the backend decides whether a call is worth booking and stores the answers on the calculation. The questions come from `config` (below), so the page draws them from the backend and the rule can change without a website release.

Request:

```json
{
  "action": "qualify",
  "id": "6f1c2a8e-3b4d-4e5f-8a9b-0c1d2e3f4a5b",
  "answers": { "where": "dublin", "home": "own", "start": "3m", "budget": "stretch" }
}
```

Response `200`:

```json
{ "outcome": "yes", "reason": null }
```

or `{ "outcome": "no", "reason": "area" | "rent" | "timing" | "budget" }`.

- **The rule** (`supabase/functions/_shared/qualify.ts`, unit tested): the first failing question in the order `where`, `home`, `start`, `budget` gives the reason. `where` = `elsewhere` fails with `area`; `home` = `rent` with `rent`; `start` = `later` or `looking` with `timing`; `budget` = `no` with `budget`. Every other answer passes ("I haven't set a budget yet" passes: the call is where a budget gets set).
- Answering again overwrites the stored answers, outcome and time.
- All four answers are required and must be known answer ids: otherwise `422 {"error": "invalid", "field": "answers.<question>"}`. An id that is not a calculation (or was deleted): `404 {"error": "unknown_calculation"}`. Never a 500 for a bad request.
- The same limit (`calculate`'s bucket, per caller) and the same origins as `calculate`.
- The website carries `calc=<id>` to the yes page (`/price-calculator/next-step/`) and to the no page (`/price-calculator/not-yet/`); the booking links on both carry it as before, so a booking from the no page is "booked anyway" (see "Staff read").

### The questions in `config`

`config` gains `questions`, in order:

```json
"questions": [
  {
    "id": "where",
    "label": "Where is the home?",
    "answers": [
      { "id": "dublin", "label": "Dublin" },
      { "id": "meath", "label": "Meath" },
      { "id": "kildare", "label": "Kildare" },
      { "id": "wicklow", "label": "Wicklow" },
      { "id": "elsewhere", "label": "Somewhere else" }
    ]
  },
  { "id": "home", "label": "Whose home is it?", "answers": [{ "id": "own", "label": "I own it" }, { "id": "buying", "label": "I'm buying it" }, { "id": "family", "label": "It's a family member's" }, { "id": "rent", "label": "I rent it" }] },
  { "id": "start", "label": "When would you like the work to start?", "answers": [{ "id": "asap", "label": "As soon as possible" }, { "id": "3m", "label": "In the next 3 months" }, { "id": "6m", "label": "In 3 to 6 months" }, { "id": "later", "label": "More than 6 months away" }, { "id": "looking", "label": "I'm only looking at prices for now" }] },
  { "id": "budget", "label": "Is the range you saw about what you planned to spend?", "answers": [{ "id": "yes", "label": "Yes, about that" }, { "id": "stretch", "label": "It's more than I planned, but I could get there" }, { "id": "unset", "label": "I haven't set a budget yet" }, { "id": "no", "label": "It's a lot more than I can spend" }] }
]
```

Which answers fail is not in `config` (the page does not need it; it shows the page for the `outcome` it gets back). A question or answer the page does not know: draw it from the list anyway; it is all labels.

## `follow_up`

"Leave your number" on the no page (vault brief `q3-qualifying-funnel-brief`, "Added 2026-12-11"): someone who did not qualify asks Q3 to get in touch later. The website shows the form for the reasons `timing` and `budget` only. Nothing is sent to the customer by the system: a person gets in touch.

Request:

```json
{
  "action": "follow_up",
  "id": "6f1c2a8e-3b4d-4e5f-8a9b-0c1d2e3f4a5b",
  "name": "Aoife",
  "phone": "087 123 4567",
  "email": "aoife@example.com",
  "when": "6m",
  "note": "Kitchen first, bathroom later."
}
```

Response `200`: `{"ok": true}`.

- `id`: the calculation's id (a UUID).
- `name`: required, 1 to 80 characters after trimming, no line breaks.
- `phone`: optional, 5 to 30 characters of digits, spaces and `+ ( ) - .`, with at least 5 digits.
- `email`: optional, a plausible address (`something@something.tld`, no spaces), at most 254 characters.
- At least one of `phone` and `email`; an empty string counts as absent.
- `when`: `3m`, `6m` or `12m` ("In about 3 months", "In about 6 months", "In about a year").
- `note`: optional, at most 500 characters.
- Sending again for the same calculation replaces the earlier one (one per calculation).
- Errors:
  - `422 {"error": "invalid", "field": "<field>"}` for a missing or bad field (`field` is `id`, `name`, `phone`, `email`, `contact` when neither phone nor email is given, `when` or `note`);
  - `404 {"error": "unknown_calculation"}` when there is no such calculation;
  - `409 {"error": "not_eligible"}` when the calculation's outcome is not `no` (not answered, or qualified) (**Decided**, added to the brief's contract).
- The same limit (per caller, `calculate`'s bucket) and the same origins as the other actions. The contact details are never logged.
- Stored with the calculation in `calculation_follow_ups` and deleted with it: a calculation with a follow-up still follows the 13-month rule (it is not purged earlier, and not kept longer unless an enquiry holds the calculation); staff can delete a follow-up sooner.

## Errors

Every error is JSON `{"error": "<code>"}`, sometimes with `field` (a dotted path, e.g. `rooms.0.size`).

| Status | `error`               | When                                                                                                           |
| ------ | --------------------- | -------------------------------------------------------------------------------------------------------------- |
| 400    | `bad_request`         | Not JSON, or no known `action`                                                                                 |
| 403    | `origin_not_allowed`  | An `Origin` header that is not allowed                                                                         |
| 405    | `method_not_allowed`  | Not `POST`                                                                                                     |
| 413    | `too_large`           | Body over 16 KB                                                                                                |
| 422    | `invalid`             | A shape or range problem (`field` says where): wrong job and room count, a size out of range, no parts         |
| 409    | `not_eligible`        | `follow_up`: the calculation's outcome is not `no`                                                             |
| 404    | `unknown_calculation` | `qualify`: no calculation with that `id`                                                                       |
| 422    | `unknown_option`      | A room type, size preset, part or level the current table does not have (`field` says which). Refresh `config` |
| 429    | `rate_limited`        | Over the hourly limit                                                                                          |
| 500    | `server_error`        | Anything else; nothing is stored                                                                               |

## The sum

- Per room, for low and high separately: the fixed amounts of the parts switched on, plus the per-square-metre amounts of those parts times the size. That is the room's **industry** figure.
- Whole home: the level's rate per square metre times the floor area.
- Q3's figure per room: the room's industry figure adjusted by that room type's percentage (whole home has its own). The starting table sets every type to 5% under (`-5`).
- Several rooms: the sum of the rooms, for industry and for Q3.
- Rounding, once, on the job's totals (and on each room's `shown`): outward, the low down and the high up, to €500 below €20,000 and to €1,000 from €20,000. Each end is rounded by its own size.
- All figures are euro, VAT included (13.5%), Dublin.
- The arithmetic is one module, `supabase/functions/_shared/calculator.ts`, unit tested with the rate card's worked checks: a 5 m² bathroom with every part is €9,600 to €13,250 (industry, before rounding); a 12 m² kitchen €16,800 to €28,800; a 100 m² whole home at Full €160,000 to €250,000; a 25 m² extension €67,500 to €85,000 (shown €64,000 to €81,000); a 25 m² attic €35,000 to €47,500; an 18 m² garage €19,800 to €30,600.

## What is stored

`public.calculations`, one row per `calculate`: the answers (as sent, keys only), the per-room lines, the industry range and Q3's range (both rounded), the range shown, the table version, the time, `from`, and the five campaign tags. No name, contact detail, address, IP or device id. It is written only by the function (anon has no access). A calculation no enquiry holds is deleted after 13 months, with the landing sessions (`private.purge_landing_sessions`, run daily by the retention job); one an enquiry holds lives as long as the enquiry.

The rates live in `public.calculator_rate_versions`: one row per version (the whole table as one checked document, the checked month, the comparison switch). A change makes a new row; a calculation keeps the version it was made with. Staff read both tables; admins change the rates through `save_calculator_rates` (see "Settings (admins)").

## Into booking

The website's booking links add `calc=<id>` beside the other parameters (see `docs/website-links.md`), for a call (`appointment=call`, the main button) or a site visit:

```text
https://book.q3interiors.ie/?appointment=call&project_type=Bathroom&calc=<id>&utm_source=q3website&utm_medium=referral&utm_content=calculator
```

The booking site keeps the id for the tab and sends it with the enquiry; the database links the enquiry to the calculation only when that id exists. A malformed or unknown id is ignored, never an error. The booking site does not show the figure in slice 1.

## Staff read

Staff (any active staff member, through RLS) read the calculation on an enquiry with one embed:

```text
enquiries?select=id,calculation_id,calculations(id,created_at,rate_version,job,answers,lines,industry_low_eur,industry_high_eur,q3_low_eur,q3_high_eur,shown_low_eur,shown_high_eur,source,utm_source,utm_medium,utm_campaign,utm_content,utm_term,qualify_answers,qualify_outcome,qualify_reason,qualified_at,calculator_rate_versions(checked_month))&id=eq.<enquiry id>
```

- `calculations` is an object or null (the enquiry holds at most one).
- `lines` is the `rooms` array of the `calculate` response with the industry figures added per part (`industry_low_eur`, `industry_high_eur`), for Dad's view.
- `answers` is the request's `job`, `rooms` or `home`, as sent and validated.
- **The four questions** (from 2026-12-13; all null until the visitor answers, and on older calculations):
  - `qualify_answers`: an array in question order, each with the labels as shown at the time: `[{"question": "where", "question_label": "Where is the home?", "answer": "dublin", "answer_label": "Dublin"}, …]`.
  - `qualify_outcome`: `yes` or `no`.
  - `qualify_reason`: null on `yes`; on `no` the first failing reason, `area`, `rent`, `timing` or `budget`.
  - `qualified_at`: when it was last answered (an answer again overwrites).
  - **Booked anyway** is derived, not stored: the enquiry holds this calculation (it booked) and `qualify_outcome` is `no`. Nothing else is written.
  - Read tolerantly: an unknown `question`, `answer` or `qualify_reason` from a newer release shows its stored labels or its raw value.
- The console draws "What they saw on the calculator" from this (slice 2, part A; `src/lib/calculator-seen.ts`): under the now card on the enquiry page and as one line at the top of the actions sheet. It reads the stored `lines` with their own labels and the embedded version's `rates` only for size and level labels, the usual part count and the room type's `call_note`, so a room type, part or level the console does not know still reads, and a missing field leaves out only its piece.

## Settings (admins)

Three RPCs on the booking backend (PostgREST, `rpc/<name>`, called with the signed-in admin's session). Each checks for an active staff member with the admin role and raises `42501` otherwise; anon can run none of them. A save never edits a version: it adds the next one, and every calculation keeps the version it was made with.

### `calculator_rates_admin()`

The current table in full, everything the settings screens edit:

```json
{
  "version": 2,
  "checked_month": "2026-12",
  "show_industry": false,
  "rates": {
    "rounding": {},
    "room_types": [],
    "whole_home": {},
    "several_rooms": {},
    "one_room_label": "One room"
  },
  "created_at": "2026-12-10T09:00:00+00:00",
  "created_by_name": "Chris Admin",
  "note": "Kitchen units up after the January price list"
}
```

`rates` is the whole document the function sums with (the seed is `supabase/functions/_shared/calculator-rates-v1.json`): per room type `q3_percent`, `sizes[].m2`, and per part `default_on`, `fixed_low_eur`, `fixed_high_eur`, `per_m2_low_eur`, `per_m2_high_eur` (a missing figure is 0); `whole_home.q3_percent` and `whole_home.levels[].per_m2_low_eur` / `per_m2_high_eur`.

### `calculator_rate_history()`

Every version, newest first, without the rates: `[{ "version", "checked_month" ("YYYY-MM"), "show_industry", "created_at", "created_by_name", "note" }]`. No restore: to go back, save the old figures as a new version.

### `save_calculator_rates(p_base_version, p_rates, p_checked_month, p_show_industry, p_note)`

- `p_base_version` (integer): the `version` the screen loaded. If another save happened since, the call fails with `40001` ("Someone saved the rates since you opened them. Reload and make the change again.") and nothing is written.
- `p_rates` (jsonb): the whole `rates` document from `calculator_rates_admin()`, with the changes made.
- `p_checked_month` (date): the first day of the month to show as "checked", e.g. `2027-01-01`; from January 2026 up to the current month.
- `p_show_industry` (boolean): the "Show the industry comparison to customers" switch.
- `p_note` (text, optional, up to 1,000 characters): why, for the history.
- Returns `{"version": <the new version>}`.

**What may change:** only the figures and switches: the part figures and `default_on`, each `q3_percent`, each size's `m2`, the level figures, the checked month and the comparison switch. Keys, labels, hints, the order of room types, parts, sizes and levels, the m² bounds and the rounding stay as they are (a different shape fails with `22023` "Only the figures can change here."). New room types, parts or levels come with a release.

**Rules** (each failure is `22023` with a message naming the place, e.g. `Bathroom, Plumbing: the low figure is above the high one.`):

- Every figure is a whole number of euro from 0 to 1,000,000; never negative.
- Low is never above high: per part for the fixed pair and the per m² pair, and per whole-home level.
- `q3_percent` is a whole or half percent from -30 to +30 (**Decided**: a bound wide enough for any real adjustment, narrow enough to stop a typo such as -50). `-5` is 5% under the industry figure.
- Each room type keeps at least one part on by default.
- Each size's `m2` is above 0, at most one decimal place, and within the room type's `min_m2` to `max_m2`.

The calculator uses the new version from the next `config` or `calculate`.

The console's screen is Settings > Price calculator (`src/pages/staff/calculator-settings-page.tsx`); it checks the same rules first, in the same words (`src/lib/calculator-settings.ts`).
