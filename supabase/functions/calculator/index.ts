// The homeowner price calculator on q3interiors.ie (contract: docs/calculator.md). Called from the
// website with the anon key (the router's JWT check); `config` and `calculate`. The rates never
// leave the server. Logs never include request bodies. The caller's address is used only as a
// keyed hash for the limit.
import { handleCalculator, MAX_BODY_BYTES, originAllowed } from '../_shared/calculator.ts'
import { calculatorDb } from '../_shared/db.ts'
import { callerHash, json, readJson } from '../_shared/runtime.ts'

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204 })
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405)
  if (!originAllowed(req.headers.get('origin'))) return json({ error: 'origin_not_allowed' }, 403)
  const read = await readJson(req, MAX_BODY_BYTES)
  if (!read.ok)
    return json({ error: read.status === 413 ? 'too_large' : 'bad_request' }, read.status)
  try {
    const result = await handleCalculator(read.body, {
      db: calculatorDb(await callerHash(req)),
      newId: () => crypto.randomUUID(),
    })
    return json(result.body, result.status)
  } catch (error) {
    console.error('calculator failed:', error instanceof Error ? error.message : 'unknown error')
    return json({ error: 'server_error' }, 500)
  }
})
