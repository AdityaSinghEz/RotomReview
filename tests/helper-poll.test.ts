import { describe, expect, it } from 'vitest';
import { afterMiss, isNewer, MAX_MISSES } from '../lib/helper/poll';
import type { ReviewData } from '../lib/review/review-data';

const facts = { id: 'a', currentId: null, following: true, misses: 1 };

describe('a missed answer from the helper', () => {
  it('is retried while a review is being followed', () => {
    expect(afterMiss(facts)).toBe('retry');
  });
  it('gives up after too many in a row', () => {
    expect(afterMiss({ ...facts, misses: MAX_MISSES })).toBe('offline');
  });
  it('means offline at once when nothing was being followed', () => {
    expect(afterMiss({ ...facts, following: false })).toBe('offline');
  });
  it('is retried when the helper says it is still on this review', () => {
    expect(afterMiss({ ...facts, currentId: 'a', following: false, misses: MAX_MISSES })).toBe('retry');
  });
  it('reports a helper busy with another game', () => {
    expect(afterMiss({ ...facts, currentId: 'b' })).toBe('busy');
  });
});

describe('a review held by the helper', () => {
  const at = (builtAt: number): ReviewData => ({ builtAt }) as ReviewData;
  it('replaces the stored one only when it is newer', () => {
    expect(isNewer(at(2), at(1))).toBe(true);
    expect(isNewer(at(1), at(1))).toBe(false);
    expect(isNewer(at(1), at(2))).toBe(false);
  });
});
