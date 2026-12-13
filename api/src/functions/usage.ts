import { app, HttpRequest, HttpResponseInit } from '@azure/functions'
import { CLIENT_EVENTS, record } from '../shared/events'
import { parseReport } from '../shared/usage'

// A full report is twenty small events; anything near this size is not one.
const MAX_BODY_BYTES = 4_000

/**
 * Take the usage events a device has queued. Always 204 once the body parses:
 * the client drops what it sent either way, and there is nothing to tell a
 * caller about which events were allowed.
 */
async function report(req: HttpRequest): Promise<HttpResponseInit> {
  // Another site's page can only send this content type after a CORS preflight,
  // which nothing here answers — so reports come from this origin, or from
  // something that isn't a browser.
  if (!req.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
    return { status: 415 }
  }

  let body: unknown
  try {
    const text = await req.text()
    if (text.length > MAX_BODY_BYTES) return { status: 413 }
    body = JSON.parse(text)
  } catch {
    return { status: 400 }
  }

  const events = parseReport(body, CLIENT_EVENTS)
  if (events.length > 0) await record(...events)
  return { status: 204 }
}

app.http('usage', {
  methods: ['POST'],
  authLevel: 'anonymous',
  route: 'usage',
  handler: report,
})
