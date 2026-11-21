import { describe, expect, it } from 'vitest';
import { loadReview, reviewKey, saveReview } from '../lib/archive/reviews';
import type { KeyValueStorage } from '../lib/catalog/storage';
import type { EnginePositionResult } from '../lib/review/engine-results';
import { buildReviewData, isReviewData, labelFor, plainName, type ExportedPosition } from '../lib/review/review-data';

const ID = 'gen9randombattle-1-pw';

function storage(initial: Record<string, unknown> = {}, failing = false): KeyValueStorage {
  const data = { ...initial };
  return {
    async get(key) {
      if (failing) throw new Error('storage down');
      return key in data ? { [key]: data[key] } : {};
    },
    async set(items) {
      if (failing) throw new Error('storage down');
      Object.assign(data, items);
    },
  };
}

/** Side one's best move is `shadowball` (60% win); `sludgewave` is clearly worse; switching is a blunder. */
const sideOne = [
  { engine: 'shadowball', visits: 8000, score: 4800 },
  { engine: 'sludgewave', visits: 1500, score: 600 },
  { engine: 'switch gengar', visits: 500, score: 100 },
];
const sideTwo = [{ engine: 'irontail', visits: 9000, score: 3600 }];

const position = (turn: number, p1: string | null, p2: string | null = 'irontail'): ExportedPosition => ({ id: ID, turn, played: { p1, p2 } });
const result = (turn: number, extra: Partial<EnginePositionResult> = {}): EnginePositionResult => ({ id: ID, turn, p1: sideOne, p2: sideTwo, ...extra });

describe('building the review of a game', () => {
  const states = [position(1, 'shadowball'), position(2, 'sludgewave'), position(3, 'switch gengar')];
  const results = [result(1), result(2), result(3)];
  const review = buildReviewData(states, results, ID, { builtAt: 99, players: ['Alice', 'Bob'] });

  it('has one entry per searched turn, in order, with the bar adding to 100', () => {
    expect(review?.turns.map((t) => t.turn)).toEqual([1, 2, 3]);
    for (const turn of review?.turns ?? []) expect(turn.p1 + turn.p2).toBeCloseTo(100, 5);
    expect(review?.id).toBe(ID);
    expect(review?.builtAt).toBe(99);
    expect(review?.players).toEqual(['Alice', 'Bob']);
  });

  it('grades the engine\'s favourite as best and a worse move or a bad switch as costly', () => {
    const tags = review?.turns.map((t) => t.sides.p1.tag);
    expect(tags?.[0]).toBe('best');
    expect(['inaccuracy', 'mistake', 'blunder']).toContain(tags?.[1]);
    expect(['mistake', 'blunder']).toContain(tags?.[2]);
  });

  it('says what the better move was and how much the played one cost', () => {
    const second = review?.turns[1]?.sides.p1;
    expect(second?.cost).toBeGreaterThan(0);
    expect(second?.bestMove).toBe('Shadowball');
    expect(second?.label).toBe('Sludgewave');
    expect(review?.turns[0]?.sides.p1.cost).toBe(0);
  });

  it('scores costly moves lower than good ones', () => {
    const [a, b, c] = review?.turns.map((t) => t.sides.p1.score ?? -1) ?? [];
    expect(a).toBeGreaterThan(b ?? 0);
    expect(b).toBeGreaterThan(c ?? 0);
  });

  it('summarises each side', () => {
    expect(review?.summary.p1.judged).toBeGreaterThan(0);
    expect(review?.summary.p1.average).not.toBeNull();
    expect(review?.summary.p1.biggestMisses[0]?.turn).toBe(3);
  });

  it('labels switches and Tera moves for display', () => {
    expect(labelFor('switch greattusk')).toBe('switch to Greattusk');
    expect(labelFor('closecombat-tera')).toBe('Closecombat (Tera)');
    expect(labelFor('closecombat')).toBe('Closecombat');
    expect(labelFor(null)).toBe('?');
    expect(labelFor('closecombat', (kind, id) => `${kind}:${id}`)).toBe('move:closecombat');
    expect(plainName('move', '')).toBe('');
  });
});

describe('turns that cannot be reviewed', () => {
  it('leaves out a turn whose search failed and counts it', () => {
    const review = buildReviewData(
      [position(1, 'shadowball'), position(2, 'shadowball')],
      [result(1), { id: ID, turn: 2, error: 'engine panic' }],
      ID,
    );
    expect(review?.turns.map((t) => t.turn)).toEqual([1]);
    expect(review?.skipped).toBe(1);
  });

  it('counts a turn that has no result row at all', () => {
    const review = buildReviewData([position(1, 'shadowball'), position(2, 'shadowball')], [result(1)], ID);
    expect(review?.skipped).toBe(1);
  });

  it('returns null when nothing could be searched or the game is not in the file', () => {
    expect(buildReviewData([position(1, 'shadowball')], [], ID)).toBeNull();
    expect(buildReviewData([position(1, 'shadowball')], [result(1)], 'other-1')).toBeNull();
    expect(buildReviewData([], [], ID)).toBeNull();
  });

  it('ignores rows of other games', () => {
    const other: ExportedPosition = { id: 'other-2', turn: 1, played: { p1: 'a', p2: 'b' } };
    const review = buildReviewData([position(1, 'shadowball'), other], [result(1), { ...result(1), id: 'other-2' }], ID);
    expect(review?.turns).toHaveLength(1);
  });
});

describe('checking a review that came from another program', () => {
  const good = buildReviewData([position(1, 'shadowball')], [result(1)], ID);

  it('accepts what buildReviewData made, also after a trip through JSON', () => {
    expect(isReviewData(good)).toBe(true);
    expect(isReviewData(JSON.parse(JSON.stringify(good)))).toBe(true);
  });

  it('rejects anything with the wrong shape', () => {
    for (const bad of [null, 'text', [], {}, { ...good, version: 2 }, { ...good, turns: 'x' }, { ...good, summary: {} }, { ...good, turns: [{ turn: 1, p1: 50, p2: 50, sides: {} }] }]) {
      expect(isReviewData(bad)).toBe(false);
    }
  });
});

describe('keeping reviews in the extension\'s storage', () => {
  const review = buildReviewData([position(1, 'shadowball')], [result(1)], ID);

  it('round-trips a review under the replay id', async () => {
    const store = storage();
    if (review === null) throw new Error('no review');
    await saveReview(store, review);
    expect(reviewKey(ID)).toBe(`ps-review-engine:${ID}`);
    expect(await loadReview(store, ID)).toEqual(review);
    expect(await loadReview(store, 'other-1')).toBeNull();
  });

  it('gives null for a damaged value or a failing storage', async () => {
    expect(await loadReview(storage({ [reviewKey(ID)]: { version: 1 } }), ID)).toBeNull();
    expect(await loadReview(storage({}, true), ID)).toBeNull();
  });
});
