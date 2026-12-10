import { describe, expect, it } from 'vitest'
import { calculatorSeen, GENERIC_PROMPT, monthText, rangeText } from './calculator-seen'

/** Part of the version 1 rate table, as the embed returns it (docs/calculator.md "Staff read"). */
const rates = {
  room_types: [
    {
      key: 'bathroom',
      sizes: [
        { key: 'small', label: 'Small', m2: 3 },
        { key: 'typical', label: 'Typical', m2: 5 },
      ],
      parts: [
        'strip_out',
        'plumbing',
        'suite',
        'electrics',
        'wall_tiles',
        'floor',
        'plaster_paint',
      ].map((key) => ({ key, label: key })),
      call_note: 'Ask what fittings they have in mind; the range assumes mid-range fittings.',
    },
    {
      key: 'kitchen',
      sizes: [{ key: 'typical', label: 'Typical', m2: 12 }],
      parts: [{ key: 'units' }, { key: 'floor' }],
      call_note: null,
    },
  ],
  whole_home: {
    levels: [{ key: 'full', label: 'Full' }],
    call_note: null,
  },
}

const bathroom = {
  created_at: '2026-12-09T11:00:00Z',
  job: 'one_room',
  lines: [
    {
      type: 'bathroom',
      label: 'Bathroom',
      m2: 5,
      size: 'typical',
      parts: ['strip_out', 'plumbing', 'suite', 'wall_tiles', 'floor', 'plaster_paint'].map(
        (key) => ({ key, label: key, low_eur: 100, high_eur: 200 }),
      ),
      left_out: ['Electrics and lighting'],
    },
  ],
  industry_low_eur: 9500,
  industry_high_eur: 14000,
  q3_low_eur: 9000,
  q3_high_eur: 13000,
  shown_low_eur: 9000,
  shown_high_eur: 13000,
  calculator_rate_versions: { checked_month: '2026-12-01', rates },
}

