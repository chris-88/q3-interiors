import { expect, test, type Page } from '@playwright/test'
import { publishedForms } from '../src/forms/published.ts'
import moreJobs from '../supabase/functions/_shared/calculator-room-types-2026-12-09.json' with { type: 'json' }
import { seedRateVersions } from './fake-calculator'
import { installFakeStaff, nowCard, openActions, signIn, staffWorld } from './fake-staff'

/*
 * "What they saw on the calculator" (price calculator slice 2, part A): on the enquiry page under
 * the now card and in the actions sheet, from the calculation embed (docs/calculator.md "Staff
 * read"). Fake backend only, sample people. SCREENSHOTS_DIR keeps the screenshots.
 */

const NOW = '2026-12-09T15:00:00Z'

const shot = async (page: Page, name: string) => {
  const width = page.viewportSize()?.width ?? 390
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  const dir = process.env.SCREENSHOTS_DIR
  if (dir) await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true })
}

/** The rate table as stored (part of version 1), embedded under the calculation. */
const rates = {
  room_types: [
    {
      key: 'bathroom',
      label: 'Bathroom',
      sizes: [
        { key: 'small', label: 'Small', m2: 3 },
        { key: 'typical', label: 'Typical', m2: 5 },
        { key: 'large', label: 'Large', m2: 8 },
      ],
      parts: [
        'strip_out',
        'plumbing',
        'suite',
        'electrics',
        'wall_tiles',
        'floor',
        'plaster_paint',
      ].map((key) => ({ key, label: key, default_on: true })),
      call_note: 'Ask what fittings they have in mind; the range assumes mid-range fittings.',
    },
  ],
  whole_home: { levels: [{ key: 'full', label: 'Full' }], call_note: null },
}

