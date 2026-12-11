import { describe, expect, it } from 'vitest'
import seed from './calculator-rates-v1.json'
import { handleCalculator, type CalculatorDb } from './calculator'
import { parseFollowUp, type FollowUp } from './follow-up'

const ID = '6f1c2a8e-3b4d-4e5f-8a9b-0c1d2e3f4a5b'
const ok = { name: 'Aoife', phone: '087 123 4567', when: '6m' }

describe('parseFollowUp', () => {
  it('takes a name, a phone or an email, when, and a note; trims; empty is absent', () => {
    expect(
      parseFollowUp({ ...ok, name: '  Aoife  ', email: '', note: '  Kitchen first. ' }),
    ).toEqual({
      name: 'Aoife',
      phone: '087 123 4567',
      email: null,
      when: '6m',
      note: 'Kitchen first.',
    })
    expect(parseFollowUp({ name: 'B', email: 'b@example.com', when: '12m' })).toMatchObject({
      phone: null,
      email: 'b@example.com',
    })
    expect(parseFollowUp({ ...ok, phone: '+353 (87) 123-4567' })).toMatchObject({
      phone: '+353 (87) 123-4567',
    })
  })

  it('names the first field that is not right', () => {
    expect(parseFollowUp({ ...ok, name: '' })).toEqual({ invalid: 'name' })
    expect(parseFollowUp({ ...ok, name: 'x'.repeat(81) })).toEqual({ invalid: 'name' })
    expect(parseFollowUp({ ...ok, name: 'Line\nbreak' })).toEqual({ invalid: 'name' })
    expect(parseFollowUp({ ...ok, phone: '1234' })).toEqual({ invalid: 'phone' })
    expect(parseFollowUp({ ...ok, phone: 'call me maybe' })).toEqual({ invalid: 'phone' })
    expect(parseFollowUp({ ...ok, phone: '+ ( ) - . 12' })).toEqual({ invalid: 'phone' })
    expect(parseFollowUp({ ...ok, phone: '1'.repeat(31) })).toEqual({ invalid: 'phone' })
    expect(parseFollowUp({ ...ok, phone: 871234567 })).toEqual({ invalid: 'phone' })
    expect(parseFollowUp({ ...ok, email: 'not an email' })).toEqual({ invalid: 'email' })
    expect(parseFollowUp({ ...ok, email: `${'a'.repeat(250)}@x.ie` })).toEqual({ invalid: 'email' })
    expect(parseFollowUp({ name: 'A', when: '6m' })).toEqual({ invalid: 'contact' })
    expect(parseFollowUp({ name: 'A', phone: ' ', email: '', when: '6m' })).toEqual({
      invalid: 'contact',
    })
    expect(parseFollowUp({ ...ok, when: '1y' })).toEqual({ invalid: 'when' })
    expect(parseFollowUp({ ...ok, note: 'n'.repeat(501) })).toEqual({ invalid: 'note' })
  })
})

function db(result: 'ok' | 'unknown' | 'not_eligible' = 'ok') {
  const saved: FollowUp[] = []
  const d: CalculatorDb = {
    currentRates: async () => ({
      version: 1,
      checkedMonth: '2026-12',
      showIndustry: false,
      rates: seed,
    }),
    save: async () => {},
    saveQualify: async () => true,
    saveFollowUp: async (_id, f) => {
      if (result === 'ok') saved.push(f)
      return result
    },
    limit: async () => true,
  }
  return { d, saved }
}

describe('the follow_up action', () => {
  const run = (body: unknown, d: CalculatorDb) =>
    handleCalculator(body, { db: d, newId: () => 'x' })

  it('stores it and answers ok', async () => {
    const { d, saved } = db()
    expect(await run({ action: 'follow_up', id: ID, ...ok }, d)).toEqual({
      status: 200,
      body: { ok: true },
    })
    expect(saved[0]?.name).toBe('Aoife')
  })

  it('a clear 4xx for a bad id or field, an unknown calculation, and one that did not get a no', async () => {
    expect(await run({ action: 'follow_up', id: 'x', ...ok }, db().d)).toEqual({
      status: 422,
      body: { error: 'invalid', field: 'id' },
    })
    expect(await run({ action: 'follow_up', id: ID, name: 'A', when: '6m' }, db().d)).toEqual({
      status: 422,
      body: { error: 'invalid', field: 'contact' },
    })
    expect(await run({ action: 'follow_up', id: ID, ...ok }, db('unknown').d)).toEqual({
      status: 404,
      body: { error: 'unknown_calculation' },
    })
    expect(await run({ action: 'follow_up', id: ID, ...ok }, db('not_eligible').d)).toEqual({
      status: 409,
      body: { error: 'not_eligible' },
    })
  })
})
