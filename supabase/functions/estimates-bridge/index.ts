// The bridge the Q3 estimating tool's backend calls (server to server, shared secret in
// x-q3-bridge-secret). Contract: docs/estimates-bridge.md. Logic: _shared/estimates-bridge.ts.
// No CORS: a request with an Origin header is refused. Nothing personal is logged.
import { bridgeStore } from '../_shared/db.ts'
import { handleBridge } from '../_shared/estimates-bridge.ts'
import { config, json } from '../_shared/runtime.ts'

Deno.serve(async (req) => {
  try {
    const result = await handleBridge(
      { method: req.method, headers: req.headers, body: () => req.json() },
      { secret: config.bridgeSecret, db: bridgeStore, appUrl: config.appUrl },
    )
    return json(result.body, result.status)
  } catch (error) {
    console.error('estimates-bridge failed:', error instanceof Error ? error.name : 'unknown error')
    return json({ error: 'server_error' }, 500)
  }
})
