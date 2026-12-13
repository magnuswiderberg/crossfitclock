import { sendUsage, type EventRules, type UsageEvent } from './usage'

/**
 * What the app may report about itself through POST /api/usage: the things that
 * happen on the device and never reach the server otherwise. Anyone can post
 * there, so every value is from a fixed set or a small range — the worst a
 * made-up report can do is inflate the count of a real event.
 *
 * `src/model/usage.ts` is the client side; the two must change together.
 */
const SESSION = {
  /** A built-in workout, one added from a share code, or the user's own. */
  Source: ['preset', 'shared', 'custom'],
  /** The workout's nominal length, rounded. */
  Minutes: { min: 0, max: 600 },
  /** Running from the home screen rather than a browser tab. */
  Installed: ['true', 'false'],
} as const

export const CLIENT_EVENTS: EventRules = {
  session_started: SESSION,
  session_finished: SESSION,
}

/**
 * Record usage events (conventions: docs/usage-events.md in the common-infra
 * repo). Awaited so the function host can't freeze the request mid-flight, but
 * it never throws and gives up after two seconds. Without
 * USAGE_CONNECTION_STRING — local development — it does nothing.
 *
 * The setting is deliberately not APPLICATIONINSIGHTS_CONNECTION_STRING: that
 * name would also switch on the Functions host's own telemetry, and with it a
 * log of every request.
 */
export function record(...events: UsageEvent[]): Promise<boolean> {
  return sendUsage(
    { app: 'crossfitclock', connectionString: process.env.USAGE_CONNECTION_STRING },
    events,
  )
}