const calculation = {
  id: '6f1c2a8e-3b4d-4e5f-8a9b-0c1d2e3f4a5b',
  created_at: '2026-12-09T11:00:00Z',
  rate_version: 1,
  job: 'one_room',
  answers: { job: 'one_room', rooms: [{ type: 'bathroom', size: { preset: 'typical' } }] },
  lines: [
    {
      type: 'bathroom',
      label: 'Bathroom',
      m2: 5,
      size: 'typical',
      shown: { low_eur: 9000, high_eur: 13000 },
      industry: { low_eur: 9500, high_eur: 14000 },
      parts: [
        ['strip_out', 'Strip out the old room'],
        ['plumbing', 'Plumbing'],
        ['suite', 'New suite and fittings'],
        ['wall_tiles', 'Wall tiles'],
        ['floor', 'Floor'],
        ['plaster_paint', 'Plaster, paint and making good'],
      ].map(([key, label]) => ({
        key,
        label,
        low_eur: 1000,
        high_eur: 1500,
        industry_low_eur: 1050,
        industry_high_eur: 1600,
      })),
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
  utm_source: 'q3website',
  utm_medium: 'referral',
  utm_campaign: null,
  utm_content: 'calculator',
  utm_term: null,
  calculator_rate_versions: { checked_month: '2026-12-01', rates },
}

function enquiry(id: string, name: string, calc: unknown) {
  return {
    id,
    reference: `Q3-${id.slice(2, 8).toUpperCase()}`,
    status: 'new',
    status_reason: null,
    form_id: 'enquiry',
    form_version: 3,
    submitted_at: '2026-12-09T11:05:00Z',
    updated_at: '2026-12-09T11:05:00Z',
    answers: {
      appointment_preference: 'phone',
      project_type: 'bathroom',
      location: 'Dublin 8',
      name,
      email: `${name.split(' ')[0]?.toLowerCase()}@example.com`,
      phone: '087 765 4321',
    },
    marketing_opt_in: false,
    marketing_opt_in_at: null,
    site_details: null,
    site_details_form_version: null,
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
    enquiry_attribution: null,
    enquiry_events: [],
    bookings: [] as unknown[],
    estimates: [] as unknown[],
    quotes: [] as unknown[],
    calculation_id: calc ? calculation.id : null,
    calculations: calc,
  }
}

async function open(page: Page, path: string) {
  const world = staffWorld()
  world.tables.enquiries = [
    enquiry('e-calc01', 'Aoife Sample', calculation),
    enquiry('e-calc02', 'Brian Example', null),
    enquiry('e-calc04', 'Dara Sample', {
      ...calculation,
      qualify_answers: [
        ['where', 'Where is the home?', 'dublin', 'Dublin'],
        ['home', 'Whose home is it?', 'rent', 'I rent it'],
        ['start', 'When would you like the work to start?', '3m', 'In the next 3 months'],
        [
          'budget',
          'Is the range you saw about what you planned to spend?',
          'yes',
          'Yes, about that',
        ],
      ].map(([question, question_label, answer, answer_label]) => ({
        question,
        question_label,
        answer,
        answer_label,
      })),
      qualify_outcome: 'no',
      qualify_reason: 'rent',
      qualified_at: '2026-12-09T11:01:00Z',
    }),
    enquiry('e-calc03', 'Ciara Test', {
      created_at: '2026-12-08T09:00:00Z',
      job: 'several_rooms',
      // A room type and a level this build does not know, a line it cannot read, no ranges but one.
      lines: [
        {
          type: 'garden_room',
          label: 'Garden room',
          m2: 12,
          size: 'roomy',
          parts: [{ key: 'deck', label: 'Deck' }],
          left_out: [],
        },
        { type: 'whole_home', m2: 80, level: 'luxury' },
        42,
      ],
      shown_low_eur: 20000,
      shown_high_eur: 30000,
      calculator_rate_versions: null,
    }),
  ]
  world.tables.bookings = []
  world.tables.form_versions = publishedForms.map((f) => ({
    form_id: f.formId,
    version: f.version,
    schema: f,
  }))
  await page.clock.setFixedTime(new Date(NOW))
  await installFakeStaff(page, world)
  await page.goto(path)
  await signIn(page, 'staff@example.com', 'another long password')
}

const block = (page: Page) => page.getByRole('region', { name: 'What they saw on the calculator' })

test('before ringing: what they chose, the range shown, both figures and a line for the call', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await open(page, '/#/enquiries/e-calc01')
  await expect(nowCard(page)).toBeVisible()
  await expect(block(page).getByRole('listitem')).toHaveText([
    'Bathroom, typical size (about 5 m²), 6 of 7 usual parts; left out: electrics and lighting',
  ])
  await expect(block(page)).toContainText(
    'Shown €9,000 to €13,000, VAT included, on 9 Dec (rates checked December 2026)',
  )
  await expect(block(page)).toContainText('Industry €9,500 to €14,000 · Q3 €9,000 to €13,000')
  await expect(block(page)).toContainText(
    'Ask what fittings they have in mind; the range assumes mid-range fittings.',
  )
  await expect(block(page)).not.toContainText('could not be read')
  // Under the now card, and on the first screen at 390 x 844 with the bar.
  const card = await nowCard(page).boundingBox()
  const box = await block(page).boundingBox()
  expect(box!.y).toBeGreaterThan(card!.y)
  await page.evaluate(() => window.scrollTo(0, 0))
  expect(box!.y + box!.height).toBeLessThanOrEqual(844)
  await shot(page, 'calculator-seen-390')
  const dir = process.env.SCREENSHOTS_DIR
  if (dir) await page.screenshot({ path: `${dir}/calculator-seen-390.fold.png` })

  // In the sheet for the next step too, in one line.
  const sheet = await openActions(page)
  await expect(sheet).toContainText('On the calculator: Bathroom, shown €9,000 to €13,000')
  await shot(page, 'calculator-seen-sheet-390')
})

test('nothing without a calculation; one with unknown options and missing fields still reads', async ({
  page,
}) => {
  await open(page, '/#/enquiries/e-calc02')
  await expect(nowCard(page)).toBeVisible()
  await expect(block(page)).toHaveCount(0)
  const sheet = await openActions(page)
  await expect(sheet).not.toContainText('On the calculator')
  await page.keyboard.press('Escape')

  await page.goto('/#/enquiries/e-calc03')
  await expect(block(page).getByRole('listitem')).toHaveText([
    'Garden room, roomy size (about 12 m²), 1 part',
    'Whole home renovation, Luxury level, about 80 m²',
  ])
  await expect(block(page)).toContainText('Shown €20,000 to €30,000, VAT included, on 8 Dec')
  await expect(block(page)).toContainText('Some of this calculation could not be read.')
  await expect(block(page)).toContainText(
    'Ask what they have in mind; the guide is typical prices, not our price for their job.',
  )
  await shot(page, 'calculator-seen-unknown-390')
})

// ---------------------------------------------------------------------------------------------
// Settings > Price calculator (admins; part B)
// ---------------------------------------------------------------------------------------------

async function openSettings(page: Page, who: 'admin' | 'staff' = 'admin') {
  const world = staffWorld()
  world.tables.calculator_rate_versions = seedRateVersions()
  await page.clock.setFixedTime(new Date(NOW))
  await installFakeStaff(page, world)
  await page.goto('/#/settings/calculator')
  if (who === 'admin') await signIn(page, 'admin@example.com', 'correct horse battery staple')
  else await signIn(page, 'staff@example.com', 'another long password')
  return world
}

const fold = (page: Page, name: string) =>
  page.locator('details').filter({ has: page.locator('summary', { hasText: name }) })

test('admins: every figure an input, a live worked example, rules before saving, and a new version', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const world = await openSettings(page)
  await expect(page.getByRole('heading', { level: 1, name: 'Price calculator' })).toBeVisible()
  await expect(
    page.getByText(/^Version 1, last changed .* by Migration\. Saving makes a new version/),
  ).toBeVisible()
  // One fold per room type, with Q3's percentage and the typical range in its summary.
  await expect(fold(page, 'Bathroom').locator('summary')).toContainText(
    '5% under · €9,000 to €13,000',
  )
  await expect(page.locator('details[open]')).toHaveCount(0)
  await shot(page, 'calculator-settings-390')

  const bath = fold(page, 'Bathroom')
  await bath.locator('summary').click()
  const example = bath.getByText('Worked example').locator('..')
  await expect(example).toContainText('Typical bathroom, about 5 m², all 7 parts')
  await expect(example).toContainText('Industry: €9,500 to €13,500')
  await expect(example).toContainText('Q3 (5% under): €9,000 to €13,000')
  await expect(example).toContainText('The customer is shown €9,000 to €13,000')
  await expect(bath.getByLabel('Small')).toHaveValue('3')
  await expect(bath.getByLabel('Fixed, low (€)').nth(1)).toHaveValue('1400')

  // A change shows in the example before it is saved.
  await bath.getByLabel("Q3's percentage against the industry figure").fill('-10')
  await expect(example).toContainText('Q3 (10% under): €8,500 to €12,000')
  // A broken rule is named in the fold and stops the save; nothing is sent.
  await bath.getByLabel('Fixed, low (€)').nth(1).fill('2500')
  await expect(bath.getByRole('alert')).toContainText(
    'Bathroom, Plumbing: the low figure is above the high one.',
  )
  await bath.getByLabel('Fixed, high (€)').nth(0).fill('lots')
  await expect(bath.getByText('Enter a number, for example 1200.')).toBeVisible()
  await page.getByRole('button', { name: 'Save as version 2' }).click()
  await expect(page.getByText('Not saved. Correct these first:')).toBeVisible()
  expect(world.rpcCalls.filter((c) => c.name === 'save_calculator_rates')).toHaveLength(0)
  await bath.getByLabel('Fixed, low (€)').nth(1).fill('1500')
  await bath.getByLabel('Fixed, high (€)').nth(0).fill('900')
  // A part off to start: the example follows.
  await bath.getByRole('checkbox', { name: /^On to start ?: Electrics and lighting$/ }).uncheck()
  await expect(example).toContainText('Typical bathroom, about 5 m², 6 of 7 parts')
  await shot(page, 'calculator-settings-bathroom-390')

  // What customers see: the checked month and the comparison switch, with what it means.
  const sw = page.getByRole('switch', { name: 'Show the industry comparison to customers' })
  await expect(sw).not.toBeChecked()
  await expect(page.getByText(/^Off: customers see Q3’s range only\. When on/)).toBeVisible()
  await sw.check()
  await expect(page.getByText(/^On: customers see the industry range beside Q3’s/)).toBeVisible()
  await expect(example).toContainText(', and the industry')
  await page.getByLabel('Why the change (optional, kept in the history)').fill('Plumbing up')

  await page.getByRole('button', { name: 'Save as version 2' }).click()
  await expect(
    page.getByText('Saved as version 2. The calculator uses it from the next price worked out.'),
  ).toBeVisible()
  const call = world.rpcCalls.find((c) => c.name === 'save_calculator_rates')?.body as Record<
    string,
    unknown
  >
  expect(call).toMatchObject({
    p_base_version: 1,
    p_checked_month: '2026-12-01',
    p_show_industry: true,
    p_note: 'Plumbing up',
  })
  const saved = call.p_rates as {
    room_types: { q3_percent: number; parts: Record<string, unknown>[] }[]
  }
  expect(saved.room_types[0]?.q3_percent).toBe(-10)
  expect(saved.room_types[0]?.parts[1]).toMatchObject({ key: 'plumbing', fixed_low_eur: 1500 })
  expect(saved.room_types[0]?.parts[3]).toMatchObject({ key: 'electrics', default_on: false })
  await expect(page.getByText(/^Version 2, last changed .* by Chris Admin\./)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Save as version 3' })).toBeDisabled()
  await fold(page, 'History').locator('summary').click()
  await expect(
    page.getByRole('list', { name: 'Versions, newest first' }).getByRole('listitem'),
  ).toHaveCount(2)
  await expect(page.getByRole('list', { name: 'Versions, newest first' })).toContainText(
    'Plumbing up',
  )
})

test('someone saved meanwhile: the newest rates load and what was typed is kept', async ({
  page,
}) => {
  const world = await openSettings(page)
  const bath = fold(page, 'Bathroom')
  await bath.locator('summary').click()
  await bath.getByLabel("Q3's percentage against the industry figure").fill('-7.5')
  // Another admin saves version 2 behind this screen's back.
  const versions = world.tables.calculator_rate_versions as Record<string, unknown>[]
  versions.push({ ...versions[0]!, version: 2, created_by_name: 'Another Admin', note: null })
  await page.getByRole('button', { name: 'Save as version 2' }).click()
  await expect(page.getByText('Someone saved the rates since you opened them.')).toBeVisible()
  await page.getByRole('button', { name: 'Load the newest rates and keep my changes' }).click()
  await expect(page.getByText(/^Version 2, last changed .* by Another Admin\./)).toBeVisible()
  await expect(bath.getByLabel("Q3's percentage against the industry figure")).toHaveValue('-7.5')
  await page.getByRole('button', { name: 'Save as version 3' }).click()
  await expect(page.getByText('Saved as version 3.')).toBeVisible()
})

test('the server’s refusal is shown in the fold it names', async ({ page }) => {
  const world = await openSettings(page)
  // The server also checks a percentage the screen lets through as a number (here forced).
  await page.route('**/rest/v1/rpc/save_calculator_rates', (route) =>
    route.fulfill({
      status: 400,
      contentType: 'application/json',
      body: JSON.stringify({
        code: '22023',
        message: 'Kitchen, Floor: the low figure is above the high one.',
      }),
    }),
  )
  await page.getByLabel('Why the change (optional, kept in the history)').fill('Try')
  await page.getByRole('button', { name: 'Save as version 2' }).click()
  await expect(fold(page, 'Kitchen').locator('summary')).toContainText('1 problem')
  await fold(page, 'Kitchen').locator('summary').click()
  await expect(fold(page, 'Kitchen').getByRole('alert')).toContainText(
    'Kitchen, Floor: the low figure is above the high one.',
  )
  expect(world.rpcCalls.length).toBeGreaterThan(0)
})

test('staff see "Admins only" and no link to the price calculator settings', async ({ page }) => {
  await openSettings(page, 'staff')
  await expect(page.getByRole('heading', { name: 'Admins only' })).toBeVisible()
  await page.goto('/#/settings')
  await expect(page.getByRole('link', { name: /Price calculator/ })).toHaveCount(0)
})

test('extension, attic and garage conversion get their own folds, with no code for them', async ({
  page,
}) => {
  const world = staffWorld()
  // Version 2 as the migration makes it: version 1 with the three jobs added.
  const [v1] = seedRateVersions()
  const rates = v1!.rates as { room_types: unknown[] }
  world.tables.calculator_rate_versions = [
    v1!,
    {
      ...v1!,
      version: 2,
      rates: { ...rates, room_types: [...rates.room_types, ...structuredClone(moreJobs)] },
      note: 'Added extension, attic conversion and garage conversion',
      created_at: '2026-12-11T10:00:00+00:00',
    },
  ]
  await page.clock.setFixedTime(new Date(NOW))
  await installFakeStaff(page, world)
  await page.goto('/#/settings/calculator')
  await signIn(page, 'admin@example.com', 'correct horse battery staple')
  await expect(page.getByText(/^Version 2, last changed/)).toBeVisible()
  await expect(fold(page, 'Extension').locator('summary')).toContainText(
    '5% under · €64,000 to €81,000',
  )
  await expect(fold(page, 'Attic conversion').locator('summary')).toContainText('5% under')
  await expect(fold(page, 'Garage conversion').locator('summary')).toContainText('5% under')
  await fold(page, 'Extension').locator('summary').click()
  await expect(fold(page, 'Extension')).toContainText('Typical extension, about 25 m²')
  await expect(fold(page, 'Extension')).not.toContainText('parts,')
  await shot(page, 'calculator-settings-more-jobs-390')
})

test('the four answers after the result, the outcome, and "Booked anyway" after a no', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await open(page, '/#/enquiries/e-calc04')
  const answers = block(page).getByRole('definition')
  await expect(answers).toHaveText([
    'Dublin',
    'I rent it',
    'In the next 3 months',
    'Yes, about that',
  ])
  await expect(block(page).getByRole('term').first()).toHaveText('Where is the home?')
  await expect(block(page)).toContainText('Did not qualify: they rent the home')
  await expect(block(page)).toContainText('Booked anyway')
  await shot(page, 'calculator-seen-qualify-390')
  const sheet = await openActions(page)
  await expect(sheet).toContainText(
    'On the calculator: Bathroom, shown €9,000 to €13,000 · booked anyway',
  )
  await page.keyboard.press('Escape')
  // An enquiry whose calculation has no answers shows nothing about the questions.
  await page.goto('/#/enquiries/e-calc01')
  await expect(block(page)).toBeVisible()
  await expect(block(page).getByRole('term')).toHaveCount(0)
  await expect(block(page)).not.toContainText('qualify')
  await expect(block(page)).not.toContainText('Booked anyway')
})
