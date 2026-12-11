// The homeowner price calculator (docs/calculator.md): the rate table's shape, the sum, the
// rounding, and the `calculator` function's two actions. Pure apart from the injected store, so
// the arithmetic is unit tested with the rate card's worked checks (calculator.test.ts).
// The figure is a guide price: never called an estimate or a quote.
import { z } from 'zod'
import { parseFollowUp, type FollowUp } from './follow-up.ts'
import { qualify, questionsForConfig, type Qualified } from './qualify.ts'

// ---------------------------------------------------------------------------------------------
// The rate table (one row of public.calculator_rate_versions; its `rates` document)
// ---------------------------------------------------------------------------------------------

const key = z.string().regex(/^[a-z0-9]+(_[a-z0-9]+)*$/)
const eur = z.number().min(0).max(1_000_000)
const label = z.string().trim().min(1).max(120)
const m2 = z.number().positive().max(10_000)

const partSchema = z.object({
  key,
  label,
  default_on: z.boolean(),
  fixed_low_eur: eur.default(0),
  fixed_high_eur: eur.default(0),
  per_m2_low_eur: eur.default(0),
  per_m2_high_eur: eur.default(0),
})

const roomTypeSchema = z.object({
  key,
  label,
  hint: z.string().max(200).nullable().default(null),
  project_type_label: label,
  /** Q3's figure against the industry figure, in percent: -5 is 5% under. */
  q3_percent: z.number().min(-50).max(50),
  min_m2: m2,
  max_m2: m2,
  sizes: z.array(z.object({ key, label, m2 })).min(1),
  parts: z.array(partSchema).min(1),
  always_left_out: z.array(label).default([]),
  /** A line for whoever takes the call (staff only, never in `config`). */
  call_note: z.string().max(300).nullable().default(null),
})

const levelSchema = z.object({
  key,
  label,
  hint: z.string().max(200).nullable().default(null),
  per_m2_low_eur: eur,
  per_m2_high_eur: eur,
})

export const ratesSchema = z.object({
  rounding: z.object({
    small_step_eur: z.number().int().positive(),
    large_step_eur: z.number().int().positive(),
    threshold_eur: z.number().int().positive(),
  }),
  room_types: z.array(roomTypeSchema).min(1),
  whole_home: z.object({
    label,
    project_type_label: label,
    q3_percent: z.number().min(-50).max(50),
    min_m2: m2,
    max_m2: m2,
    levels: z.array(levelSchema).min(1),
    call_note: z.string().max(300).nullable().default(null),
  }),
  several_rooms: z.object({
    label,
    project_type_label: label,
    max_rooms: z.number().int().min(1).max(20),
  }),
  one_room_label: label.default('One room'),
})

export type Rates = z.infer<typeof ratesSchema>
export type RoomType = Rates['room_types'][number]
export type RateVersion = {
  version: number
  /** YYYY-MM */
  checkedMonth: string
  showIndustry: boolean
  rates: Rates
}

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]

/** "2026-12" -> "December 2026". */
export function monthLabel(ym: string): string {
  const [y, m] = ym.split('-')
  const name = MONTHS[Number(m) - 1]
  return name && y ? `${name} ${y}` : ym
}

// ---------------------------------------------------------------------------------------------
// The sum
// ---------------------------------------------------------------------------------------------

export type Range = { low: number; high: number }

/** Two decimal places, so floating point never tips a figure over a rounding step. */
const cents = (v: number) => Math.round(v * 100) / 100

/** Outward: the low down and the high up, to €500 under €20,000 and €1,000 from it. */
export function roundOutward(range: Range, r: Rates['rounding']): Range {
  const step = (v: number) => (v < r.threshold_eur ? r.small_step_eur : r.large_step_eur)
  const low = cents(range.low)
  const high = cents(range.high)
  return {
    low: Math.floor(low / step(low)) * step(low),
    high: Math.ceil(high / step(high)) * step(high),
  }
}

const adjust = (v: number, percent: number) => cents(v * (1 + percent / 100))
const nearest50 = (v: number) => Math.round(v / 50) * 50

export type PartLine = { key: string; label: string; industry: Range }

/** A room's industry figure: the fixed amounts of the parts on, plus per m² times the size. */
export function roomIndustry(
  type: RoomType,
  size: number,
  on: string[],
): { total: Range; parts: PartLine[] } {
  const parts = type.parts
    .filter((p) => on.includes(p.key))
    .map((p) => ({
      key: p.key,
      label: p.label,
      industry: {
        low: cents(p.fixed_low_eur + p.per_m2_low_eur * size),
        high: cents(p.fixed_high_eur + p.per_m2_high_eur * size),
      },
    }))
  const total = parts.reduce(
    (t, p) => ({ low: cents(t.low + p.industry.low), high: cents(t.high + p.industry.high) }),
    { low: 0, high: 0 },
  )
  return { total, parts }
}

