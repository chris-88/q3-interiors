import { describe, expect, it } from 'vitest'
import {
  callStatus,
  type CallNowDeps,
  handleCallNow,
  originAllowed,
  parseTap,
  tapPath,
  type Tap,
} from './call-now.ts'
import type { WeeklyHours } from './slots.ts'

const WEEKDAYS: WeeklyHours = {
  '1': [['09:00', '17:00']],
  '2': [['09:00', '17:00']],
  '3': [['09:00', '17:00']],
  '4': [['09:00', '17:00']],
  '5': [['09:00', '17:00']],
}
const at = (iso: string) => Date.parse(iso)

describe('callStatus', () => {
  // 11 Dec 2026 is a Friday; Dublin is on UTC in winter.
  it('is open inside the hours and says when it closes', () => {
    expect(callStatus(at('2026-12-11T14:00:00Z'), WEEKDAYS, null)).toEqual({
      open: true,
      closes_at: '2026-12-11T17:00:00.000Z',
      opens_at: null,
      checked_at: '2026-12-11T14:00:00.000Z',
    })
  })

  it('opens at the start and closes at the end (half open)', () => {
    expect(callStatus(at('2026-12-11T09:00:00Z'), WEEKDAYS, null).open).toBe(true)
    const after = callStatus(at('2026-12-11T17:00:00Z'), WEEKDAYS, null)
    expect(after.open).toBe(false)
    expect(after.opens_at).toBe('2026-12-14T09:00:00.000Z')
  })

  it('is closed on a day with no hours and names the next opening', () => {
    const s = callStatus(at('2026-12-12T11:00:00Z'), WEEKDAYS, null)
    expect(s).toMatchObject({ open: false, closes_at: null, opens_at: '2026-12-14T09:00:00.000Z' })
  })

  it('is closed before the day starts, opening that morning', () => {
    expect(callStatus(at('2026-12-11T07:30:00Z'), WEEKDAYS, null).opens_at).toBe(
      '2026-12-11T09:00:00.000Z',
    )
  })

  it('treats a day blocked off in the calendar as closed', () => {
    const allDay = [{ start: at('2026-12-11T00:00:00Z'), end: at('2026-12-12T00:00:00Z') }]
    const s = callStatus(at('2026-12-11T10:00:00Z'), WEEKDAYS, allDay)
    expect(s).toMatchObject({ open: false, opens_at: '2026-12-14T09:00:00.000Z' })
    // Two events that together cover the hours block it too.
    const two = [
      { start: at('2026-12-11T08:00:00Z'), end: at('2026-12-11T13:00:00Z') },
      { start: at('2026-12-11T12:30:00Z'), end: at('2026-12-11T17:30:00Z') },
    ]
    expect(callStatus(at('2026-12-11T10:00:00Z'), WEEKDAYS, two).open).toBe(false)
  })

  it('stays open when the calendar is only partly busy', () => {
    const visit = [{ start: at('2026-12-11T10:00:00Z'), end: at('2026-12-11T12:00:00Z') }]
    expect(callStatus(at('2026-12-11T10:30:00Z'), WEEKDAYS, visit).open).toBe(true)
  })

  it('skips a blocked day when naming the next opening', () => {
    const monday = [{ start: at('2026-12-14T00:00:00Z'), end: at('2026-12-15T00:00:00Z') }]
    expect(callStatus(at('2026-12-12T11:00:00Z'), WEEKDAYS, monday).opens_at).toBe(
      '2026-12-15T09:00:00.000Z',
    )
  })

  it('uses the Dublin clock in summer time', () => {
    // Mon 15 Jun 2026, 08:30 UTC is 09:30 in Dublin; 17:00 there is 16:00 UTC.
    expect(callStatus(at('2026-06-15T08:30:00Z'), WEEKDAYS, null)).toMatchObject({
      open: true,
      closes_at: '2026-06-15T16:00:00.000Z',
    })
    expect(callStatus(at('2026-06-15T07:30:00Z'), WEEKDAYS, null).open).toBe(false)
  })

  it('joins ranges that touch, and closes for a gap between them', () => {
    const split: WeeklyHours = {
      '5': [
        ['09:00', '12:00'],
        ['12:00', '13:00'],
        ['14:00', '17:00'],
      ],
    }
    expect(callStatus(at('2026-12-11T11:00:00Z'), split, null).closes_at).toBe(
      '2026-12-11T13:00:00.000Z',
    )
    expect(callStatus(at('2026-12-11T13:30:00Z'), split, null)).toMatchObject({
      open: false,
      opens_at: '2026-12-11T14:00:00.000Z',
    })
  })

  it('is closed with nothing to name when there are no hours', () => {
    expect(callStatus(at('2026-12-11T14:00:00Z'), null, null)).toMatchObject({
      open: false,
      closes_at: null,
      opens_at: null,
    })
    expect(callStatus(at('2026-12-11T14:00:00Z'), {}, null).opens_at).toBeNull()
  })

  it('ignores ranges it cannot read', () => {
    const odd: WeeklyHours = {
      '5': [
        ['nine', '17:00'],
        ['17:00', '09:00'],
      ],
    }
    expect(callStatus(at('2026-12-11T14:00:00Z'), odd, null).open).toBe(false)
  })
})

