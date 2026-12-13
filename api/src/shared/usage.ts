// Usage events from a Node backend. Copy this file into the app's API as it is; it needs nothing but Node 18+.
// Conventions and the list of events: docs/usage-events.md in the common-infra repo.
//
// Events are posted straight to Application Insights' ingestion endpoint as custom events, so they land in the
// AppEvents table of the shared workspace with the app's name as AppRoleName. No SDK: this is one small request.

/** What a property may hold: one of a fixed set of strings, or a whole number in a range. */
export type PropertyRule = readonly string[] | { readonly min: number; readonly max: number };

/** Every event a client may report, each with exactly the properties it must carry. */
export type EventRules = Readonly<Record<string, Readonly<Record<string, PropertyRule>>>>;

export interface UsageEvent {
  name: string;
  properties?: Record<string, string>;
}

export const MAX_EVENTS_PER_REPORT = 20;

/**
 * The events in a client's report (`{ events: [{ name, properties }] }`) that the rules allow. Anything else is
 * left out without a word: an unknown name, a missing or extra property, a value outside its set or range. So the
 * worst a made-up report can do is add to the count of a real event, and an old client still gets its good events in.
 */
export function parseReport(body: unknown, rules: EventRules): UsageEvent[] {
  const events = (body as { events?: unknown } | null)?.events;
  if (!Array.isArray(events)) return [];

  const allowed: UsageEvent[] = [];
  for (const event of events.slice(0, MAX_EVENTS_PER_REPORT)) {
    const { name, properties } = (event ?? {}) as { name?: unknown; properties?: unknown };
    if (typeof name !== 'string' || !Object.hasOwn(rules, name)) continue;
    const rule = rules[name] ?? {};
    const given = (typeof properties === 'object' && properties !== null ? properties : {}) as Record<string, unknown>;
    if (Object.keys(given).length !== Object.keys(rule).length) continue;

    const clean: Record<string, string> = {};
    let ok = true;
    for (const [key, values] of Object.entries(rule)) {
      const value = given[key];
      if ('min' in values) {
        ok = typeof value === 'number' && Number.isInteger(value) && value >= values.min && value <= values.max;
      } else {
        ok = typeof value === 'string' && values.includes(value);
      }
      if (!ok) break;
      clean[key] = String(value);
    }
    if (ok) allowed.push({ name, properties: clean });
  }
  return allowed;
}

export interface UsageTarget {
  /** Becomes AppRoleName, which tells the apps apart in the shared workspace. */
  app: string;
  /** The Application Insights connection string. Empty or missing (local development): nothing is sent. */
  connectionString: string | undefined;
  /** For tests. */
  fetch?: typeof fetch;
}

const DEFAULT_ENDPOINT = 'https://dc.services.visualstudio.com';
const SEND_TIMEOUT_MS = 2000;

/**
 * Sends the events, stamped with the time they are sent. Never throws and never takes long: counting usage must
 * not break or stall what the user came for. False when they did not get through.
 */
export async function sendUsage(target: UsageTarget, events: readonly UsageEvent[]): Promise<boolean> {
  const settings = new Map(
    (target.connectionString ?? '').split(';').map((part) => {
      const at = part.indexOf('=');
      return [part.slice(0, at).trim().toLowerCase(), part.slice(at + 1).trim()] as const;
    }),
  );
  const key = settings.get('instrumentationkey');
  const endpoint = (settings.get('ingestionendpoint') || DEFAULT_ENDPOINT).replace(/\/+$/, '');
  if (!key || events.length === 0) return false;

  const time = new Date().toISOString();
  const envelopes = events.map((event) => ({
    name: 'Microsoft.ApplicationInsights.Event',
    time,
    iKey: key,
    tags: { 'ai.cloud.role': target.app },
    data: { baseType: 'EventData', baseData: { ver: 2, name: event.name, properties: event.properties ?? {} } },
  }));

  try {
    const response = await (target.fetch ?? fetch)(`${endpoint}/v2.1/track`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(envelopes),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    return response.ok;
  } catch {
    return false;
  }
}
