import { describe, expect, it } from 'vitest'
import {
  exactProduct,
  formatCents,
  lineTotal,
  parseEuroToCents,
  parseQuantity,
  planByStage,
  priceText,
  quantityText,
  nextStageLine,
  productPriceLine,
  planFootLine,
  stageHoldsLine,
  stageSummaries,
  toGetGroups,
  whoText,
  firstNameOf,
  orderSteps,
  stepsLong,
  stepsShort,
  suggestedSteps,
  type PlanStep,
  toGetLine,
  totalsOf,
  type PlanLine,
  type Product,
} from './job-plan'

const line = (over: Partial<PlanLine>): PlanLine => ({
  id: 'l',
  stage_id: 's1',
  product_id: 'p',
  name: 'Wall tile',
  quantity: 1,
  unit: 'm2',
  price_cents: 2450,
  got_at: null,
  position: 1,
  ...over,
})
const product = (name: string, over: Partial<Product> = {}): Product => ({
  id: name,
  name,
  unit: 'each',
  price_cents: 100,
  supplier: null,
  archived_at: null,
  ...over,
})

describe('job plan totals', () => {
  it('a line is quantity × price each, to the cent', () => {
    expect(lineTotal({ quantity: 12.5, price_cents: 2450 })).toBe(30625)
    expect(lineTotal({ quantity: 0.333, price_cents: 1000 })).toBe(333)
    expect(lineTotal({ quantity: 3, price_cents: 0 })).toBe(0)
  })

  it('totals count items, the ones got, and the money', () => {
    expect(
      totalsOf([line({ quantity: 2 }), line({ quantity: 1, got_at: '2026-11-28T10:00:00Z' })]),
    ).toEqual({ items: 2, got: 1, cents: 7350 })
    expect(totalsOf([])).toEqual({ items: 0, got: 0, cents: 0 })
  })

  it('groups lines under their stages, in order, with each stage’s totals', () => {
    const stages = [
      { id: 's2', name: 'Tiling', position: 2, done_at: null, tradesperson_id: null },
      { id: 's1', name: 'Strip out', position: 1, done_at: null, tradesperson_id: null },
    ]
    const plan = planByStage(stages, [
      line({ id: 'b', stage_id: 's2', position: 2 }),
      line({ id: 'a', stage_id: 's2', position: 1, quantity: 2 }),
    ])
    expect(plan.map((p) => p.stage.name)).toEqual(['Strip out', 'Tiling'])
    expect(plan[1]?.lines.map((l) => l.id)).toEqual(['a', 'b'])
    expect(plan[1]?.totals.cents).toBe(7350)
    expect(plan[0]?.totals.items).toBe(0)
  })

  it('euro, whole or with cents', () => {
    expect(formatCents(342000)).toBe('€3,420')
    expect(formatCents(2450)).toBe('€24.50')
    expect(formatCents(0)).toBe('€0')
  })
})

describe('typed money and quantities', () => {
  it('reads euro as people type it', () => {
    expect(parseEuroToCents('24.50')).toBe(2450)
    expect(parseEuroToCents('€1,200')).toBe(120000)
    expect(parseEuroToCents('3.5')).toBe(350)
    expect(parseEuroToCents('0')).toBe(0)
    expect(parseEuroToCents('')).toBeNull()
    expect(parseEuroToCents('12.345')).toBeNull()
    expect(parseEuroToCents('-3')).toBeNull()
    expect(parseEuroToCents('ten')).toBeNull()
  })

  it('reads quantities', () => {
    expect(parseQuantity('12.5')).toBe(12.5)
    expect(parseQuantity('1')).toBe(1)
    expect(parseQuantity('0')).toBeNull()
    expect(parseQuantity('100001')).toBeNull()
    expect(parseQuantity('1.2345')).toBeNull()
  })

  it('starting values for the inputs', () => {
    expect(quantityText(12.5)).toBe('12.5')
    expect(quantityText(2)).toBe('2')
    expect(priceText(2450)).toBe('24.50')
    expect(priceText(120000)).toBe('1200')
  })
})

