import { describe, expect, it } from 'vitest'
import {
  campaignTitle,
  costs,
  phoneFunnelSchema,
  phoneStepsOf,
  funnelRowSchema,
  ofText,
  stepsOf,
  totalOf,
  wholeRun,
} from './calculator-funnel'

const row = (over: Record<string, unknown> = {}) =>
  funnelRowSchema.parse({
    campaign: 'spring',
    name: 'Spring kitchens',
    saw_price: 140,
    answered: 120,
    qualified: 62,
    not_area: 20,
    not_rent: 10,
    not_timing: 18,
    not_budget: 10,
    left_details: 7,
    booked: 44,
    booked_call: 40,
    booked_visit: 6,
    booked_qualified: 41,
    booked_anyway: 3,
    booked_unanswered: 0,
    call_held: 30,
    estimate_sent: 12,
    quote_sent: 5,
    won: 2,
    booked_other: 4,
    booked_after: 1,
    ...over,
  })

describe('the calculator funnel', () => {
  it('reads each step as a share of the step before', () => {
    const steps = stepsOf(row())
    expect(steps.map((s) => s.label)).toEqual([
      'Saw a price',
      'Answered the questions',
      'Qualified',
      'Booked',
      'Call held',
      'Estimate sent',
      'Quote sent',
      'Won',
    ])
    expect(steps[1]?.of).toBe('120 of 140, 86%')
    expect(steps[2]?.of).toBe('62 of 120, 52%')
    // Booked: those who qualified and booked, of those who qualified.
    expect(steps[3]?.of).toBe('41 of 62 who qualified, 66%')
    expect(steps[3]?.extra).toContainEqual({ label: 'Booked anyway', count: 3 })
    expect(steps[2]?.extra).toContainEqual({ label: 'Did not qualify', count: 58 })
    expect(steps[2]?.extra).toContainEqual({ label: 'Left their details', count: 7 })
    // Under 20 at the step before: the count, no percentage.
    expect(steps[6]?.of).toBe('5 of 12, too few to say')
    expect(steps[7]?.of).toBe('2 of 5, too few to say')
    expect(wholeRun(row())).toEqual({
      booked: '44 of 140 who saw a price, 31%',
      won: '2 of 140 who saw a price, 1%',
    })
  })

  it('says nothing where there is nothing to compare, or more came through than before', () => {
    expect(ofText(0, 0)).toBeNull()
    expect(ofText(3, 2)).toBeNull()
    expect(stepsOf(row({ saw_price: 0, answered: 0 }))[1]?.of).toBeNull()
  })

  it('totals the campaigns and names them', () => {
    const t = totalOf([
      row(),
      row({ campaign: '(unknown)', name: null, saw_price: 10, booked_other: 2 }),
    ])
    expect(t.saw_price).toBe(150)
    expect(t.booked_other).toBe(6)
    expect(campaignTitle(row())).toBe('Spring kitchens (spring)')
    expect(campaignTitle({ campaign: '(unknown)', name: null })).toBe('No campaign')
    expect(campaignTitle({ campaign: 'ig-old', name: null })).toBe('ig-old')
  })

  it('costs only where spend exists', () => {
    expect(costs(null, row())).toBeNull()
    expect(costs(0, row())).toBeNull()
    expect(costs(62000, row())).toEqual({ perQualified: 1000, perBooking: 1409 })
    expect(costs(5000, row({ qualified: 0, booked: 0 }))).toEqual({
      perQualified: null,
      perBooking: null,
    })
  })

  it('tolerates a field it does not know or one missing', () => {
    const r = funnelRowSchema.parse({ campaign: 'x', saw_price: '3', future: 1 })
    expect(r.saw_price).toBe(3)
    expect(r.left_details).toBe(0)
  })
})

describe('the phone line', () => {
  const phone = (over: Record<string, unknown> = {}) =>
    phoneFunnelSchema.parse({
      taps: 31,
      taps_by_page: [
        { path: '/', count: 20 },
        { path: '/our-work/fairview/', count: 11 },
        { bad: 1 },
      ],
      taps_by_campaign: [{ campaign: '(unknown)', count: 31 }],
      enquiries: 25,
      call_held: 25,
      visit_links_shared: 21,
      visits_booked: 12,
      estimate_sent: 6,
      quote_sent: 2,
      won: 1,
      ...over,
    })

  it('follows phone enquiries through, each as a share of the step before', () => {
    const steps = phoneStepsOf(phone())
    expect(steps.map((s) => s.label)).toEqual([
      'Phone enquiries added',
      'Call held',
      'Visit link shared',
      'Site visit booked',
      'Estimate sent',
      'Quote sent',
      'Won',
    ])
    expect(steps[1]?.of).toBe('25 of 25, 100%')
    expect(steps[2]?.of).toBe('21 of 25, 84%')
    expect(steps[3]?.of).toBe('12 of 21, 57%')
    expect(steps[4]?.of).toBe('6 of 12, too few to say')
    expect(phone().taps_by_page).toHaveLength(2)
  })

  it('leaves out "Visit link shared" until it is recorded', () => {
    const steps = phoneStepsOf(phone({ visit_links_shared: null }))
    expect(steps.map((s) => s.key)).not.toContain('visit_links_shared')
    expect(steps.find((s) => s.key === 'visits_booked')?.of).toBe('12 of 25, 48%')
  })
})
