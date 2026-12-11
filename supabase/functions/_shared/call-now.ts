// "Call now" on the website (contract: docs/call-now.md). `status` says whether calls are being
// taken right now from the bookable person's weekly hours on the Dublin clock, with days blocked
// off in their calendar closed; `tap` counts one tap (page path and campaign tags only).
import type { Interval, WeeklyHours } from './slots.ts'
import { addDays, BUSINESS_TZ, fromLocal, parseClock, toLocal } from './time.ts'

const DAY = 86_400_000
/** How far ahead the next opening is looked for. */
export const LOOKAHEAD_DAYS = 7

export type CallStatus = {
  open: boolean
  closes_at: string | null
  opens_at: string | null
  checked_at: string
}

/** The open periods of one local date, merged where one range ends as the next begins. */
function periodsOn(date: string, hours: WeeklyHours, tz: string): Interval[] {
  const noon = fromLocal(date, 720, tz)
  if (noon === null) return []
  const ranges = (hours[String(toLocal(noon, tz).weekday)] ?? [])
    .map(([from, to]) => [parseClock(from), parseClock(to)] as const)
    .filter((r): r is readonly [number, number] => r[0] !== null && r[1] !== null && r[0] < r[1])
    .sort((a, b) => a[0] - b[0])
  const out: Interval[] = []
  for (const [from, to] of ranges) {
    const start = fromLocal(date, from, tz)
    const end = to === 1440 ? fromLocal(addDays(date, 1), 0, tz) : fromLocal(date, to, tz)
    if (start === null || end === null) continue
    const last = out[out.length - 1]
    if (last && start <= last.end) last.end = Math.max(last.end, end)
    else out.push({ start, end })
  }
  return out
}

/** True when the busy intervals together cover all of `period`. */
function covered(period: Interval, busy: Interval[]): boolean {
  let reached = period.start
  for (const b of [...busy].sort((a, c) => a.start - c.start)) {
    if (b.start > reached) break
    reached = Math.max(reached, b.end)
    if (reached >= period.end) return true
  }
  return reached >= period.end
}

/** The window the calendar is asked about: from now to the end of the lookahead. */
export function statusWindow(now: number): Interval {
  return { start: now, end: now + (LOOKAHEAD_DAYS + 1) * DAY }
}

/**
 * Open now or not, from the weekly hours and (when the calendar could be read) its busy times. A
 * date whose every open period is fully busy is blocked off and closed; partly busy is open.
 */
export function callStatus(
  now: number,
  hours: WeeklyHours | null,
  busy: Interval[] | null,
  tz: string = BUSINESS_TZ,
): CallStatus {
  const checked_at = new Date(now).toISOString()
  const closed = { open: false, closes_at: null, checked_at }
  if (!hours) return { ...closed, opens_at: null }
  const today = toLocal(now, tz).date
  for (let d = 0; d <= LOOKAHEAD_DAYS; d++) {
    const date = addDays(today, d)
    const periods = periodsOn(date, hours, tz).filter((p) => p.end > now)
    if (periods.length === 0) continue
    // Blocked off: the calendar is busy for the whole of that day's hours (counted from the day's
    // own start, so a day that began open is not called blocked just because the rest is busy).
    const whole = periodsOn(date, hours, tz)
    if (busy && whole.every((p) => covered(p, busy))) continue
    const first = periods[0]!
    if (first.start <= now) {
      return {
        open: true,
        closes_at: new Date(first.end).toISOString(),
        opens_at: null,
        checked_at,
      }
    }
    return { ...closed, opens_at: new Date(first.start).toISOString() }
  }
  return { ...closed, opens_at: null }
}

// ---------------------------------------------------------------------------------------------
// Taps
// ---------------------------------------------------------------------------------------------

export type Tap = {
  path: string
  utm: {
    source: string | null
    medium: string | null
    campaign: string | null
    content: string | null
    term: string | null
  }
}

const tag = (v: unknown): string | null => {
  if (typeof v !== 'string') return null
  const t = v.trim().slice(0, 200)
  return t === '' ? null : t
}

/** The page path as stored: from `/`, query and fragment dropped, at most 200 characters. */
export function tapPath(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const path = v.split(/[?#]/, 1)[0] ?? ''
  const plain = [...path].every((c) => c.charCodeAt(0) > 32 && c.charCodeAt(0) !== 127)
  if (!path.startsWith('/') || path.length > 200 || !plain || /\s/.test(path)) return null
  return path
}

export function parseTap(body: Record<string, unknown>): Tap | { invalid: 'path' } {
  const path = tapPath(body.path)
  if (path === null) return { invalid: 'path' }
  const u =
    typeof body.utm === 'object' && body.utm !== null ? (body.utm as Record<string, unknown>) : {}
  return {
    path,
    utm: {
      source: tag(u.source),
      medium: tag(u.medium),
      campaign: tag(u.campaign),
      content: tag(u.content),
      term: tag(u.term),
    },
  }
}

// ---------------------------------------------------------------------------------------------
// The request
// ---------------------------------------------------------------------------------------------

/** The website, the booking site, and loopback previews on any port; no Origin (curl) too. */
export function originAllowed(origin: string | null): boolean {
  if (origin === null) return true
  if (origin === 'https://q3interiors.ie' || origin === 'https://book.q3interiors.ie') return true
  return /^http:\/\/(127\.0\.0\.1|localhost)(:\d{1,5})?$/.test(origin)
}

export const MAX_BODY_BYTES = 2048
export const STATUS_MAX_AGE_SECONDS = 60

export type CallNowDeps = {
  now: () => number
  /** The bookable person's weekly hours and id, or null when nobody takes bookings. */
  hours(): Promise<{ staff: string; weekly: WeeklyHours } | null>
  /** Their calendar's busy times in the window, or null when it cannot be read. */
  busy(staff: string, window: Interval): Promise<Interval[] | null>
  saveTap(tap: Tap): Promise<void>
  /** One unit from a bucket for this caller; false when over the limit. */
  limit(bucket: 'read' | 'tap'): Promise<boolean>
}

export type Reply = { status: number; body: unknown; cache?: boolean }

export async function statusOf(deps: CallNowDeps): Promise<CallStatus> {
  const now = deps.now()
  const h = await deps.hours()
  if (!h) return callStatus(now, null, null)
  const busy = await deps.busy(h.staff, statusWindow(now))
  return callStatus(now, h.weekly, busy)
}

/** `GET` is status; `POST` with `{"action":"tap"}` is a tap. `body` is the parsed JSON. */
export async function handleCallNow(
  method: string,
  body: unknown,
  deps: CallNowDeps,
): Promise<Reply> {
  if (method === 'GET') {
    if (!(await deps.limit('read'))) return { status: 429, body: { error: 'rate_limited' } }
    return { status: 200, body: await statusOf(deps), cache: true }
  }
  const b = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : null
  if (!b || b.action !== 'tap') return { status: 400, body: { error: 'bad_request' } }
  if (!(await deps.limit('tap'))) return { status: 429, body: { error: 'rate_limited' } }
  const tap = parseTap(b)
  if ('invalid' in tap) return { status: 422, body: { error: 'invalid', field: tap.invalid } }
  await deps.saveTap(tap)
  return { status: 204, body: null }
}
