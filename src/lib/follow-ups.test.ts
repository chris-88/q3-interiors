import { describe, expect, it } from 'vitest'
import { followUpSchema, getInTouchText, jobText, sortFollowUps, telHref } from './follow-ups'

const base = followUpSchema.parse({
  calculation_id: 'c1',
  name: 'Aoife Example',
  phone: '087 123 4567',
  get_in_touch: '6m',
  created_at: '2026-12-11T10:00:00Z',
  calculations: {
    lines: [{ label: 'Kitchen' }, { label: 'Bathroom' }, { type: 'x' }],
    shown_low_eur: 20000,
    shown_high_eur: 32000,
    qualify_outcome: 'no',
    qualify_reason: 'timing',
  },
})

describe('follow-ups', () => {
  it('gets in touch around the month asked for, from when it was sent', () => {
    expect(getInTouchText('2026-12-11T10:00:00Z', '3m')).toBe('Get in touch around March 2027')
    expect(getInTouchText('2026-12-11T10:00:00Z', '6m')).toBe('Get in touch around June 2027')
    expect(getInTouchText('2026-12-31T23:30:00Z', '12m')).toBe('Get in touch around December 2027')
    expect(getInTouchText('2026-12-11T10:00:00Z', '2y')).toBe('Get in touch: 2y')
  })

  it('names the job from the stored room labels', () => {
    expect(jobText(base)).toBe('Kitchen and Bathroom')
    expect(jobText({ ...base, calculations: null })).toBeNull()
  })

  it('open first, soonest first; contacted after, newest first', () => {
    const a = { ...base, calculation_id: 'a', get_in_touch: '12m' }
    const b = { ...base, calculation_id: 'b', get_in_touch: '3m' }
    const c = { ...base, calculation_id: 'c', contacted_at: '2026-12-12T09:00:00Z' }
    const d = { ...base, calculation_id: 'd', contacted_at: '2026-12-13T09:00:00Z' }
    const s = sortFollowUps([a, c, b, d])
    expect(s.open.map((f) => f.calculation_id)).toEqual(['b', 'a'])
    expect(s.contacted.map((f) => f.calculation_id)).toEqual(['d', 'c'])
  })

  it('tolerates a calculation it cannot read, and makes a tel: link', () => {
    const odd = followUpSchema.parse({ ...base, calculations: 'nonsense' })
    expect(odd.calculations).toBeNull()
    expect(telHref('087 123 4567')).toBe('tel:0871234567')
    expect(telHref('+353 (87) 123-4567')).toBe('tel:+353871234567')
  })
})
