// Design-document screens of the staff console (journeys staff-enquiry and staff-settings). Runs
// only with CAPTURE_DIR set: fixture people and the fake staff backend; no live sign-in.
//   npm run build && CAPTURE_DIR=<dir> npx playwright test --workers=1 capture-
import { expect, test, type Page } from '@playwright/test'
import { publishedForms } from '../src/forms/published.ts'
import { CAPTURE_DIR, CAPTURE_USE, Journey } from './capture-lib'
import { seedRateVersions } from './fake-calculator'
import {
  chooseAction,
  installFakeStaff,
  openActions,
  signIn,
  staffWorld,
  type StaffWorld,
} from './fake-staff'

test.use(CAPTURE_USE)
test.skip(!CAPTURE_DIR, 'Set CAPTURE_DIR to capture the design-document screens.')

const NOW = '2026-12-10T10:00:00Z'

type Booking = { id: string; start: string; mode: 'phone' | 'on_site'; attendance?: string }

function enquiry(
  id: string,
  name: string,
  submitted: string,
  over: Record<string, unknown> = {},
  answers: Record<string, string> = {},
) {
  const first = name.split(' ')[0]?.toLowerCase() ?? 'x'
  return {
    id,
    reference: `Q3-${id.slice(2, 8).toUpperCase().padEnd(6, 'X')}`,
    status: 'new',
    status_reason: null,
    form_id: 'enquiry',
    form_version: 3,
    submitted_at: submitted,
    updated_at: submitted,
    answers: {
      appointment_preference: 'on_site',
      project_type: 'kitchen',
      location: 'Dublin 7',
      name,
      email: `${first}@example.com`,
      phone: '087 000 0000',
      site_street: '12 Example Road',
      ...answers,
    },
    marketing_opt_in: false,
    marketing_opt_in_at: null,
    site_details: { site_address: '12 Example Road, Dublin 7' },
    site_details_form_version: 1,
    contact_requested_at: null,
    contact_request_reason: null,
    added_after_booking_at: null,
    prepare_details: null,
    prepare_form_version: null,
    outcome: null,
    outcome_value: null,
    outcome_reason: null,
    outcome_note: null,
    quote_amount: null,
    quote_date: null,
    won_date: null,
    chase_flagged_at: null,
    chase_note: null,
    chase_flagged_by_name: null,
    call_held_at: null,
    visit_link_sent_at: null,
    enquiry_attribution: {
      tracking: 'tagged',
      utm_source: 'q3website',
      utm_medium: 'referral',
      utm_campaign: null,
      utm_content: 'calculator',
      utm_term: null,
      click_id_present: false,
      landing_path: '/',
      first_seen_at: submitted,
    },
    enquiry_events: [
      {
        id: 1,
        kind: 'submitted',
        detail: null,
        from_status: null,
        to_status: 'new',
        reason: null,
        actor_name: null,
        created_at: submitted,
      },
    ],
    bookings: [] as unknown[],
    estimates: [] as unknown[],
    quotes: [] as unknown[],
    calculation_id: null as string | null,
    calculations: null as unknown,
    ...over,
  }
}

function book(world: StaffWorld, e: ReturnType<typeof enquiry>, list: Booking[]) {
  for (const b of list) {
    const row = {
      id: b.id,
      enquiry_id: e.id,
      state: 'confirmed',
      starts_at: b.start,
      ends_at: new Date(
        Date.parse(b.start) + (b.mode === 'phone' ? 20 : 60) * 60_000,
      ).toISOString(),
      confirmed_at: '2026-12-08T10:00:00Z',
      failure_reason: null,
      calendar_event_id: `q3${b.id}`,
      calendar_event_link: null,
      created_at: '2026-12-08T10:00:00Z',
      attendance: b.attendance ?? null,
      cancelled_at: null,
      cancelled_by: null,
      cancel_reason: null,
      calendar_mismatch: null,
      appointment_types:
        b.mode === 'phone'
          ? { label: 'Phone consultation', mode: 'phone' }
          : { label: 'On-site estimate visit', mode: 'on_site' },
      enquiries: {
        reference: e.reference,
        answers: e.answers,
        outcome: e.outcome,
        site_details: e.site_details,
      },
    }
    world.tables.bookings = [...(world.tables.bookings ?? []), row]
    e.bookings.push({
      starts_at: row.starts_at,
      confirmed_at: row.confirmed_at,
      state: 'confirmed',
      appointment_types: { mode: b.mode },
    })
  }
}

