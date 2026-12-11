import type { FormDefinition } from './types.ts'
import { enquiryV1 } from './enquiry/v1.ts'
import { enquiryV2 } from './enquiry/v2.ts'
import { enquiryV3 } from './enquiry/v3.ts'
import { phoneEnquiryV1 } from './phone-enquiry/v1.ts'
import { prepareV1 } from './prepare/v1.ts'
import { siteDetailsV1 } from './site-details/v1.ts'

/**
 * Every published form version, oldest first. Append only: a version listed here is stored in
 * `form_versions`, and the database refuses to change it. `npm run forms:sql` regenerates
 * `supabase/forms/published.sql` from this list.
 */
export const publishedForms: FormDefinition[] = [
  enquiryV1,
  siteDetailsV1,
  enquiryV2,
  prepareV1,
  enquiryV3,
  phoneEnquiryV1,
]

export function findPublishedForm(formId: string, version: number): FormDefinition | undefined {
  return publishedForms.find((form) => form.formId === formId && form.version === version)
}
