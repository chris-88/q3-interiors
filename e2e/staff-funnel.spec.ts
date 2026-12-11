import { expect, test, type Page } from '@playwright/test'
import { installFakeStaff, signIn, staffWorld } from './fake-staff'

/*
 * The Report's Funnel section: the total as a list of steps with "x of y, z%", too few to say,
 * the reasons and "Left their details" under Qualified, campaigns that open to the same list,
 * costs only for admins with spend, a table from 1024px. Fake backend, seeded counts.
 */

const shot = async (page: Page, name: string, width: number) => {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  const dir = process.env.SCREENSHOTS_DIR
  if (dir) await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true })
}

const row = (campaign: string, name: string | null, over: Record<string, number>) => ({
  campaign,
  name,
  saw_price: 0,
  answered: 0,
  qualified: 0,
  not_area: 0,
  not_rent: 0,
  not_timing: 0,
  not_budget: 0,
  left_details: 0,
  booked: 0,
  booked_call: 0,
  booked_visit: 0,
  booked_qualified: 0,
  booked_anyway: 0,
  booked_unanswered: 0,
  call_held: 0,
  estimate_sent: 0,
  quote_sent: 0,
  won: 0,
  booked_other: 0,
  booked_after: 0,
  ...over,
})

function seed() {
  const world = staffWorld()
  world.calculatorFunnel = [
    row('spring', 'Spring kitchens', {
      saw_price: 120,
      answered: 100,
      qualified: 52,
      not_area: 18,
      not_rent: 8,
      not_timing: 14,
      not_budget: 8,
      left_details: 6,
      booked: 36,
      booked_call: 33,
      booked_visit: 4,
      booked_qualified: 34,
      booked_anyway: 2,
      call_held: 25,
      estimate_sent: 10,
      quote_sent: 4,
      won: 1,
      booked_other: 3,
      booked_after: 1,
      booked_other_phone: 2,
    }),
    row('(unknown)', null, {
      saw_price: 20,
      answered: 20,
      qualified: 10,
      not_timing: 6,
      not_budget: 4,
      left_details: 1,
      booked: 6,
      booked_call: 6,
      booked_qualified: 5,
      booked_anyway: 1,
      call_held: 3,
      booked_other: 2,
    }),
  ]
  world.phoneFunnel = {
    taps: 31,
    taps_by_page: [
      { path: '/', count: 20 },
      { path: '/our-work/fairview/', count: 11 },
    ],
    taps_by_campaign: [
      { campaign: 'spring', count: 9 },
      { campaign: '(unknown)', count: 22 },
    ],
    enquiries: 25,
    call_held: 25,
    visit_links_shared: 21,
    visits_booked: 12,
    estimate_sent: 6,
    quote_sent: 2,
    won: 1,
  }
  world.tables.campaigns = [
    {
      id: 'k1',
      name: 'Spring kitchens',
      slug: 'spring',
      utm_source: 'instagram',
      utm_medium: 'paid',
      landing_route: '/',
      notes: null,
      archived_at: null,
      link_used_at: null,
      created_at: '2026-11-01T10:00:00Z',
    },
  ]
  world.tables.campaign_spend = [
    {
      id: 's1',
      campaign_id: 'k1',
      spent_on: new Date().toISOString().slice(0, 10),
      amount_cents: 52000,
      note: null,
      created_by_name: 'Chris Admin',
    },
  ]
  return world
}

for (const [label, size] of [
  ['390', { width: 390, height: 844 }],
  ['1280', { width: 1280, height: 900 }],
] as const) {
  test(`the funnel at ${label}: steps, shares, reasons, campaigns, costs for admins`, async ({
    page,
  }) => {
    await page.setViewportSize(size)
    await installFakeStaff(page, seed())
    await page.goto('/#/report')
    await signIn(page, 'admin@example.com', 'correct horse battery staple')
    const section = page.getByRole('region', { name: 'Funnel' })
    await expect(section.getByRole('heading', { level: 2, name: 'Funnel' })).toBeVisible()
    await expect(section).toContainText('Clicks on the ad itself are in Meta, not here.')
    await expect(section).toContainText('the website records no visits')
    if (size.width < 1024) {
      const all = section.getByRole('region', { name: 'All campaigns' })
      const steps = all.locator('ol > li')
      await expect(steps).toHaveCount(8)
      await expect(steps.nth(0)).toContainText('Saw a price140')
      await expect(steps.nth(1)).toContainText('120 of 140, 86%')
      await expect(steps.nth(2)).toContainText('62 of 120, 52%')
      await expect(steps.nth(2)).toContainText('Did not qualify58')
      await expect(steps.nth(2)).toContainText('Left their details7')
      await expect(steps.nth(3)).toContainText('39 of 62 who qualified, 63%')
      await expect(steps.nth(3)).toContainText('Booked anyway3')
      await expect(steps.nth(6)).toContainText('4 of 10, too few to say')
      await expect(all).toContainText('Booked, not through the calculator5')
      await expect(all).toContainText('Cost per qualified lead')
      // A campaign opens to the same list.
      const spring = section.locator('details').filter({ hasText: 'Spring kitchens (spring)' })
      await expect(spring.locator('summary')).toContainText('120 saw a price · 36 booked')
      await spring.locator('summary').click()
      await expect(spring).toContainText('Cost per qualified lead€10.00')
      await expect(spring).toContainText('Cost per booking€14.44')
      const none = section.locator('details').filter({ hasText: 'No campaign' })
      await none.locator('summary').click()
      await expect(none).not.toContainText('Cost per')
    } else {
      const table = section.getByRole('table')
      await expect(
        table.getByRole('columnheader', { name: 'Spring kitchens (spring)' }),
      ).toBeVisible()
      await expect(table.getByRole('row', { name: /^Saw a price/ })).toContainText('140')
      await expect(table.getByRole('row', { name: /^Left their details/ })).toContainText('7')
      await expect(table.getByRole('row', { name: /^Qualified/ })).toContainText('62 of 120, 52%')
      await expect(table.getByRole('row', { name: /^Cost per qualified lead/ })).toContainText(
        '€10.00',
      )
    }
    // The phone line: taps and phone enquiries side by side, then followed through.
    const phone = section.getByRole('region', { name: 'Phone' })
    await expect(phone).toContainText('cannot be matched person to person')
    await expect(phone).toContainText('Call now taps31')
    await expect(phone).toContainText('Phone enquiries added25')
    await expect(phone).toContainText('Home page20')
    await expect(phone).toContainText('spring9')
    await expect(phone).toContainText('Visit link shared21')
    await expect(phone).toContainText('12 of 21, 57%')
    await expect(section).toContainText('of which phone enquiries')
    await shot(page, `funnel-${label}`, size.width)
  })
}

test('staff see the counts without costs; an empty range says so', async ({ page }) => {
  const world = seed()
  await installFakeStaff(page, world)
  await page.goto('/#/report')
  await signIn(page, 'staff@example.com', 'another long password')
  const section = page.getByRole('region', { name: 'Funnel' })
  await expect(section.getByRole('region', { name: 'All campaigns' })).toContainText(
    'Saw a price140',
  )
  await expect(section).not.toContainText('Cost per')
  world.calculatorFunnel = []
  await page.getByLabel('From').fill('2026-01-01')
  await expect(section).toContainText('Nobody saw a price in this range.')
})
