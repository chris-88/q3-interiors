// Settings > Price calculator (slice 2, part B; docs/calculator.md "Settings (admins)"): the rate
// document as the admin edits it, the server's rules in the same words (so the screen says what
// the save would refuse, and the fake backend refuses the same), and the worked example beside each
// room type, worked out by the same sum the calculator function uses.
import {
  calculate,
  ratesSchema,
  type Range,
  type Rates,
} from '../../supabase/functions/_shared/calculator.ts'

/** The rate document as stored. Kept raw, so a save sends back every field it was given. */
export type RatesDoc = Record<string, unknown>

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const list = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter(isObj) : [])
const str = (v: unknown) => (typeof v === 'string' ? v : '')

/** What must not change in a save: everything but the figures (private.calculator_rates_shape). */
export function ratesShape(doc: RatesDoc): unknown {
  const omit = (o: Obj, keys: string[]) =>
    Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)))
  const home = isObj(doc.whole_home) ? doc.whole_home : {}
  return {
    ...omit(doc, ['room_types', 'whole_home']),
    room_types: list(doc.room_types).map((t) => ({
      ...omit(t, ['q3_percent', 'sizes', 'parts']),
      sizes: list(t.sizes).map((s) => omit(s, ['m2'])),
      parts: list(t.parts).map((p) =>
        omit(p, [
          'default_on',
          'fixed_low_eur',
          'fixed_high_eur',
          'per_m2_low_eur',
          'per_m2_high_eur',
        ]),
      ),
    })),
    whole_home: {
      ...omit(home, ['q3_percent', 'levels']),
      levels: list(home.levels).map((l) => omit(l, ['per_m2_low_eur', 'per_m2_high_eur'])),
    },
  }
}

/** Stable JSON (sorted keys), to compare two shapes. */
export function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`
  if (isObj(v))
    return `{${Object.keys(v)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable(v[k])}`)
      .join(',')}}`
  return JSON.stringify(v)
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)

function euroProblem(v: unknown, place: string): string | null {
  if (v === undefined || v === null) return null
  const n = num(v)
  if (n === null) return `${place}: enter a figure in euro.`
  if (n < 0) return `${place}: a figure cannot be below zero.`
  if (!Number.isInteger(n)) return `${place}: use whole euro.`
  if (n > 1_000_000) return `${place}: a figure cannot be above €1,000,000.`
  return null
}
const euroOf = (v: unknown) => num(v) ?? 0

function percentProblem(v: unknown, place: string): string | null {
  const n = num(v)
  if (n === null) return `${place}: enter Q3's percentage.`
  if (n < -30 || n > 30 || !Number.isInteger(n * 2))
    return `${place}: Q3's percentage must be a whole or half percent from -30 to +30.`
  return null
}

/** Every problem with the figures, in the server's order and words (private.calculator_check_figures). */
export function figureProblems(doc: RatesDoc): string[] {
  const out: string[] = []
  for (const t of list(doc.room_types)) {
    const label = str(t.label)
    const pct = percentProblem(t.q3_percent, label)
    if (pct) out.push(pct)
    for (const s of list(t.sizes)) {
      const place = `${label}, ${str(s.label)} size`
      const m2 = num(s.m2)
      if (m2 === null) out.push(`${place}: enter the square metres.`)
      else if (
        m2 <= 0 ||
        Math.round(m2 * 10) !== m2 * 10 ||
        m2 < Number(t.min_m2) ||
        m2 > Number(t.max_m2)
      )
        out.push(
          `${place}: the square metres must be from ${String(t.min_m2)} to ${String(t.max_m2)}, to one decimal place.`,
        )
    }
    let on = 0
    for (const p of list(t.parts)) {
      const place = `${label}, ${str(p.label)}`
      if (typeof p.default_on !== 'boolean') out.push(`${place}: say whether it is on to start.`)
      else if (p.default_on) on += 1
      const bad = ['fixed_low_eur', 'fixed_high_eur', 'per_m2_low_eur', 'per_m2_high_eur']
        .map((k) => euroProblem(p[k], place))
        .find(Boolean)
      if (bad) out.push(bad)
      else if (
        euroOf(p.fixed_low_eur) > euroOf(p.fixed_high_eur) ||
        euroOf(p.per_m2_low_eur) > euroOf(p.per_m2_high_eur)
      )
        out.push(`${place}: the low figure is above the high one.`)
    }
    if (on === 0) out.push(`${label}: at least one part must be on to start.`)
  }
  const home = isObj(doc.whole_home) ? doc.whole_home : {}
  const homeLabel = str(home.label)
  const pct = percentProblem(home.q3_percent, homeLabel)
  if (pct) out.push(pct)
  for (const l of list(home.levels)) {
    const place = `${homeLabel}, ${str(l.label)}`
    if (num(l.per_m2_low_eur) === null || num(l.per_m2_high_eur) === null) {
      out.push(`${place}: enter both figures.`)
      continue
    }
    const bad = euroProblem(l.per_m2_low_eur, place) ?? euroProblem(l.per_m2_high_eur, place)
    if (bad) out.push(bad)
    else if (euroOf(l.per_m2_low_eur) > euroOf(l.per_m2_high_eur))
      out.push(`${place}: the low figure is above the high one.`)
  }
  return out
}

