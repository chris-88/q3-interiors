# Shared daily capacity

One person takes every call and site visit. His day holds at most 3 site visits, and each visit he does not do is worth 2 calls (vault brief `q3-lead-generation-brief`, section 7, approved to start on 2026-12-10).

## The rule

For each calendar day in Europe/Dublin, over the live bookings (reserved, confirming or confirmed; an attended one still counts for its day):

```text
calls_per_visit x visits + calls <= daily_visit_limit x calls_per_visit
2 x visits + calls <= 6            (the settings as shipped: 3 visits, 2 calls per unused visit)
```

| Visits | Calls at most |
| -----: | ------------: |
|      0 |             6 |
|      1 |             4 |
|      2 |             2 |
|      3 |             0 |

- A visit fits when the day has fewer than `daily_visit_limit` visits and `calls_per_visit` units free; a call fits when one unit is free. (2,1) leaves one call and no visit; (1,2) leaves a visit or two calls, not both.
- A day on which a type does not fit offers no times of that type. The customer sees that day without those times, as for any full day; no new message.
- Time still matters: an overlapping time (with buffers) is refused even when units remain.

## Where it is enforced

| Layer         | What                                                                                                                                                                                                                                                                                                                           |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Slots         | `dayHasRoom` in `supabase/functions/_shared/slots.ts`, used by `generateSlots` for the customer's times, staff booking a call or a visit, and moving a booking (the moved booking is left out of its own count).                                                                                                               |
| Booking write | `private.day_has_room` in `private.reserve_booking` (customers, and staff booking through `book_call` / `book_visit`), under a per-person, per-day advisory lock taken for calls and visits, so two requests for the last unit cannot both commit (`race.sh`). A retry with the same idempotency key returns the same booking. |
| Move          | `private.reschedule_booking` checks the new day without the moved booking; a refused move keeps the original time; a done move frees the old day.                                                                                                                                                                              |
| Cancel        | A cancelled booking is no longer live, so its units are free at once.                                                                                                                                                                                                                                                          |

Staff have no override: staff bookings and moves go through the same functions, as the visit limit did before. The refusal reason is still `daily_limit`.

## The settings

Both numbers sit on `public.staff_availability`, beside the working hours (Settings > booking hours): `daily_visit_limit` ("Visits per day", 0 to 20) and `calls_per_visit` ("Calls per unused visit", 1 to 6, default 2). A day with reduced availability is set by lowering them, never raising them per day (no per-day override exists).

## Not built

From the brief's capacity section, out of scope for this slice: a per-day reduced capacity, closed or unconfirmed days beyond working hours, holds that expire, a waitlist, and counting appointments that are only in the Google Calendar (those block their time through free/busy, not units).

## Tests

- `supabase/tests/capacity.sql` (in `npm run test:db`, rolled back): the four full days and their refusals ((3,1), (2,3), (1,5), (0,7)); (2,1) and (1,2); overlap refused with units left; a retry is no duplicate; cancel frees exactly its units; a refused move keeps the original and a done one frees the old day; both 2027 clock changes.
- `supabase/tests/race.sh`: two sessions ask for the last unit of a day; exactly one commits.
- `supabase/functions/_shared/slots.test.ts`: the table, full days offering no times, the spring clock change.
