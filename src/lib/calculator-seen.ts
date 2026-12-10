// "What they saw on the calculator" (price calculator slice 2, part A; docs/calculator.md "Staff
// read"): the calculation an enquiry arrived with, in plain words for whoever rings them. Read
// tolerantly: the stored lines carry their own labels, so a room type, part or level this build
// does not know still reads; a missing field leaves its piece out, never the block.
import { z } from 'zod'
import { formatDayMonth } from '@/lib/format'

const text = z.string().trim().min(1).max(300)
const num = z.number().finite().nonnegative()
/** A field that may be absent, null or of a shape this build does not expect: then undefined. */
const opt = <T extends z.ZodTypeAny>(s: T) => s.optional().catch(undefined)

const partLine = z.object({ key: opt(z.string()), label: opt(text) })
const roomLine = z.object({
  type: opt(z.string()),
  label: opt(text),
  m2: opt(num),
  size: opt(z.string().nullable()),
  level: opt(z.string()),
  parts: opt(z.array(z.unknown())),
  left_out: opt(z.array(z.unknown())),
})
const keyed = z.object({ key: z.string(), label: opt(text) })
const ratesDoc = z.object({
  room_types: opt(
    z.array(
      z.object({
        key: z.string(),
        sizes: opt(z.array(z.unknown())),
        parts: opt(z.array(z.unknown())),
        call_note: opt(text.nullable()),
      }),
    ),
  ),
  whole_home: opt(z.object({ levels: opt(z.array(z.unknown())), call_note: opt(text.nullable()) })),
})
const calcRow = z.object({
  created_at: opt(z.string()),
  job: opt(z.string()),
  lines: opt(z.array(z.unknown())),
  industry_low_eur: opt(num),
  industry_high_eur: opt(num),
  q3_low_eur: opt(num),
  q3_high_eur: opt(num),
  shown_low_eur: opt(num),
  shown_high_eur: opt(num),
  calculator_rate_versions: opt(
    z.object({ checked_month: opt(z.string()), rates: opt(z.unknown()) }).nullable(),
  ),
  // The four questions (from 2026-12-13): null until answered, and on older calculations.
  qualify_answers: opt(z.array(z.unknown()).nullable()),
  qualify_outcome: opt(z.string().nullable()),
  qualify_reason: opt(z.string().nullable()),
})

const qualifyAnswer = z.object({
  question: opt(z.string()),
  question_label: opt(text),
  answer: opt(z.string()),
  answer_label: opt(text),
})

/** Why a "no", in plain words; a reason this build does not know shows as stored. */
const REASONS: Record<string, string> = {
  area: 'the home is outside the areas we cover',
  rent: 'they rent the home',
  timing: 'they are not planning to start within six months',
  budget: 'the range is a lot more than they can spend',
}

export type Qualify = {
  /** Each question and their answer, as shown to them. */
  answers: { question: string; answer: string }[]
  /** "Qualified", "Did not qualify: they rent the home", or a newer outcome as stored. */
  outcome: string | null
  /** They answered no and booked a call anyway. */
  bookedAnyway: boolean
}

/** The four answers and the outcome, or null when the calculation has no answers. */
export function qualifyOf(c: {
  qualify_answers?: unknown[] | null
  qualify_outcome?: string | null
  qualify_reason?: string | null
}): Qualify | null {
  const answers = each(qualifyAnswer, c.qualify_answers ?? undefined).flatMap((a) => {
    const question = a.question_label ?? (a.question ? fromKey(a.question) : null)
    const answer = a.answer_label ?? a.answer ?? null
    return question && answer ? [{ question, answer }] : []
  })
  const raw = c.qualify_outcome ?? null
  if (answers.length === 0 && !raw) return null
  const reason = c.qualify_reason ? (REASONS[c.qualify_reason] ?? c.qualify_reason) : null
  const outcome =
    raw === 'yes'
      ? 'Qualified'
      : raw === 'no'
        ? reason
          ? `Did not qualify: ${reason}`
          : 'Did not qualify'
        : raw
  return { answers, outcome, bookedAnyway: raw === 'no' }
}

/** Items of a list parsed one by one; one this build cannot read is left out. */
function each<T>(schema: z.ZodType<T>, list: unknown[] | undefined): T[] {
  return (list ?? []).flatMap((x) => {
    const r = schema.safeParse(x)
    return r.success ? [r.data] : []
  })
}

const euro = new Intl.NumberFormat('en-IE', {
  style: 'currency',
  currency: 'EUR',
  maximumFractionDigits: 0,
})

/** "€9,000 to €13,000", or null when either end is missing. */
export function rangeText(low: number | undefined, high: number | undefined): string | null {
  return low === undefined || high === undefined
    ? null
    : `${euro.format(low)} to ${euro.format(high)}`
}

/** "2026-12" (or "2026-12-01") -> "December 2026"; anything else as given. */
export function monthText(value: string | undefined): string | null {
  if (!value) return null
  const m = /^(\d{4})-(\d{2})/.exec(value)
  if (!m) return value
  const name = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, 1)).toLocaleString('en-IE', {
    month: 'long',
    timeZone: 'UTC',
  })
  return `${name} ${m[1]}`
}

/** "small_room" -> "Small room": a key this build has no label for. */
const fromKey = (k: string) => {
  const t = k.replace(/_/g, ' ').trim()
  return t ? t[0]!.toUpperCase() + t.slice(1) : t
}
const lowerFirst = (s: string) => (s ? s[0]!.toLowerCase() + s.slice(1) : s)
const m2Text = (m2: number) => `${Number(m2.toFixed(1))} m²`

