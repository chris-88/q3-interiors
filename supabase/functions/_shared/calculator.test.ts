import { describe, expect, it } from 'vitest'
import migrationSql from '../../migrations/20261209100000_price_calculator.sql?raw'
import moreJobsSql from '../../migrations/20261211100000_calculator_more_jobs.sql?raw'
import seed from './calculator-rates-v1.json'
import moreJobs from './calculator-room-types-2026-12-09.json'
import {
  calculate,
  calculateSchema,
  configOf,
  handleCalculator,
  monthLabel,
  originAllowed,
  ratesSchema,
  roomIndustry,
  roundOutward,
  sourceOf,
  wholeHomeIndustry,
  type CalculatorDb,
  type Rates,
  type StoredCalculation,
} from './calculator'

const rates: Rates = ratesSchema.parse(seed)
const type = (k: string) => rates.room_types.find((t) => t.key === k)!
const all = (k: string) => type(k).parts.map((p) => p.key)
const req = (body: Record<string, unknown>) =>
  calculateSchema.parse({ action: 'calculate', ...body })

describe('the rate card worked checks (industry, before rounding)', () => {
  it('a 5 m² bathroom with every part is €9,600 to €13,250', () => {
    expect(roomIndustry(type('bathroom'), 5, all('bathroom')).total).toEqual({
      low: 9600,
      high: 13250,
    })
  })
  it('a 3 m² en suite (bathroom) is €8,200 to €10,950', () => {
    expect(roomIndustry(type('bathroom'), 3, all('bathroom')).total).toEqual({
      low: 8200,
      high: 10950,
    })
  })
  it('kitchens of 7, 12 and 20 m²', () => {
    expect(roomIndustry(type('kitchen'), 7, all('kitchen')).total).toEqual({
      low: 9800,
      high: 16800,
    })
    expect(roomIndustry(type('kitchen'), 12, all('kitchen')).total).toEqual({
      low: 16800,
      high: 28800,
    })
    expect(roomIndustry(type('kitchen'), 20, all('kitchen')).total).toEqual({
      low: 28000,
      high: 48000,
    })
  })
  it('a 100 m² whole home at Full is €160,000 to €250,000', () => {
    const full = rates.whole_home.levels.find((l) => l.key === 'full')!
    expect(wholeHomeIndustry(full, 100)).toEqual({ low: 160000, high: 250000 })
  })
})

describe('rounding outward', () => {
  const r = rates.rounding
  it('to €500 under €20,000 and €1,000 from it, the low down and the high up', () => {
    expect(roundOutward({ low: 9120, high: 12587.5 }, r)).toEqual({ low: 9000, high: 13000 })
    expect(roundOutward({ low: 15960, high: 27360 }, r)).toEqual({ low: 15500, high: 28000 })
    expect(roundOutward({ low: 19999, high: 20000 }, r)).toEqual({ low: 19500, high: 20000 })
    expect(roundOutward({ low: 9000, high: 13000 }, r)).toEqual({ low: 9000, high: 13000 })
  })
})

