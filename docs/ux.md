# Staff console UX: the stage model and the patterns as built

This is the standard that later staff screens are graded against. It describes what the Enquiries list, the enquiry page and its task screens do as of the 2026-11-30 redesign (UX review 1, slices 2 to 5: PRs #63, #64, #65 and the task-screen PR). The code is the source of truth. If a screen and this page disagree, fix whichever one is wrong in the same change.

## 1. One stage model

Every enquiry has exactly one stage, worked out in the browser by `stageOf()` in `src/lib/enquiry-stage.ts`. The list groups, the list rows, the strip, the now card, the action bar and the sheet all read it. Screens never work out a stage of their own.

`stageOf()` returns:

- `key` and `label`
- `step`: the place on the strip
- `whose`: whose move it is, which sets the list group
- `due`, `urgency` and `chip`
- `news`: what happened, one line
- `primary`: the one primary action
- `others`: the other actions
- `next`: the next appointment

| Stage (`key`)                   | Label                      | Step                                            | Whose move / group                                    | Due date                                   | Primary action        | Other actions                                                                                                                                           |
| ------------------------------- | -------------------------- | ----------------------------------------------- | ----------------------------------------------------- | ------------------------------------------ | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `new`, `in_review`              | New / In review            | Call                                            | Your move                                             | Day of the enquiry                         | Ring {first name}     | How did it go?, Book a call, Email, Record a quote or result, Not suitable                                                                              |
| `contact`                       | Call back                  | Call                                            | Your move                                             | Day of the call-back request               | Ring {first name}     | as for New                                                                                                                                              |
| `contacted`                     | Contacted                  | Call                                            | Waiting on them                                       | none                                       | Book a call           | Ring, How did it go?, Email, Record a quote or result, Not suitable                                                                                     |
| `booked`                        | Booked                     | the appointment's own step (Call or Site visit) | In the diary                                          | the appointment's time                     | (bar: Move or cancel) | Move or cancel, Cancel the appointment, and How did it go? for a call                                                                                   |
| `to_record`                     | How did it go?             | the appointment's step                          | Your move                                             | the appointment's day                      | How did it go?        | Move or cancel, Record a quote or result                                                                                                                |
| `missed_call`, `missed_visit`   | Missed call / Missed visit | Call / Site visit                               | Your move                                             | the appointment's day                      | Ring {first name}     | call: Book a call, Email, Not suitable · visit: Book the site visit, Send the visit link, Email, Not suitable                                           |
| `call_held`                     | Call held                  | Call                                            | Your move                                             | the day of the call                        | Choose the next step  | Book the site visit, Send the visit link, Write the estimate, Record a quote or result, Not suitable                                                    |
| `link_sent`                     | Visit link sent            | Site visit                                      | Waiting on them                                       | none                                       | Book the site visit   | Send the visit link, Write the estimate, Ring, Record a quote or result                                                                                 |
| `awaiting_quote`                | Estimate to write          | Estimate                                        | Your move                                             | the visit's day                            | Write the estimate    | Book the site visit, Record a quote or result, Not suitable                                                                                             |
| `estimate_sent`                 | Estimate sent              | Estimate                                        | Waiting on them                                       | good until (10 days after sending)         | Ring                  | Write the quote, Send an updated estimate, Record a quote or result, Mark lost                                                                          |
| `no_answer`                     | No answer in 10 days       | Estimate                                        | Your move                                             | the estimate's good-until date             | Ring                  | as for Estimate sent                                                                                                                                    |
| `quote_requested`               | Quote to write             | Quote                                           | Your move                                             | 3 working days after the ask               | Write the quote       | Record a quote or result, Send an updated estimate, Mark lost                                                                                           |
| `change_requested`              | Change asked for           | Quote                                           | Your move                                             | 3 working days after the change request    | Send an updated quote | View or download the quote, Mark won, Mark lost                                                                                                         |
| `quoted`                        | Quote sent / Quoted        | Quote                                           | Waiting on them                                       | good until (15 working days after sending) | Ring                  | Send an updated quote, View or download the quote, Mark won, Mark lost (Record a quote or result instead of the first two for a quote recorded by hand) |
| `quote_no_answer`               | No answer to the quote     | Quote                                           | Your move                                             | the quote's good-until date                | Ring                  | Send an updated quote, View or download the quote, Mark won, Mark lost                                                                                  |
| `won`                           | Won                        | Deposit (drawn as "Won")                        | Jobs on until every plan stage is done, then Finished | none                                       | none                  | Correct the result                                                                                                                                      |
| `lost`                          | Lost                       | none                                            | Finished                                              | none                                       | none                  | Correct the result                                                                                                                                      |
| `closed`                        | Closed (not suitable)      | none                                            | Finished                                              | none                                       | none                  | Correct the result                                                                                                                                      |
| any value a newer release wrote | its raw label              | none                                            | Your move                                             | none                                       | Ring                  | Email                                                                                                                                                   |

**Rules:**

- **First match wins**, in the order `enquiryStage` checks: outcome, then an appointment still to come, then a missed appointment, then the estimate and quote, then a held call, then status. An appointment still to come is never hidden.
- **Working days** are Monday to Friday in Europe/Dublin, counted from the next day. One function computes them: `addWorkingDays` in TypeScript, mirrored by `private.add_working_days` in SQL. Public holidays are not modelled yet.
- **Urgency:** overdue once the due day has passed; today on the day; later before it; neutral for a diary time or a good-until date.
- **Known limits (not built yet):**
  - A chase schedule (Visit link sent and Contacted wait with no date).
  - The estimate's 10-day clock pausing once a visit is booked (decision Q4).
  - Deposit received: nothing records a deposit, so the Deposit step is never done.
  - The Report page is not on `stageOf()`: its funnel counts come from the database functions.
  - Drafts are per device: a draft started on the phone is not on the laptop.
  - Job plans: no dates (on stages or steps), no owner on a step, no order-by, nothing sent to a tradesperson or supplier, stage templates seeded only (no screen to edit them), prices with no VAT label.

## 2. The strip is the record, not the stage

`stripSteps()` draws the five steps from what actually happened:

| Step       | Done when                                                                                      |
| ---------- | ---------------------------------------------------------------------------------------------- |
| Call       | a call was held (marked attended, or recorded as held early), even if a visit has come since   |
| Site visit | a site visit was marked attended                                                               |
| Estimate   | an estimate was sent                                                                           |
| Quote      | a quote was sent from here or recorded by hand (`quote_amount`), whatever the outcome is now   |
| Deposit    | a deposit is recorded; nothing records one yet, so never. On a win this step is drawn as "Won" |

- **"Now"** is the stage's step while the enquiry is open. It is boxed, bold and labelled "now".
- **"Skipped"** is a step before the furthest step reached that never happened. It is drawn dashed and labelled "skipped". A skipped step never shows as done.
- **Won, lost and closed** keep every step that really happened and have no "now". A win ends on "Won", never on "Deposit" done; a step a won job never went through (no visit, no estimate) shows as skipped.

## 3. Patterns

### The list

- **New phone enquiry** sits above the search, one tap on a phone; it opens a task screen (`/#/enquiries/new`) with Save in the task bar and goes on to the new enquiry at Call held.

- **Groups:** Your move (overdue first, then oldest due), In the diary (next first), Waiting on them (soonest good-until first, undated last), Jobs on (won jobs until every stage of the plan is done; the second line is "Next: First fix plumbing · Pat" or "Plan not started"). Each group shows its count. Finished (lost, closed, or won with every stage done) sits behind a link. When a job counts as finished is the coordinator's default pending Chris's answer.
- **Rows** are two lines and at least 64px tall:
  - Line 1: the name and the due chip.
  - Line 2: the news and the job type; "Draft ·" first when an estimate or quote was started on this device and not sent.
- Nothing that matters is cut off at 390px.
- **Due chip:** filled when overdue or due today, outlined when later, grey for a diary time or a good-until date. Overdue is said in words ("Overdue · Ring, due Tue 24 Nov"), never by colour alone.

### The enquiry page

- **Order:** header (name, then job type and address), strip, Call / Email / Directions, the now card, the action bar, then the folds.
- **Now card:** read-only. It shows:
  - whose move it is
  - what, as the primary action's title or the appointment
  - when, as a due line
  - the call-back reason or the customer's words on a change, when there are some
  - "Estimate started, not sent (saved on this device)" when a draft is waiting on this device
- **One primary action.** Exactly one filled button on screen: the bar's.
  - Buttons inside folds are outlined.
  - A form opened from a sheet row leads with its own filled button.
  - The exception: a selected choice (a ticked work item, the chosen plus-or-minus chip, a chosen time) is drawn filled to show it is selected. It is a state, not an action, and it carries `aria-checked` or `aria-pressed`.
  - While a draft waits, the bar's primary reads "Carry on with the estimate" (or the quote).
- **Action bar:**
  - Below 1024px it is fixed to the bottom, in thumb reach, safe area included.
  - From 1024px it sits under the now card, in the sticky left column.
  - It holds the primary action and "More actions" (just "Actions" when there is no primary).
- **WCAG 2.4.11:** because the bar is fixed, the page sets `scroll-padding-bottom` (the bar plus the safe area) and pads its bottom, so nothing focused sits under it. An e2e test tabs through at 390 x 640, on the enquiry page and on a task screen.
- **Folds:** every other section is one line (title, then a summary such as "Sent 23 Nov · €9,500 to €10,500") that opens in place:
  - Their answers
  - Appointments
  - Estimate
  - Quote
  - Notes and history
  - Details
- **Won and lost** show the result only. Corrections live in the sheet.

### The other-actions sheet

- **Component:** shadcn Sheet on Base UI's dialog.
- **Focus:** lands on the sheet's title, never on the first row (which can be destructive), and goes back to the button that opened it.
- **Size:** the close button is 48px and every row is at least 56px.
- **Rows:**
  - Each row has a title and one line on what it does.
  - Destructive rows are red and confirm inside the sheet.
  - A row opens only its own small form. Mark won is the won form, and saving ends it.
- **Back:** appears only after choosing from the list. A panel opened straight from the bar has no Back.
- **What a row is:** a link (the phone, email or a task screen) or a panel.

### Questions with answers ("How did it go?")

- An outcome is asked as a question with answers. Each answer says what happens next ("Next: ring them, then rebook").
- Answering moves on in place:
  - A visit that went ahead opens the estimate screen.
  - A call that went ahead carries on to "Choose the next step", in this order: Book the site visit (first, filled), Send the visit link, Write the estimate (last).
  - "Send the visit link" shares from the phone first: "Get the link" shows the message as it will be read, then Share (the phone's share sheet) or Copy the message; it is noted on the enquiry only once it has gone. Emailing it is the second choice, and only when there is an email.
- **Choices that expand:** an open choice carries `aria-expanded`, a heavier edge and a turned chevron, never only a lighter fill.

### What they saw on the calculator

- Only when the enquiry has a calculation: a small block under the now card (so it is read before ringing, on the first screen at 390 x 844 with the bar), headed "What they saw on the calculator".
- One line per room (at most three, then "and 2 more rooms"): "Bathroom, typical size (about 5 m²), 6 of 7 usual parts; left out: electrics and lighting"; whole home: "Whole home renovation, Full level, about 100 m²".
- Then "Shown €9,000 to €13,000, VAT included, on 9 Dec (rates checked December 2026)" (bold), "Industry €9,500 to €14,000 · Q3 €9,000 to €13,000", and one line for the call, marked with a bar: the room type's note from the rate table, else "Ask what they have in mind; the guide is typical prices, not our price for their job."
- The actions sheet opens with "On the calculator: Bathroom, shown €9,000 to €13,000" (and "· booked anyway" after a no).
- When they answered the four questions after the result (2026-12-13): each question and their answer as shown to them, then "Qualified" or "Did not qualify: <reason in plain words>" (the home is outside the areas we cover; they rent the home; they are not planning to start within six months; the range is a lot more than they can spend), and a "Booked anyway" mark when the answer was no and they booked. Nothing about the questions when they were not answered; an unknown question, answer or reason shows as stored.
- Unknown room types, parts and levels read from the stored labels; what cannot be read is left out with "Some of this calculation could not be read." Never "estimate" or "quote" for this figure.

### Settings > Price calculator (admins)

- A long form, so one fold per room type and one for whole home, closed at first; each summary says Q3's percentage in words and the typical range shown ("5% under · €9,000 to €13,000"), or "1 problem" in red.
- In each fold, first a worked example that follows every keystroke: "Typical bathroom, about 5 m², all 7 parts", "Industry: …", "Q3 (5% under): …", "The customer is shown …" (and "and the industry …" while the switch is on). Then Q3's percentage, the sizes, and per part "On to start" with Fixed low and high and Per m² low and high in two columns. Whole home: each level's per m² figures with its 100 m² figure beneath.
- "What customers see": the checked month ("Customers read “A guide price, checked December 2026.”") and the switch "Show the industry comparison to customers", whose line says what it does with a typical example in figures.
- Above the form: "Version 1, last changed … by …. Saving makes a new version; prices already worked out keep the version they were made with." The save button names the new version ("Save as version 2") and sits in a sticky bar; problems are listed there and in their folds, in the server's words. History (newest first, with who, the checked month, the switch and the note) is a fold at the end; going back means entering the old figures as a new version.

### Estimates are written in Q3 Estimates

- "Write the estimate" opens the estimating tool for the enquiry in the same tab (the same person carrying on), with only the enquiry id in the link. The tool's own screens are graded by its builders.
- The console's own estimate screen stays one tap away as "Write it here instead" (sheet and Estimate fold) until the new route has been used on a real job (open question with Chris).
- An estimate sent from the tool reads in the Estimate fold like any other, plus where it came from, whether the customer opened it, a withdrawal, and two links: "Open the estimate" and "Revise". Nothing in the fold starts a second estimate beside it.

### Task screens

- **Routes:** `#/enquiries/:id/estimate`, `/quote`, `/visit`, `/call`.
- **Frame:** `TaskFrame` gives "Back to {name}", "Step 1 of 2: the estimate", the title, one line on what the task is for and, for a draft, "Saved on this device until you send it." From 1024px these and the bar are a sticky left column, so the task's action is always on the first screen.
- **Bar:** the task's own action sits in the bar (`TaskBar`). The stage's bar is never shown during a task.
- **Focus on open:** the first field (the estimate's and the quote's price), else the title (booking a visit or a call).
- **Two steps for anything sent:**
  1. The form. The first field takes focus. The estimate's plus or minus are chips (5, 10, 15, 20 %, Other), and its range sits on one line.
  2. "Check and send": the email or document exactly as it goes (To, Subject or good-until), and one button that names the person ("Send to Brian"). That button is the confirmation; there is no separate dialog.
- **Bookings are deliberately one step.** Booking a visit or a call has no Check and send: picking a time puts it in the bar's button ("Book Wed 2 Dec, 14:00"), so the button itself says what will happen.
- **Afterwards:** a send or a booking returns to the enquiry page with a line on what happened ("Estimate sent to … The email goes within a minute.").
- **Drafts:**
  - Kept per enquiry in this browser only (`src/lib/task-draft.ts`) until sent, and never sent to the server. The words say "this device", never "this phone".
  - Each draft records the estimate or quote it was started on, so one started before another went out is dropped.
  - While one waits: the task screen says "Saved on this device until you send it.", the now card "Estimate started, not sent (saved on this device)", the list row "Draft ·", and the bar "Carry on with the estimate" at every stage that offers the estimate (also "Choose the next step", whose own step then moves into the sheet).
- **One document viewer:** `DocumentViewer` shows the estimate email, the quote and its PDF in a sandboxed frame (scripts off), with the lines on who it goes to and Download PDF when stored. The frame takes the document's own height, so the page scrolls, never a box inside it.

### The job plan (a won job's own module)

- **Way in:** a won job's one action is "Open the job plan" (`stageOf()` gives `won` the primary `plan`). The job sits under "Jobs on" until every stage is done, then Finished; nothing in a plan puts a job in "Your move". The enquiry page has a "Plan" fold whose summary is "To get: 3 items · €179 · Next: First fix plumbing · Pat Example (Plumber)", or "Not started".
- **Summary first, detail one tap in** (UX review 5, 2026-12-01; Chris: "it's just not working properly on mobile"). The plan lands on a summary; each stage has its own screen. Nothing on the summary is editable.
- **Task screen** `#/enquiries/:id/plan` in the task frame, stacked. Not started: the usual stages for the job type, listed, and "Start the plan" in the bar. Started: the address under the title, then two tabs as links (`?tab=toget`, replacing the history entry): **Stages** (default) and **To get · 12**; from 1024px a third, **Table**.
- **Stages tab:** the **Next up** card (the first stage not done: its name, who (name only, so the line fits beside the chevron), "1 of 4 steps · 3 to get · €57"; a link to that stage with a chevron, like every row), then one row per stage in job order, each a link at least 72px: a status circle (done: filled with a tick; now: heavy ring; to come: thin ring), the name, and line 2: "Pat · 1/4 steps · 3 to get · €57" ("no steps yet" when none; the € beside "to get" is always the value still to get, as in the stage's Materials header and the To get tab; "All got" once nothing is left; the stage totals are in the foot) (first name; "No one yet" in red when no one is set, as information, not a control; "No materials yet"; "All got"), or for a done stage "Done 27 Nov · Mick Example", quieter. Then the foot "€1,123 in all · 6 of 18 got · 1 of 6 stages done" and "Add a stage" (opens the name field). Six stages fit on one 390 x 844 screen (e2e measures the last row).
- **To get tab:** "12 items · €1,123 · tick as you get them", then only the items not got, grouped by stage in job order under plain sticky labels "First fix plumbing · Pat" over full-width rows (no card per stage). Each row is one 56px label with its box: one tap ticks it, the row leaves at once, and a toast "Got: Push-fit elbow 15mm" offers Undo (8 seconds). A failed save puts the row back with "Not saved. Try again." Replaces "Show only these".
- **Stage screen** `#/enquiries/:id/plan/:stage`: "‹ Job plan" (back to the summary), the stage name as the title (focused on open) with "Stage 2 of 6"; Done (the tick) and a ⋯ button ("Rename, move or remove …") opening a sheet with the rename field, Move up / Move down and Remove stage (with a confirm; removing returns to the summary); **Who**, a 56px row "Pat Example, Plumber · Change ›" opening a sheet that lists the tradespeople as 56px rows (one tap assigns and closes it; the current one marked), then "No one yet", then "Add someone new…" (name, trade, phone, "Save and assign"): three taps from the summary; **Steps** (below); **Materials** with "3 to get · €57", "+ Add a material (search your list)" at the top, the items still to get, and the got items folded into "Got (1)" at the end; at the foot the previous and next stage by name. No action bar: the add field sits in place. An old link to a removed stage says "This stage is no longer in the plan."
- **Steps** (release 2, 2026-12-01; Chris: a stage such as strip-out "may need sub-steps for what has to be done"): a short line of work, 2 to 120 characters, no price, no owner (the stage's tradesperson owns its steps) and no date. The section header says "1 of 4 done". Each step is one 48px row: one tap on the row ticks it; ticked steps are struck through and fold into "Done (n)" below the open ones, in their own order, as got materials fold into "Got (n)"; a pencil (48px, "Change step: …") opens the text with Save, Move up, Move down, Cancel and Remove (with a confirm). "+ Add a step" sits at the end: Enter adds it and keeps the box open for the next one. Any staff member ticks; trades get nothing.
- **Usual steps:** each template stage carries its usual steps (`stage_templates.steps`, seeded as a draft for Dad to correct, matched by stage name). On a stage with none, or with only usual ones so far, the rest show as dashed chips ("+ Fit the toilet") under "Usual steps for Sanitaryware. Nothing is added until you tap.", with one filled "Add all 5"; nothing is added until he taps. Once he writes a step of his own they go. A stage he named himself has none.
- **Stage done:** his own tick, never automatic and never blocked by open steps. When every step is ticked and the stage is not done, the screen offers "All steps done. Mark the stage done?" with "Mark Sanitaryware done" (outlined).
- **From 1024px:** the stage list on the left and the open stage on the right (the one in the address, else Next up), the row of the open one marked; the **Table** tab is the one-table view for a full look and printing.
- **Quantity as the item goes in:** picking a product adds it and opens the new line with Quantity focused; Enter saves. "Add as new" asks Quantity first, then price each and unit. If he has already started typing the next item when the save returns, the focus stays with him and nothing he typed is cleared (the box is cleared when he picks, never when a save returns).
- **Units as chips:** each, m2, m, bag, box, length, tin, Other (typed), so "m2" and "sqm" do not split the list.
- **Tick targets:** Got it and Done are the whole label around the box: measured 62 x 48 and 60 x 48 at 390px (e2e asserts at least 48 x 48).
- **The Table tab (from 1024px):** the columns Stage, Item, Qty, Unit, Price each, Total, Got it, Tradesperson. A stage's cell (name, totals, Done, Change stage) and its tradesperson span its rows; the footer is the job total.
- **A line on the stage screen:** Got it, the name with "12.5 m2 × €24.50", the line total; tap the name to change quantity, unit or price each, or remove.
- **Recognition over recall:** "Add a material" asks the server as he types (every word in any order, or the SKU; six results after a short pause): products he has used on a job first, then his own, then the supplier catalogue. Each result shows its price line ("€12 / bag" for his own, "€12.80 inc VAT · Goodwins" and the category for a catalogue product, "Used before" when it is on a job), then "Add “…” as new", which asks only the price each and unit (supplier optional). A product is never entered twice. Text typed while an item is going in is never cleared.
- **Lists that can be large are paged and filtered on the server**: the Product list shows "Mine and used" by default so the catalogue does not bury his own, with Mine, Used on jobs, each supplier and All; "Show more" loads the next 50; a supplier page opens in a new tab.
- **Picking from a list, or adding in place:** the tradesperson picker lists the people and ends with "Add someone new…", which opens name, trade and phone right there and assigns them on save.
- **Ticks show at once** and say "Not saved" if the write fails.
- **Prices:** "Price each", as paid, no VAT claim (open with Chris). A line keeps the price it was planned at; the product's usual price changes future lines only, and the product screen says so.
- **The lists** (Settings > Job plans > Product list, Tradespeople; linked from the plan): search, change, archive (Show archived to bring one back). Any staff member.

### Confirming

- `Confirm` is the one confirm component for actions with no Check-and-send step (a booking link, We already spoke, a destructive row).
- It names the action, says what will happen, takes focus and keeps its error beside it.

## 4. Rules for any new list or detail screen

- **The default view answers the screen's main question** (for the list: what do I do next; for an enquiry: where are they and what is my move) without a tap or a scroll at 390px.
- **One filled action** per screen, in the bar on phones; everything else outlined, in a sheet, or a link.
- **Disclosures use the Fold look:** one line with a title, a short summary on the right and a chevron, opening in place (`Fold` on the enquiry page). No bespoke accordions.
- **Read the stage model**, never a private copy of the rules; a new stage goes into `stageOf()` and the table above.
- **Focused work gets a task screen** (`TaskFrame`) rather than a form expanding inside a long page.

## 5. The floor every screen keeps

- **Width:** phone-first at 390px with no horizontal scroll, checked by the e2e screenshot helper. 1280 is checked too.
- **Accessibility:** WCAG 2.2 AA:
  - Targets at least 48px, sheet rows at least 56px.
  - Visible focus: 3px black, offset 3px.
  - Focus moves into and back out of sheets.
  - Errors are written beside their field with `role="alert"`, and the first invalid field takes focus.
- **States:** loading, error (with Try again) and empty for every read.
- **Data:** tolerant reads. An unknown stage, value or kind renders plainly ("This was set by a newer version of the console. Reload to change it here.") instead of failing.
- **No new server action for a screen change.** Every redesign PR reused the existing ones.

## 6. Taps, as measured at 390 x 844

| Flow                             | UX review 1 (before) | After PR B | After PR C | After the task screens |
| -------------------------------- | -------------------- | ---------- | ---------- | ---------------------- |
| Site visit over to estimate sent | 5                    | 6          | 4          | 4                      |
| Quote requested to quote sent    | 3                    | 3          | 3          | 3                      |

The tap counts held, but scrolling went: before, both forms opened in long sections that had to be scrolled past to reach Send.

Taps exclude typing and ticks in the form itself.

**Site visit over to estimate sent:** How did it go?, It went ahead (the estimate screen opens in the price), Check and send, Send to {name}.

**Quote requested to quote sent:** Write the quote, Check and send, Send to {name}.