describe('a product’s price line', () => {
  it('his own, a catalogue one, and one whose price he changed', () => {
    expect(productPriceLine(product('Grout', { price_cents: 1200, unit: 'bag' }))).toBe('€12 / bag')
    const cat = product('White Cement', {
      source: 'goodwins',
      supplier: 'Goodwins',
      price_cents: 1280,
      supplier_price_cents: 1280,
    })
    expect(productPriceLine(cat)).toBe('€12.80 inc VAT · Goodwins')
    expect(
      productPriceLine({ ...cat, price_cents: 1100, price_edited_at: '2026-11-28T10:00:00Z' }),
    ).toBe('€11 / each, your price · Goodwins €12.80 inc VAT')
    expect(productPriceLine({ ...cat, source: 'newsupplier', supplier: 'New Supplier' })).toBe(
      '€12.80 inc VAT · New Supplier',
    )
  })

  it('an exact name in any case is the product itself', () => {
    const list = [product('Grout'), product('Grout white')]
    expect(exactProduct(list, ' grout ')?.name).toBe('Grout')
    expect(exactProduct(list, 'grou')).toBeNull()
  })
})

describe('what is left to get, and what is next', () => {
  it('to get', () => {
    expect(toGetLine([])).toBe('Nothing to get yet')
    expect(
      toGetLine([
        line({ quantity: 2, price_cents: 4950 }),
        line({ quantity: 1, price_cents: 8000 }),
        line({ got_at: '2026-11-28T10:00:00Z' }),
      ]),
    ).toBe('To get: 2 items · €179')
    expect(toGetLine([line({ got_at: '2026-11-28T10:00:00Z' })])).toBe('Everything got')
  })

  it('next: the first stage not done, and who does it', () => {
    const stages = [
      {
        id: 'a',
        name: 'Strip out',
        position: 1,
        done_at: '2026-11-28T10:00:00Z',
        tradesperson_id: null,
      },
      { id: 'b', name: 'First fix plumbing', position: 2, done_at: null, tradesperson_id: 'p' },
    ]
    const people = [
      { id: 'p', name: 'Pat Example', trade: 'Plumber', phone: null, archived_at: null },
    ]
    expect(nextStageLine(stages, people)).toBe('Next: First fix plumbing · Pat Example (Plumber)')
    expect(nextStageLine(stages, [])).toBe('Next: First fix plumbing')
    expect(nextStageLine([stages[0]!], [])).toBe('Every stage done')
  })
})

describe('the plan summary', () => {
  const stages = [
    { id: 'c', name: 'Tiling', position: 3, done_at: null, tradesperson_id: null },
    {
      id: 'a',
      name: 'Strip out',
      position: 1,
      done_at: '2026-11-27T10:00:00Z',
      tradesperson_id: 'm',
    },
    { id: 'b', name: 'First fix', position: 2, done_at: null, tradesperson_id: 'p' },
    { id: 'd', name: 'Painting', position: 4, done_at: null, tradesperson_id: null },
  ]
  const people = [
    { id: 'p', name: 'Pat Example', trade: 'Plumber', phone: null, archived_at: null },
    { id: 'm', name: 'Mick Example', trade: null, phone: null, archived_at: null },
  ]
  const lines = [
    line({ id: 'l1', stage_id: 'b', quantity: 2, price_cents: 1000 }),
    line({ id: 'l2', stage_id: 'b', price_cents: 500, got_at: '2026-11-28T10:00:00Z' }),
    line({ id: 'l3', stage_id: 'c', price_cents: 300, position: 2 }),
    line({ id: 'l4', stage_id: 'c', price_cents: 200, position: 1 }),
  ]
  const s = stageSummaries(stages, lines, people)

  it('orders stages by job, marks done, the first open one now, the rest later', () => {
    expect(s.map((x) => [x.stage.name, x.place, x.status])).toEqual([
      ['Strip out', 1, 'done'],
      ['First fix', 2, 'now'],
      ['Tiling', 3, 'later'],
      ['Painting', 4, 'later'],
    ])
    expect(s[1]?.who?.name).toBe('Pat Example')
    expect(s[2]?.who).toBeNull()
  })

  it('says what a stage holds', () => {
    expect(stageHoldsLine(s[1]!)).toBe('1 to get · €25')
    expect(stageHoldsLine(s[3]!)).toBe('No materials yet')
    expect(
      stageHoldsLine({ totals: { items: 1, got: 1, cents: 500 }, left: { items: 0, cents: 0 } }),
    ).toBe('All got · €5')
  })

  it('who, and the first name', () => {
    expect(whoText(people[0]!)).toBe('Pat Example, Plumber')
    expect(whoText(people[1]!)).toBe('Mick Example')
    expect(firstNameOf(' Pat Example ')).toBe('Pat')
  })

  it('the foot line counts money, items got and stages done', () => {
    expect(planFootLine(stages, lines)).toBe('€30 in all · 1 of 4 got · 1 of 4 stages done')
  })

  it('To get: only lines not got, grouped in job order, stages with nothing left out', () => {
    const groups = toGetGroups(s)
    expect(groups.map((g) => [g.stage.name, g.lines.map((l) => l.id)])).toEqual([
      ['First fix', ['l1']],
      ['Tiling', ['l4', 'l3']],
    ])
    // A line just ticked leaves at once, before the plan is read again.
    expect(toGetGroups(s, new Set(['l1'])).map((g) => g.stage.name)).toEqual(['Tiling'])
  })
})