/** "2027-01" within January 2026 to this month (Irish time), else the server's message. */
export function monthProblem(ym: string, now: Date): string | null {
  const ok = /^\d{4}-(0[1-9]|1[0-2])$/.test(ym)
  const thisMonth = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Dublin',
    year: 'numeric',
    month: '2-digit',
  }).format(now)
  return ok && ym >= '2026-01' && ym <= thisMonth
    ? null
    : 'Checked month: choose a month from January 2026 to this month.'
}

// ---------------------------------------------------------------------------------------------
// Editing: figures typed as text, applied to a copy of the document
// ---------------------------------------------------------------------------------------------

/** Where a typed figure goes in the document. */
export type FigurePath =
  | { at: 'type_percent'; type: number }
  | { at: 'size_m2'; type: number; size: number }
  | {
      at: 'part'
      type: number
      part: number
      field: 'fixed_low_eur' | 'fixed_high_eur' | 'per_m2_low_eur' | 'per_m2_high_eur'
    }
  | { at: 'home_percent' }
  | { at: 'level'; level: number; field: 'per_m2_low_eur' | 'per_m2_high_eur' }

export const pathKey = (p: FigurePath) => Object.values(p).join('.')

/** A figure as people type it ("1,200", "€950", "-5", "4.5"); '' is null; not a number is NaN. */
export function parseFigure(text: string): number | null {
  const t = text.replace(/[€\s,%]/g, '').replace(/^\+/, '')
  if (t === '') return null
  return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : Number.NaN
}

/** A copy of the document with one figure (or a part's "on to start") set. */
export function withValue(
  doc: RatesDoc,
  path: FigurePath,
  value: number | boolean | null,
): RatesDoc {
  const next = structuredClone(doc) as Obj
  const types = list(next.room_types)
  const home = isObj(next.whole_home) ? next.whole_home : {}
  switch (path.at) {
    case 'type_percent':
      if (types[path.type]) types[path.type]!.q3_percent = value
      break
    case 'size_m2': {
      const s = list(types[path.type]?.sizes)[path.size]
      if (s) s.m2 = value
      break
    }
    case 'part': {
      const p = list(types[path.type]?.parts)[path.part]
      if (p) p[path.field] = value
      break
    }
    case 'home_percent':
      home.q3_percent = value
      break
    case 'level': {
      const l = list(home.levels)[path.level]
      if (l) l[path.field] = value
      break
    }
  }
  return next
}

export function setOnToStart(doc: RatesDoc, type: number, part: number, on: boolean): RatesDoc {
  const next = structuredClone(doc) as Obj
  const p = list(list(next.room_types)[type]?.parts)[part]
  if (p) p.default_on = on
  return next
}

// ---------------------------------------------------------------------------------------------
// The worked example
// ---------------------------------------------------------------------------------------------

export type Example = {
  /** "Typical bathroom, about 5 m², with the 7 parts on to start". */
  what: string
  industry: Range
  q3: Range
  shown: Range
}

const lowerFirst = (s: string) => (s ? s[0]!.toLowerCase() + s.slice(1) : s)

/** The document as the calculator would read it, or null while a figure is not valid. */
export function readable(doc: RatesDoc): Rates | null {
  const r = ratesSchema.safeParse(doc)
  return r.success ? r.data : null
}

/** One room type at its typical size (else its middle size) with the parts on to start. */
export function roomExample(rates: Rates, typeKey: string): Example | null {
  const type = rates.room_types.find((t) => t.key === typeKey)
  if (!type) return null
  const size =
    type.sizes.find((s) => s.key === 'typical') ?? type.sizes[Math.floor(type.sizes.length / 2)]
  const on = type.parts.filter((p) => p.default_on).map((p) => p.key)
  if (!size || on.length === 0) return null
  const r = calculate(
    {
      action: 'calculate',
      job: 'one_room',
      rooms: [{ type: type.key, size: { preset: size.key }, parts: on }],
    },
    rates,
  )
  if ('status' in r) return null
  // A job priced as one part (an extension, a conversion) needs no parts count.
  const parts =
    type.parts.length === 1
      ? ''
      : on.length === type.parts.length
        ? `, all ${on.length} parts`
        : `, ${on.length} of ${type.parts.length} parts`
  return {
    what: `${size.label} ${lowerFirst(type.label)}, about ${size.m2} m²${parts}`,
    industry: r.industry,
    q3: r.q3,
    shown: r.shown,
  }
}

/** Whole home at one level, 100 m² (or the nearest allowed floor area). */
export function homeExample(rates: Rates, levelKey: string): Example | null {
  const home = rates.whole_home
  const level = home.levels.find((l) => l.key === levelKey)
  if (!level) return null
  const m2 = Math.min(Math.max(100, home.min_m2), home.max_m2)
  const r = calculate(
    { action: 'calculate', job: 'whole_home', home: { level: level.key, m2 } },
    rates,
  )
  if ('status' in r) return null
  return { what: `${level.label}, ${m2} m²`, industry: r.industry, q3: r.q3, shown: r.shown }
}

/** "5% under", "at the industry figure", "2.5% over". */
export function percentWords(p: number): string {
  if (p === 0) return 'at the industry figure'
  return `${Math.abs(p)}% ${p < 0 ? 'under' : 'over'}`
}
