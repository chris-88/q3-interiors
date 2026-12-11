# The Report's Funnel section

From the price calculator to a won job, by campaign, in the staff console's Report (vault brief `q3-funnel-report-brief`). Built only from what is already stored: no new tracking on any customer page and nothing stored on a customer's device.

## How it is counted

- **Cohort:** a calculation is counted in the period (Irish dates, the Report's range) it was made; its later steps follow it wherever they happened, so a column reads as one group of people followed through.
- **By campaign:** the calculation's `utm_campaign` (the tags on the calculator page), "No campaign" when there is none (`(unknown)`, as the Report names it), with the campaign's name where one is set up. The total is the sum of the campaigns.
- **Function:** `public.calculator_funnel(p_from, p_to)` (staff only, like `funnel_report`; migration `20261218100000_calculator_funnel`).

| Step                               | Counted from                                                                                                                                                                                                                                                                              |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Saw a price                        | calculations made in the period (each run of the calculator counts once: there is no person id)                                                                                                                                                                                           |
| Answered the questions             | ... with all four answered (`qualify_outcome` set)                                                                                                                                                                                                                                        |
| Qualified                          | ... outcome `yes`. "Did not qualify" by reason: outside the area, renting, timing, budget; and "Left their details" (a follow-up on the no page)                                                                                                                                          |
| Booked                             | enquiries holding one of those calculations with an appointment confirmed (even if later cancelled: the Report's rule); calls and site visits; "Booked anyway" (outcome no), "Booked without the questions". The share is of those who qualified, counting those who qualified and booked |
| Call held                          | a call marked attended, or "we already spoke"                                                                                                                                                                                                                                             |
| Estimate sent                      | an estimate with a sent time                                                                                                                                                                                                                                                              |
| Quote sent                         | a quote sent from the console, or one recorded by hand                                                                                                                                                                                                                                    |
| Won                                | outcome won                                                                                                                                                                                                                                                                               |
| Booked, not through the calculator | enquiries sent in the period with a confirmed appointment and no calculation (or one from another period); campaign from the enquiry's own tag                                                                                                                                            |

- **Shares:** each step as "x of y, z%" of the step before; under 20 at the step before, the count and "too few to say", no percentage. No share where more came through than the step before. The whole run: booked and won as a share of "Saw a price".
- **Reconciles with the Report:** booked + booked not through the calculator - booked after the period (calculator bookings whose enquiry came in after the range) = the Report's booked for the same range. The section says how many came in after the range. `supabase/tests/funnel.sql` checks it.
- **Costs:** cost per qualified lead and per booking, for admins, only where spend was entered for that campaign in the range (`campaign_costs`).

## The phone line

A "Phone" block in the section (migration `20261220100000_phone_funnel`; vault brief `q3-call-now-and-phone-enquiries-brief`, "Analytics"), for the same range, from `public.phone_funnel(p_from, p_to)` (staff only):

- **Call now taps** (`call_now_taps` in the range), with a split by page and, where the address carried tags, by campaign.
- **Phone enquiries added** (`enquiries.origin = 'phone'`, sent in the range), shown beside the taps: the two cannot be matched person to person, and the block says so. Phone enquiries carry no campaign tag.
- Those phone enquiries followed through, each as a share of the step before: Call held (at once, by how they are made), Visit link shared (slice C's `enquiries.visit_link_shared_at` or event `visit_link_shared`; the step is left out while that column does not exist), Site visit booked, Estimate sent, Quote sent, Won.

Phone enquiries elsewhere in the Report:

- **Pilot measures:** they are not web-form figures. The all, route and campaign splits leave them out, and the version split shows them on their own line, "Phone enquiries (added by staff)", with no landing sessions (before this they counted as "Form v1").
- **Booked, not through the calculator** says how many were phone enquiries ("of which phone enquiries", `booked_other_phone`). `funnel_report` is unchanged, so the reconciliation with the Report's booked still holds (`supabase/tests/funnel.sql`).

## Not counted, and why

- **Arrived:** the website (`q3interiors.ie`) records no visits, and landing sessions are arrivals on the booking site only, so the funnel starts at "Saw a price". The section says so.
- **Clicks on the ad:** in Meta, not here; the section says so. When the Meta pixel is on, Meta's count of yes-page arrivals will be lower than ours (only people who agreed are counted); the section says that too.

## Screen

`src/components/staff/calculator-funnel.tsx`, logic `src/lib/calculator-funnel.ts`. On a phone: the total as a list of steps with counts and shares, then each campaign as a fold that opens to the same list. From 1024px: one table, steps as rows and campaigns as columns. Tests: `src/lib/calculator-funnel.test.ts`, `e2e/staff-funnel.spec.ts` (390 and 1280).
