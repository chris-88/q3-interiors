// "Leave your number" on the calculator's no page (docs/calculator.md, "follow_up"). The same
// checks as the table's; the contact details are never logged.

export type FollowUp = {
  name: string
  phone: string | null
  email: string | null
  when: '3m' | '6m' | '12m'
  note: string | null
}

const PHONE = /^[0-9 +().-]+$/
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
// No control characters (line breaks included) in a name.
const CONTROL = /\p{Cc}/u

const text = (v: unknown): string | null | undefined =>
  v === undefined || v === null ? null : typeof v === 'string' ? v.trim() || null : undefined

/** The follow-up, or the first field that is not right. */
export function parseFollowUp(body: Record<string, unknown>): FollowUp | { invalid: string } {
  const name = text(body.name)
  if (!name || name.length > 80 || CONTROL.test(name)) return { invalid: 'name' }
  const phone = text(body.phone)
  if (phone === undefined) return { invalid: 'phone' }
  if (
    phone !== null &&
    (phone.length < 5 ||
      phone.length > 30 ||
      !PHONE.test(phone) ||
      phone.replace(/[^0-9]/g, '').length < 5)
  )
    return { invalid: 'phone' }
  const email = text(body.email)
  if (email === undefined) return { invalid: 'email' }
  if (email !== null && (email.length > 254 || !EMAIL.test(email))) return { invalid: 'email' }
  if (phone === null && email === null) return { invalid: 'contact' }
  const when = body.when
  if (when !== '3m' && when !== '6m' && when !== '12m') return { invalid: 'when' }
  const note = text(body.note)
  if (note === undefined || (note !== null && note.length > 500)) return { invalid: 'note' }
  return { name, phone, email, when, note }
}
