import { totalDuration } from './compile'
import type { Workout } from './types'

/**
 * Usage events: what was run and how often, counted without knowing who. No
 * id, no handle, no workout name — an event is a name and a few values from
 * fixed sets (`api/src/shared/events.ts` holds the list and rejects anything
 * else; the two must change together).
 *
 * A session is started and finished without the network, so events wait in
 * localStorage and go out when there is a connection. They are stamped when
 * they arrive, not when they happened: a workout done offline counts on the
 * day the phone next gets through.
 */
const QUEUE_KEY = 'crossfitclock.usage.v1'
/** More than a long offline spell produces; past it, new events are dropped. */
const MAX_QUEUED = 50
/** The API reads at most this many from one report. */
const BATCH = 20

interface QueuedEvent {
  name: string
  properties: Record<string, string | number>
}

function loadQueue(): QueuedEvent[] {
  try {
    const queue: unknown = JSON.parse(localStorage.getItem(QUEUE_KEY) ?? '[]')
    return Array.isArray(queue) ? (queue as QueuedEvent[]) : []
  } catch {
    return []
  }
}

function saveQueue(queue: QueuedEvent[]): void {
  try {
    if (queue.length > 0) localStorage.setItem(QUEUE_KEY, JSON.stringify(queue))
    else localStorage.removeItem(QUEUE_KEY)
  } catch {
    // Storage full or unavailable — a lost count is not worth an error.
  }
}

let flushing = false

/** Send what is waiting. Safe to call at any time; failures are silent. */
export async function flushUsage(): Promise<void> {
  if (flushing || !navigator.onLine) return
  const batch = loadQueue().slice(0, BATCH)
  if (batch.length === 0) return
  flushing = true
  let more = false
  try {
    const res = await fetch('/api/usage', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ events: batch }),
      // Lets a report outlive the page, for the event logged just before it closes.
      keepalive: true,
    })
    // Any answer short of a server failure settles the batch, taken or turned
    // down — resending what the API rejected would jam the queue for good.
    // Events are only ever added at the end, so the batch is still the front.
    if (res.status < 500) {
      const rest = loadQueue().slice(batch.length)
      saveQueue(rest)
      more = rest.length > 0
    }
  } catch {
    // Offline after all — the next event, launch or `online` retries.
  } finally {
    flushing = false
  }
  if (more) void flushUsage()
}

export function track(name: string, properties: QueuedEvent['properties'] = {}): void {
  const queue = loadQueue()
  if (queue.length < MAX_QUEUED) saveQueue([...queue, { name, properties }])
  void flushUsage()
}

/** Call once at launch: sends what an earlier offline visit left behind. */
export function startUsage(): void {
  window.addEventListener('online', () => void flushUsage())
  void flushUsage()
}

/** What a session event says about the workout — never its name or content. */
export function sessionProperties(workout: Workout): QueuedEvent['properties'] {
  return {
    Source: workout.preset ? 'preset' : workout.origin ? 'shared' : 'custom',
    Minutes: Math.min(600, Math.max(0, Math.round(totalDuration(workout) / 60))),
    Installed: String(
      window.matchMedia('(display-mode: standalone)').matches ||
        // iOS home-screen apps report standalone here, not via display-mode.
        (navigator as Navigator & { standalone?: boolean }).standalone === true,
    ),
  }
}
