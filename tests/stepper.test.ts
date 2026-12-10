import { describe, expect, it } from 'vitest';
import { buildReviewData, type ExportedPosition, type MoveReview, type ReviewData } from '../lib/review/review-data';
import { clampIndex, indexOfTurn, keyMoments, logDiffers, moveHeadline, stepperHtml, stepToMoment } from '../lib/ui/stepper';

const ID = 'gen9randombattle-1-pw';
const positions: ExportedPosition[] = [1, 2, 3, 4].map((turn) => ({ id: ID, turn, played: { p1: turn === 3 ? 'sludgewave' : 'shadowball', p2: 'irontail' } }));
const search = (turn: number) => ({
  id: ID,
  turn,
  p1: [{ engine: 'shadowball', visits: 8000, score: 4000 + turn * 400 }, { engine: 'sludgewave', visits: 2000, score: 500 }],
  p2: [{ engine: 'irontail', visits: 9000, score: 3000 }],
});
const review = buildReviewData(positions, positions.map((p) => search(p.turn)), ID, { builtAt: 1, players: ['Alice', 'Bob'] }) as ReviewData;
const copy = (): ReviewData => JSON.parse(JSON.stringify(review)) as ReviewData;

/** A copy of the review with the given turn's side-one move changed. */
function withMove(turnNumber: number, change: Partial<MoveReview>): ReviewData {
  const data = copy();
  const turn = data.turns.find((t) => t.turn === turnNumber);
  if (turn === undefined) throw new Error('no such turn');
  Object.assign(turn.sides.p1, change);
  return data;
}

const move = (change: Partial<MoveReview>): MoveReview => ({ ...(review.turns[0]?.sides.p1 as MoveReview), ...change });

describe('positions', () => {
  it('clamps a position into the review, rounding down', () => {
    expect(clampIndex(review, -3)).toBe(0);
    expect(clampIndex(review, 99)).toBe(review.turns.length - 1);
    expect(clampIndex(review, 1.9)).toBe(1);
    expect(clampIndex(review, Number.NaN)).toBe(0);
    expect(clampIndex({ ...review, turns: [] }, 5)).toBe(0);
  });
  it('finds the position of a turn number, or null for a turn that was not reviewed', () => {
    expect(indexOfTurn(review, 3)).toBe(2);
    expect(indexOfTurn(review, 99)).toBeNull();
  });
});

describe('key moments', () => {
  it('lists the player\'s mistakes, blunders and moves that got read, and nothing else', () => {
    const data = copy();
    for (const turn of data.turns) {
      Object.assign(turn.sides.p1, { tag: 'best', gotRead: false });
      turn.sides.p2.tag = 'blunder';
    }
    expect(keyMoments(data, 'p1')).toEqual([]);
    Object.assign(data.turns[1]?.sides.p1 as MoveReview, { tag: 'mistake' });
    Object.assign(data.turns[2]?.sides.p1 as MoveReview, { gotRead: true });
    expect(keyMoments(data, 'p1')).toEqual([1, 2]);
  });
  it('steps to the next and the previous one, or null when there is none that way', () => {
    const data = copy();
    for (const turn of data.turns) Object.assign(turn.sides.p1, { tag: 'best', gotRead: false });
    Object.assign(data.turns[1]?.sides.p1 as MoveReview, { tag: 'blunder' });
    expect(stepToMoment(data, 'p1', 0, 1)).toBe(1);
    expect(stepToMoment(data, 'p1', 1, 1)).toBeNull();
    expect(stepToMoment(data, 'p1', 3, -1)).toBe(1);
    expect(stepToMoment(data, 'p1', 1, -1)).toBeNull();
  });
});

describe('the sentence about a move', () => {
  it('says what a costly move cost and what was better', () => {
    expect(moveHeadline(move({ tag: 'mistake', label: 'Recover', cost: 21, bestMove: 'switch to Skeledirge' }))).toBe('Mistake: Recover cost 21 points. switch to Skeledirge was better.');
    expect(moveHeadline(move({ tag: 'blunder', label: 'Recover', cost: 1, bestMove: null }))).toBe('Blunder: Recover cost 1 point.');
  });
  it('does not say a move was better than itself', () => {
    expect(moveHeadline(move({ tag: 'inaccuracy', label: 'Recover', cost: 6, bestMove: 'Recover' }))).not.toContain('was better');
  });
  it('has a plain sentence for every other verdict', () => {
    expect(moveHeadline(move({ tag: 'best', label: 'Recover' }))).toBe('Best move: Recover.');
    expect(moveHeadline(move({ tag: 'good', label: 'Recover', cost: 3, bestMove: 'Judgment' }))).toBe('Good move: Recover. Judgment was slightly better.');
    expect(moveHeadline(move({ tag: 'good prediction', label: 'Recover' }))).toContain('right against what they actually played');
    expect(moveHeadline(move({ tag: 'forced', label: 'Recover' }))).toBe('Only choice: Recover.');
    expect(moveHeadline(move({ tag: 'unknown' }))).toBe('This move could not be judged.');
  });
});