/** Whole home: the level's rate per m² times the floor area. */
export function wholeHomeIndustry(
  level: { per_m2_low_eur: number; per_m2_high_eur: number },
  area: number,
): Range {
  return { low: cents(level.per_m2_low_eur * area), high: cents(level.per_m2_high_eur * area) }
}

// ---------------------------------------------------------------------------------------------
// The request
// ---------------------------------------------------------------------------------------------

const sizeSchema = z.union([
  z.object({ preset: key }),
  z.object({ m2: z.number().positive().max(10_000) }),
])

const roomSchema = z.object({
  type: key,
  size: sizeSchema,
  parts: z.array(key).max(50),
})

const utmValue = z
  .string()
  .nullable()
  .optional()
  .transform((v) => {
    const t = (v ?? '').trim().slice(0, 200)
    return t === '' ? null : t
  })

const utmSchema = z
  .object({
    source: utmValue,
    medium: utmValue,
    campaign: utmValue,
    content: utmValue,
    term: utmValue,
  })
  .optional()
  .catch(undefined)

export const calculateSchema = z.object({
  action: z.literal('calculate'),
  version: z.number().int().optional(),
  job: z.enum(['one_room', 'several_rooms', 'whole_home']),
  rooms: z.array(roomSchema).max(20).optional(),
  home: z.object({ level: key, m2: z.number().positive().max(10_000) }).optional(),
  from: z.unknown().optional(),
  utm: utmSchema,
})

export type CalculateRequest = z.infer<typeof calculateSchema>

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/

/** `calculator` or `blog:<slug>`; anything else is stored as `calculator`. */
export function sourceOf(from: unknown): string {
  if (typeof from === 'string' && from.startsWith('blog:')) {
    const slug = from.slice(5)
    if (slug.length <= 60 && SLUG.test(slug)) return from
  }
  return 'calculator'
}

const oneDecimal = (v: number) => Math.abs(Math.round(v * 10) - v * 10) < 1e-9

// ---------------------------------------------------------------------------------------------
// The answer
// ---------------------------------------------------------------------------------------------

export type Problem = { status: 422; error: 'invalid' | 'unknown_option'; field: string }

type Euro = { low_eur: number; high_eur: number }
const euro = (r: Range): Euro => ({ low_eur: r.low, high_eur: r.high })

export type RoomLine = {
  type: string
  label: string
  m2: number
  size: string | null
  level?: string
  shown: Euro
  industry: Euro
  parts: (Euro & {
    key: string
    label: string
    industry_low_eur: number
    industry_high_eur: number
  })[]
  left_out: string[]
}

export type Calculation = {
  answers: Record<string, unknown>
  lines: RoomLine[]
  industry: Range
  q3: Range
  shown: Range
}

