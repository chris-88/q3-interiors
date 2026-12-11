# "Call now": contract (v1)

The website (`https://q3interiors.ie`, its own repo) shows a "Call now" button beside "Book a call" only while calls are being taken, and counts each tap. The booking backend (this repo) answers both. This file is the contract between the two. Brief: vault `q3-call-now-and-phone-enquiries-brief` (Chris, 2026-12-11), slice 1. Details the brief left open are marked **Decided**.

The number itself (087 239 2436) lives in the website. This endpoint never returns a number, a name, rates or anything from the calendar.

## The endpoint

```text
https://api.chrisquinn.ie/q3-interiors/functions/v1/call-now
apikey: <the booking site's public anon key>
Authorization: Bearer <the same anon key>
```

- **Anon key (Decided 2026-12-11, as for the calculator):** the stack's functions router checks for a JWT, and the anon key satisfies it. It is the same public key the website already uses for the calculator, from its own build-time config; it grants nothing else. The key must be in the headers: the gateway and the router ignore `?apikey=` in the address (tested on live: 401 `UNAUTHORIZED_NO_AUTH_HEADER`), so `navigator.sendBeacon`, which cannot set headers, is not used. The headers make the browser send a CORS preflight first; the gateway answers it for any origin.
- **Origins:** a request whose `Origin` header is present and not allowed gets `403 {"error":"origin_not_allowed"}`. Allowed: `https://q3interiors.ie`, `https://book.q3interiors.ie`, and any `http://127.0.0.1:<port>` or `http://localhost:<port>` (local previews). A request with no `Origin` (a server, `curl`) is allowed and limited like any other.
- **Limits** (per address per hour; only a keyed hash of the address is used, never stored with a tap): `status` counts against the booking read limit (`booking_read_limit_per_hour`, 300); `tap` has its own bucket, `call_now_tap_limit_per_hour`, default 30. Over the limit: `429 {"error":"rate_limited"}`.
- **Nothing is stored on the visitor's device** by either call, and the function sets no cookie.

## `status`: is Dad taking calls right now?

```text
GET https://api.chrisquinn.ie/q3-interiors/functions/v1/call-now
```

Response `200`, `Cache-Control: public, max-age=60`:

```json
{
  "open": true,
  "closes_at": "2026-12-11T17:00:00.000Z",
  "opens_at": null,
  "checked_at": "2026-12-11T14:02:10.000Z"
}
```

```json
{
  "open": false,
  "closes_at": null,
  "opens_at": "2026-12-14T09:00:00.000Z",
  "checked_at": "2026-12-11T18:30:00.000Z"
}
```

- `open`: show the button now.
- `closes_at`: while open, the end of the current open period (UTC, ISO 8601). The page hides the button at that moment without asking again (a timer to `closes_at`).
- `opens_at`: while closed, the start of the next open period within the next 7 days, or `null` when there is none. Informational: the page does not have to use it. To show the button again after a closed spell, the page asks again (on its next load).
- `checked_at`: the server's clock when it answered.
- Any other answer (a network error, `429`, `500`, a body without a boolean `open`): **hide the button**. The brief: "If the hours cannot be fetched, the button is absent."

**The rule (Decided, from what the system holds):**

- The hours are the weekly hours set in the staff console (Settings > booking hours) for the person who takes bookings, on the Dublin clock (Europe/Dublin, so summer time is handled). They are the same hours customers can book calls and visits in: there are no separate call-only hours today.
- A day with no hours is closed.
- A day blocked off is closed: when that person's Google Calendar is busy for the whole of the day's hours (for example an all-day "Off" event). There is no separate "days off" setting in the console; the calendar is how a day is blocked for bookings too. Being busy for part of the day (a site visit) does not close it.
- If the calendar cannot be read (not connected, or Google fails), the hours alone decide.
- No person set to take bookings: closed.

## `tap`: count one tap

```js
fetch('https://api.chrisquinn.ie/q3-interiors/functions/v1/call-now', {
  method: 'POST',
  keepalive: true,
  headers: {
    apikey: ANON_KEY,
    Authorization: `Bearer ${ANON_KEY}`,
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({
    action: 'tap',
    path: location.pathname,
    utm: { source: 'instagram', medium: 'paid', campaign: 'spring', content: null, term: null },
  }),
}).catch(() => {})
```

A `tel:` link does not unload the page, so `keepalive` is only a safeguard. The page never waits for the answer and ignores every failure. The body is JSON (`application/json`; `text/plain` is accepted too), at most 2 KB, else `413 {"error":"too_large"}`. Not JSON, or no `"action"`: `400 {"error":"bad_request"}`.

- `action`: `"tap"`.
- `path`: the page's path, required: starts with `/`, at most 200 characters, no spaces or control characters. Anything from `?` or `#` on is dropped before storing. Otherwise `422 {"error":"invalid","field":"path"}`.
- `utm` (optional): `source`, `medium`, `campaign`, `content`, `term`, each a string or null, trimmed and cut to 200 characters; empty is null. The website takes them from the page address (or the visit's stored first-touch tags). Anything else in the body is ignored.

Response `204` (no body). The time is the server's.

**Stored** (table `public.call_now_taps`): an id, the time, the path and the five tags. No IP address, no device or session id, no cookie, nothing about the visitor. Staff read the rows (the Report counts them); nobody else can. Rows older than 13 months are deleted by the daily retention job, with the landing sessions.

The privacy page gains one line (the website's, slice 1 of the brief): taps on "Call now" are counted with the page and the campaign tags only.
