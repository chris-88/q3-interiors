import { expect, test, type Page } from '@playwright/test'
import { publishedForms } from '../src/forms/published.ts'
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
