/**
 * Decisions the review page makes while it follows a review on the helper.
 *
 * A review keeps the computer busy, so the helper can be slow to answer. One missed answer must
 * not end the wait.
 */

import type { ReviewData } from '../review/review-data';

/** Missed answers in a row before a helper that was answering is taken to have stopped. */
export const MAX_MISSES = 10;

/** What to do when a request about one review got no usable answer. */
export type AfterMiss = 'retry' | 'busy' | 'offline';

export function afterMiss(facts: {
  /** The replay being asked about. */
  id: string;
  /** What the helper says it is reviewing, or `null` for nothing or no answer. */
  currentId: string | null;
  /** True when this review was started or seen running. */
  following: boolean;
  /** Missed answers in a row, this one included. */
  misses: number;
}): AfterMiss {
  if (facts.currentId !== null && facts.currentId !== facts.id) return 'busy';
  if (facts.currentId === facts.id) return 'retry';
  return facts.following && facts.misses < MAX_MISSES ? 'retry' : 'offline';
}

/** True when the helper holds a review made after the one the page has stored. */
export function isNewer(fromHelper: ReviewData, stored: ReviewData): boolean {
  return fromHelper.builtAt > stored.builtAt;
}