/** A bathroom calculation, as the enquiry read embeds it (docs/calculator.md "Staff read"). */
const calculation = {
  id: '6f1c2a8e-3b4d-4e5f-8a9b-0c1d2e3f4a5b',
  created_at: '2026-12-08T19:40:00Z',
  rate_version: 1,
  job: 'one_room',
  answers: { job: 'one_room' },
  lines: [
    {
      type: 'bathroom',
      label: 'Bathroom',
      m2: 5,
      size: 'typical',
      parts: [
        'Strip out the old room',
        'Plumbing',
        'New suite and fittings',
        'Wall tiles',
        'Floor',
        'Plaster, paint and making good',
      ].map((label, n) => ({ key: `p${n}`, label })),
      left_out: ['Electrics and lighting'],
    },
  ],
  industry_low_eur: 9500,
  industry_high_eur: 14000,
  q3_low_eur: 9000,
  q3_high_eur: 13000,
  shown_low_eur: 9000,
  shown_high_eur: 13000,
  source: 'calculator',
  calculator_rate_versions: {
    checked_month: '2026-12-01',
    rates: (seedRateVersions()[0]?.rates ?? {}) as unknown,
  },
}

function seed(world: StaffWorld) {
  world.now = Date.parse(NOW)
  const withCalc = enquiry(
    'e-calc01',
    'Aoife Sample',
    '2026-12-08T19:45:00Z',
    { calculation_id: calculation.id, calculations: calculation, status: 'contacted' },
    { project_type: 'bathroom' },
  )
  book(world, withCalc, [{ id: 'b-visit1', start: '2026-12-11T10:00:00Z', mode: 'on_site' }])
  const callBack = enquiry(
    'e-call01',
    'Brian Example',
    '2026-12-10T08:30:00Z',
    {
      contact_requested_at: '2026-12-10T08:35:00Z',
      contact_request_reason: 'No suitable time online',
      site_details: null,
    },
    { appointment_preference: 'phone', site_street: '', project_type: 'kitchen' },
  )
  const fresh = enquiry('e-new001', 'Ciara Test', '2026-12-09T16:00:00Z', {}, { location: 'Bray' })
  const call = enquiry(
    'e-phone1',
    'Declan Sample',
    '2026-12-07T10:00:00Z',
    { status: 'contacted', site_details: null },
    { appointment_preference: 'phone', site_street: '', project_type: 'whole_home' },
  )
  book(world, call, [{ id: 'b-call01', start: '2026-12-10T14:00:00Z', mode: 'phone' }])
  const quoted = enquiry('e-quote1', 'Eimear Example', '2026-11-25T10:00:00Z', {
    outcome: 'quoted',
    quote_amount: 18450,
    quote_date: '2026-12-04',
    status: 'contacted',
  })
  const won = enquiry('e-won001', 'Fiona Test', '2026-11-10T10:00:00Z', {
    outcome: 'won',
    quote_amount: 21000,
    quote_date: '2026-11-20',
    outcome_value: 20500,
    won_date: '2026-11-28',
  })
  const later = enquiry('e-next01', 'Gerry Sample', '2026-12-05T10:00:00Z', { status: 'contacted' })
  book(world, later, [{ id: 'b-next01', start: '2026-12-15T11:00:00Z', mode: 'on_site' }])
  world.tables.enquiries = [callBack, fresh, withCalc, call, later, quoted, won]
  world.tables.form_versions = publishedForms.map((f) => ({
    form_id: f.formId,
    version: f.version,
    schema: f,
  }))
  world.tables.job_stages = []
  world.tables.calendar_connections = ['u-staff', 'u-admin'].map((id) => ({
    staff_user_id: id,
    status: 'connected',
    google_email: 'calendar@example.com',
    calendar_id: 'primary',
    connected_at: '2026-11-20T10:00:00Z',
    last_success_at: '2026-12-10T09:55:00Z',
    last_error: null,
    last_error_at: null,
  }))
  const hours = Object.fromEntries(['1', '2', '3', '4', '5'].map((d) => [d, [['09:00', '17:00']]]))
  world.tables.staff_availability = ['u-staff', 'u-admin'].map((id) => ({
    staff_user_id: id,
    working_hours: hours,
    min_notice_minutes: 1440,
    horizon_days: 21,
    daily_visit_limit: 3,
    calls_per_visit: 2,
    slot_step_minutes: 30,
  }))
  world.tables.calculator_rate_versions = seedRateVersions()
}

