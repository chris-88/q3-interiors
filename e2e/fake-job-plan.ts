// The job plan's functions in the fake staff backend, with the server's rules in short (see
// supabase/migrations/20261201100000_job_plan.sql and 20261204100000_job_steps.sql). Tables live
// in world.tables: stage_templates, job_stages, job_steps, job_materials, products, tradespeople.
type Row = Record<string, unknown>
type Tables = Record<string, unknown[]>
export type PlanReply = { status: number; body: unknown }

const tidy = (v: unknown) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '')
const bad = (message: string): PlanReply => ({ status: 400, body: { code: '22023', message } })
const missing = (message: string): PlanReply => ({ status: 404, body: { code: 'P0002', message } })
const ok = (body: unknown = null): PlanReply => ({ status: 200, body })

/**
 * The usual steps of a template stage, as seeded by 20261204110000_stage_template_steps_seed.sql
 * (matched by stage name across job types). "Plastering" is left empty here on purpose, so a
 * stage with no usual steps is tested too.
 */
const TEMPLATE_STEPS: Record<string, string[]> = {
  'Strip out': [
    'Water and power off',
    'Protect floors and the way through',
    'Take out the old fittings',
    'Strip tiles and boards back',
    'Clear the waste to the skip',
  ],
  'First fix plumbing': [
    'Water off and drained down',
    'Run new feeds to the fittings',
    'Move the waste for the new positions',
    'Pressure test before tiling',
  ],
  Tiling: [
    'Prime the walls and floor',
    'Set out the first row',
    'Tile the floor',
    'Tile the walls',
    'Grout and seal',
  ],
  Sanitaryware: [
    'Fit the toilet',
    'Fit the vanity and tap',
    'Fit the shower valve',
    'Silicone',
    'Test for leaks',
  ],
  'Painting and finish': [
    'Fill and sand',
    'Mist coat on new plaster',
    'Two coats on walls and ceiling',
    'Gloss the woodwork',
    'Clean down and snag',
  ],
}

/** The usual stages a fake world starts with (a few types are enough for the tests). */
export const STAGE_TEMPLATES: Row[] = [
  [
    'bathroom',
    ['Strip out', 'First fix plumbing', 'Tiling', 'Sanitaryware', 'Painting and finish'],
  ],
  [
    'kitchen',
    [
      'Strip out',
      'First fix plumbing and electrics',
      'Units and worktop',
      'Tiling',
      'Painting and finish',
    ],
  ],
  [
    null,
    ['Strip out', 'First fix', 'Plastering', 'Finishes', 'Second fix', 'Painting and snagging'],
  ],
].flatMap(([type, names], t) =>
  (names as string[]).map((name, i) => ({
    project_type: type,
    name,
    position: t * 100 + i,
    steps: TEMPLATE_STEPS[name] ?? [],
  })),
)

