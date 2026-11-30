# The estimates bridge (contract for the Q3 estimating tool)

The Q3 estimating tool (`https://est.q3interiors.ie`, repo `chris-88/q3-estimates`) asks the booking system three things through one Edge Function, `estimates-bridge`. Brief: vault `q3-estimates-house-mode-brief`. Source: `supabase/functions/estimates-bridge/index.ts`, logic `supabase/functions/_shared/estimates-bridge.ts`, SQL `supabase/migrations/20261203100000_estimates_bridge.sql`.

## Calling it

- `POST https://api.chrisquinn.ie/q3-interiors/functions/v1/estimates-bridge`, server to server only.
- Headers:
  - `Content-Type: application/json`
  - `Authorization: Bearer <the q3-interiors anon key>` (the router still checks the anon JWT)
  - `x-q3-bridge-secret: <Q3_BRIDGE_SECRET>`: in pass under `infra/q3-interiors/` and `infra/q3-estimates/`; compared in constant time.
- Never from a browser: a request carrying an `Origin` header gets 403, and the function sends no CORS headers.
- The body is JSON with one `action`.
- Rate limit: 600 calls an hour for the bridge as a whole (`private.rate_limit_hits`, bucket `bridge`).
- The bridge trusts the email: the estimating tool proves it with its own sign-in before calling.
- Nothing personal is logged.

### Errors (every action)

| Status | Body                             | When                                                   |
| ------ | -------------------------------- | ------------------------------------------------------ |
| 403    | `{"error":"forbidden"}`          | wrong or missing secret, or an `Origin` header         |
| 405    | `{"error":"method_not_allowed"}` | not POST                                               |
| 400    | `{"error":"bad_request"}`        | not JSON, unknown action, a field missing or malformed |
| 429    | `{"error":"rate_limited"}`       | over the hourly limit                                  |
| 500    | `{"error":"server_error"}`       | anything else                                          |

## `staff_check`

Is this email an active staff member (any case)? If so, also returns the house details from Settings > Business details. The name is the trading name, else the legal name, else "Q3 Interiors"; phone and email are null when not set.

Request:

```json
{ "action": "staff_check", "email": "someone@example.com" }
```

Responses (200):

```json
{ "staff": false }
```

```json
{
  "staff": true,
  "name": "Staff Person",
  "admin": false,
  "house": { "name": "Q3 Interiors", "phone": "01 555 0100", "email": "hello@example.com" }
}
```

`admin` (added 2026-11-30) is true for the console's admin role, false for staff. It is only sent with `"staff": true`; treat an absent field as false.

## `enquiry_prefill`

What the estimate is prefilled with, for an active staff member and an enquiry that exists.

Request:

```json
{
  "action": "enquiry_prefill",
  "enquiry_id": "00000000-0000-4000-8000-000000000001",
  "staff_email": "someone@example.com"
}
```

Response (200):

```json
{
  "customer_name": "Sample Person",
  "where": "1 Test Street, Dublin 8",
  "project_type": "Kitchen",
  "summary": "Kitchen layout: Changing it\nRough budget: €20,000 to €40,000\nAccess: Side gate",
  "phone": "087 000 0000",
  "email": "customer@example.com",
  "quote_request_url": null
}
```

- `where`: the site address the console shows, else the town or Eircode they typed.
- `project_type`: the label from the enquiry's own form version.
- `summary`: plain text, one "Label: answer" per line, at most 2,000 characters (cut with "…"). It holds:
  - every answer except name, email, phone, address, town and route;
  - the "Help us prepare" answers;
  - the access notes.
- Any field may be null; `summary` may be "".
- `quote_request_url` is always null here. The "Get my quote" link needs an estimate on the enquiry, so it is minted at `estimate_event` `sent` (below).

404 `{"error":"not_found"}` when the email is not active staff or the enquiry does not exist. The two cases are not told apart.

## `estimate_event`

Tells the enquiry what happened to an estimate. The key is the estimate id (`[A-Za-z0-9_-]{1,64}`), the version (1 to 100,000) and the kind; a repeat of the same three changes nothing.

Request:

```json
{
  "action": "estimate_event",
  "enquiry_id": "00000000-0000-4000-8000-000000000001",
  "staff_email": "someone@example.com",
  "kind": "sent",
  "estimate_id": "est_abc123",
  "version": 1,
  "low_cents": 950000,
  "high_cents": 1050000,
  "vat_label": "VAT included",
  "at": "2026-11-30T10:00:00Z"
}
```

- `low_cents` and `high_cents` are required for `sent` and ignored for `viewed` and `withdrawn`.
- `vat_label` is optional (at most 60 characters).
- `at` is an ISO date-time with an offset. A time in the future is taken as now.

Response (200):

```json
{
  "accepted": true,
  "duplicate": false,
  "stale": false,
  "quote_request_url": "https://book.q3interiors.ie/#/estimate/<token>/<estimate row id>"
}
```

- `quote_request_url` is returned on `sent` only, including a repeat, with a fresh 30-day token on each call. It is the same "Get my quote" page the console's estimate email links to. The customer's tap on it records the quote request and alerts staff as today.
- `duplicate: true`: this estimate, version and kind were already received, so nothing changed.
- `stale: true`: a `sent` for a version no newer than the one recorded. Nothing changed.

Errors:

| Status | Body                    | When                                                                                                                                                       |
| ------ | ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 404    | `{"error":"not_found"}` | the email is not active staff; the enquiry does not exist; the estimate id belongs to another enquiry; or `viewed` / `withdrawn` arrives before any `sent` |
| 400    | `{"error":"bad_range"}` | high below low, or the middle of the range outside €100 to €10,000,000                                                                                     |

What each kind does on the enquiry. It is all one transaction, and no email ever goes to the customer.

### `sent`, first version

- Creates an ordinary estimate (`public.estimates`), so the console treats it as one sent from the console:
  - The range is stored in whole euro (rounded) with the middle as the price.
  - `source = 'q3-estimates'`, `external_id`, `external_version`, `vat_label`.
  - It is good for 10 days.
  - It is tied to the latest site visit that went ahead, else it counts as following a call.
- The history line is `estimate_sent`, "€9,500 to €10,500 (from Q3 Estimates)".
- The stage becomes Estimate sent, then Quote requested or No answer, exactly as today.
- The console links to `https://est.q3interiors.ie/#/estimates/<estimate_id>`.

### `sent`, a higher version

- Updates the same estimate: the range, the version, and a fresh 10 days. It also clears a withdrawal.
- The history line is `estimate_sent`, "Revised to €11,000 to €13,000 (version 2, from Q3 Estimates)".

### `viewed`

- Sets `viewed_at` (the first time only).
- History: `estimate_viewed`, "Customer opened the estimate".
- The console shows "Opened by the customer 30 Nov".

### `withdrawn`

- Sets `withdrawn_at`.
- History: `estimate_withdrawn`, "Estimate withdrawn in Q3 Estimates".
- The stage does not move back.

## Tests

- `supabase/functions/_shared/estimates-bridge.test.ts` (Vitest, like the other functions' logic): wrong secret, Origin, rate limit, non-staff email, unknown enquiry, the prefill, a repeat, a revision, a stale version, viewed, withdrawn.
- `supabase/tests/bridge.sql` (in `npm run test:db`): the SQL rules on the live stack, rolled back.
