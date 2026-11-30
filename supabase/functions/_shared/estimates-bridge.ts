// The bridge to the Q3 estimating tool (est.q3interiors.ie): called only by that tool's backend,
// server to server, with the shared secret in `x-q3-bridge-secret` (env Q3_BRIDGE_SECRET). The
// router still checks the anon JWT. Three actions (docs/estimates-bridge.md has the contract):
// staff_check, enquiry_prefill, estimate_event. Nothing here logs an email, a name or a phone.
import { z } from 'zod'

export type BridgeHouse = { name: string; phone: string | null; email: string | null }

/** What private.bridge_prefill returns (raw: the summary is composed here). */
export type PrefillRaw = {
  answers: Record<string, unknown>
  site_address: string | null
  access_notes: string | null
  prepare_details: Record<string, unknown> | null
  form_schema: unknown
  prepare_schema: unknown
}

export type EventStatus = 'accepted' | 'duplicate' | 'stale' | 'not_found' | 'bad_range'

export type BridgeDb = {
  staff(email: string): Promise<{ name: string | null; admin: boolean } | null>
  house(): Promise<BridgeHouse>
  prefill(enquiryId: string, staffEmail: string): Promise<PrefillRaw | null>
  event(e: {
    enquiryId: string
    staffEmail: string
    kind: 'sent' | 'viewed' | 'withdrawn'
    estimateId: string
    version: number
    lowCents: number
    highCents: number
    vatLabel: string | null
    at: string
  }): Promise<{ status: EventStatus; estimateRowId: string | null }>
  /** A fresh 30-day access token for the enquiry's customer pages (never logged). */
  mintAccessToken(enquiryId: string): Promise<string>
  /** One unit from the bridge's bucket; false when over the limit. */
  rateLimit(): Promise<boolean>
}

export type BridgeDeps = { secret: string | null; db: BridgeDb; appUrl: string }

export const BRIDGE_LIMIT_PER_HOUR = 600
export const SUMMARY_MAX = 2000

const email = z.string().trim().min(3).max(320)
const requestSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('staff_check'), email }),
  z.object({ action: z.literal('enquiry_prefill'), enquiry_id: z.uuid(), staff_email: email }),
  z.object({
    action: z.literal('estimate_event'),
    enquiry_id: z.uuid(),
    staff_email: email,
    kind: z.enum(['sent', 'viewed', 'withdrawn']),
    estimate_id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
    version: z.number().int().min(1).max(100000),
    low_cents: z.number().int().min(0).max(10_000_000_000).optional(),
    high_cents: z.number().int().min(0).max(10_000_000_000).optional(),
    vat_label: z.string().trim().max(60).nullable().optional(),
    at: z.iso.datetime({ offset: true }),
  }),
])

/** Equal strings, in time that does not depend on where they differ. */
export function sameSecret(a: string, b: string): boolean {
  const enc = new TextEncoder()
  const x = enc.encode(a)
  const y = enc.encode(b)
  let diff = x.length ^ y.length
  for (let i = 0; i < Math.max(x.length, y.length); i += 1) diff |= (x[i] ?? 0) ^ (y[i] ?? 0)
  return diff === 0
}

/** The "Get my quote" link the console's estimate email carries (same shape and token). */
export const quoteRequestUrl = (appUrl: string, token: string, estimateRowId: string) =>
  `${appUrl}/#/estimate/${token}/${estimateRowId}`

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

type Field = {
  id: string
  label: string
  type: string
  options?: { value: string; label: string }[]
}

function fieldsOf(schema: unknown): Field[] {
  const steps = (schema as { steps?: unknown } | null)?.steps
  if (!Array.isArray(steps)) return []
  return steps.flatMap((s) => {
    const fields = (s as { fields?: unknown }).fields
    return Array.isArray(fields)
      ? fields.filter(
          (f): f is Field =>
            typeof f === 'object' && f !== null && typeof (f as Field).id === 'string',
        )
      : []
  })
}

/** An answer as words, through the field's own labels; unknown values as they are. */
function answerText(field: Field | undefined, value: unknown): string {
  const label = (v: string) => field?.options?.find((o) => o.value === v)?.label ?? v
  if (Array.isArray(value)) return value.map((v) => label(String(v))).join(', ')
  if (typeof value === 'string') return label(value.trim())
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return ''
}

/** Contact details and the route travel separately (or not at all), never in the summary. */
const NOT_IN_SUMMARY = new Set([
  'name',
  'email',
  'phone',
  'site_street',
  'site_unit',
  'location',
  'appointment_preference',
  'project_type',
  'marketing_opt_in',
])