describe('steps', () => {
  const step = (over: Partial<PlanStep>): PlanStep => ({
    id: 'x',
    stage_id: 'b',
    text: 'A step',
    position: 1,
    done_at: null,
    done_by_name: null,
    ...over,
  })
  const steps = [
    step({ id: 'k3', text: 'Pressure test', position: 3 }),
    step({ id: 'k1', text: 'Water off', position: 1, done_at: '2026-11-28T10:00:00Z' }),
    step({ id: 'k2', text: 'Run feeds', position: 2 }),
    step({ id: 'other', stage_id: 'c', text: 'Elsewhere' }),
  ]

  it('open steps first in order, ticked ones below', () => {
    expect(orderSteps(steps.slice(0, 3)).map((s) => s.id)).toEqual(['k2', 'k3', 'k1'])
  })

  it('each stage counts its own steps, for the rows and Next up', () => {
    const [s] = stageSummaries(
      [{ id: 'b', name: 'First fix', position: 1, done_at: null, tradesperson_id: null }],
      [],
      [],
      steps,
    )
    expect(s?.steps.map((x) => x.id)).toEqual(['k2', 'k3', 'k1'])
    expect(stepsShort(s!)).toBe('1/3 steps')
    expect(stepsLong(s!)).toBe('1 of 3 steps')
    expect(stepsShort({ steps: [], stepsDone: 0 })).toBe('no steps yet')
    expect(stepsLong({ steps: [], stepsDone: 0 })).toBeNull()
  })

  it('suggests the usual steps by stage name, the job type first, never twice', () => {
    const templates = [
      { project_type: null, name: 'Tiling', steps: ['Any job tiling'] },
      { project_type: 'bathroom', name: 'Tiling', steps: ['Prime', 'Tile the floor', 'Grout'] },
      { project_type: 'bathroom', name: 'Plastering', steps: [] },
    ]
    expect(suggestedSteps(templates, ' tiling ', 'bathroom')).toEqual([
      'Prime',
      'Tile the floor',
      'Grout',
    ])
    expect(suggestedSteps(templates, 'Tiling', 'kitchen')).toEqual(['Any job tiling'])
    expect(suggestedSteps(templates, 'Tiling', 'bathroom', [{ text: 'tile the floor' }])).toEqual([
      'Prime',
      'Grout',
    ])
    expect(suggestedSteps(templates, 'Plastering', 'bathroom')).toEqual([])
    expect(suggestedSteps(templates, 'My own stage', 'bathroom')).toEqual([])
  })
})
