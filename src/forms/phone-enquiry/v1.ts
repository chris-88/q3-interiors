import type { FormDefinition, FormField } from '../types.ts'
import { enquiryV3 } from '../enquiry/v3.ts'

/**
 * Phone enquiry, version 1 (2026-12-11, vault brief `q3-call-now-and-phone-enquiries-brief`).
 * PUBLISHED: stored in `form_versions`; do not edit it, add a v2.
 *
 * An enquiry Dad takes on the phone and adds in the staff console (`create_phone_enquiry`), then
 * completed by the customer from the visit link he shares. The fields are the enquiry form's own
 * (ids, option values and wording from enquiry v3), so staff screens, emails, the estimating tool
 * and the report read a phone enquiry as they read any other:
 *
 * - On the call (staff): `name` and `phone` (required), `project_type` with its follow-ups
 *   (required), `location` (optional: he may not have asked).
 * - From the visit link (customer): `email`, `site_street`, `site_unit` and `description`, all
 *   optional here so the enquiry can exist before they are given.
 * - `appointment_preference` is set to `on_site` by the function: the next step is a site visit.
 *
 * Dad's own notes are not an answer: they are a staff note (`note_added`), never shown to the
 * customer.
 */
const v3Field = (id: string): FormField => {
  for (const step of enquiryV3.steps) {
    const field = step.fields.find((f) => f.id === id)
    if (field) return field
  }
  throw new Error(`enquiry v3 has no field ${id}`)
}

const optional = (field: FormField): FormField => ({ ...field, required: false })

export const phoneEnquiryV1: FormDefinition = {
  formId: 'phone_enquiry',
  version: 1,
  title: 'Phone enquiry',
  steps: [
    {
      id: 'call',
      title: 'On the call',
      fields: [
        v3Field('name'),
        v3Field('phone'),
        v3Field('project_type'),
        v3Field('kitchen_layout'),
        v3Field('rooms_involved'),
        v3Field('project_type_other'),
        optional(v3Field('location')),
        v3Field('appointment_preference'),
      ],
    },
    {
      id: 'customer',
      title: 'From the customer',
      fields: [
        optional(v3Field('email')),
        { ...optional(v3Field('site_street')), visibleWhen: undefined },
        { ...v3Field('site_unit'), visibleWhen: undefined },
        {
          id: 'description',
          type: 'textarea',
          label: 'Anything else about the job?',
          required: false,
          maxLength: 1000,
        },
      ],
    },
  ],
}