describe('the battle log line', () => {
  it('is shown only when the log does not show the graded move', () => {
    expect(logDiffers('Draco Meteor', ['Ampharos: send out Ampharos'])).toBe(true);
    expect(logDiffers('Recover', ['Latias: Recover'])).toBe(false);
    expect(logDiffers('switch to Skeledirge', ['Skeledirge: switch to Skeledirge'])).toBe(false);
  });
  it('ignores case, spacing and the word Tera when it compares', () => {
    expect(logDiffers('Boomburst (Tera)', ['Exploud: Boomburst (Terastallized)'])).toBe(false);
    expect(logDiffers('Draco Meteor', ['Latias: draco-meteor'])).toBe(false);
  });
  it('is not shown when there is nothing in the log to compare', () => {
    expect(logDiffers('Recover', [])).toBe(false);
  });
});

describe('the turn viewer', () => {
  it('shows the turn, a sentence, the bar and a row for each side', () => {
    const html = stepperHtml(review, 'p1', 1);
    expect(html).toContain('Turn 2');
    expect(html).toContain('of 4');
    expect(html).toContain('class="headline');
    expect(html).toContain('class="evalbar"');
    expect(html).toContain('move-row you');
    expect(html).toContain('move-row them');
  });
  it('writes the bar from the player\'s own side, with the two shares adding to 100', () => {
    const html = stepperHtml(review, 'p2', 0);
    const mine = Math.round(review.turns[0]?.p2 ?? 0);
    expect(html).toContain(`flex-grow:${mine}`);
    expect(html).toContain(`flex-grow:${100 - mine}`);
  });
  it('disables the buttons that have nowhere to go', () => {
    const first = stepperHtml(review, 'p1', 0);
    expect(first).toMatch(/data-step="prev" disabled/);
    expect(first).not.toMatch(/data-step="next" disabled/);
    const last = stepperHtml(review, 'p1', review.turns.length - 1);
    expect(last).toMatch(/data-step="next" disabled/);
    expect(last).not.toMatch(/data-step="prev" disabled/);
  });
  it('shows the change since the last turn, with its sign, from the player\'s side', () => {
    const data = copy();
    Object.assign(data.turns[0] as object, { p1: 60, p2: 40 });
    Object.assign(data.turns[1] as object, { p1: 52, p2: 48 });
    expect(stepperHtml(data, 'p1', 1)).toContain('−8 since the last turn');
    expect(stepperHtml(data, 'p2', 1)).toContain('+8 since the last turn');
    expect(stepperHtml(data, 'p1', 0)).not.toContain('since the last turn');
  });
  it('mentions big luck from the player\'s side, and not small luck', () => {
    const big = copy();
    (big.turns[1] as { luck: number | null }).luck = -20;
    expect(stepperHtml(big, 'p1', 1)).toContain('Luck: -20 points against you');
    expect(stepperHtml(big, 'p2', 1)).toContain('Luck: +20 points your way');
    (big.turns[1] as { luck: number | null }).luck = 5;
    expect(stepperHtml(big, 'p1', 1)).not.toContain('Luck:');
  });
  it('says the cost once: in the sentence for the player, in the row for the opponent', () => {
    const data = copy();
    Object.assign(data.turns[1]?.sides.p1 as MoveReview, { tag: 'mistake', cost: 12, bestMove: 'Shadowball', after: 50, afterBest: 62 });
    Object.assign(data.turns[1]?.sides.p2 as MoveReview, { tag: 'mistake', cost: 9, bestMove: 'Stealthrock', after: 40, afterBest: 49 });
    const html = stepperHtml(data, 'p1', 1);
    expect(html.match(/Cost 12 points/g)).toBeNull();
    expect(html).toContain('Mistake: ');
    expect(html).toContain('Cost 9 points. Better: Stealthrock');
  });
  it('shows the battle log only when it differs from the graded move', () => {
    const differs = stepperHtml(review, 'p1', 2, { you: ['Ampharos: send out Ampharos'], them: [] });
    expect(differs).toContain('The battle log shows: Ampharos: send out Ampharos');
    const label = review.turns[2]?.sides.p1.label ?? 'x';
    expect(stepperHtml(review, 'p1', 2, { you: [`Gengar: ${label}`], them: [] })).not.toContain('The battle log shows');
  });
  it('is empty for a review with no turns', () => {
    expect(stepperHtml({ ...review, turns: [] }, 'p1', 0)).toBe('');
  });
  it('does not break on a missing or odd win chance', () => {
    const data = copy();
    Object.assign(data.turns[0] as object, { p1: Number.NaN });
    expect(stepperHtml(data, 'p1', 0)).toContain('Win chance not available');
    Object.assign(data.turns[0] as object, { p1: 250 });
    expect(stepperHtml(data, 'p1', 0)).toContain('flex-grow:100');
  });
  it('escapes every text from the review', () => {
    const evil = '<img src=x onerror=alert(1)>';
    const data = withMove(2, { label: evil, bestMove: evil, tag: 'blunder', cost: 20, gotRead: true, reply: { label: evil, value: 10, best: 60, bestMove: evil }, tera: { action: 'used', grade: evil, note: evil, gain: 3 } });
    const html = stepperHtml(data, 'p1', 1, { you: [evil], them: [evil] });
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img');
  });
});