describe('calculate', () => {
  it('one bathroom: Q3 is 5% under, rounded outward; parts to €50; left out said', () => {
    const on = all('bathroom').filter((k) => k !== 'electrics')
    const c = calculate(
      req({
        job: 'one_room',
        rooms: [{ type: 'bathroom', size: { preset: 'typical' }, parts: on }],
      }),
      rates,
    )
    if ('status' in c) throw new Error(c.error)
    // Industry 8,900 to 12,250; Q3 8,455 to 11,637.50.
    expect(c.industry).toEqual({ low: 8500, high: 12500 })
    expect(c.shown).toEqual({ low: 8000, high: 12000 })
    expect(c.q3).toEqual(c.shown)
    const line = c.lines[0]!
    expect(line.m2).toBe(5)
    expect(line.size).toBe('typical')
    expect(line.left_out).toEqual(['Electrics and lighting'])
    expect(line.parts.find((p) => p.key === 'suite')).toMatchObject({
      low_eur: 3150, // 3,135
      high_eur: 3400, // 3,420
      industry_low_eur: 3300,
      industry_high_eur: 3600,
    })
    expect(c.answers).toEqual({
      job: 'one_room',
      rooms: [{ type: 'bathroom', size: { preset: 'typical' }, m2: 5, parts: on }],
    })
  })

  it('the 5 m² bathroom with everything shows €9,000 to €13,000', () => {
    const c = calculate(
      req({
        job: 'one_room',
        rooms: [{ type: 'bathroom', size: { m2: 5 }, parts: all('bathroom') }],
      }),
      rates,
    )
    if ('status' in c) throw new Error(c.error)
    expect(c.shown).toEqual({ low: 9000, high: 13000 })
    expect(c.industry).toEqual({ low: 9500, high: 13500 })
  })

  it('several rooms: the sum, rounded once', () => {
    const c = calculate(
      req({
        job: 'several_rooms',
        rooms: [
          { type: 'kitchen', size: { preset: 'typical' }, parts: all('kitchen') },
          { type: 'other_room', size: { m2: 14.5 }, parts: ['paint'] },
        ],
      }),
      rates,
    )
    if ('status' in c) throw new Error(c.error)
    // Industry 16,800 + 362.50 = 17,162.50 to 28,800 + 652.50 = 29,452.50; Q3 x 0.95.
    expect(c.shown).toEqual({ low: 16000, high: 28000 })
    expect(c.lines[1]?.left_out).toEqual([
      'Plaster skim',
      'Floor',
      'Fitted wardrobes and other fitted furniture',
    ])
    expect(c.lines[0]?.left_out).toEqual(['Appliances'])
  })

  it('whole home by level and floor area', () => {
    const c = calculate(req({ job: 'whole_home', home: { level: 'full', m2: 100 } }), rates)
    if ('status' in c) throw new Error(c.error)
    expect(c.industry).toEqual({ low: 160000, high: 250000 })
    expect(c.shown).toEqual({ low: 152000, high: 238000 })
    expect(c.lines[0]).toMatchObject({ type: 'whole_home', level: 'full', m2: 100, parts: [] })
  })

  it('refuses what does not fit, saying where', () => {
    const one = (room: unknown) => calculate(req({ job: 'one_room', rooms: [room] }), rates)
    expect(one({ type: 'garage', size: { m2: 5 }, parts: ['floor'] })).toMatchObject({
      error: 'unknown_option',
      field: 'rooms.0.type',
    })
    expect(one({ type: 'bathroom', size: { preset: 'huge' }, parts: ['floor'] })).toMatchObject({
      error: 'unknown_option',
      field: 'rooms.0.size',
    })
    expect(one({ type: 'bathroom', size: { m2: 31 }, parts: ['floor'] })).toMatchObject({
      error: 'invalid',
      field: 'rooms.0.size',
    })
    expect(one({ type: 'bathroom', size: { m2: 4.25 }, parts: ['floor'] })).toMatchObject({
      error: 'invalid',
    })
    expect(one({ type: 'bathroom', size: { m2: 5 }, parts: [] })).toMatchObject({
      field: 'rooms.0.parts',
    })
    expect(one({ type: 'bathroom', size: { m2: 5 }, parts: ['sauna'] })).toMatchObject({
      error: 'unknown_option',
      field: 'rooms.0.parts',
    })
    expect(calculate(req({ job: 'one_room', rooms: [] }), rates)).toMatchObject({ field: 'rooms' })
    expect(
      calculate(req({ job: 'whole_home', home: { level: 'gold', m2: 100 } }), rates),
    ).toMatchObject({ error: 'unknown_option', field: 'home.level' })
    expect(
      calculate(req({ job: 'whole_home', home: { level: 'full', m2: 10 } }), rates),
    ).toMatchObject({
      field: 'home.m2',
    })
  })
})

describe('config', () => {
  it('has what the page draws and no rates, percentages or switch', () => {
    const c = configOf({ version: 1, checkedMonth: '2026-12', showIndustry: true, rates })
    expect(c.checked_label).toBe('December 2026')
    expect(c.room_types.map((t) => t.key)).toEqual(['bathroom', 'kitchen', 'other_room'])
    expect(c.room_types[2]?.project_type_label).toBe('Something else')
    const text = JSON.stringify(c)
    for (const word of ['eur', 'percent', 'industry', 'call_note', 'rounding'])
      expect(text).not.toContain(word)
  })
})