const MAX_ROOMS_SHOWN = 3

export type CalculatorSeen = {
  /** What they chose, one line per room (at most three, then "and 2 more rooms"). */
  chose: string[]
  /** "Shown €9,000 to €13,000, VAT included, on 9 Dec (rates checked December 2026)". */
  shown: string | null
  /** "Industry €9,500 to €14,000 · Q3 €9,000 to €13,000". */
  compare: string | null
  /** One line for the call. */
  prompt: string
  /** Some of the record could not be read; what could be is shown. */
  partial: boolean
  /** The range shown, short, for the actions sheet: "Bathroom, shown €9,000 to €13,000". */
  short: string
  /** The four questions after the result, when they answered them. */
  qualify: Qualify | null
}

export const GENERIC_PROMPT =
  'Ask what they have in mind; the guide is typical prices, not our price for their job.'

/** The calculation embedded on an enquiry (or null when there is none) in plain words. */
export function calculatorSeen(raw: unknown): CalculatorSeen | null {
  if (raw === null || raw === undefined) return null
  const parsed = calcRow.safeParse(raw)
  if (!parsed.success)
    return {
      chose: [],
      shown: null,
      compare: null,
      prompt: GENERIC_PROMPT,
      partial: true,
      short: 'Used the calculator',
      qualify: null,
    }
  const c = parsed.data
  const version = c.calculator_rate_versions ?? undefined
  const rates = ratesDoc.safeParse(version?.rates ?? {})
  const types = rates.success ? (rates.data.room_types ?? []) : []
  const home = rates.success ? rates.data.whole_home : undefined
  const rawLines = c.lines ?? []
  const lines = each(roomLine, rawLines)
  let partial = lines.length !== rawLines.length || c.lines === undefined

  const chose = lines.map((l) => {
    const isHome = l.type === 'whole_home' || l.level !== undefined
    if (isHome) {
      const levels = each(keyed, home?.levels)
      const level = l.level
        ? (levels.find((x) => x.key === l.level)?.label ?? fromKey(l.level))
        : null
      return [
        l.label ?? 'Whole home renovation',
        level ? `${level} level` : null,
        l.m2 !== undefined ? `about ${m2Text(l.m2)}` : null,
      ]
        .filter(Boolean)
        .join(', ')
    }
    const type = types.find((t) => t.key === l.type)
    const name = l.label ?? (l.type ? fromKey(l.type) : 'A room')
    const sizes = each(keyed, type?.sizes)
    const sizeLabel = l.size
      ? (sizes.find((s) => s.key === l.size)?.label ?? fromKey(l.size))
      : null
    const size =
      sizeLabel && l.m2 !== undefined
        ? `${lowerFirst(sizeLabel)} size (about ${m2Text(l.m2)})`
        : l.m2 !== undefined
          ? m2Text(l.m2)
          : sizeLabel
            ? `${lowerFirst(sizeLabel)} size`
            : null
    const on = l.parts ? each(partLine, l.parts).length : null
    const usual = type?.parts?.length ?? null
    const leftOut = each(text, l.left_out)
    const count =
      on === null || (usual === 1 && on === 1)
        ? null
        : usual !== null && on <= usual
          ? on === usual
            ? 'all usual parts'
            : `${on} of ${usual} usual parts`
          : `${on} ${on === 1 ? 'part' : 'parts'}`
    const head = [name, size, count].filter(Boolean).join(', ')
    return leftOut.length ? `${head}; left out: ${leftOut.map(lowerFirst).join(', ')}` : head
  })
  if (chose.length > MAX_ROOMS_SHOWN) {
    const more = chose.length - MAX_ROOMS_SHOWN
    chose.splice(MAX_ROOMS_SHOWN, more, `and ${more} more ${more === 1 ? 'room' : 'rooms'}`)
  }

  const shownRange = rangeText(c.shown_low_eur, c.shown_high_eur)
  const when = c.created_at ? formatDayMonth(c.created_at) : null
  const checked = monthText(version?.checked_month)
  const shown = shownRange
    ? `Shown ${shownRange}, VAT included${when ? `, on ${when}` : ''}${checked ? ` (rates checked ${checked})` : ''}`
    : null
  const industry = rangeText(c.industry_low_eur, c.industry_high_eur)
  const q3 = rangeText(c.q3_low_eur, c.q3_high_eur)
  const compare =
    [industry && `Industry ${industry}`, q3 && `Q3 ${q3}`].filter(Boolean).join(' · ') || null
  if (!shownRange || !industry || !q3) partial = true

  // The rate table's line for the call: the first room's type with one, else whole home's.
  const notes = lines.flatMap((l) => {
    const note =
      l.type === 'whole_home' || l.level !== undefined
        ? home?.call_note
        : types.find((t) => t.key === l.type)?.call_note
    return note ? [note] : []
  })
  const first = lines[0]
  const what = lines.length > 1 ? `${lines.length} rooms` : (first?.label ?? null)
  const qualify = qualifyOf(c)
  return {
    qualify,
    chose,
    shown,
    compare,
    prompt: notes[0] ?? GENERIC_PROMPT,
    partial,
    short:
      ([what, shownRange ? `shown ${shownRange}` : null].filter(Boolean).join(', ') ||
        'Used the calculator') + (qualify?.bookedAnyway ? ' · booked anyway' : ''),
  }
}
