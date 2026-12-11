import { describe, expect, it, vi } from 'vitest'
import { phoneKey } from './phone-enquiries'

// The module imports the Supabase client, which needs build-time env; this test needs neither.
vi.mock('@/lib/supabase', () => ({ supabase: {} }))

describe('phoneKey', () => {
  it('matches the server: digits only, in national form', () => {
    expect(phoneKey('087 239 2436')).toBe('0872392436')
    expect(phoneKey('+353 87 239 2436')).toBe('0872392436')
    expect(phoneKey('00353 87 239 2436')).toBe('0872392436')
    expect(phoneKey('(087) 239-2436')).toBe('0872392436')
  })

  it('leaves a short or empty number short, so nothing is looked up', () => {
    expect(phoneKey('')).toBe('')
    expect(phoneKey('353')).toBe('353')
    expect(phoneKey('087 2').length).toBeLessThan(7)
  })
})
