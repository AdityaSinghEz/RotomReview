/**
 * Who may talk to the local helper.
 *
 * The helper starts programs on the player's computer, and any web page the player has open can try
 * to send requests to a loopback address. These checks keep that closed: only the extension's own
 * pages may start a review, the `Host` header must be the loopback address (so a page cannot reach the
 * helper through a name it controls), and a replay id is held to the shape of a real one before it is
 * used in a file name.
 */

/** Origin of an extension page, for example `chrome-extension://abcdefghijklmnop`. */
const EXTENSION_ORIGIN = /^(chrome|moz)-extension:\/\/[a-z0-9-]+$/i;

/** True for an extension page's origin. */
export function isExtensionOrigin(origin: string | undefined): boolean {
  return origin !== undefined && EXTENSION_ORIGIN.test(origin);
}

/** A replay id: the format, the battle number and an optional secret part. Nothing that could be a path. */
const REPLAY_ID = /^[a-z0-9]+-\d+(-[a-z0-9]+)?$/i;

/** The id if it is a well-formed replay id, otherwise `null`. */
export function safeReplayId(value: unknown): string | null {
  return typeof value === 'string' && value.length <= 200 && REPLAY_ID.test(value) ? value : null;
}

/** What the server needs to decide about a request. */
export interface RequestFacts {
  method: string;
  origin: string | undefined;
  host: string | undefined;
  contentType: string | undefined;
  port: number;
}

/** The outcome of {@link checkRequest}. */
export type Decision = { ok: true } | { ok: false; status: number; reason: string };

/**
 * Decides whether a request may be served.
 *
 * Reads are open to the extension and to a plain address-bar visit (no `Origin`), because they only
 * return data the player's own page asked for. Anything that changes state must come from an
 * extension page and carry JSON. A request from a website is refused either way.
 */
export function checkRequest(facts: RequestFacts): Decision {
  const hosts = [`127.0.0.1:${facts.port}`, `localhost:${facts.port}`, `[::1]:${facts.port}`];
  if (facts.host === undefined || !hosts.includes(facts.host.toLowerCase())) {
    return { ok: false, status: 403, reason: 'Unexpected Host header' };
  }
  if (facts.origin !== undefined && !isExtensionOrigin(facts.origin)) {
    return { ok: false, status: 403, reason: 'Only the RotomReview extension may use this helper' };
  }
  if (facts.method === 'GET' || facts.method === 'OPTIONS' || facts.method === 'HEAD') return { ok: true };
  if (facts.method !== 'POST') return { ok: false, status: 405, reason: 'Method not allowed' };
  if (!isExtensionOrigin(facts.origin)) return { ok: false, status: 403, reason: 'Only the RotomReview extension may start a review' };
  if (!/^application\/json\b/i.test(facts.contentType ?? '')) return { ok: false, status: 415, reason: 'Send JSON' };
  return { ok: true };
}

/** Response headers that let the extension page read the answer. */
export function corsHeaders(origin: string | undefined): Record<string, string> {
  if (!isExtensionOrigin(origin)) return {};
  return {
    'Access-Control-Allow-Origin': origin as string,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Private-Network': 'true',
    Vary: 'Origin',
  };
}
