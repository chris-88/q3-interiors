import { describe, expect, it } from 'vitest'
import seed from './calculator-rates-v1.json'
import { handleCalculator, type CalculatorDb } from './calculator'
import { qualify, questionsForConfig, QUESTIONS, type Qualified } from './qualify'

const good = { where: 'dublin', home: 'own', start: '3m', budget: 'stretch' }

describe('the four questions (brief q3-qualifying-funnel-brief)', () => {
  it('are in order with their answers, as the brief has them', () => {
    expect(questionsForConfig().map((q) => [q.id, q.answers.map((a) => a.id)])).toEqual([
      ['where', ['dublin', 'meath', 'kildare', 'wicklow', 'elsewhere']],
      ['home', ['own', 'buying', 'family', 'rent']],
      ['start', ['asap', '3m', '6m', 'later', 'looking']],
      ['budget', ['yes', 'stretch', 'unset', 'no']],
    ])
    expect(questionsForConfig()[1]?.label).toBe('Whose home is it?')
    expect(JSON.stringify(questionsForConfig())).not.toContain('fails')
  })

  it('every passing answer is a yes, with no reason', () => {
    expect(qualify(good)).toMatchObject({ outcome: 'yes', reason: null })
    expect(
      qualify({ where: 'wicklow', home: 'family', start: 'asap', budget: 'unset' }),
    ).toMatchObject({
      outcome: 'yes',
    })
    expect(qualify({ where: 'meath', home: 'buying', start: '6m', budget: 'yes' })).toMatchObject({
      outcome: 'yes',
    })
  })

  it('each failing answer gives its reason', () => {
    expect(qualify({ ...good, where: 'elsewhere' })).toMatchObject({
      outcome: 'no',
      reason: 'area',
    })
    expect(qualify({ ...good, home: 'rent' })).toMatchObject({ outcome: 'no', reason: 'rent' })
    expect(qualify({ ...good, start: 'later' })).toMatchObject({ outcome: 'no', reason: 'timing' })
    expect(qualify({ ...good, start: 'looking' })).toMatchObject({
      outcome: 'no',
      reason: 'timing',
    })
    expect(qualify({ ...good, budget: 'no' })).toMatchObject({ outcome: 'no', reason: 'budget' })
  })

  it('the first failing question in order where, home, start, budget gives the reason', () => {
    expect(
      qualify({ where: 'elsewhere', home: 'rent', start: 'later', budget: 'no' }),
    ).toMatchObject({
      reason: 'area',
    })
    expect(
      qualify({ where: 'dublin', home: 'rent', start: 'looking', budget: 'no' }),
    ).toMatchObject({
      reason: 'rent',
    })
    expect(qualify({ ...good, start: 'looking', budget: 'no' })).toMatchObject({ reason: 'timing' })
  })

  it('keeps the answers in order with the labels as shown', () => {
    const q = qualify({ ...good, home: 'buying' }) as Qualified
    expect(q.answers).toEqual([
      {
        question: 'where',
        question_label: 'Where is the home?',
        answer: 'dublin',
        answer_label: 'Dublin',
      },
      {
        question: 'home',
        question_label: 'Whose home is it?',
        answer: 'buying',
        answer_label: "I'm buying it",
      },
      {
        question: 'start',
        question_label: 'When would you like the work to start?',
        answer: '3m',
        answer_label: 'In the next 3 months',
      },
      {
        question: 'budget',
        question_label: 'Is the range you saw about what you planned to spend?',
        answer: 'stretch',
        answer_label: "It's more than I planned, but I could get there",
      },
    ])
  })

  it('refuses a missing or unknown answer, naming the question', () => {
    expect(qualify({ ...good, where: 'cork' })).toEqual({ invalid: 'answers.where' })
    const { budget: _b, ...three } = good
    expect(qualify(three)).toEqual({ invalid: 'answers.budget' })
    expect(qualify(null)).toEqual({ invalid: 'answers' })
    expect(qualify(['dublin'])).toEqual({ invalid: 'answers' })
    expect(qualify({ ...good, start: 3 })).toEqual({ invalid: 'answers.start' })
    expect(QUESTIONS.every((q) => q.fails.every((f) => q.answers.some((a) => a.id === f)))).toBe(
      true,
    )
  })
})

function db(over: Partial<CalculatorDb> = {}) {
  const saved: { id: string; q: Qualified }[] = []
  const d: CalculatorDb = {
    currentRates: async () => ({
      version: 1,
      checkedMonth: '2026-12',
      showIndustry: false,
      rates: seed,
    }),
    save: async () => {},
    saveQualify: async (id, q) => {
      if (id !== '6f1c2a8e-3b4d-4e5f-8a9b-0c1d2e3f4a5b') return false
      saved.push({ id, q })
      return true
    },
    saveFollowUp: async () => 'ok' as const,
    limit: async () => true,
    ...over,
  }
  return { d, saved }
}
const ID = '6f1c2a8e-3b4d-4e5f-8a9b-0c1d2e3f4a5b'

describe('the qualify action', () => {
  it('stores the answers and returns the outcome and reason only', async () => {
    const { d, saved } = db()
    const r = await handleCalculator(
      { action: 'qualify', id: ID.toUpperCase(), answers: { ...good, home: 'rent' } },
      { db: d, newId: () => 'x' },
    )
    expect(r).toEqual({ status: 200, body: { outcome: 'no', reason: 'rent' } })
    expect(saved[0]?.id).toBe(ID)
    expect(saved[0]?.q.answers).toHaveLength(4)
  })

  it('a clear 4xx for a bad id, bad answers or an unknown calculation; nothing stored', async () => {
    const { d, saved } = db()
    const run = (body: unknown) => handleCalculator(body, { db: d, newId: () => 'x' })
    expect(await run({ action: 'qualify', id: 'nope', answers: good })).toEqual({
      status: 422,
      body: { error: 'invalid', field: 'id' },
    })
    expect(await run({ action: 'qualify', id: ID, answers: { ...good, budget: 'lots' } })).toEqual({
      status: 422,
      body: { error: 'invalid', field: 'answers.budget' },
    })
    expect(
      await run({ action: 'qualify', id: '00000000-0000-4000-8000-000000000000', answers: good }),
    ).toEqual({
      status: 404,
      body: { error: 'unknown_calculation' },
    })
    expect(saved).toHaveLength(0)
  })

  it('counts against the calculate bucket, and config carries the questions', async () => {
    const buckets: string[] = []
    const { d } = db({ limit: async (b) => (buckets.push(b), true) })
    await handleCalculator(
      { action: 'qualify', id: ID, answers: good },
      { db: d, newId: () => 'x' },
    )
    const c = await handleCalculator({ action: 'config' }, { db: d, newId: () => 'x' })
    expect(buckets).toEqual(['write', 'read'])
    expect((c.body as { questions: { id: string }[] }).questions.map((q) => q.id)).toEqual([
      'where',
      'home',
      'start',
      'budget',
    ])
    const limited = db({ limit: async () => false })
    expect(
      (
        await handleCalculator(
          { action: 'qualify', id: ID, answers: good },
          { db: limited.d, newId: () => 'x' },
        )
      ).status,
    ).toBe(429)
  })
})