describe('taps', () => {
  it('keeps the path only, without query or fragment', () => {
    expect(tapPath('/our-work/kitchen/?utm_source=x#top')).toBe('/our-work/kitchen/')
    expect(tapPath('/')).toBe('/')
  })

  it('refuses a path that is not one', () => {
    for (const bad of ['', 'our-work', 'https://x.ie/', '/a b', '/a\nb', '/' + 'a'.repeat(200), 7])
      expect(tapPath(bad)).toBeNull()
  })

  it('reads the five tags, trimmed and cut, and nothing else', () => {
    const t = parseTap({
      action: 'tap',
      path: '/',
      name: 'Aoife',
      utm: { source: ' instagram ', medium: '', campaign: 'x'.repeat(300), content: 3 },
    }) as Tap
    expect(t).toEqual({
      path: '/',
      utm: {
        source: 'instagram',
        medium: null,
        campaign: 'x'.repeat(200),
        content: null,
        term: null,
      },
    })
    expect(parseTap({ action: 'tap', path: '/', utm: 'nope' })).toMatchObject({
      utm: { source: null },
    })
  })
})

describe('origins', () => {
  it('allows the website, the booking site, loopback and no origin', () => {
    for (const o of [
      'https://q3interiors.ie',
      'https://book.q3interiors.ie',
      'http://localhost:4321',
      'http://127.0.0.1',
      null,
    ])
      expect(originAllowed(o)).toBe(true)
    for (const o of ['https://evil.ie', 'http://q3interiors.ie', 'https://q3interiors.ie.evil.ie'])
      expect(originAllowed(o)).toBe(false)
  })
})

describe('handleCallNow', () => {
  const make = (over: Partial<CallNowDeps> = {}) => {
    const saved: Tap[] = []
    const deps: CallNowDeps = {
      now: () => at('2026-12-11T14:00:00Z'),
      hours: async () => ({ staff: 's1', weekly: WEEKDAYS }),
      busy: async () => [],
      saveTap: async (t) => {
        saved.push(t)
      },
      limit: async () => true,
      ...over,
    }
    return { deps, saved }
  }

  it('answers status on GET', async () => {
    const { deps } = make()
    const r = await handleCallNow('GET', null, deps)
    expect(r).toMatchObject({ status: 200, cache: true, body: { open: true } })
  })

  it('decides on the hours alone when the calendar cannot be read', async () => {
    const { deps } = make({ busy: async () => null })
    expect((await handleCallNow('GET', null, deps)).body).toMatchObject({ open: true })
  })

  it('is closed when nobody takes bookings', async () => {
    const { deps } = make({ hours: async () => null })
    expect((await handleCallNow('GET', null, deps)).body).toMatchObject({ open: false })
  })

  it('stores a tap and answers 204', async () => {
    const { deps, saved } = make()
    const r = await handleCallNow('POST', { action: 'tap', path: '/yes/' }, deps)
    expect(r.status).toBe(204)
    expect(saved).toHaveLength(1)
    expect(saved[0]?.path).toBe('/yes/')
  })

  it('refuses a bad body, a bad path and a caller over the limit', async () => {
    const { deps, saved } = make()
    expect((await handleCallNow('POST', null, deps)).status).toBe(400)
    expect((await handleCallNow('POST', { action: 'other' }, deps)).status).toBe(400)
    expect(await handleCallNow('POST', { action: 'tap', path: 'x' }, deps)).toEqual({
      status: 422,
      body: { error: 'invalid', field: 'path' },
    })
    const limited = make({ limit: async () => false })
    expect((await handleCallNow('POST', { action: 'tap', path: '/' }, limited.deps)).status).toBe(
      429,
    )
    expect((await handleCallNow('GET', null, limited.deps)).status).toBe(429)
    expect(saved).toHaveLength(0)
  })
})