/** Works out a calculation against one rate table, or the first problem with the request. */
export function calculate(req: CalculateRequest, rates: Rates): Calculation | Problem {
  const bad = (error: Problem['error'], field: string): Problem => ({ status: 422, error, field })
  const lines: RoomLine[] = []
  let industry: Range = { low: 0, high: 0 }
  let q3: Range = { low: 0, high: 0 }
  const add = (a: Range, b: Range) => ({ low: cents(a.low + b.low), high: cents(a.high + b.high) })

  if (req.job === 'whole_home') {
    if (!req.home || req.rooms?.length) return bad('invalid', 'home')
    const home = rates.whole_home
    const level = home.levels.find((l) => l.key === req.home?.level)
    if (!level) return bad('unknown_option', 'home.level')
    const area = req.home.m2
    if (area < home.min_m2 || area > home.max_m2 || !oneDecimal(area))
      return bad('invalid', 'home.m2')
    industry = wholeHomeIndustry(level, area)
    q3 = {
      low: adjust(industry.low, home.q3_percent),
      high: adjust(industry.high, home.q3_percent),
    }
    lines.push({
      type: 'whole_home',
      label: home.label,
      m2: area,
      size: null,
      level: level.key,
      shown: euro(roundOutward(q3, rates.rounding)),
      industry: euro(roundOutward(industry, rates.rounding)),
      parts: [],
      left_out: [],
    })
    const answers = { job: req.job, home: { level: level.key, m2: area } }
    return {
      answers,
      lines,
      industry: roundOutward(industry, rates.rounding),
      q3: roundOutward(q3, rates.rounding),
      shown: roundOutward(q3, rates.rounding),
    }
  }

  const rooms = req.rooms ?? []
  if (req.home) return bad('invalid', 'home')
  if (req.job === 'one_room' && rooms.length !== 1) return bad('invalid', 'rooms')
  if (
    req.job === 'several_rooms' &&
    (rooms.length < 1 || rooms.length > rates.several_rooms.max_rooms)
  )
    return bad('invalid', 'rooms')

  const answers: Record<string, unknown>[] = []
  for (const [i, room] of rooms.entries()) {
    const at = `rooms.${i}`
    const type = rates.room_types.find((t) => t.key === room.type)
    if (!type) return bad('unknown_option', `${at}.type`)
    let size: number
    let preset: string | null = null
    if ('preset' in room.size) {
      const p = type.sizes.find((s) => s.key === (room.size as { preset: string }).preset)
      if (!p) return bad('unknown_option', `${at}.size`)
      size = p.m2
      preset = p.key
    } else {
      size = room.size.m2
      if (size < type.min_m2 || size > type.max_m2 || !oneDecimal(size))
        return bad('invalid', `${at}.size`)
    }
    const on = [...new Set(room.parts)]
    if (on.length === 0) return bad('invalid', `${at}.parts`)
    const unknown = on.find((k) => !type.parts.some((p) => p.key === k))
    if (unknown) return bad('unknown_option', `${at}.parts`)

    const r = roomIndustry(type, size, on)
    const roomQ3 = {
      low: adjust(r.total.low, type.q3_percent),
      high: adjust(r.total.high, type.q3_percent),
    }
    industry = add(industry, r.total)
    q3 = add(q3, roomQ3)
    lines.push({
      type: type.key,
      label: type.label,
      m2: size,
      size: preset,
      shown: euro(roundOutward(roomQ3, rates.rounding)),
      industry: euro(roundOutward(r.total, rates.rounding)),
      parts: r.parts.map((p) => ({
        key: p.key,
        label: p.label,
        low_eur: nearest50(adjust(p.industry.low, type.q3_percent)),
        high_eur: nearest50(adjust(p.industry.high, type.q3_percent)),
        industry_low_eur: p.industry.low,
        industry_high_eur: p.industry.high,
      })),
      left_out: [
        ...type.parts.filter((p) => !on.includes(p.key)).map((p) => p.label),
        ...type.always_left_out,
      ],
    })
    answers.push({ type: type.key, size: preset ? { preset } : { m2: size }, m2: size, parts: on })
  }
  const shown = roundOutward(q3, rates.rounding)
  return {
    answers: { job: req.job, rooms: answers },
    lines,
    industry: roundOutward(industry, rates.rounding),
    q3: shown,
    shown,
  }
}

/** What `config` returns: everything the page draws, and no rates. */
export function configOf(v: RateVersion) {
  const r = v.rates
  return {
    version: v.version,
    checked_month: v.checkedMonth,
    checked_label: monthLabel(v.checkedMonth),
    jobs: [
      { key: 'one_room', label: r.one_room_label },
      { key: 'several_rooms', label: r.several_rooms.label, max_rooms: r.several_rooms.max_rooms },
      { key: 'whole_home', label: r.whole_home.label },
    ],
    room_types: r.room_types.map((t) => ({
      key: t.key,
      label: t.label,
      hint: t.hint,
      project_type_label: t.project_type_label,
      min_m2: t.min_m2,
      max_m2: t.max_m2,
      sizes: t.sizes.map((s) => ({ key: s.key, label: s.label, m2: s.m2 })),
      parts: t.parts.map((p) => ({ key: p.key, label: p.label, default_on: p.default_on })),
      always_left_out: t.always_left_out,
    })),
    whole_home: {
      label: r.whole_home.label,
      project_type_label: r.whole_home.project_type_label,
      min_m2: r.whole_home.min_m2,
      max_m2: r.whole_home.max_m2,
      levels: r.whole_home.levels.map((l) => ({ key: l.key, label: l.label, hint: l.hint })),
    },
    several_rooms_project_type_label: r.several_rooms.project_type_label,
    questions: questionsForConfig(),
  }
}

// ---------------------------------------------------------------------------------------------
// The function
// ---------------------------------------------------------------------------------------------

export type StoredCalculation = {
  id: string
  rateVersion: number
  job: string
  answers: Record<string, unknown>
  lines: RoomLine[]
  industry: Range
  q3: Range
  shown: Range
  source: string
  utm: {
    source: string | null
    medium: string | null
    campaign: string | null
    content: string | null
    term: string | null
  }
}

