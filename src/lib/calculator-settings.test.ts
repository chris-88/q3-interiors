import { describe, expect, it } from 'vitest'
import moreJobs from '../../supabase/functions/_shared/calculator-room-types-2026-12-09.json'
import v1 from '../../supabase/functions/_shared/calculator-rates-v1.json'
import {
  figureProblems,
  homeExample,
  monthProblem,
  parseFigure,
  percentWords,
  ratesShape,
  readable,
  roomExample,
  setOnToStart,
  stable,
  withValue,
  type RatesDoc,
} from './calculator-settings'

const doc = v1 as RatesDoc

describe('the rate document as the admin edits it', () => {
  it('version 1 has no problems and reads as the calculator reads it', () => {
    expect(figureProblems(doc)).toEqual([])
    expect(readable(doc)).not.toBeNull()
  })

  it('a figure changes the figure only: the shape the server compares is the same', () => {
    const next = withValue(doc, { at: 'part', type: 0, part: 1, field: 'fixed_high_eur' }, 2200)
    expect(stable(ratesShape(next))).toBe(stable(ratesShape(doc)))
    expect(next).not.toBe(doc)
    // The original is untouched.
    expect(stable(doc)).toBe(stable(v1))
  })

  it('says what the save would refuse, in the server’s words', () => {
    let d = withValue(doc, { at: 'part', type: 0, part: 1, field: 'fixed_low_eur' }, 2500)
    d = withValue(d, { at: 'type_percent', type: 1 }, -50)
    d = withValue(d, { at: 'size_m2', type: 0, size: 0 }, 0.25)
    d = withValue(d, { at: 'level', level: 0, field: 'per_m2_high_eur' }, null)
    d = withValue(d, { at: 'part', type: 2, part: 0, field: 'per_m2_low_eur' }, 12.5)
    expect(figureProblems(d)).toEqual([
      'Bathroom, Small size: the square metres must be from 1 to 30, to one decimal place.',
      'Bathroom, Plumbing: the low figure is above the high one.',
      "Kitchen: Q3's percentage must be a whole or half percent from -30 to +30.",
      'Another room, Plaster skim: use whole euro.',
      'Whole home renovation, Light refresh: enter both figures.',
    ])
  })

  it('every room type keeps one part on to start', () => {
    let d = doc
    const parts = (doc.room_types as { parts: unknown[] }[])[2]!.parts.length
    for (let i = 0; i < parts; i++) d = setOnToStart(d, 2, i, false)
    expect(figureProblems(d)).toEqual(['Another room: at least one part must be on to start.'])
  })

  it('reads figures as people type them', () => {
    expect(parseFigure('€1,200')).toBe(1200)
    expect(parseFigure(' -5 ')).toBe(-5)
    expect(parseFigure('+2.5%')).toBe(2.5)
    expect(parseFigure('')).toBeNull()
    expect(parseFigure('lots')).toBeNaN()
  })

  it('the checked month: January 2026 to this month, Irish time', () => {
    const now = new Date('2026-12-31T23:30:00Z')
    expect(monthProblem('2026-12', now)).toBeNull()
    expect(monthProblem('2026-01', now)).toBeNull()
    expect(monthProblem('2027-01', now)).toMatch(/January 2026 to this month/)
    expect(monthProblem('2025-12', now)).not.toBeNull()
    expect(monthProblem('soon', now)).not.toBeNull()
  })
})

describe('extension, attic and garage conversion (one part each, nothing fixed)', () => {
  const v2 = { ...v1, room_types: [...v1.room_types, ...moreJobs] } as RatesDoc
  it('have no problems and read as the calculator reads them', () => {
    expect(figureProblems(v2)).toEqual([])
    expect(readable(v2)).not.toBeNull()
  })
  it('the worked example has no parts count: 25 m² extension, Q3 5% under', () => {
    expect(roomExample(readable(v2)!, 'extension')).toEqual({
      what: 'Typical extension, about 25 m²',
      industry: { low: 67000, high: 85000 },
      q3: { low: 64000, high: 81000 },
      shown: { low: 64000, high: 81000 },
    })
    expect(roomExample(readable(v2)!, 'garage')?.what).toBe(
      'Typical garage conversion, about 18 m²',
    )
  })
})

describe('the worked example', () => {
  const rates = readable(doc)!

  it('a typical bathroom with every part: the rate card’s check, Q3 5% under, rounded outward', () => {
    expect(roomExample(rates, 'bathroom')).toEqual({
      what: 'Typical bathroom, about 5 m², all 7 parts',
      industry: { low: 9500, high: 13500 },
      q3: { low: 9000, high: 13000 },
      shown: { low: 9000, high: 13000 },
    })
  })

  it('follows a change before it is saved', () => {
    const d = readable(withValue(doc, { at: 'type_percent', type: 0 }, 0))!
    expect(roomExample(d, 'bathroom')?.q3).toEqual({ low: 9500, high: 13500 })
    const off = readable(setOnToStart(doc, 0, 0, false))!
    expect(roomExample(off, 'bathroom')?.what).toBe('Typical bathroom, about 5 m², 6 of 7 parts')
  })

  it('whole home at 100 m² by level', () => {
    expect(homeExample(rates, 'full')).toEqual({
      what: 'Full, 100 m²',
      industry: { low: 160000, high: 250000 },
      q3: { low: 152000, high: 238000 },
      shown: { low: 152000, high: 238000 },
    })
    expect(roomExample(rates, 'garage')).toBeNull()
  })

  it('names the percentage in words', () => {
    expect(percentWords(-5)).toBe('5% under')
    expect(percentWords(2.5)).toBe('2.5% over')
    expect(percentWords(0)).toBe('at the industry figure')
  })
})
