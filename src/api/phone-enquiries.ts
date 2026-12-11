// Phone enquiries (2026-12-11, vault brief q3-call-now-and-phone-enquiries-brief, slice 2): Dad
// adds an enquiry he took on the phone. One server function makes it a normal enquiry (form
// phone_enquiry@1, origin phone, the call held now, his notes as a staff note); another finds open
// enquiries with the same number first.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { supabase } from '@/lib/supabase'
import { parseRows } from '@/lib/tolerant'
import { ApiError, toApiError } from './errors'

export type PhoneMatch = { id: string; reference: string; name: string | null }

const matchSchema = z.object({
  id: z.string(),
  reference: z.string(),
  name: z.string().nullable().default(null),
})

/** Digits only, Irish national form: what the server matches on (`private.phone_key`). */
export function phoneKey(phone: string): string {
  const d = phone.replace(/\D/g, '')
  if (d.startsWith('00353')) return `0${d.slice(5)}`
  if (d.startsWith('353') && d.length >= 11) return `0${d.slice(3)}`
  return d
}

/** Open enquiries (not won, lost or closed) with this number; asked once it looks like one. */
export function useOpenEnquiriesByPhone(phone: string) {
  const key = phoneKey(phone)
  return useQuery({
    queryKey: ['enquiries', 'by-phone', key],
    enabled: key.length >= 7,
    queryFn: async (): Promise<PhoneMatch[]> => {
      const { data, error } = await supabase.rpc('find_open_enquiries_by_phone', {
        p_phone: phone,
      })
      if (error) throw toApiError(error)
      return parseRows(matchSchema, data, 'enquiries with this number')
    },
  })
}

/** The server found an open enquiry with this number (and saved nothing). */
export class DuplicatePhoneError extends Error {
  readonly matches: PhoneMatch[]
  constructor(matches: PhoneMatch[]) {
    super('An open enquiry already has this phone number')
    this.name = 'DuplicatePhoneError'
    this.matches = matches
  }
}

export type NewPhoneEnquiry = {
  key: string
  answers: Record<string, string>
  notes: string
  allowDuplicate: boolean
}

export function useCreatePhoneEnquiry() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (input: NewPhoneEnquiry): Promise<{ id: string; reference: string }> => {
      const { data, error } = await supabase.rpc('create_phone_enquiry', {
        p_idempotency_key: input.key,
        p_answers: input.answers,
        p_notes: input.notes.trim() || null,
        p_allow_duplicate: input.allowDuplicate,
      })
      if (error) {
        if (error.code === '23505') {
          let matches: PhoneMatch[] = []
          try {
            matches = parseRows(matchSchema, JSON.parse(error.details ?? '[]'), 'matches')
          } catch {
            matches = []
          }
          throw new DuplicatePhoneError(matches)
        }
        throw toApiError(error)
      }
      const made = z.object({ id: z.string(), reference: z.string() }).safeParse(data)
      if (!made.success) throw new ApiError('Unexpected response')
      return made.data
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['enquiries'] }),
  })
}