describe('what they saw on the calculator', () => {
  it('nothing without a calculation', () => {
    expect(calculatorSeen(null)).toBeNull()
    expect(calculatorSeen(undefined)).toBeNull()
  })

  it('one room: what they chose, the range with its date, both figures and the line for the call', () => {
    expect(calculatorSeen(bathroom)).toEqual({
      chose: [
        'Bathroom, typical size (about 5 m²), 6 of 7 usual parts; left out: electrics and lighting',
      ],
      shown: 'Shown €9,000 to €13,000, VAT included, on 9 Dec (rates checked December 2026)',
      compare: 'Industry €9,500 to €14,000 · Q3 €9,000 to €13,000',
      prompt: 'Ask what fittings they have in mind; the range assumes mid-range fittings.',
      partial: false,
      short: 'Bathroom, shown €9,000 to €13,000',
      qualify: null,
    })
  })

  it('a typed size, every part, and a room type with no line for the call', () => {
    const seen = calculatorSeen({
      ...bathroom,
      lines: [
        {
          type: 'kitchen',
          label: 'Kitchen',
          m2: 14.5,
          size: null,
          parts: [
            { key: 'units', label: 'Units' },
            { key: 'floor', label: 'Floor' },
          ],
          left_out: ['Appliances'],
        },
      ],
    })
    expect(seen?.chose).toEqual(['Kitchen, 14.5 m², all usual parts; left out: appliances'])
    expect(seen?.prompt).toBe(GENERIC_PROMPT)
  })

  it('a job priced as one part says no parts count, and what it leaves out', () => {
    const seen = calculatorSeen({
      ...bathroom,
      lines: [
        {
          type: 'extension',
          label: 'Extension',
          m2: 25,
          size: 'typical',
          parts: [{ key: 'build', label: 'Building the extension, finished inside' }],
          left_out: ['Professional fees, planning and design'],
        },
      ],
      calculator_rate_versions: {
        ...bathroom.calculator_rate_versions,
        rates: {
          ...rates,
          room_types: [
            ...rates.room_types,
            {
              key: 'extension',
              sizes: [{ key: 'typical', label: 'Typical', m2: 25 }],
              parts: [{ key: 'build' }],
              call_note: 'Ask whether they have planning or need it.',
            },
          ],
        },
      },
    })
    expect(seen?.chose).toEqual([
      'Extension, typical size (about 25 m²); left out: professional fees, planning and design',
    ])
    expect(seen?.prompt).toBe('Ask whether they have planning or need it.')
  })

  it('whole home by level and floor area', () => {
    const seen = calculatorSeen({
      ...bathroom,
      job: 'whole_home',
      lines: [
        {
          type: 'whole_home',
          label: 'Whole home renovation',
          m2: 100,
          size: null,
          level: 'full',
          parts: [],
          left_out: [],
        },
      ],
    })
    expect(seen?.chose).toEqual(['Whole home renovation, Full level, about 100 m²'])
  })

  it('a room type, size, part or level this build does not know reads from the stored labels', () => {
    const seen = calculatorSeen({
      ...bathroom,
      job: 'several_rooms',
      lines: [
        {
          type: 'garden_room',
          label: 'Garden room',
          m2: 12,
          size: 'roomy',
          parts: [{ key: 'deck', label: 'Deck' }],
          left_out: [],
        },
        { type: 'whole_home', m2: 80, level: 'luxury' },
        { type: 'mystery' },
      ],
    })
    expect(seen?.chose).toEqual([
      'Garden room, roomy size (about 12 m²), 1 part',
      'Whole home renovation, Luxury level, about 80 m²',
      'Mystery',
    ])
    expect(seen?.short).toBe('3 rooms, shown €9,000 to €13,000')
  })

  it('missing fields leave their piece out and say so; many rooms are cut short', () => {
    const seen = calculatorSeen({
      created_at: '2026-12-09T11:00:00Z',
      lines: [1, 2, 3, 4, 5]
        .map((n) => ({ type: 'bathroom', label: `Room ${n}`, m2: 5 }))
        .concat(['not a room' as never]),
      shown_low_eur: 9000,
      shown_high_eur: 13000,
      calculator_rate_versions: null,
    })
    expect(seen?.chose).toEqual([
      'Room 1, 5 m²',
      'Room 2, 5 m²',
      'Room 3, 5 m²',
      'and 2 more rooms',
    ])
    expect(seen?.shown).toBe('Shown €9,000 to €13,000, VAT included, on 9 Dec')
    expect(seen?.compare).toBeNull()
    expect(seen?.partial).toBe(true)
  })

  it('a record it cannot read at all still says the calculator was used', () => {
    expect(calculatorSeen('nonsense')).toMatchObject({
      chose: [],
      shown: null,
      partial: true,
      short: 'Used the calculator',
    })
    expect(calculatorSeen({ lines: 'nope', shown_low_eur: -1 })?.partial).toBe(true)
  })

  it('the four answers, the outcome, and "booked anyway" after a no', () => {
    const answers = [
      ['where', 'Where is the home?', 'dublin', 'Dublin'],
      ['home', 'Whose home is it?', 'rent', 'I rent it'],
      ['start', 'When would you like the work to start?', '3m', 'In the next 3 months'],
      ['budget', 'Is the range you saw about what you planned to spend?', 'yes', 'Yes, about that'],
    ].map(([question, question_label, answer, answer_label]) => ({
      question,
      question_label,
      answer,
      answer_label,
    }))
    const no = calculatorSeen({
      ...bathroom,
      qualify_answers: answers,
      qualify_outcome: 'no',
      qualify_reason: 'rent',
    })
    expect(no?.qualify).toEqual({
      answers: [
        { question: 'Where is the home?', answer: 'Dublin' },
        { question: 'Whose home is it?', answer: 'I rent it' },
        { question: 'When would you like the work to start?', answer: 'In the next 3 months' },
        {
          question: 'Is the range you saw about what you planned to spend?',
          answer: 'Yes, about that',
        },
      ],
      outcome: 'Did not qualify: they rent the home',
      bookedAnyway: true,
    })
    expect(no?.short).toBe('Bathroom, shown €9,000 to €13,000 · booked anyway')
    const yes = calculatorSeen({ ...bathroom, qualify_answers: answers, qualify_outcome: 'yes' })
    expect(yes?.qualify?.outcome).toBe('Qualified')
    expect(yes?.qualify?.bookedAnyway).toBe(false)
    expect(
      ['area', 'timing', 'budget'].map(
        (r) =>
          calculatorSeen({
            ...bathroom,
            qualify_answers: answers,
            qualify_outcome: 'no',
            qualify_reason: r,
          })?.qualify?.outcome,
      ),
    ).toEqual([
      'Did not qualify: the home is outside the areas we cover',
      'Did not qualify: they are not planning to start within six months',
      'Did not qualify: the range is a lot more than they can spend',
    ])
  })

  it('nothing about the questions when they were not answered; unknown values read as stored', () => {
    expect(calculatorSeen(bathroom)?.qualify).toBeNull()
    expect(
      calculatorSeen({ ...bathroom, qualify_answers: null, qualify_outcome: null })?.qualify,
    ).toBeNull()
    const newer = calculatorSeen({
      ...bathroom,
      qualify_answers: [{ question: 'parking_space', answer: 'street' }, 'junk'],
      qualify_outcome: 'no',
      qualify_reason: 'parking',
    })
    expect(newer?.qualify).toEqual({
      answers: [{ question: 'Parking space', answer: 'street' }],
      outcome: 'Did not qualify: parking',
      bookedAnyway: true,
    })
    expect(
      calculatorSeen({ ...bathroom, qualify_answers: [], qualify_outcome: 'maybe' })?.qualify
        ?.outcome,
    ).toBe('maybe')
  })

  it('formats ranges and months', () => {
    expect(rangeText(500, 1500)).toBe('€500 to €1,500')
    expect(rangeText(undefined, 1)).toBeNull()
    expect(monthText('2027-01')).toBe('January 2027')
    expect(monthText('2026-12-01')).toBe('December 2026')
    expect(monthText('soon')).toBe('soon')
  })
})