async function open(page: Page, who: 'staff' | 'admin', path: string, j?: Journey) {
  const world = staffWorld()
  seed(world)
  await page.clock.setFixedTime(new Date(NOW))
  await installFakeStaff(page, world)
  await page.goto(path)
  await expect(page.getByLabel('Email')).toBeVisible()
  if (j) {
    await page.getByLabel('Email').fill('staff@example.com')
    await j.shot(page, 'sign-in', 'Sign in', 'Staff sign in with their own email and password.')
  }
  if (who === 'admin') await signIn(page, 'admin@example.com', 'correct horse battery staple')
  else await signIn(page, 'staff@example.com', 'another long password')
  return world
}

test('staff-enquiry', async ({ page }) => {
  const j = new Journey({
    id: 'staff-enquiry',
    title: 'Working an enquiry in the staff console',
    description:
      'From sign-in to the enquiry list grouped by whose move it is, then one enquiry with its site visit booked and what the customer saw on the price calculator, recording an outcome on a quoted job, and the appointments agenda.',
    surface: 'staff console',
    order: 4,
  })
  await open(page, 'staff', '/#/', j)
  await expect(page.getByRole('region', { name: /^Your move/ })).toBeVisible()
  await j.shot(
    page,
    'enquiry-list',
    'Enquiries',
    'The list is grouped by whose move it is, each row with what happened and when it is due.',
  )
  await page.getByRole('link', { name: /Aoife Sample/ }).click()
  await expect(page.getByRole('region', { name: 'What they saw on the calculator' })).toBeVisible()
  await j.shot(
    page,
    'enquiry',
    'An enquiry with a booked visit',
    'Before the visit, Dad sees the booking, the one next step, and the range the customer saw on the price calculator.',
  )
  const sheet = await openActions(page)
  await expect(sheet).toContainText('On the calculator')
  await j.shot(
    page,
    'other-actions',
    'Other actions',
    'The other actions sit in a sheet, with the calculator range in one line at the top.',
  )
  await page.keyboard.press('Escape')
  // An outcome: the quoted job is won (a booked visit offers no result until it has happened).
  await page.getByRole('link', { name: 'All enquiries' }).click()
  await page.getByRole('link', { name: /Eimear Example/ }).click()
  const won = await chooseAction(page, /^Mark won/)
  await won.getByLabel('Agreed value (€, incl. VAT)').fill('18,000')
  await won.getByLabel('Date won').fill('2026-12-10')
  await j.shot(
    page,
    'mark-won',
    'Record an outcome',
    'A quoted job is marked won with the agreed value and the date; lost asks for a reason instead.',
  )
  await won.getByRole('button', { name: 'Save as won' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await j.shot(
    page,
    'won',
    'Won',
    'The enquiry now shows the result, and the job plan becomes its next step.',
  )
  await page.getByRole('link', { name: 'Appointments' }).click()
  await expect(page.getByRole('heading', { name: 'Appointments', level: 1 })).toBeVisible()
  await j.shot(
    page,
    'appointments',
    'Appointments',
    'Calls and site visits by day, in Irish time, with one-tap ring and directions.',
  )
  j.write()
})

test('staff-settings', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const j = new Journey({
    id: 'staff-settings',
    title: 'Settings an admin uses',
    description:
      'Booking hours with the daily capacity (visits per day and calls per unused visit), the price calculator rates with a worked example per room type and the customer comparison switch, campaign links, and the report.',
    surface: 'staff console',
    order: 5,
  })
  const world = await open(page, 'admin', '/#/settings')
  await expect(page.getByLabel('Visits per day')).toBeVisible()
  await expect(page.getByLabel('Calls per unused visit')).toBeVisible()
  await j.shot(
    page,
    'settings',
    'Settings and booking hours',
    'Working hours, notice and the shared daily capacity: visits per day and how many calls take a visit’s place.',
  )

  await page.getByRole('link', { name: /^Price calculator/ }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Price calculator' })).toBeVisible()
  await j.shot(
    page,
    'calculator-rates',
    'Price calculator rates',
    'One fold per room type, each summary saying Q3’s percentage and the typical range customers are shown.',
  )
  const fold = (name: string) =>
    page.locator('details').filter({ has: page.locator('summary', { hasText: name }) })
  await fold('Bathroom').locator('summary').click()
  await j.shot(
    page,
    'calculator-bathroom',
    'A room type’s figures',
    'Every figure is an input, with a worked example that changes as they type.',
  )
  await fold('Bathroom').locator('summary').click()
  await fold('History').locator('summary').click()
  await page.getByRole('switch', { name: 'Show the industry comparison to customers' }).check()
  await j.shot(
    page,
    'calculator-switch-history',
    'Comparison switch and history',
    'The switch says what customers will then see; saving makes a new version, listed in the history.',
  )

  await page.goto('/#/settings/campaigns')
  await page.getByRole('button', { name: 'New campaign' }).click()
  await page.getByLabel('Name', { exact: true }).fill('Spring Kitchens 2027')
  await page.getByLabel('Where the link lands').selectOption('/enquire')
  await page.getByRole('button', { name: 'Create campaign' }).click()
  const card = page.getByRole('region', { name: 'Spring Kitchens 2027' })
  await card.getByLabel('New creative').fill('Reel 1: before and after')
  await card.getByRole('button', { name: 'Add', exact: true }).click()
  await card.getByLabel('Creative (utm_content)').selectOption('reel-1-before-and-after')
  await j.shot(
    page,
    'campaigns',
    'Campaigns',
    'Tagged links for each campaign and ad, so the report can count where enquiries came from.',
  )

  world.funnel = [
    {
      campaign: 'spring-kitchens',
      enquiries: 14,
      booked: 9,
      attended: 7,
      won: 2,
      cancelled: 1,
      no_shows: 1,
      won_value: 41000,
    },
    {
      campaign: '(unknown)',
      enquiries: 6,
      booked: 3,
      attended: 3,
      won: 1,
      cancelled: 0,
      no_shows: 0,
      won_value: 18000,
    },
  ]
  const row = (dim: string, key: string, over: Record<string, unknown> = {}) => ({
    dim,
    key,
    sessions: 240,
    chose: 150,
    saved: 36,
    booked: 24,
    attended: 20,
    suitable_attended: 18,
    chased: 3,
    quoted: 9,
    won: 3,
    won_value: 59000,
    median_to_saved_seconds: 260,
    median_to_booked_seconds: 520,
    ...over,
  })
  world.pilot = {
    counted_from: '2026-11-27T12:00:00Z',
    rows: [
      row('all', 'all'),
      row('version', '3'),
      row('route', 'phone', { sessions: 140, saved: 20, booked: 14 }),
      row('route', 'on_site', { sessions: 100, saved: 16, booked: 10 }),
      row('campaign', 'spring-kitchens', { sessions: 180 }),
    ],
    headline: { instagram_sessions: 180, instagram_suitable_attended: 12 },
  }
  await page.getByRole('link', { name: 'Report' }).click()
  await page.getByLabel('From').fill('2026-11-01')
  await page.getByLabel('To').fill('2026-12-31')
  await expect(page.getByRole('region', { name: 'Pilot measures' })).toBeVisible()
  await j.shot(
    page,
    'report',
    'Report',
    'Enquiries to booked, attended and won, overall and by campaign, with cost where spend is entered.',
  )
  j.write()
})