/** The prefill: what the customer wrote and the answers staff see, as plain text, capped. */
export function composePrefill(raw: PrefillRaw) {
  const fields = fieldsOf(raw.form_schema)
  const byId = new Map(fields.map((f) => [f.id, f]))
  const a = raw.answers
  const lines: string[] = []
  const seen = new Set<string>()
  for (const f of fields) {
    seen.add(f.id)
    if (NOT_IN_SUMMARY.has(f.id)) continue
    const v = answerText(f, a[f.id])
    if (v) lines.push(`${f.label}: ${v}`)
  }
  // Answers a form version does not describe (older or newer) still come through, plainly.
  for (const [k, v] of Object.entries(a)) {
    if (seen.has(k) || NOT_IN_SUMMARY.has(k)) continue
    const t = answerText(undefined, v)
    if (t) lines.push(`${k}: ${t}`)
  }
  const prepare = fieldsOf(raw.prepare_schema)
  for (const [k, v] of Object.entries(raw.prepare_details ?? {})) {
    const f = prepare.find((p) => p.id === k)
    const t = answerText(f, v)
    if (t) lines.push(`${f?.label ?? k}: ${t}`)
  }
  if (text(raw.access_notes)) lines.push(`Access: ${text(raw.access_notes)}`)
  let summary = lines.join('\n')
  if (summary.length > SUMMARY_MAX) summary = `${summary.slice(0, SUMMARY_MAX - 1)}…`
  return {
    customer_name: text(a.name) || null,
    where: text(raw.site_address) || text(a.location) || null,
    project_type: answerText(byId.get('project_type'), a.project_type) || null,
    summary,
    phone: text(a.phone) || null,
    email: text(a.email) || null,
  }
}

export type BridgeRequest = { method: string; headers: Headers; body: () => Promise<unknown> }

export async function handleBridge(
  req: BridgeRequest,
  deps: BridgeDeps,
): Promise<{ status: number; body: unknown }> {
  // Server to server only: a browser always sends Origin on a cross-site POST.
  if (req.headers.get('origin')) return { status: 403, body: { error: 'forbidden' } }
  if (req.method !== 'POST') return { status: 405, body: { error: 'method_not_allowed' } }
  const given = req.headers.get('x-q3-bridge-secret') ?? ''
  if (!deps.secret || !sameSecret(given, deps.secret))
    return { status: 403, body: { error: 'forbidden' } }
  if (!(await deps.db.rateLimit())) return { status: 429, body: { error: 'rate_limited' } }
  let raw: unknown
  try {
    raw = await req.body()
  } catch {
    return { status: 400, body: { error: 'bad_request' } }
  }
  const parsed = requestSchema.safeParse(raw)
  if (!parsed.success) return { status: 400, body: { error: 'bad_request' } }
  const r = parsed.data

  if (r.action === 'staff_check') {
    const staff = await deps.db.staff(r.email)
    if (!staff) return { status: 200, body: { staff: false } }
    return {
      status: 200,
      body: { staff: true, name: staff.name, admin: staff.admin, house: await deps.db.house() },
    }
  }

  if (r.action === 'enquiry_prefill') {
    const prefill = await deps.db.prefill(r.enquiry_id, r.staff_email)
    if (!prefill) return { status: 404, body: { error: 'not_found' } }
    // The "Get my quote" link needs an estimate; it is minted when one is sent (estimate_event).
    return { status: 200, body: { ...composePrefill(prefill), quote_request_url: null } }
  }

  if (r.kind === 'sent' && (r.low_cents === undefined || r.high_cents === undefined))
    return { status: 400, body: { error: 'bad_request' } }
  const result = await deps.db.event({
    enquiryId: r.enquiry_id,
    staffEmail: r.staff_email,
    kind: r.kind,
    estimateId: r.estimate_id,
    version: r.version,
    lowCents: r.low_cents ?? 0,
    highCents: r.high_cents ?? 0,
    vatLabel: r.vat_label ?? null,
    at: r.at,
  })
  if (result.status === 'not_found') return { status: 404, body: { error: 'not_found' } }
  if (result.status === 'bad_range') return { status: 400, body: { error: 'bad_range' } }
  const body: Record<string, unknown> = {
    accepted: true,
    duplicate: result.status === 'duplicate',
    stale: result.status === 'stale',
  }
  if (r.kind === 'sent' && result.estimateRowId) {
    const token = await deps.db.mintAccessToken(r.enquiry_id)
    body.quote_request_url = quoteRequestUrl(deps.appUrl, token, result.estimateRowId)
  }
  return { status: 200, body }
}