describe('small rules', () => {
  it('origins, sources, months', () => {
    expect(originAllowed('https://q3interiors.ie')).toBe(true)
    expect(originAllowed('http://127.0.0.1:4321')).toBe(true)
    expect(originAllowed('http://localhost:4400')).toBe(true)
    expect(originAllowed(null)).toBe(true)
    expect(originAllowed('https://evil.example')).toBe(false)
    expect(originAllowed('https://q3interiors.ie.evil.example')).toBe(false)
    expect(originAllowed('http://127.0.0.1.evil.example')).toBe(false)
    expect(sourceOf('blog:bathroom-costs-2027')).toBe('blog:bathroom-costs-2027')
    expect(sourceOf('blog:Bad Slug')).toBe('calculator')
    expect(sourceOf(42)).toBe('calculator')
    expect(monthLabel('2027-01')).toBe('January 2027')
  })
})

function fakeDb(over: Partial<CalculatorDb> = {}) {
  const saved: StoredCalculation[] = []
  const db: CalculatorDb = {
    currentRates: async () => ({
      version: 3,
      checkedMonth: '2026-12',
      showIndustry: false,
      rates: seed,
    }),
    save: async (c) => {
      saved.push(c)
    },
    saveQualify: async () => true,
    saveFollowUp: async () => 'ok' as const,
    limit: async () => true,
    ...over,
  }
  return { db, saved }
}

describe('handleCalculator', () => {
  const body = {
    action: 'calculate',
    job: 'one_room',
    rooms: [{ type: 'kitchen', size: { preset: 'typical' }, parts: all('kitchen') }],
    from: 'blog:kitchen-prices',
    utm: { source: ' q3website ', medium: 'referral', content: '', extra: 'x' },
    name: 'Never stored',
  }

  it('stores the calculation and answers with Q3 figure only while the switch is off', async () => {
    const { db, saved } = fakeDb()
    const r = await handleCalculator(body, { db, newId: () => 'id-1' })
    expect(r.status).toBe(200)
    const out = r.body as Record<string, unknown>
    expect(out).toMatchObject({
      id: 'id-1',
      version: 3,
      shown: { low_eur: 15500, high_eur: 28000 },
    })
    expect(out.industry).toBeUndefined()
    expect(JSON.stringify(out)).not.toContain('industry')
    expect(saved[0]).toMatchObject({
      id: 'id-1',
      rateVersion: 3,
      source: 'blog:kitchen-prices',
      industry: { low: 16500, high: 29000 },
      utm: { source: 'q3website', medium: 'referral', content: null, campaign: null, term: null },
    })
    expect(JSON.stringify(saved[0])).not.toContain('Never stored')
  })

  it('adds the industry range when the switch is on', async () => {
    const { db } = fakeDb({
      currentRates: async () => ({
        version: 3,
        checkedMonth: '2026-12',
        showIndustry: true,
        rates: seed,
      }),
    })
    const r = await handleCalculator(body, { db, newId: () => 'id-2' })
    expect((r.body as { industry: unknown }).industry).toEqual({ low_eur: 16500, high_eur: 29000 })
  })

  it('refuses bad requests, limits, and a missing table, storing nothing', async () => {
    const { db, saved } = fakeDb()
    expect((await handleCalculator({ action: 'nope' }, { db, newId: () => 'x' })).status).toBe(400)
    expect((await handleCalculator(null, { db, newId: () => 'x' })).status).toBe(400)
    const bad = await handleCalculator({ ...body, job: 'castle' }, { db, newId: () => 'x' })
    expect(bad).toEqual({ status: 422, body: { error: 'invalid', field: 'job' } })
    const limited = fakeDb({ limit: async () => false })
    expect((await handleCalculator(body, { db: limited.db, newId: () => 'x' })).status).toBe(429)
    const empty = fakeDb({ currentRates: async () => null })
    expect((await handleCalculator(body, { db: empty.db, newId: () => 'x' })).status).toBe(500)
    expect(saved).toHaveLength(0)
  })

  it('config counts against the read bucket', async () => {
    const buckets: string[] = []
    const { db } = fakeDb({ limit: async (b) => (buckets.push(b), true) })
    const r = await handleCalculator({ action: 'config' }, { db, newId: () => 'x' })
    expect(r.status).toBe(200)
    expect(buckets).toEqual(['read'])
  })
})

