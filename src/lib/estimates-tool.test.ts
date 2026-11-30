import { describe, expect, it } from 'vitest'
import {
  estimateEditUrl,
  estimateStatusUrl,
  newEstimateUrl,
  toolEstimateId,
} from './estimates-tool'

describe('links to Q3 Estimates', () => {
  it('only the ids travel', () => {
    expect(newEstimateUrl('00000000-0000-4000-8000-000000000001')).toBe(
      'https://est.q3interiors.ie/#/new?enquiry=00000000-0000-4000-8000-000000000001',
    )
    expect(estimateStatusUrl('est_abc')).toBe('https://est.q3interiors.ie/#/estimates/est_abc')
    expect(estimateEditUrl('est_abc')).toBe('https://est.q3interiors.ie/#/estimates/est_abc/edit')
  })

  it('the current estimate decides whether there is one in the tool', () => {
    const older = {
      sent_at: '2026-11-20T10:00:00Z',
      source: 'q3-estimates',
      external_id: 'est_old',
    }
    const newer = { sent_at: '2026-11-25T10:00:00Z', source: 'console', external_id: null }
    expect(toolEstimateId([older, newer])).toBeNull()
    expect(toolEstimateId([older])).toBe('est_old')
    expect(toolEstimateId([])).toBeNull()
  })
})