export function jobPlanRpc(
  tables: Tables,
  fn: string,
  b: Row,
  actor: { active: boolean; display_name: string },
): PlanReply | null {
  const list = (name: string) => (tables[name] ??= []) as Row[]
  const stages = list('job_stages')
  const lines = list('job_materials')
  const steps = list('job_steps')
  const products = list('products')
  const people = list('tradespeople')
  const enquiries = list('enquiries')
  const n = () => `${fn}-${stages.length + lines.length + products.length + people.length + 1}`
  const event = (enquiryId: unknown, kind: string, detail: string) => {
    const e = enquiries.find((x) => x.id === enquiryId)
    if (!e) return
    const events = (e.enquiry_events ?? []) as Row[]
    e.enquiry_events = [
      {
        id: events.length + 900,
        kind,
        detail,
        from_status: null,
        to_status: null,
        reason: null,
        actor_name: actor.display_name,
        created_at: new Date().toISOString(),
      },
      ...events,
    ]
  }
  const sortStages = () => stages.sort((a, b) => Number(a.position) - Number(b.position))
  const stage = () => stages.find((s) => s.id === b.p_stage_id)
  const line = () => lines.find((l) => l.id === b.p_line_id)
  const step = () => steps.find((x) => x.id === b.p_step_id)
  // A step's text as the server takes it: tidied, 2 to 120 characters, else null (22023).
  const stepText = (v: unknown) => {
    const t = tidy(v)
    return t.length >= 2 && t.length <= 120 ? t : null
  }

  const known = [
    'start_job_plan',
    'add_job_stage',
    'rename_job_stage',
    'move_job_stage',
    'remove_job_stage',
    'set_job_stage_done',
    'set_job_stage_tradesperson',
    'add_tradesperson',
    'update_tradesperson',
    'archive_tradesperson',
    'add_product',
    'update_product',
    'archive_product',
    'add_job_material',
    'update_job_material',
    'set_job_material_got',
    'remove_job_material',
    'find_products',
    'add_job_steps',
    'add_job_step',
    'rename_job_step',
    'move_job_step',
    'set_job_step_done',
    'remove_job_step',
  ]
  if (!known.includes(fn)) return null
  if (!actor.active) return { status: 403, body: { code: '42501', message: 'not allowed' } }

  switch (fn) {
    case 'start_job_plan': {
      const e = enquiries.find((x) => x.id === b.p_enquiry_id)
      if (!e) return missing('enquiry not found')
      if (e.outcome !== 'won') return bad('job not won')
      const have = stages.filter((s) => s.enquiry_id === e.id)
      if (have.length) return ok(have.length)
      const answers = (e.answers ?? {}) as Row
      const templates = list('stage_templates')
      const own = templates.filter((t) => t.project_type === answers.project_type)
      const use = own.length ? own : templates.filter((t) => t.project_type === null)
      use.forEach((t, i) =>
        stages.push({
          id: `stage-${stages.length + 1}`,
          enquiry_id: e.id,
          name: t.name,
          position: i + 1,
          done_at: null,
          tradesperson_id: null,
        }),
      )
      event(e.id, 'plan_started', `${use.length} stages`)
      return ok(use.length)
    }
    case 'add_job_stage': {
      const name = tidy(b.p_name)
      if (!name || name.length > 60) return bad('stage name')
      const mine = stages.filter((s) => s.enquiry_id === b.p_enquiry_id)
      const id = `stage-${stages.length + 1}`
      stages.push({
        id,
        enquiry_id: b.p_enquiry_id,
        name,
        position: Math.max(0, ...mine.map((s) => Number(s.position))) + 1,
        done_at: null,
        tradesperson_id: null,
      })
      return ok(id)
    }
    case 'rename_job_stage': {
      const s = stage()
      if (!s) return missing('stage not found')
      const name = tidy(b.p_name)
      if (!name || name.length > 60) return bad('stage name')
      s.name = name
      return ok()
    }
    case 'move_job_stage': {
      const s = stage()
      if (!s) return missing('stage not found')
      const mine = stages
        .filter((x) => x.enquiry_id === s.enquiry_id)
        .sort((a, c) => Number(a.position) - Number(c.position))
      const other = mine[mine.indexOf(s) + Number(b.p_by)]
      if (other) [s.position, other.position] = [other.position, s.position]
      sortStages()
      return ok()
    }
    case 'remove_job_stage': {
      const s = stage()
      if (!s) return missing('stage not found')
      stages.splice(stages.indexOf(s), 1)
      tables.job_materials = lines.filter((l) => l.stage_id !== s.id)
      tables.job_steps = steps.filter((x) => x.stage_id !== s.id)
      return ok()
    }
    case 'set_job_stage_done': {
      const s = stage()
      if (!s) return missing('stage not found')
      if (b.p_done && !s.done_at) {
        s.done_at = new Date().toISOString()
        event(s.enquiry_id, 'stage_done', `${String(s.name)} done`)
      } else if (!b.p_done) s.done_at = null
      return ok()
    }
    case 'set_job_stage_tradesperson': {
      const s = stage()
      if (!s) return missing('stage not found')
      if (b.p_tradesperson_id && !people.some((p) => p.id === b.p_tradesperson_id))
        return missing('tradesperson not found')
      s.tradesperson_id = b.p_tradesperson_id ?? null
      return ok()
    }
    case 'add_tradesperson': {
      const name = tidy(b.p_name)
      if (!name || name.length > 80) return bad('tradesperson')
      const same = people.find((p) => String(p.name).toLowerCase() === name.toLowerCase())
      if (same) {
        same.archived_at = null
        return ok(same.id)
      }
      const id = `person-${people.length + 1}`
      people.push({
        id,
        name,
        trade: tidy(b.p_trade) || null,
        phone: tidy(b.p_phone) || null,
        archived_at: null,
      })
      people.sort((a, c) => String(a.name).localeCompare(String(c.name)))
      return ok(id)
    }
    case 'update_tradesperson': {
      const p = people.find((x) => x.id === b.p_id)
      if (!p) return missing('tradesperson not found')
      const name = tidy(b.p_name)
      if (!name) return bad('tradesperson')
      Object.assign(p, { name, trade: tidy(b.p_trade) || null, phone: tidy(b.p_phone) || null })
      return ok()
    }
    case 'archive_tradesperson': {
      const p = people.find((x) => x.id === b.p_id)
      if (!p) return missing('tradesperson not found')
      p.archived_at = b.p_archived ? (p.archived_at ?? new Date().toISOString()) : null
      return ok()
    }
    case 'add_product': {
      const name = tidy(b.p_name)
      const price = Number(b.p_price_cents)
      if (name.length < 2 || name.length > 200 || !Number.isInteger(price) || price < 0)
        return bad('product')
      // Own names are one per name in any case; catalogue names may repeat.
      const same = products.find(
        (p) => !p.source && String(p.name).toLowerCase() === name.toLowerCase(),
      )
      if (same) {
        same.archived_at = null
        return ok(same.id)
      }
      const id = `product-${n()}`
      products.push({
        id,
        name,
        unit: tidy(b.p_unit) || 'each',
        price_cents: price,
        supplier: tidy(b.p_supplier) || null,
        archived_at: null,
      })
      products.sort((a, c) => String(a.name).localeCompare(String(c.name)))
      return ok(id)
    }
    case 'update_product': {
      const p = products.find((x) => x.id === b.p_id)
      if (!p) return missing('product not found')
      const name = tidy(b.p_name)
      const price = Number(b.p_price_cents)
      if (name.length < 2 || !Number.isInteger(price) || price < 0) return bad('product')
      // A changed price on a catalogue product is remembered, so imports keep it.
      if (p.source && price !== p.price_cents) p.price_edited_at = new Date().toISOString()
      Object.assign(p, {
        name,
        unit: tidy(b.p_unit) || 'each',
        price_cents: price,
        supplier: tidy(b.p_supplier) || null,
      })
      return ok()
    }
    case 'find_products': {
      // The server's search in short (20261202100000_product_catalogue.sql): every word in the
      // name or starting the SKU; used on a job first, then own, then catalogue; then the match.
      const q = tidy(b.p_query).toLowerCase()
      const words = q ? q.split(' ').slice(0, 8) : []
      const first = words[0] ?? ''
      const filter = String(b.p_filter ?? 'all')
      const used = (id: unknown) => lines.filter((l) => l.product_id === id).length
      const rank = (r: Row) => {
        const name = String(r.name).toLowerCase()
        const sku = String(r.supplier_sku ?? '').toLowerCase()
        if (!q) return 3
        if (name === q || sku === q) return 0
        if (name.startsWith(q)) return 1
        if (name.split(' ').some((w) => w.startsWith(first))) return 2
        return 3
      }
      const hits = products
        .filter((r) => b.p_archived || !r.archived_at)
        .filter((r) =>
          words.every(
            (w) =>
              String(r.name).toLowerCase().includes(w) ||
              String(r.supplier_sku ?? '')
                .toLowerCase()
                .startsWith(w),
          ),
        )
        .map((r): Row & { source: unknown; uses: number; rank: number } => ({
          ...r,
          source: r.source ?? null,
          uses: used(r.id),
          rank: rank(r),
        }))
        .filter((r) =>
          filter === 'all'
            ? true
            : filter === 'mine'
              ? !r.source
              : filter === 'used'
                ? r.uses > 0
                : filter === 'mine_used'
                  ? !r.source || r.uses > 0
                  : r.source === filter,
        )
        .sort(
          (a, c) =>
            Number(c.uses > 0) - Number(a.uses > 0) ||
            Number(!c.source) - Number(!a.source) ||
            a.rank - c.rank ||
            String(a.name).toLowerCase().localeCompare(String(c.name).toLowerCase()),
        )
      const limit = Number(b.p_limit ?? 20)
      const offset = Number(b.p_offset ?? 0)
      return ok(
        hits
          .slice(offset, offset + limit)
          .map(({ rank: _rank, ...r }) => ({ ...r, total: hits.length })),
      )
    }
    case 'archive_product': {
      const p = products.find((x) => x.id === b.p_id)
      if (!p) return missing('product not found')
      p.archived_at = b.p_archived ? (p.archived_at ?? new Date().toISOString()) : null
      return ok()
    }
    case 'add_job_material': {
      const s = stage()
      if (!s) return missing('stage not found')
      const p = products.find((x) => x.id === b.p_product_id)
      if (!p) return missing('product not found')
      const qty = b.p_quantity == null ? 1 : Number(b.p_quantity)
      if (!(qty > 0)) return bad('line')
      const id = `line-${lines.length + 1}-${n()}`
      // The snapshot: the line keeps the product's name, unit and price as they are now.
      lines.push({
        id,
        enquiry_id: s.enquiry_id,
        stage_id: s.id,
        product_id: p.id,
        name: p.name,
        quantity: qty,
        unit: tidy(b.p_unit) || p.unit,
        price_cents: b.p_price_cents == null ? p.price_cents : Number(b.p_price_cents),
        got_at: null,
        position: lines.length + 1,
      })
      return ok(id)
    }
    case 'update_job_material': {
      const l = line()
      if (!l) return missing('line not found')
      const qty = Number(b.p_quantity)
      if (!(qty > 0) || !tidy(b.p_unit) || !Number.isInteger(Number(b.p_price_cents)))
        return bad('line')
      Object.assign(l, {
        quantity: qty,
        unit: tidy(b.p_unit),
        price_cents: Number(b.p_price_cents),
      })
      return ok()
    }
    case 'set_job_material_got': {
      const l = line()
      if (!l) return missing('line not found')
      l.got_at = b.p_got ? (l.got_at ?? new Date().toISOString()) : null
      return ok()
    }
    case 'add_job_steps':
    case 'add_job_step': {
      const texts = fn === 'add_job_step' ? [b.p_text] : (b.p_texts as unknown[] | null)
      if (!Array.isArray(texts) || texts.length === 0 || texts.length > 40) return bad('steps')
      const s = stage()
      if (!s) return missing('stage not found')
      const tidied = texts.map(stepText)
      // All or nothing, as in the one transaction on the server.
      if (tidied.some((t) => t === null)) return bad('step text')
      let next = Math.max(
        0,
        ...steps.filter((x) => x.stage_id === s.id).map((x) => Number(x.position)),
      )
      const ids = tidied.map((text) => {
        const id = `step-${steps.length + 1}-${n()}`
        steps.push({
          id,
          enquiry_id: s.enquiry_id,
          stage_id: s.id,
          text,
          position: ++next,
          done_at: null,
          done_by_name: null,
          created_at: new Date().toISOString(),
        })
        return id
      })
      return ok(fn === 'add_job_step' ? ids[0] : ids)
    }
    case 'rename_job_step': {
      const text = stepText(b.p_text)
      if (!text) return bad('step text')
      const x = step()
      if (!x) return missing('step not found')
      x.text = text
      return ok()
    }
    case 'move_job_step': {
      if (b.p_by !== 1 && b.p_by !== -1) return bad('move')
      const x = step()
      if (!x) return missing('step not found')
      const mine = steps
        .filter((y) => y.stage_id === x.stage_id)
        .sort((a, c) => Number(a.position) - Number(c.position))
      const other = mine[mine.indexOf(x) + Number(b.p_by)]
      if (other) [x.position, other.position] = [other.position, x.position]
      return ok()
    }
    case 'set_job_step_done': {
      if (typeof b.p_done !== 'boolean') return bad('done')
      const x = step()
      if (!x) return missing('step not found')
      x.done_at = b.p_done ? (x.done_at ?? new Date().toISOString()) : null
      x.done_by_name = b.p_done ? (x.done_by_name ?? actor.display_name) : null
      return ok()
    }
    case 'remove_job_step': {
      const x = step()
      if (!x) return missing('step not found')
      steps.splice(steps.indexOf(x), 1)
      return ok()
    }
    case 'remove_job_material': {
      const l = line()
      if (!l) return missing('line not found')
      lines.splice(lines.indexOf(l), 1)
      return ok()
    }
  }
  return null
}
