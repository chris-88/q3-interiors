// Settings > Price calculator (admins): the current rate table, its history, and a save that adds
// a new version (docs/calculator.md "Settings (admins)"). Each RPC checks the admin role itself.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { supabase } from '@/lib/supabase'
import { parseOne, parseRows } from '@/lib/tolerant'
import type { RatesDoc } from '@/lib/calculator-settings'
import { toApiError } from './errors'

const currentSchema = z.object({
  version: z.number().int(),
  checked_month: z.string(),
  show_industry: z.boolean(),
  // Kept raw: a save sends back every field it was given.
  rates: z.record(z.string(), z.unknown()),
  created_at: z.string().nullable().default(null),
  created_by_name: z.string().nullable().default(null),
  note: z.string().nullable().default(null),
})
export type CurrentRates = z.infer<typeof currentSchema> & { rates: RatesDoc }

const historySchema = z.object({
  version: z.number().int(),
  checked_month: z.string(),
  show_industry: z.boolean(),
  created_at: z.string(),
  created_by_name: z.string().nullable().default(null),
  note: z.string().nullable().default(null),
})
export type RateVersionRow = z.infer<typeof historySchema>

const KEY = ['calculator-rates'] as const

export function useCalculatorRates() {
  return useQuery({
    queryKey: [...KEY, 'current'],
    queryFn: async (): Promise<CurrentRates> => {
      const { data, error } = await supabase.rpc('calculator_rates_admin')
      if (error) throw toApiError(error)
      return parseOne(currentSchema, data, 'the calculator rates')
    },
  })
}

export function useRateHistory() {
  return useQuery({
    queryKey: [...KEY, 'history'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('calculator_rate_history')
      if (error) throw toApiError(error)
      return parseRows(historySchema, data, 'the rate history')
    },
  })
}

export type SaveRatesInput = {
  baseVersion: number
  rates: RatesDoc
  /** YYYY-MM */
  checkedMonth: string
  showIndustry: boolean
  note: string
}

export function useSaveRates() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: async (i: SaveRatesInput): Promise<number> => {
      const { data, error } = await supabase.rpc('save_calculator_rates', {
        p_base_version: i.baseVersion,
        p_rates: i.rates,
        p_checked_month: `${i.checkedMonth}-01`,
        p_show_industry: i.showIndustry,
        p_note: i.note.trim() || null,
      })
      if (error) throw toApiError(error)
      return parseOne(z.object({ version: z.number().int() }), data, 'the saved version').version
    },
    onSettled: () => client.invalidateQueries({ queryKey: KEY }),
  })
}
