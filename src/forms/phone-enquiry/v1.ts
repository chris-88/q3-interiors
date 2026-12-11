import type { FormDefinition } from '../types.ts'

/**
 * Phone enquiry, version 1 (2026-12-11, vault brief `q3-call-now-and-phone-enquiries-brief`).
 * PUBLISHED: stored in `form_versions`; do not edit it, add a v2.
 *
 * An enquiry Dad takes on the phone and adds in the staff console (`create_phone_enquiry`), then
 * completed by the customer from the visit link he shares. The fields are copied from enquiry v3
 * (ids, option values and wording), so staff screens, emails, the estimating tool and the report
 * read a phone enquiry as they read any other. Written out here rather than imported, so the staff
 * bundle never carries the customer journey's screens (`check:surfaces`).
 *
 * - On the call (staff): `name` and `phone` (required), `project_type` with its follow-ups
 *   (required), `location` (optional: he may not have asked).
 * - From the visit link (customer): `email`, `site_street`, `site_unit` and `description`, all
 *   optional so the enquiry can exist before they are given.
 * - `appointment_preference` is set to `on_site` by the function: the next step is a site visit.
 *
 * Dad's own notes are not an answer: they are a staff note (`note_added`), never shown to the
 * customer.
 */
export const phoneEnquiryV1: FormDefinition = {
  formId: 'phone_enquiry',
  version: 1,
  title: 'Phone enquiry',
  steps: [
    {
      id: 'call',
      title: 'On the call',
      fields: [
        {
          id: 'name',
          type: 'text',
          label: 'Your name',
          required: true,
          maxLength: 120,
          autoComplete: 'name',
        },
        {
          id: 'phone',
          type: 'tel',
          label: 'Phone number',
          required: true,
          maxLength: 30,
          autoComplete: 'tel',
        },
        {
          id: 'project_type',
          type: 'single',
          label: 'Project type',
          required: true,
          options: [
            {
              value: 'kitchen',
              label: 'Kitchen',
            },
            {
              value: 'bathroom',
              label: 'Bathroom',
            },
            {
              value: 'several_rooms',
              label: 'Several rooms',
            },
            {
              value: 'whole_home',
              label: 'Whole home renovation',
            },
            {
              value: 'extension',
              label: 'Extension',
            },
            {
              value: 'attic',
              label: 'Attic conversion',
            },
            {
              value: 'workplace',
              label: 'Workplace fit-out',
            },
            {
              value: 'other',
              label: 'Something else',
            },
          ],
        },
        {
          id: 'kitchen_layout',
          type: 'single',
          label: 'Are you keeping the layout or changing it?',
          required: false,
          visibleWhen: {
            field: 'project_type',
            in: ['kitchen'],
          },
          options: [
            {
              value: 'keeping',
              label: 'Keeping it',
            },
            {
              value: 'changing',
              label: 'Changing it',
            },
            {
              value: 'guidance',
              label: 'I’d like guidance',
            },
          ],
        },
        {
          id: 'rooms_involved',
          type: 'text',
          label: 'Which rooms are involved?',
          required: false,
          maxLength: 200,
          visibleWhen: {
            field: 'project_type',
            in: ['several_rooms'],
          },
        },
        {
          id: 'project_type_other',
          type: 'text',
          label: 'What would you like us to look at?',
          required: true,
          maxLength: 200,
          visibleWhen: {
            field: 'project_type',
            in: ['other'],
          },
        },
        {
          id: 'location',
          type: 'text',
          label: 'Town or Eircode',
          required: false,
          minLength: 2,
          maxLength: 80,
          autoComplete: 'postal-code',
        },
        {
          id: 'appointment_preference',
          type: 'single',
          label: 'Appointment preference',
          required: true,
          options: [
            {
              value: 'phone',
              label: 'Phone call',
            },
            {
              value: 'on_site',
              label: 'Site visit',
            },
          ],
        },
      ],
    },
    {
      id: 'customer',
      title: 'From the customer',
      fields: [
        {
          id: 'email',
          type: 'email',
          label: 'Email',
          required: false,
          maxLength: 254,
          autoComplete: 'email',
        },
        {
          id: 'site_street',
          type: 'text',
          label: 'House name or number and street',
          required: false,
          minLength: 4,
          maxLength: 150,
          autoComplete: 'address-line1',
        },
        {
          id: 'site_unit',
          type: 'text',
          label: 'Apartment or unit',
          required: false,
          maxLength: 60,
          autoComplete: 'address-line2',
        },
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
