import { expect, test, type Page } from '@playwright/test'
import { publishedForms } from '../src/forms/published.ts'
import { STAGE_TEMPLATES } from './fake-job-plan'
import {
  installFakeStaff,
  nowCard,
  openFold,
  primaryAction,
  signIn,
  type StaffWorld,
  staffWorld,
} from './fake-staff'

/*
 * The job plan: start from the job type's stages; the summary (Stages: Next up and one row per
 * stage; To get: what is left to buy, one tap and Undo); a screen per stage (Done, Who, Materials,
 * previous and next, rename / move / remove in a sheet); reuse a product on a second job after its
 * usual price changed; from 1024px the list and the stage side by side and the Table tab. Fake
 * backend only, sample people. SCREENSHOTS_DIR keeps the screenshots.
 */

const NOW = '2026-11-28T12:00:00Z'

const shot = async (page: Page, name: string) => {
  const width = page.viewportSize()?.width ?? 390
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  const dir = process.env.SCREENSHOTS_DIR
  if (dir) await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true })
}

function enquiry(id: string, name: string, over: Record<string, unknown> = {}) {
  return {
    id,
    reference: `Q3-${id.slice(2, 8).toUpperCase()}`,
    status: 'contacted',
    status_reason: null,
    form_id: 'enquiry',
    form_version: 2,
    submitted_at: '2026-11-10T10:00:00Z',
    updated_at: '2026-11-10T10:00:00Z',
    answers: {
      appointment_preference: 'on_site',
      project_type: 'bathroom',
      location: 'Dublin 8',
      name,
      email: `${name.split(' ')[0]?.toLowerCase()}@example.com`,
      phone: '087 765 4321',
      site_street: '12 Example Road',
    },
    marketing_opt_in: false,
    marketing_opt_in_at: null,
    site_details: { site_address: '12 Example Road, Dublin 8' },
    site_details_form_version: 1,
    contact_requested_at: null,
    contact_request_reason: null,
    added_after_booking_at: null,
    prepare_details: null,
    prepare_form_version: null,
    outcome: 'won',
    outcome_value: 12000,
    outcome_reason: null,
    outcome_note: null,
    quote_amount: 12000,
    quote_date: '2026-11-20',
    won_date: '2026-11-25',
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
    ...over,
  }
}

function seed(world: StaffWorld) {
  world.tables.enquiries = [
    enquiry('e-plan01', 'Aoife Sample'),
    enquiry('e-plan02', 'Brian Example'),
    enquiry('e-open01', 'Ciara Test', { outcome: 'quoted', won_date: null, outcome_value: null }),
  ]
  world.tables.bookings = []
  world.tables.form_versions = publishedForms.map((f) => ({
    form_id: f.formId,
    version: f.version,
    schema: f,
  }))
  world.tables.stage_templates = STAGE_TEMPLATES.map((t) => ({ ...t }))
  world.tables.job_stages = []
  world.tables.job_materials = []
  world.tables.products = [
    {
      id: 'product-grout',
      name: 'Grout white',
      unit: 'bag',
      price_cents: 1200,
      supplier: null,
      archived_at: null,
    },
  ]
  world.tables.tradespeople = []
}

/** A few supplier catalogue rows (prices VAT included), beside his own. */
function seedCatalogue(world: StaffWorld) {
  const cat = (sku: string, name: string, price: number, category: string) => ({
    id: `cat-${sku}`,
    name,
    unit: 'each',
    price_cents: price,
    supplier: 'Goodwins',
    archived_at: null,
    source: 'goodwins',
    supplier_sku: sku,
    source_url: `https://www.goodwins.example/products/${sku}.html`,
    category,
    supplier_price_cents: price,
    price_edited_at: null,
  })
  world.tables.products = [
    ...(world.tables.products ?? []),
    {
      id: 'product-own-cement',
      name: 'White cement',
      unit: 'bag',
      price_cents: 1150,
      supplier: null,
      archived_at: null,
    },
    cat('0011011', "O'Brien Premium White Cement 25kg Bag", 1280, 'Building > Cement'),
    cat('0011016', 'Hydrated Lime 25Kg', 1375, 'Building > Cement'),
    cat('6000710', 'K Post Setting Cement (Postmix) 20kg', 935, 'Building > Cement Mixes'),
  ]
}

async function open(page: Page, path: string) {
  const world = staffWorld()
  seed(world)
  await page.clock.setFixedTime(new Date(NOW))
  await installFakeStaff(page, world)
  await page.goto(path)
  await signIn(page, 'staff@example.com', 'another long password')
  return world
}

/** The plan's stage rows (a link each: "Tiling , to come: …"). */
const stageRows = (page: Page) => page.getByRole('list', { name: 'Stages' }).getByRole('link')
const stageRow = (page: Page, name: string) =>
  page.getByRole('list', { name: 'Stages' }).getByRole('link', { name: new RegExp(`^${name} ?,`) })

/** From the summary to a stage's own screen. */
async function openStage(page: Page, name: string) {
  await stageRow(page, name).click()
  await expect(page.getByRole('heading', { level: 1, name })).toBeFocused()
}