export type CalculatorDb = {
  /** The current rate table (the highest version), or null when none is set up. */
  currentRates(): Promise<{
    version: number
    checkedMonth: string
    showIndustry: boolean
    rates: unknown
  } | null>
  save(c: StoredCalculation): Promise<void>
  /** Stores the four answers and the outcome on a calculation; false when there is no such id. */
  saveQualify(id: string, q: Qualified): Promise<boolean>
  /** Stores (or replaces) the follow-up, when the calculation exists and its outcome is no. */
  saveFollowUp(id: string, f: FollowUp): Promise<'ok' | 'unknown' | 'not_eligible'>
  /** One unit from a bucket for this caller; false when over the limit. */
  limit(bucket: 'read' | 'write'): Promise<boolean>
}

export type CalculatorDeps = { db: CalculatorDb; newId: () => string }

export type Reply = { status: number; body: unknown }

/** `https://q3interiors.ie`, and loopback http origins on any port (the website's preview). */
export function originAllowed(origin: string | null): boolean {
  if (origin === null) return true
  if (origin === 'https://q3interiors.ie') return true
  return /^http:\/\/(127\.0\.0\.1|localhost)(:\d{1,5})?$/.test(origin)
}

export const MAX_BODY_BYTES = 16_384

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function handleCalculator(body: unknown, deps: CalculatorDeps): Promise<Reply> {
  const action =
    typeof body === 'object' && body !== null ? (body as { action?: unknown }).action : undefined
  if (
    action !== 'config' &&
    action !== 'calculate' &&
    action !== 'qualify' &&
    action !== 'follow_up'
  )
    return { status: 400, body: { error: 'bad_request' } }

  if (!(await deps.db.limit(action === 'config' ? 'read' : 'write')))
    return { status: 429, body: { error: 'rate_limited' } }

  if (action === 'follow_up') {
    const b = body as Record<string, unknown>
    if (typeof b.id !== 'string' || !UUID.test(b.id))
      return { status: 422, body: { error: 'invalid', field: 'id' } }
    const f = parseFollowUp(b)
    if ('invalid' in f) return { status: 422, body: { error: 'invalid', field: f.invalid } }
    const saved = await deps.db.saveFollowUp(b.id.toLowerCase(), f)
    if (saved === 'unknown') return { status: 404, body: { error: 'unknown_calculation' } }
    if (saved === 'not_eligible') return { status: 409, body: { error: 'not_eligible' } }
    return { status: 200, body: { ok: true } }
  }

  if (action === 'qualify') {
    const id = (body as { id?: unknown }).id
    if (typeof id !== 'string' || !UUID.test(id))
      return { status: 422, body: { error: 'invalid', field: 'id' } }
    const q = qualify((body as { answers?: unknown }).answers)
    if ('invalid' in q) return { status: 422, body: { error: 'invalid', field: q.invalid } }
    if (!(await deps.db.saveQualify(id.toLowerCase(), q)))
      return { status: 404, body: { error: 'unknown_calculation' } }
    return { status: 200, body: { outcome: q.outcome, reason: q.reason } }
  }

  const row = await deps.db.currentRates()
  const parsed = row ? ratesSchema.safeParse(row.rates) : null
  if (!row || !parsed?.success) {
    console.error('calculator: no usable rate table')
    return { status: 500, body: { error: 'server_error' } }
  }
  const v: RateVersion = { ...row, rates: parsed.data }
  if (action === 'config') return { status: 200, body: configOf(v) }

  const req = calculateSchema.safeParse(body)
  if (!req.success) {
    const path = req.error.issues[0]?.path.join('.') ?? ''
    return { status: 422, body: { error: 'invalid', field: path } }
  }
  const result = calculate(req.data, v.rates)
  if ('status' in result) return { status: 422, body: { error: result.error, field: result.field } }

  const id = deps.newId()
  const utm: Partial<Record<'source' | 'medium' | 'campaign' | 'content' | 'term', string | null>> =
    req.data.utm ?? {}
  await deps.db.save({
    id,
    rateVersion: v.version,
    job: req.data.job,
    answers: result.answers,
    lines: result.lines,
    industry: result.industry,
    q3: result.q3,
    shown: result.shown,
    source: sourceOf(req.data.from),
    utm: {
      source: utm.source ?? null,
      medium: utm.medium ?? null,
      campaign: utm.campaign ?? null,
      content: utm.content ?? null,
      term: utm.term ?? null,
    },
  })
  return {
    status: 200,
    body: {
      id,
      version: v.version,
      checked_month: v.checkedMonth,
      checked_label: monthLabel(v.checkedMonth),
      shown: euro(result.shown),
      rooms: result.lines.map(({ industry: _i, ...line }) => ({
        ...line,
        parts: line.parts.map(({ industry_low_eur: _l, industry_high_eur: _h, ...p }) => p),
      })),
      ...(v.showIndustry ? { industry: euro(result.industry) } : {}),
    },
  }
}
