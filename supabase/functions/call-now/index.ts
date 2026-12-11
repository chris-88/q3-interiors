// "Call now" on the website (contract: docs/call-now.md). Public in the functions router (no key),
// so a plain GET and a text/plain beacon need no preflight. GET: whether calls are being taken
// now; POST {"action":"tap"}: count a tap. Logs never include bodies. The caller's address is used
// only as a keyed hash for the limit, never stored with a tap.
import {
  type CallNowDeps,
  type CallStatus,
  handleCallNow,
  MAX_BODY_BYTES,
  originAllowed,
  STATUS_MAX_AGE_SECONDS,
  statusOf,
} from '../_shared/call-now.ts'
import { callNowDb } from '../_shared/db.ts'
import { callerHash, readJson, runtime } from '../_shared/runtime.ts'

// The answer is the same for everyone: kept for a minute so Google is not asked per visitor.
let cached: { at: number; status: CallStatus } | null = null

const reply = (status: number, body: unknown, maxAge?: number) =>
  new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: {
      ...(status === 204 ? {} : { 'Content-Type': 'application/json' }),
      'Cache-Control': maxAge ? `public, max-age=${maxAge}` : 'no-store',
    },
  })

function deps(addrHash: string): CallNowDeps {
  const rt = runtime()
  const db = callNowDb(addrHash)
  return {
    now: Date.now,
    hours: async () => {
      const staff = await rt.db.bookableStaff()
      const rules = staff ? await rt.db.getAvailability(staff) : null
      return staff && rules ? { staff, weekly: rules.working_hours } : null
    },
    busy: async (staff, window) => {
      const connection = await rt.db.getConnection(staff)
      if (!rt.calendar || !connection || connection.status !== 'connected') return null
      try {
        return await rt.calendar.freeBusy(
          await rt.accessToken(staff),
          connection.calendar_id,
          window,
        )
      } catch (error) {
        // The hours alone decide; the booking path records calendar errors.
        console.error('call-now freebusy:', error instanceof Error ? error.message : 'unknown')
        return null
      }
    },
    saveTap: db.saveTap,
    limit: db.limit,
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204 })
  if (req.method !== 'GET' && req.method !== 'POST')
    return reply(405, { error: 'method_not_allowed' })
  if (!originAllowed(req.headers.get('origin'))) return reply(403, { error: 'origin_not_allowed' })
  try {
    const d = deps(await callerHash(req))
    if (req.method === 'GET') {
      if (!(await d.limit('read'))) return reply(429, { error: 'rate_limited' })
      const now = Date.now()
      if (!cached || now - cached.at >= STATUS_MAX_AGE_SECONDS * 1000)
        cached = { at: now, status: await statusOf(d) }
      const s = cached.status
      // A kept answer past its closing time is closed (it is at most a minute old).
      const over = s.open && s.closes_at !== null && Date.parse(s.closes_at) <= now
      return reply(
        200,
        over
          ? {
              open: false,
              closes_at: null,
              opens_at: null,
              checked_at: new Date(now).toISOString(),
            }
          : s,
        STATUS_MAX_AGE_SECONDS,
      )
    }
    const read = await readJson(req, MAX_BODY_BYTES)
    if (!read.ok)
      return reply(read.status, { error: read.status === 413 ? 'too_large' : 'bad_request' })
    const result = await handleCallNow('POST', read.body, d)
    return reply(result.status, result.body)
  } catch (error) {
    console.error('call-now failed:', error instanceof Error ? error.message : 'unknown error')
    return reply(500, { error: 'server_error' })
  }
})
