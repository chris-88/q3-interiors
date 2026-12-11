/** Digits only, Irish national form: what the server matches on (`private.phone_key`). */
export function phoneKey(phone: string): string {
  const d = phone.replace(/\D/g, '')
  if (d.startsWith('00353')) return `0${d.slice(5)}`
  if (d.startsWith('353') && d.length >= 11) return `0${d.slice(3)}`
  return d
}
