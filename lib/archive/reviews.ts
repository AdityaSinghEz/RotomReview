/**
 * Saved engine reviews.
 *
 * A review is worked out by the local helper. The review page keeps a copy in the extension's
 * storage, keyed by the replay id, so a game that has been reviewed once can be looked at again
 * without the helper running.
 */

import type { KeyValueStorage } from '../catalog/storage';
import { isReviewData, type ReviewData } from '../review/review-data';

const PREFIX = 'ps-review-engine:';

/** Storage key of a replay's review. */
export function reviewKey(replayId: string): string {
  return `${PREFIX}${replayId}`;
}

/** Saves a replay's review, replacing what was stored. */
export async function saveReview(storage: KeyValueStorage, review: ReviewData): Promise<void> {
  await storage.set({ [reviewKey(review.id)]: review });
}

/** Loads a replay's review, or `null` if none is stored or the stored value is unusable. */
export async function loadReview(storage: KeyValueStorage, replayId: string): Promise<ReviewData | null> {
  try {
    const stored = (await storage.get(reviewKey(replayId)))[reviewKey(replayId)];
    return isReviewData(stored) ? stored : null;
  } catch {
    return null;
  }
}
