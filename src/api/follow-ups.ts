import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { followUpSchema, type FollowUp } from '@/lib/follow-ups'
import { supabase } from '@/lib/supabase'
import { parseRows } from '@/lib/tolerant'
import { toApiError } from './errors'

const COLUMNS =
  'calculation_id, name, phone, email, get_in_touch, note, created_at, contacted_at, contacted_by_name, calculations(job, lines, shown_low_eur, shown_high_eur, qualify_answers, qualify_outcome, qualify_reason)'

/** Every follow-up (staff, through RLS), newest first. */
export function useFollowUps() {
  return useQuery({
    queryKey: ['follow-ups'],
    queryFn: async (): Promise<FollowUp[]> => {
      const { data, error } = await supabase
        .from('calculation_follow_ups')
        .select(COLUMNS)
        .order('created_at', { ascending: false })
        .limit(500)
      if (error) throw toApiError(error)
      return parseRows(followUpSchema, data, 'follow-ups')
    },
  })
}

/** How many are waiting for someone to get in touch (the navigation count). */
export function useOpenFollowUpCount() {
  return useQuery({
    queryKey: ['follow-ups', 'open-count'],
    refetchOnWindowFocus: true,
    queryFn: async () => {
      const { count, error } = await supabase
        .from('calculation_follow_ups')
        .select('calculation_id', { count: 'exact', head: true })
        .is('contacted_at', null)
      if (error) throw toApiError(error)
      return count ?? 0
    },
  })
}

export function useMarkContacted() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (input: { calculationId: string; contacted: boolean }) => {
      const { error } = await supabase.rpc('mark_follow_up_contacted', {
        p_calculation_id: input.calculationId,
        p_contacted: input.contacted,
      })
      if (error) throw toApiError(error)
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['follow-ups'] }),
  })
}

export function useDeleteFollowUp() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (calculationId: string) => {
      const { error } = await supabase.rpc('delete_follow_up', { p_calculation_id: calculationId })
      if (error) throw toApiError(error)
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['follow-ups'] }),
  })
}
