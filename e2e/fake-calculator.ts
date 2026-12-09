// The price calculator's admin RPCs in the fake staff backend, with the server's rules (see
// supabase/migrations/20261210100000_calculator_settings.sql and docs/calculator.md "Settings
// (admins)"). The figure rules are the console's own copy of the server's (src/lib/
// calculator-settings.ts, the same words), so the fake refuses what the server refuses.
import v1 from '../supabase/functions/_shared/calculator-rates-v1.json' with { type: 'json' }
import {
  figureProblems,
  monthProblem,
  ratesShape,
  stable,
  type RatesDoc,
} from '../src/lib/calculator-settings'

type Row = Record<string, unknown>
export type CalculatorReply = { status: number; body: unknown }

/** Version 1 as the migration seeds it. */
export function seedRateVersions(): Row[] {
  return [
    {
      version: 1,
      checked_month: '2026-12-01',
      show_industry: false,
      rates: structuredClone(v1),
      note: 'Rates card v0.1.1, approved by Chris on 2026-12-09',
      created_at: '2026-12-09T10:00:00+00:00',
      created_by_name: 'Migration',
    },
  ]
}

const refuse = (code: string, message: string): CalculatorReply => ({
  status: code === '42501' ? 403 : code === '40001' ? 409 : 400,
  body: { code, message },
})

export function calculatorRpc(
  tables: Record<string, unknown[]>,
  fn: string,
  b: Row,
  actor: { active: boolean; role: string | null; display_name: string },
  now: Date,
): CalculatorReply | null {
  if (!['calculator_rates_admin', 'calculator_rate_history', 'save_calculator_rates'].includes(fn))
    return null
  if (!actor.active || actor.role !== 'admin') return refuse('42501', 'not allowed')
  const versions = (tables.calculator_rate_versions ??= seedRateVersions()) as Row[]
  const current = versions.reduce((a, v) => (Number(v.version) > Number(a.version) ? v : a))
  const month = (d: unknown) => String(d).slice(0, 7)

  if (fn === 'calculator_rates_admin')
    return {
      status: 200,
      body: { ...current, checked_month: month(current.checked_month) },
    }
  if (fn === 'calculator_rate_history')
    return {
      status: 200,
      body: [...versions]
        .sort((a, c) => Number(c.version) - Number(a.version))
        .map(({ rates: _r, ...v }) => ({ ...v, checked_month: month(v.checked_month) })),
    }

  // save_calculator_rates
  if (b.p_base_version !== current.version)
    return refuse(
      '40001',
      'Someone saved the rates since you opened them. Reload and make the change again.',
    )
  const rates = b.p_rates as RatesDoc
  if (
    typeof rates !== 'object' ||
    rates === null ||
    stable(ratesShape(rates)) !== stable(ratesShape(current.rates as RatesDoc))
  )
    return refuse('22023', 'Only the figures can change here.')
  const problem = figureProblems(rates)[0]
  if (problem) return refuse('22023', problem)
  const checked = String(b.p_checked_month ?? '')
  if (!/^\d{4}-\d{2}-01$/.test(checked) || monthProblem(checked.slice(0, 7), now))
    return refuse('22023', 'Checked month: choose a month from January 2026 to this month.')
  if (typeof b.p_show_industry !== 'boolean')
    return refuse('22023', 'Say whether customers see the industry comparison.')
  const note = typeof b.p_note === 'string' ? b.p_note.trim() : ''
  if (note.length > 1000) return refuse('22023', 'Keep the note under 1,000 characters.')
  const version = Number(current.version) + 1
  versions.push({
    version,
    checked_month: checked,
    show_industry: b.p_show_industry,
    rates: structuredClone(rates),
    note: note || null,
    created_at: now.toISOString(),
    created_by_name: actor.display_name,
  })
  return { status: 200, body: { version } }
}