async function startPlan(page: Page) {
  await page
    .getByRole('region', { name: 'Actions' })
    .getByRole('button', { name: 'Start the plan' })
    .click()
  await expect(stageRow(page, 'Tiling')).toBeVisible()
}

async function addNewProduct(
  page: Page,
  stageName: string,
  name: string,
  price: string,
  unit: string,
  quantity = '1',
) {
  await page.getByLabel(`Add a material to ${stageName}`).fill(name)
  await page.getByRole('button', { name: `Add “${name}” as new` }).click()
  // The quantity is asked as the item goes in.
  await expect(page.getByLabel('Quantity')).toBeFocused()
  await page.getByLabel('Quantity').fill(quantity)
  await page.getByLabel('Price each (€)').fill(price)
  await page.getByRole('radio', { name: unit, exact: true }).check({ force: true })
  await page.getByRole('button', { name: 'Save and add' }).click()
}

test('a won job: start the plan, open a stage, add materials and a tradesperson, got it, done', async ({
  page,
}) => {
  const world = await open(page, '/#/enquiries/e-plan01')
  // The won job's one action is its plan; the fold says it is not started.
  await expect(primaryAction(page)).toHaveText('Open the job plan')
  await expect(page.locator('#fold-plan summary')).toContainText('Not started')
  await primaryAction(page).click()

  await expect(page).toHaveURL(/#\/enquiries\/e-plan01\/plan$/)
  await expect(page.getByRole('heading', { level: 1, name: 'Job plan' })).toBeFocused()
  await expect(
    page.getByRole('list', { name: 'The usual stages' }).getByRole('listitem'),
  ).toHaveText(['Strip out', 'First fix plumbing', 'Tiling', 'Sanitaryware', 'Painting and finish'])
  await shot(page, 'plan-start-390')
  await startPlan(page)
  expect(world.rpcCalls.find((c) => c.name === 'start_job_plan')?.body).toEqual({
    p_enquiry_id: 'e-plan01',
  })

  // The summary: Next up, one row per stage in job order, nothing editable on it.
  await expect(page.getByRole('link', { name: /^Next up Strip out/ })).toBeVisible()
  await expect(stageRows(page)).toHaveCount(5)
  await expect(stageRow(page, 'Tiling')).toContainText(
    'No one yet · no steps yet · No materials yet',
  )
  await expect(page.getByRole('combobox')).toHaveCount(0)
  await expect(page.getByRole('textbox')).toHaveCount(0)
  for (const box of await stageRows(page).all())
    expect((await box.boundingBox())?.height).toBeGreaterThanOrEqual(72)
  await expect(page.getByText('€0 in all · 0 of 0 got · 0 of 5 stages done')).toBeVisible()

  // A stage's own screen, with an address of its own.
  await openStage(page, 'Tiling')
  await expect(page).toHaveURL(/#\/enquiries\/e-plan01\/plan\/stage-3$/)
  await expect(page.getByText('Stage 3 of 5')).toBeVisible()

  // Search the product list as he types: the match first, then "Add … as new".
  await page.getByLabel('Add a material to Tiling').fill('grou')
  await expect(page.getByRole('button', { name: /^Grout white/ })).toBeVisible()
  await page.getByRole('button', { name: /^Grout white/ }).click()
  // The new line opens asking the quantity; Enter saves it.
  await expect(page.getByLabel('Quantity')).toBeFocused()
  await page.getByLabel('Quantity').fill('2')
  await page.getByLabel('Quantity').press('Enter')
  const items = page.getByRole('list', { name: 'Materials for Tiling' })
  await expect(items).toContainText('2 bag × €12')

  // A new product: quantity, price and unit (as chips); saved to the list and to the stage.
  await addNewProduct(page, 'Tiling', 'Wall tile white', '24.50', 'm2', '12.5')
  await expect(items).toContainText('Wall tile white')
  await expect(items).toContainText('12.5 m2 × €24.50')
  await expect(items).toContainText('€306.25')
  const materials = page.getByRole('region', { name: 'Materials' })
  await expect(materials).toContainText('2 to get · €330.25')
  expect(world.rpcCalls.find((c) => c.name === 'add_product')?.body).toEqual({
    p_name: 'Wall tile white',
    p_unit: 'm2',
    p_price_cents: 2450,
    p_supplier: '',
  })

  // Who: a row that opens the picker in a sheet; someone new is added there and assigned.
  const who = page.getByRole('button', { name: /^Who No one yet/ })
  expect((await who.boundingBox())?.height).toBeGreaterThanOrEqual(56)
  await who.click()
  const sheet = page.getByRole('dialog', { name: 'Who does Tiling?' })
  // The people as one-tap rows, "Add someone new…" last.
  await sheet.getByRole('button', { name: /^Add someone new/ }).click()
  await expect(sheet.getByLabel('Name', { exact: true })).toBeFocused()
  await sheet.getByLabel('Name', { exact: true }).fill('Tom Sample')
  await sheet.getByLabel('Trade (optional)').fill('Tiler')
  await sheet.getByRole('button', { name: 'Save and assign' }).click()
  await expect(sheet).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^Who Tom Sample, Tiler/ })).toBeVisible()

  // Got it, and the stage done. Both ticks are 48px targets (the label around the box).
  const gotIt = page
    .locator('label')
    .filter({ has: page.getByRole('checkbox', { name: 'Got it: Grout white' }) })
  const gotBox = await gotIt.boundingBox()
  expect(gotBox?.width).toBeGreaterThanOrEqual(48)
  expect(gotBox?.height).toBeGreaterThanOrEqual(48)
  const doneBox = await page
    .locator('label')
    .filter({ has: page.getByRole('checkbox', { name: /^Done/ }) })
    .boundingBox()
  expect(doneBox?.width).toBeGreaterThanOrEqual(48)
  expect(doneBox?.height).toBeGreaterThanOrEqual(48)
  await page.getByRole('checkbox', { name: 'Got it: Grout white' }).check()
  // A got item folds into "Got (1)" at the end.
  await expect(items).not.toContainText('Grout white')
  await expect(page.getByText('Got (1)')).toBeVisible()
  await expect(materials).toContainText('1 to get · €306.25')
  await page.getByRole('checkbox', { name: /^Done/ }).check()
  await expect(page.getByRole('checkbox', { name: /^Done/ })).toBeChecked()
  expect(world.rpcCalls.filter((c) => c.name === 'set_job_stage_done').map((c) => c.body)).toEqual([
    { p_stage_id: 'stage-3', p_done: true },
  ])
  await shot(page, 'plan-stage-390')

  // Previous and next at the foot.
  const others = page.getByRole('navigation', { name: 'Other stages' })
  await others.getByRole('link', { name: 'Next stage: Sanitaryware' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Sanitaryware' })).toBeFocused()
  await others.getByRole('link', { name: 'Previous stage: Tiling' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Tiling' })).toBeFocused()

  // Back to the summary: the row says it is done, and by whom.
  await page.getByRole('link', { name: 'Job plan', exact: true }).click()
  // (The fake backend stamps the tick with Node's clock, so the date is not pinned.)
  await expect(stageRow(page, 'Tiling')).toContainText(/Done \d{1,2} \w{3} · Tom Sample/)
  await expect(page.getByRole('link', { name: /^Next up Strip out/ })).toBeVisible()
  await expect(page.getByText('€330.25 in all · 1 of 2 got · 1 of 5 stages done')).toBeVisible()

  // To get: only the item still to buy; one tap ticks it, with Undo.
  await page.getByRole('link', { name: 'To get · 1' }).click()
  await expect(page.getByText('1 item · €306.25')).toBeVisible()
  await expect(page.getByRole('region', { name: 'Tiling · Tom' })).toContainText('Wall tile white')
  // (A click: the row leaves the list as it is ticked.)
  await page.getByRole('checkbox', { name: 'Got it: Wall tile white' }).click()
  await expect(page.getByText('Everything is got.')).toBeVisible()
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(page.getByRole('checkbox', { name: 'Got it: Wall tile white' })).toBeVisible()
  expect(
    world.rpcCalls.filter((c) => c.name === 'set_job_material_got').map((c) => c.body),
  ).toEqual([
    { p_line_id: expect.any(String), p_got: true },
    { p_line_id: expect.any(String), p_got: true },
    { p_line_id: expect.any(String), p_got: false },
  ])
  await page.getByRole('link', { name: 'Stages', exact: true }).click()

  // Stages: add one, then on its screen move it up and rename it, from the sheet.
  await page.getByRole('button', { name: 'Add a stage' }).click()
  await page.getByLabel('Add a stage').fill('Snagging')
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await openStage(page, 'Snagging')
  await page.getByRole('button', { name: /^Rename, move or remove/ }).click()
  const change = page.getByRole('dialog', { name: 'Change Snagging' })
  await change.getByRole('button', { name: 'Move up' }).click()
  await expect(page.getByText('Stage 5 of 6')).toBeVisible()
  await change.getByLabel('Stage name').fill('Snagging list')
  await change.getByRole('button', { name: 'Rename' }).click()
  await expect(page.getByRole('dialog', { name: 'Change Snagging list' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('heading', { level: 1, name: 'Snagging list' })).toBeVisible()
  await page.getByRole('link', { name: 'Job plan', exact: true }).click()
  await expect(stageRows(page)).toHaveText([
    /^Strip out/,
    /^First fix plumbing/,
    /^Tiling/,
    /^Sanitaryware/,
    /^Snagging list/,
    /^Painting and finish/,
  ])

  // Back on the enquiry: the fold's summary and the history.
  await page.getByRole('link', { name: 'Back to Aoife Sample' }).click()
  await expect(page.locator('#fold-plan summary')).toContainText(
    'To get: 1 item · €306.25 · Next: Strip out',
  )
  await expect(nowCard(page)).toContainText('Result')
  await openFold(page, 'Plan')
  await expect(page.locator('#fold-plan')).toContainText('Tom Sample')

  // The list: a job on is under "Jobs on" with what is next, not under Finished.
  await page.getByRole('link', { name: 'All enquiries' }).click()
  const jobs = page.getByRole('region', { name: /^Jobs on/ })
  await expect(jobs.getByRole('link', { name: /Aoife Sample/ })).toContainText('Next: Strip out')
  await expect(jobs.getByRole('link', { name: /Brian Example/ })).toContainText('Plan not started')
  await expect(page.getByRole('link', { name: /^Finished/ })).toHaveText('Finished (0)')
  await shot(page, 'list-jobs-on-390')
  await page.getByRole('link', { name: /Aoife Sample/ }).click()
  await openFold(page, 'Notes and history')
  await expect(page.getByRole('region', { name: 'History' })).toContainText('Job plan started')
  await expect(page.getByRole('region', { name: 'History' })).toContainText('Tiling done')
})

test('removing a stage from its screen goes back to the plan', async ({ page }) => {
  const world = await open(page, '/#/enquiries/e-plan01/plan')
  await startPlan(page)
  await openStage(page, 'Sanitaryware')
  await page.getByRole('button', { name: /^Rename, move or remove/ }).click()
  await page.getByRole('button', { name: 'Remove stage' }).click()
  await page.getByRole('button', { name: 'Remove the stage' }).click()
  await expect(page).toHaveURL(/#\/enquiries\/e-plan01\/plan$/)
  await expect(stageRows(page)).toHaveCount(4)
  expect(world.rpcCalls.filter((c) => c.name === 'remove_job_stage')).toHaveLength(1)
  // An old link to it says so.
  await page.goto('/#/enquiries/e-plan01/plan/stage-4')
  await expect(page.getByText('This stage is no longer in the plan.')).toBeVisible()
})

test('the product list grows: reuse a product on a second job after its usual price changed', async ({
  page,
}) => {
  const world = await open(page, '/#/enquiries/e-plan01/plan')
  await startPlan(page)
  await openStage(page, 'Tiling')
  await addNewProduct(page, 'Tiling', 'Wall tile white', '24.50', 'm2')
  await expect(page.getByRole('list', { name: 'Materials for Tiling' })).toContainText('€24.50')

  // Settings > Product list: a new usual price for future jobs.
  await page.getByRole('link', { name: 'Job plan', exact: true }).click()
  await page.getByRole('link', { name: 'Your product list' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Product list' })).toBeVisible()
  const list = page.getByRole('list', { name: 'Products' })
  await list.getByRole('button', { name: 'Change Wall tile white' }).click()
  await expect(
    page.getByText('Jobs already planned keep the price they were planned at.'),
  ).toBeVisible()
  await page.getByLabel('Usual price each (€)').fill('26')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(list).toContainText('€26 / m2')
  await shot(page, 'products-390')

  // The second job: search, pick, and the new usual price.
  await page.goto('/#/enquiries/e-plan02/plan')
  await startPlan(page)
  await openStage(page, 'Tiling')
  await page.getByLabel('Add a material to Tiling').fill('wall')
  await page.getByRole('button', { name: /^Wall tile white/ }).click()
  await page.getByLabel('Quantity').press('Enter')
  await expect(page.getByRole('list', { name: 'Materials for Tiling' })).toContainText('1 m2 × €26')
  // No duplicate product was made.
  expect(world.rpcCalls.filter((c) => c.name === 'add_product')).toHaveLength(1)

  // The first job kept the price it was planned at.
  await page.goto('/#/enquiries/e-plan01/plan/stage-3')
  await expect(page.getByRole('list', { name: 'Materials for Tiling' })).toContainText(
    '1 m2 × €24.50',
  )
})

test('from 1024px: the stage list and the open stage side by side, and the Table tab; no plan before the job is won', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await open(page, '/#/enquiries/e-plan01/plan')
  await startPlan(page)
  // The next stage up is open beside the list.
  const pane = page.getByRole('region', { name: 'The open stage' })
  await expect(pane.getByRole('heading', { level: 2, name: 'Strip out' })).toBeVisible()
  await stageRow(page, 'Tiling').click()
  await expect(page).toHaveURL(/plan\/stage-3$/)
  await expect(stageRow(page, 'Tiling')).toHaveAttribute('aria-current', 'page')
  await expect(pane.getByRole('heading', { level: 2, name: 'Tiling' })).toBeVisible()
  await pane.getByLabel('Add a material to Tiling').fill('grout')
  await pane.getByRole('button', { name: /^Grout white/ }).click()
  await pane.getByLabel('Quantity').press('Enter')
  await expect(stageRow(page, 'Tiling')).toContainText('1 to get · €12')
  await shot(page, 'plan-1280')

  await page.getByRole('link', { name: 'Table', exact: true }).click()
  const table = page.getByRole('table', { name: /The job plan/ })
  await expect(table.getByRole('columnheader')).toHaveText([
    'Stage',
    'Item',
    'Qty',
    'Unit',
    'Price each',
    'Total',
    'Got it',
    'Tradesperson',
  ])
  await expect(table.getByRole('row').filter({ hasText: 'Grout white' })).toContainText('€12')
  await expect(table.getByRole('row').filter({ hasText: 'Job total' })).toContainText('€12')
  await shot(page, 'plan-table-1280')

  await page.goto('/#/enquiries/e-open01/plan')
  await expect(page.getByText('A plan starts once the job is won.')).toBeVisible()
  await page.goto('/#/enquiries/e-open01')
  await expect(page.locator('#fold-plan')).toHaveCount(0)
})

test('Tradespeople under Settings: add, change, archive', async ({ page }) => {
  await open(page, '/#/settings')
  await page.getByRole('link', { name: /^Tradespeople/ }).click()
  await page.getByRole('button', { name: 'Add a tradesperson' }).click()
  await page.getByLabel('Name').fill('Tom Sample')
  await page.getByLabel('Trade (optional)').fill('Plumber')
  await page.getByLabel('Phone (optional)').fill('087 000 0000')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  const list = page.getByRole('list', { name: 'Tradespeople' })
  await expect(list).toContainText('Plumber · 087 000 0000')
  await expect(list.getByRole('link', { name: 'Ring Tom Sample' })).toHaveAttribute(
    'href',
    'tel:0870000000',
  )
  await list.getByRole('button', { name: 'Archive Tom Sample' }).click()
  await expect(list).toHaveCount(0)
  await page.getByLabel('Show archived (1)').check()
  await expect(page.getByRole('list', { name: 'Tradespeople' })).toContainText(
    'Tom Sample (archived)',
  )
  await shot(page, 'tradespeople-390')
})

test('the catalogue: search in any word order, his own first, the supplier and inc VAT on catalogue rows; the list filter', async ({
  page,
}) => {
  const world = staffWorld()
  seed(world)
  seedCatalogue(world)
  await page.clock.setFixedTime(new Date(NOW))
  await installFakeStaff(page, world)
  await page.goto('/#/enquiries/e-plan01/plan')
  await signIn(page, 'staff@example.com', 'another long password')
  await startPlan(page)

  // Used on a job comes first: put the lime on Strip out.
  await openStage(page, 'Strip out')
  await page.getByLabel('Add a material to Strip out').fill('lime')
  await page.getByRole('button', { name: /^Hydrated Lime 25Kg/ }).click()
  await page.getByLabel('Quantity').press('Enter')
  await expect(page.getByRole('list', { name: 'Materials for Strip out' })).toContainText(
    '1 each × €13.75',
  )

  // "cement white": words in any order; his own first, then the catalogue, which says where from.
  await page.goto('/#/enquiries/e-plan01/plan/stage-3')
  await page.getByLabel('Add a material to Tiling').fill('cement white')
  const matches = page.getByRole('list', { name: 'Matches for cement white' })
  await expect(matches.getByRole('button')).toHaveText([
    /^White cement.*€11\.50 \/ bag/,
    /^O'Brien Premium White Cement 25kg Bag.*Building > Cement.*€12\.80 inc VAT · Goodwins/,
    'Add “cement white” as new',
  ])
  await page.getByLabel('Add a material to Tiling').fill('lime')
  await expect(
    page.getByRole('list', { name: 'Matches for lime' }).getByRole('button').first(),
  ).toContainText('Used before')
  await shot(page, 'plan-catalogue-search-390')

  // Settings > Product list: Mine and used by default (the catalogue does not bury his own).
  await page.goto('/#/settings/products')
  const list = page.getByRole('list', { name: 'Products' })
  await expect(page.getByRole('radio', { name: 'Mine and used' })).toBeChecked()
  await expect(list).toContainText('Hydrated Lime 25Kg')
  await expect(list).toContainText('White cement')
  await expect(list).not.toContainText("O'Brien")
  await page
    .locator('label')
    .filter({ hasText: /^Goodwins$/ })
    .click()
  await expect(list.getByRole('listitem')).toHaveCount(3)
  await expect(list).toContainText("O'Brien Premium White Cement 25kg Bag")
  const link = list.getByRole('link', { name: /View on Goodwins.*O'Brien/ })
  await expect(link).toHaveAttribute('target', '_blank')
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  await expect(list).toContainText('Building > Cement Mixes')
  await shot(page, 'products-goodwins-390')

  // Changing a catalogue price: his price kept, the supplier's shown beside it.
  await list.getByRole('button', { name: "Change O'Brien Premium White Cement 25kg Bag" }).click()
  await expect(page.getByText(/later Goodwins updates keep yours/)).toBeVisible()
  await page.getByLabel('Usual price each (€)').fill('11')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(list).toContainText('€11 / each, your price · Goodwins €12.80 inc VAT')
})

test('typing the next item while one is going in is never wiped', async ({ page }) => {
  const world = await open(page, '/#/enquiries/e-plan01/plan')
  // A slow save, so the typing lands while the item is still going in.
  world.planLineDelayMs = 1500
  await startPlan(page)
  await openStage(page, 'Tiling')
  const box = page.getByLabel('Add a material to Tiling')
  await box.fill('grout')
  await page.getByRole('button', { name: /^Grout white/ }).click()
  // Straight on, with no wait for the save.
  await box.pressSequentially('wall t')
  await expect(page.getByRole('list', { name: 'Materials for Tiling' })).toContainText(
    'Grout white',
  )
  await expect(box).toHaveValue('wall t')
  // He went on typing, so the new line does not take the focus from him.
  await expect(box).toBeFocused()
  await expect(page.getByLabel('Quantity')).not.toBeFocused()
  expect(world.rpcCalls.filter((c) => c.name === 'add_job_material')).toHaveLength(1)
})

/** A bathroom under way, as in the review's mock: six stages, four people, 18 materials, 6 got. */
function seedUnderWay(world: StaffWorld) {
  const person = (id: string, name: string, trade: string) => ({
    id,
    name,
    trade,
    phone: null,
    archived_at: null,
  })
  world.tables.tradespeople = [
    person('p-mick', 'Mick Example', 'Labourer'),
    person('p-pat', 'Pat Example', 'Plumber'),
    person('p-liam', 'Liam Sample', 'Electrician'),
    person('p-tom', 'Tom Sample', 'Tiler'),
  ]
  const stages: [string, string | null, string | null][] = [
    ['Strip out', 'p-mick', '2026-11-27T10:00:00Z'],
    ['First fix plumbing', 'p-pat', null],
    ['First fix electrics', 'p-liam', null],
    ['Tiling', 'p-tom', null],
    ['Sanitaryware', 'p-pat', null],
    ['Painting and finish', null, null],
  ]
  world.tables.job_stages = stages.map(([name, who, done], i) => ({
    id: `s-${i + 1}`,
    enquiry_id: 'e-plan01',
    name,
    position: i + 1,
    done_at: done,
    tradesperson_id: who,
  }))
  const lines: [number, string, number, string, number, boolean][] = [
    [1, 'Skip hire', 1, 'each', 26000, true],
    [1, 'Rubble sacks', 2, 'box', 1800, true],
    [1, 'Dust sheets', 4, 'each', 450, true],
    [2, 'Push-fit elbow 15mm', 10, 'each', 210, false],
    [2, 'Isolation valve 15mm', 4, 'each', 450, false],
    [2, 'Waste pipe 40mm', 2, 'length', 900, false],
    [2, 'Pipe clips 15mm', 1, 'bag', 600, true],
    [3, 'Extractor fan 100mm', 1, 'each', 6500, false],
    [3, 'Twin and earth 1.5mm', 1, 'box', 5200, false],
    [4, 'Floor tile grey', 4.5, 'm2', 3800, false],
    [4, 'Tile adhesive', 6, 'bag', 1850, false],
    [4, 'Grout white', 3, 'bag', 1200, false],
    [4, 'Tile trim', 8, 'length', 650, true],
    [5, 'Toilet close coupled', 1, 'each', 24000, false],
    [5, 'Vanity unit 600', 1, 'each', 31000, false],
    [5, 'Mixer tap', 1, 'each', 8900, true],
    [6, 'Emulsion white', 2, 'tin', 3400, false],
    [6, 'Caulk', 2, 'each', 650, false],
  ]
  world.tables.job_materials = lines.map(([stage, name, qty, unit, price, got], i) => ({
    id: `m-${i + 1}`,
    enquiry_id: 'e-plan01',
    stage_id: `s-${stage}`,
    product_id: null,
    name,
    quantity: qty,
    unit,
    price_cents: price,
    got_at: got ? '2026-11-27T12:00:00Z' : null,
    position: i + 1,
  }))
  const steps: [number, string, boolean][] = [
    [2, 'Water off and drained down', true],
    [2, 'Run new feeds to the vanity and toilet', false],
    [2, 'Move the waste for the new toilet position', false],
    [2, 'Pressure test before tiling', false],
    [3, 'Power off and isolate the circuit', false],
    [3, 'Run cables for lights and fan', false],
    [3, 'Test before boarding', false],
    [4, 'Prime the walls and floor', false],
    [4, 'Set out the first row', false],
    [4, 'Tile the floor', false],
    [4, 'Tile the walls', false],
    [4, 'Grout and seal', false],
  ]
  world.tables.job_steps = steps.map(([stage, text, done], i) => ({
    id: `k-${i + 1}`,
    enquiry_id: 'e-plan01',
    stage_id: `s-${stage}`,
    text,
    position: i + 1,
    done_at: done ? '2026-11-28T09:00:00Z' : null,
    done_by_name: done ? 'Sam Staff' : null,
  }))
}

test('a job under way at 390 x 844: every stage on one screen, To get, and a stage', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const world = staffWorld()
  seed(world)
  seedUnderWay(world)
  await page.clock.setFixedTime(new Date(NOW))
  await installFakeStaff(page, world)
  await page.goto('/#/enquiries/e-plan01/plan')
  await signIn(page, 'staff@example.com', 'another long password')

  await expect(page.getByRole('link', { name: /^Next up First fix plumbing/ })).toContainText(
    'Pat Example · 1 of 4 steps · 3 to get · €57',
  )
  await expect(stageRow(page, 'Strip out')).toContainText('Done 27 Nov · Mick Example')
  await expect(stageRow(page, 'Tiling')).toContainText('Tom · 0/5 steps · 3 to get')
  await expect(stageRow(page, 'Painting and finish')).toContainText(
    'No one yet · no steps yet · 2 to get',
  )
  await expect(page.getByText('6 of 18 got · 1 of 6 stages done')).toBeVisible()
  // The last stage row is on the first screen with no scroll.
  await page.evaluate(() => window.scrollTo(0, 0))
  await shot(page, 'plan-stages-390')
  const dir = process.env.SCREENSHOTS_DIR
  if (dir) await page.screenshot({ path: `${dir}/plan-stages-390.fold.png` })
  const last = await stageRow(page, 'Painting and finish').boundingBox()
  expect((last?.y ?? 9999) + (last?.height ?? 0)).toBeLessThanOrEqual(844)

  await page.getByRole('link', { name: 'To get · 12' }).click()
  await expect(page.getByText('12 items')).toBeVisible()
  await expect(page.getByRole('heading', { level: 2 })).toHaveText([
    'First fix plumbing · Pat',
    'First fix electrics · Liam',
    'Tiling · Tom',
    'Sanitaryware · Pat',
    'Painting and finish',
  ])
  await shot(page, 'plan-toget-390')

  await page.getByRole('link', { name: 'Stages', exact: true }).click()
  await openStage(page, 'First fix plumbing')
  await expect(page.getByText('Stage 2 of 6')).toBeVisible()
  await expect(page.getByRole('region', { name: 'Materials' })).toContainText('3 to get · €57')
  const steps = page.getByRole('region', { name: 'Steps' })
  await expect(steps).toContainText('1 of 4 done')
  // The ticked step folds into "Done (1)", as got materials fold into "Got (1)".
  await expect(
    page
      .getByRole('list', { name: 'Steps for First fix plumbing', exact: true })
      .getByRole('checkbox'),
  ).toHaveCount(3)
  await page.getByText('Done (1)').click()
  await expect(page.getByRole('list', { name: 'Done steps for First fix plumbing' })).toContainText(
    'Water off and drained down',
  )
  await expect(page.getByText('Got (1)')).toBeVisible()
  await shot(page, 'plan-stage-under-way-390')

  // Who in three taps from the summary: the stage row, Who, the person.
  await page.getByRole('link', { name: 'Job plan', exact: true }).click()
  // The € beside "to get" is what is still to get, on the row as in the stage's header.
  await expect(stageRow(page, 'Sanitaryware')).toContainText('2 to get · €550')
  await stageRow(page, 'Painting and finish').click()
  await page.getByRole('button', { name: /^Who No one yet/ }).click()
  await page
    .getByRole('dialog', { name: 'Who does Painting and finish?' })
    .getByRole('button', { name: /^Tom Sample/ })
    .click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^Who Tom Sample, Tiler/ })).toBeVisible()
  expect(
    world.rpcCalls.filter((c) => c.name === 'set_job_stage_tradesperson').map((c) => c.body),
  ).toEqual([{ p_stage_id: 's-6', p_tradesperson_id: 'p-tom' }])
})

test('steps: the usual ones offered and added, typed ones, ticked, changed, and the stage done', async ({
  page,
}) => {
  const world = await open(page, '/#/enquiries/e-plan01/plan')
  await startPlan(page)
  await expect(stageRow(page, 'Sanitaryware')).toContainText('No one yet · no steps yet')
  await openStage(page, 'Sanitaryware')

  // The usual steps are offered as chips; nothing is added until he taps.
  const usual = page.getByRole('list', { name: 'Usual steps for Sanitaryware' })
  await expect(usual.getByRole('button')).toHaveCount(5)
  expect(world.rpcCalls.filter((c) => c.name.includes('job_step'))).toHaveLength(0)
  await shot(page, 'plan-stage-usual-steps-390')
  // One chip adds that step; the rest are still offered, with Add all.
  await usual.getByRole('button', { name: /Seal round the bath and basin/ }).click()
  const list = page.getByRole('list', { name: 'Steps for Sanitaryware', exact: true })
  await expect(list.getByRole('listitem')).toHaveText(['Seal round the bath and basin'])
  await expect(usual.getByRole('button')).toHaveCount(4)
  await page.getByRole('button', { name: 'Add all 4' }).click()
  await expect(list.getByRole('listitem')).toHaveText([
    'Seal round the bath and basin',
    'Fit the toilet',
    'Fit the vanity and tap',
    'Fit the shower valve',
    'Test for leaks',
  ])
  await expect(usual).toHaveCount(0)
  expect(world.rpcCalls.filter((c) => c.name === 'add_job_steps').map((c) => c.body)).toEqual([
    { p_stage_id: 'stage-4', p_texts: ['Seal round the bath and basin'] },
    {
      p_stage_id: 'stage-4',
      p_texts: [
        'Fit the toilet',
        'Fit the vanity and tap',
        'Fit the shower valve',
        'Test for leaks',
      ],
    },
  ])
  const steps = page.getByRole('region', { name: 'Steps' })
  await expect(steps).toContainText('0 of 5 done')

  // A step typed: Enter adds it and keeps the box for the next one; too short is refused.
  const box = page.getByLabel('Add a step to Sanitaryware')
  await box.fill('x')
  await box.press('Enter')
  await expect(page.getByText('Write the step, for example')).toBeVisible()
  await box.fill('Box in   the pipes')
  await box.press('Enter')
  await expect(list).toContainText('Box in the pipes')
  await expect(box).toHaveValue('')
  await expect(box).toBeFocused()

  // Tick: one tap on a 48px row; the ticked step folds into "Done (1)".
  const toilet = list.locator('label').filter({ hasText: 'Fit the toilet' })
  expect((await toilet.boundingBox())?.height).toBeGreaterThanOrEqual(48)
  await toilet.click()
  await expect(steps).toContainText('1 of 6 done')
  await expect(list).not.toContainText('Fit the toilet')
  await expect(page.getByText('Done (1)')).toBeVisible()
  expect(world.rpcCalls.filter((c) => c.name === 'set_job_step_done').map((c) => c.body)).toEqual([
    { p_step_id: expect.any(String), p_done: true },
  ])

  // Change one: rename, move up; remove another with a confirm.
  await page.getByRole('button', { name: 'Change step: Box in the pipes' }).click()
  await expect(page.getByLabel('Step', { exact: true })).toBeFocused()
  await page.getByLabel('Step', { exact: true }).fill('Box in the waste pipe')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(list).toContainText('Box in the waste pipe')
  await page.getByRole('button', { name: 'Change step: Box in the waste pipe' }).click()
  await page.getByRole('button', { name: 'Move up' }).click()
  await page.getByRole('button', { name: 'Cancel' }).click()
  await expect(list.getByRole('listitem')).toHaveText([
    'Seal round the bath and basin',
    'Fit the vanity and tap',
    'Fit the shower valve',
    'Box in the waste pipe',
    'Test for leaks',
  ])
  await page.getByRole('button', { name: 'Change step: Test for leaks' }).click()
  await page.getByRole('button', { name: 'Remove', exact: true }).click()
  await page.getByRole('button', { name: 'Remove it' }).click()
  await expect(list).not.toContainText('Test for leaks')

  // Every step ticked: the screen offers to mark the stage done (never does it by itself).
  const toTick = [
    'Seal round the bath and basin',
    'Fit the vanity and tap',
    'Fit the shower valve',
    'Box in the waste pipe',
  ]
  for (const [n, name] of toTick.entries()) {
    await list.locator('label').filter({ hasText: name }).click()
    await expect(steps).toContainText(`${n + 2} of 5 done`)
  }
  // Ticked steps keep their own order in the fold; none is left open.
  await expect(list).toHaveCount(0)
  await page.getByText('Done (5)').click()
  await expect(
    page.getByRole('list', { name: 'Done steps for Sanitaryware' }).getByRole('listitem'),
  ).toHaveText([
    'Seal round the bath and basin',
    'Fit the toilet',
    'Fit the vanity and tap',
    'Fit the shower valve',
    'Box in the waste pipe',
  ])
  await expect(steps).toContainText('5 of 5 done')
  await expect(page.getByText('All steps done. Mark the stage done?')).toBeVisible()
  await expect(page.getByRole('checkbox', { name: /^Done/ })).not.toBeChecked()
  await shot(page, 'plan-stage-steps-390')
  await page.getByRole('button', { name: 'Mark Sanitaryware done' }).click()
  await expect(page.getByRole('checkbox', { name: /^Done/ })).toBeChecked()
  await expect(page.getByText('All steps done. Mark the stage done?')).toHaveCount(0)

  // The summary counts steps; a stage he renamed has no usual steps; Done never needs them.
  await page.getByRole('link', { name: 'Job plan', exact: true }).click()
  await expect(stageRow(page, 'Sanitaryware')).toContainText(/^Sanitaryware ?, done:Done/)
  await openStage(page, 'Tiling')
  await expect(page.getByRole('list', { name: 'Usual steps for Tiling' })).toBeVisible()
  await page.getByRole('checkbox', { name: /^Done/ }).check()
  await expect(page.getByRole('checkbox', { name: /^Done/ })).toBeChecked()
  await page.getByRole('link', { name: 'Job plan', exact: true }).click()
  await openStage(page, 'Strip out')
  await page.getByLabel('Add a step to Strip out').fill('Lift the old lino')
  await page.getByLabel('Add a step to Strip out').press('Enter')
  await expect(page.getByRole('list', { name: 'Usual steps for Strip out' })).toHaveCount(0)
  await page.getByRole('link', { name: 'Job plan', exact: true }).click()
  await expect(page.getByRole('link', { name: /^Next up Strip out/ })).toContainText('0 of 1 steps')
  await expect(stageRow(page, 'Strip out')).toContainText('0/1 steps')
})