describe('the seeded table', () => {
  it('matches the migration that seeds version 1', () => {
    const sql: string = migrationSql
    const json = sql.match(/\$rates\$([\s\S]*?)\$rates\$/)?.[1]
    expect(json).toBeDefined()
    expect(JSON.parse(json!)).toEqual(seed)
  })
})

describe('extension, attic and garage conversion (rates card v0.2.0)', () => {
  // Version 1 with the three room types added, as the migration does to the current version.
  const v2: Rates = ratesSchema.parse({ ...seed, room_types: [...seed.room_types, ...moreJobs] })
  const t2 = (k: string) => v2.room_types.find((t) => t.key === k)!

  it('the migration adds exactly these room types', () => {
    const sql: string = moreJobsSql
    const json = sql.match(/\$types\$([\s\S]*?)\$types\$/)?.[1]
    expect(JSON.parse(json!)).toEqual(moreJobs)
  })

  it('worked checks, one per job (industry, before rounding)', () => {
    expect(roomIndustry(t2('extension'), 25, ['build']).total).toEqual({ low: 67500, high: 85000 })
    expect(roomIndustry(t2('attic'), 25, ['convert']).total).toEqual({ low: 35000, high: 47500 })
    expect(roomIndustry(t2('garage'), 18, ['convert']).total).toEqual({ low: 19800, high: 30600 })
  })

  it('one part, nothing fixed: shown 5% under, rounded outward; the left-out words', () => {
    const c = calculate(
      req({
        job: 'one_room',
        rooms: [{ type: 'extension', size: { preset: 'typical' }, parts: ['build'] }],
      }),
      v2,
    )
    if ('status' in c) throw new Error(c.error)
    // Q3 64,125 to 80,750.
    expect(c.shown).toEqual({ low: 64000, high: 81000 })
    expect(c.industry).toEqual({ low: 67000, high: 85000 })
    expect(c.lines[0]?.left_out).toEqual([
      'Professional fees, planning and design',
      'A kitchen or bathroom fitted inside (priced as its own room)',
    ])
    expect(c.lines[0]?.parts).toHaveLength(1)
  })

  it('may be mixed into several rooms with the other room types', () => {
    const c = calculate(
      req({
        job: 'several_rooms',
        rooms: [
          { type: 'extension', size: { m2: 30 }, parts: ['build'] },
          { type: 'kitchen', size: { preset: 'typical' }, parts: all('kitchen') },
          { type: 'garage', size: { preset: 'small' }, parts: ['convert'] },
        ],
      }),
      v2,
    )
    if ('status' in c) throw new Error(c.error)
    // Industry 81,000 + 16,800 + 16,500 = 114,300 to 102,000 + 28,800 + 25,500 = 156,300.
    expect(c.industry).toEqual({ low: 114000, high: 157000 })
    expect(c.shown).toEqual({ low: 108000, high: 149000 })
  })

  it('refuses a size outside the bounds and a part from another type', () => {
    const one = (room: unknown) => calculate(req({ job: 'one_room', rooms: [room] }), v2)
    expect(one({ type: 'extension', size: { m2: 81 }, parts: ['build'] })).toMatchObject({
      error: 'invalid',
      field: 'rooms.0.size',
    })
    expect(one({ type: 'garage', size: { m2: 20 }, parts: ['build'] })).toMatchObject({
      error: 'unknown_option',
    })
  })

  it('config lists them with their booking labels and no rates', () => {
    const c = configOf({ version: 2, checkedMonth: '2026-12', showIndustry: false, rates: v2 })
    expect(c.room_types.map((t) => [t.key, t.project_type_label])).toEqual([
      ['bathroom', 'Bathroom'],
      ['kitchen', 'Kitchen'],
      ['other_room', 'Something else'],
      ['extension', 'Extension'],
      ['attic', 'Attic conversion'],
      ['garage', 'Something else'],
    ])
    expect(JSON.stringify(c)).not.toContain('_eur')
  })
})
