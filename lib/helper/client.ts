/**
 * The review page's side of the helper conversation.
 *
 * Every call returns `null` (or `false`) instead of throwing when the helper cannot be reached or
 * answers with something unexpected, because "the helper is not running" is an ordinary state the
 * page shows a message for. The fetch function is injected so the tests need no network.
 */

import { HELPER_ORIGIN, isHelperInfo, isJobStatus, type HelperInfo, type JobStatus } from './protocol';

export type FetchLike = (input: string, init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{
  ok: boolean;
  json(): Promise<unknown>;
}>;

/** How long to wait for the helper before treating it as not running. */
const TIMEOUT_MS = 2500;

export class HelperClient {
  constructor(
    private readonly doFetch: FetchLike = (input, init) => fetch(input, init),
    private readonly base: string = HELPER_ORIGIN,
  ) {}

  private async call(path: string, init?: { method?: string; body?: string }): Promise<unknown | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const response = await this.doFetch(`${this.base}${path}`, {
        method: init?.method ?? 'GET',
        headers: init?.body === undefined ? undefined : { 'Content-Type': 'application/json' },
        body: init?.body,
        signal: controller.signal,
      });
      return response.ok ? await response.json() : null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /** What the helper says about itself, or `null` when it is not running. */
  async info(): Promise<HelperInfo | null> {
    const value = await this.call('/info');
    return isHelperInfo(value) ? value : null;
  }

  /** The state of one replay's review, or `null` when the helper cannot be reached. */
  async status(id: string): Promise<JobStatus | null> {
    const value = await this.call(`/reviews/${encodeURIComponent(id)}`);
    return isJobStatus(value) ? value : null;
  }

  /** Starts a review (or returns the finished one). `force` runs it again. */
  async start(id: string, force = false): Promise<JobStatus | null> {
    const value = await this.call('/reviews', { method: 'POST', body: JSON.stringify({ id, force }) });
    return isJobStatus(value) ? value : null;
  }

  /** Stops the review that is running. */
  async cancel(): Promise<boolean> {
    return (await this.call('/cancel', { method: 'POST', body: '{}' })) !== null;
  }
}
