import { describe, expect, it } from 'vitest';
import { buildReviewData, type ExportedPosition, type MoveReview, type ReviewData } from '../lib/review/review-data';
import { evalChart } from '../lib/ui/charts';
import {
  badge,
  evalMarks,
  evalPoints,
  formatDuration,
  countsLine,
  gotReadCount,
  keyMomentsHtml,
  luckHtml,
  moveNotes,
  progressLine,
  reviewTurnsTable,
  scorePanelHtml,
  slotFromPlayers,
  tagClass,
  trustNote,
  turnCell,
  verdictBar,
  verdictGuideHtml,
} from '../lib/ui/engine-view';

const ID = 'gen9randombattle-1-pw';
const positions: ExportedPosition[] = [1, 2, 3, 4].map((turn) => ({ id: ID, turn, played: { p1: turn === 3 ? 'sludgewave' : 'shadowball', p2: 'irontail' } }));
const search = (turn: number) => ({
  id: ID,
  turn,
  p1: [{ engine: 'shadowball', visits: 8000, score: 4000 + turn * 400 }, { engine: 'sludgewave', visits: 2000, score: 500 }],
  p2: [{ engine: 'irontail', visits: 9000, score: 3000 }],
});
const review = buildReviewData(positions, positions.map((p) => search(p.turn)), ID, { builtAt: 1, players: ['Alice', 'Bob'] }) as ReviewData;

/** A review whose texts contain markup, as a hostile or odd source could produce. */
function hostile(): ReviewData {
  const copy = JSON.parse(JSON.stringify(review)) as ReviewData;
  const evil = '<img src=x onerror=alert(1)>';
  for (const turn of copy.turns) {
    for (const slot of ['p1', 'p2'] as const) {
      const move = turn.sides[slot] as MoveReview;
      move.label = evil;
      move.bestMove = evil;
      move.tag = 'blunder';
      move.cost = 20;
      move.gotRead = true;
      move.reply = { label: evil, value: 10, best: 60, bestMove: evil };
      move.tera = { action: 'used', grade: evil, note: evil, gain: 3 };
    }
  }
  copy.summary.p1.biggestMisses = [{ turn: 1, label: evil, cost: 20 }];
  return copy;
}

describe('which side a player was', () => {
  it('matches the account to a name, ignoring case and punctuation', () => {
    expect(slotFromPlayers(['Alice', 'Bob'], 'alice')).toBe('p1');
    expect(slotFromPlayers(['Alice', 'Bob'], 'B-o-b')).toBe('p2');
    expect(slotFromPlayers(['Alice', 'Bob'], 'Carol')).toBeNull();
    expect(slotFromPlayers(null, 'Alice')).toBeNull();
  });
});

describe('the win-chance line', () => {
  it('has one point per turn for the chosen side, and they mirror each other', () => {
    const mine = evalPoints(review, 'p1');
    const theirs = evalPoints(review, 'p2');
    expect(mine.map((p) => p.turn)).toEqual([1, 2, 3, 4]);
    mine.forEach((p, i) => expect(p.you + (theirs[i]?.you ?? 0)).toBeCloseTo(100, 5));
  });

  it('marks costly moves of both sides with their own kind', () => {
    const marks = evalMarks(review, 'p1');
    expect(marks.some((m) => m.turn === 3 && m.kind === 'error')).toBe(true);
    expect(evalMarks(review, 'p2').some((m) => m.turn === 3 && m.kind === 'gift')).toBe(true);
  });
});

describe('the win-chance chart', () => {
  it('draws a line, an area and one dot per mark with a tooltip', () => {
    const svg = evalChart(evalPoints(review, 'p1'), evalMarks(review, 'p1'));
    expect(svg).toContain('<svg');
    expect(svg).toContain('class="line you"');
    expect(svg).toContain('eval-area');
    expect(svg).toContain('mark error');
    expect(svg).toContain('<title>Turn 3: You: Sludgewave');
  });

  it('puts an invisible column over every turn that carries the turn number and the tooltip text', () => {
    const svg = evalChart(evalPoints(review, 'p1'), evalMarks(review, 'p1'));
    expect(svg.match(/class="hit"/g)?.length).toBe(review.turns.length);
    expect(svg).toContain('data-turn="3"');
    expect(svg).toMatch(/data-tip="Turn 3: \d+% chance of winning\n?[^"]*You: Sludgewave/);
  });

  it('marks the player\'s costly move with a circle and the opponent\'s with a diamond', () => {
    const svg = evalChart([{ turn: 1, you: 50 }, { turn: 2, you: 60 }], [{ turn: 1, kind: 'error', text: 'a' }, { turn: 2, kind: 'gift', text: 'b' }]);
    expect(svg).toContain('<circle class="mark error"');
    expect(svg).toContain('<path class="mark gift"');
  });

  it('highlights the selected turn only when it is on the chart', () => {
    const points = [{ turn: 1, you: 50 }, { turn: 2, you: 60 }, { turn: 3, you: 40 }];
    expect(evalChart(points, [], 640, 220, 2)).toContain('class="cursor"');
    expect(evalChart(points, [], 640, 220, 2)).toContain('class="cursor-dot"');
    expect(evalChart(points, [], 640, 220, 9)).not.toContain('class="cursor"');
    expect(evalChart(points, [])).not.toContain('class="cursor"');
  });

  it('draws nothing when there are fewer than two turns', () => {
    expect(evalChart([], [])).toBe('');
    expect(evalChart([{ turn: 1, you: 50 }], [])).toBe('');
    expect(evalChart([{ turn: 2, you: 50 }, { turn: 2, you: 60 }], [])).toBe('');
  });

  it('leaves out values that are not numbers and clamps the rest into the chart', () => {
    const svg = evalChart([{ turn: 1, you: Number.NaN }, { turn: 2, you: 150 }, { turn: 3, you: -20 }, { turn: 4, you: 50 }], []);
    expect(svg).not.toContain('NaN');
    expect(svg).toContain('<svg');
  });

  it('escapes the text of a mark and skips a mark on a turn it has no point for', () => {
    const svg = evalChart(
      [{ turn: 1, you: 50 }, { turn: 2, you: 60 }],
      [{ turn: 1, kind: 'error', text: '<script>alert(1)</script>' }, { turn: 9, kind: 'gift', text: 'nowhere' }],
    );
    expect(svg).not.toContain('<script>');
    expect(svg).toContain('&lt;script&gt;');
    expect(svg).not.toContain('nowhere');
  });
});

describe('verdict labels and notes', () => {
  it('turns a verdict into a class name and a label with its score', () => {
    expect(tagClass('good prediction')).toBe('good-prediction');
    expect(tagClass('best')).toBe('best');
    expect(tagClass('<script>')).toBe('unknown');
    const move = review.turns[0]?.sides.p1 as MoveReview;
    expect(badge(move)).toContain('badge best');
    expect(badge({ ...move, tag: 'forced', score: null })).not.toMatch(/\d/);
  });

  it('gives every verdict a symbol, so colour is never the only cue', () => {
    const move = review.turns[0]?.sides.p1 as MoveReview;
    const symbol = (tag: string): string => /<span class="icon" aria-hidden="true">([^<]*)<\/span>/.exec(badge({ ...move, tag } as MoveReview))?.[1] ?? '';
    const symbols = ['best', 'good', 'good prediction', 'inaccuracy', 'mistake', 'blunder', 'forced', 'unknown'].map(symbol);
    expect(symbols.every((text) => text !== '')).toBe(true);
    expect(new Set(symbols).size).toBe(symbols.length);
  });

  it('leaves the cost out of the notes when it is said elsewhere', () => {
    const costly = review.turns[2]?.sides.p1 as MoveReview;
    expect(moveNotes(costly, false).join(' ')).not.toContain('Better:');
  });

  it('explains a costly move and says when a move got read', () => {
    const costly = review.turns[2]?.sides.p1 as MoveReview;
    expect(moveNotes(costly).join(' ')).toContain('Better: Shadowball');
    const read: MoveReview = { ...costly, gotRead: true, reply: { label: 'Stealthrock', value: 20, best: 70, bestMove: 'Shadowball' } };
    expect(moveNotes(read).join(' ')).toContain('Got read: against Stealthrock');
  });

  it('gives a turn\'s verdict for one side, and nothing for an unreviewed turn', () => {
    expect(turnCell(review, 3, 'p1')).toContain('class="verdict"');
    expect(turnCell(review, 0, 'p1')).toBe('');
    expect(turnCell(review, 99, 'p2')).toBe('');
  });
});

describe('the summary', () => {
  it('shows both sides\' average scores out of 100, with the shape of their verdicts', () => {
    const html = scorePanelHtml(review, 'p1');
    expect(html).toContain('score-row you');
    expect(html).toContain('score-row them');
    expect(html).toContain('/100');
    expect(html).toContain('verdict-bar');
    expect(gotReadCount(review, 'p1')).toBeGreaterThanOrEqual(0);
  });

  it('writes the counts as a sentence fragment, best first, with singular and plural names', () => {
    expect(countsLine({ best: 35, good: 10, mistake: 1, blunder: 2, inaccuracy: 1 })).toBe('35 best, 10 good, 1 inaccuracy, 1 mistake, 2 blunders');
    expect(countsLine({})).toBe('');
  });

  it('splits the bar by the counts and skips a verdict with none', () => {
    const bar = verdictBar({ best: 3, mistake: 1 });
    expect(bar).toContain('flex-grow:3');
    expect(bar).toContain('flex-grow:1');
    expect(bar).not.toContain('blunder');
    expect(bar).toContain('aria-label="3 best, 1 mistake"');
    expect(verdictBar({})).toBe('');
  });

  it('lists the costliest mistakes as buttons that open their turn, worst first, and says so when there are none', () => {
    const html = keyMomentsHtml(review, 'p1');
    expect(html).toContain('data-turn="3"');
    expect(html).toContain('−');
    const none = JSON.parse(JSON.stringify(review)) as ReviewData;
    for (const turn of none.turns) turn.sides.p1.tag = 'best';
    expect(keyMomentsHtml(none, 'p1')).toContain('None of your moves');
    const many = JSON.parse(JSON.stringify(review)) as ReviewData;
    for (const [i, turn] of many.turns.entries()) Object.assign(turn.sides.p1, { tag: 'mistake', cost: 10 + i });
    const order = [...keyMomentsHtml(many, 'p1').matchAll(/data-turn="(\d+)"/g)].map((m) => Number(m[1]));
    expect(order).toEqual([4, 3, 2, 1]);
  });

  it('lists the big swings of luck from the player\'s side', () => {
    const lucky = JSON.parse(JSON.stringify(review)) as ReviewData;
    (lucky.turns[1] as { luck: number | null }).luck = 30;
    expect(luckHtml(lucky, 'p1')).toContain('+30 points your way');
    expect(luckHtml(lucky, 'p2')).toContain('-30 points against you');
    const calm = JSON.parse(JSON.stringify(review)) as ReviewData;
    for (const turn of calm.turns) turn.luck = 0;
    expect(luckHtml(calm, 'p1')).toContain('No big swings');
  });

  it('explains every verdict', () => {
    const guide = verdictGuideHtml();
    for (const word of ['Best', 'Good', 'Good prediction', 'Inaccuracy', 'Mistake', 'Blunder', 'Forced', 'Not judged']) expect(guide).toContain(word);
  });

  it('is honest that the grades are unchecked', () => {
    expect(trustNote(review)).toContain('have not yet been checked');
    expect(trustNote({ ...review, skipped: 2 })).toContain('2 turns could not be searched');
    expect(trustNote({ ...review, skipped: 1 })).toContain('1 turn could not be searched');
  });

  it('lists the turns of a game that has no saved log', () => {
    const table = reviewTurnsTable(review, 'p1');
    expect(table).toContain('<table>');
    expect(table.match(/<tr/g)?.length).toBe(1 + review.turns.length);
    expect(table).toContain('class="turn-link"');
  });
});

describe('text from outside is never written into the page as markup', () => {
  it('escapes every text in every view', () => {
    const data = hostile();
    const out = [
      scorePanelHtml(data, 'p1'),
      keyMomentsHtml(data, 'p1'),
      luckHtml(data, 'p1'),
      reviewTurnsTable(data, 'p1'),
      turnCell(data, 1, 'p1'),
      turnCell(data, 1, 'p2'),
      evalChart(evalPoints(data, 'p1'), evalMarks(data, 'p1')),
    ].join('\n');
    expect(out).not.toContain('<img');
    expect(out).toContain('&lt;img');
  });

  it('shows a question mark instead of a value that is not a number', () => {
    const data = hostile();
    (data.turns[0] as { p1: unknown }).p1 = 'not a number';
    expect(reviewTurnsTable(data, 'p1')).toContain('?%');
  });
});

describe('progress text', () => {
  it('writes durations the way people read them', () => {
    expect(formatDuration(0)).toBe('0s');
    expect(formatDuration(45)).toBe('45s');
    expect(formatDuration(185)).toBe('3m 05s');
    expect(formatDuration(3725)).toBe('1h 02m');
    expect(formatDuration(-5)).toBe('0s');
    expect(formatDuration(Number.NaN)).toBe('0s');
  });

  it('gives the time left from the measured pace only', () => {
    const line = progressLine({ done: 10, total: 40 }, '10 positions done (0 failed, 6.0s each)', 0, 100_000);
    expect(line).toBe('10 of 40 turns searched, about 3m 00s left (running for 1m 40s)');
    expect(progressLine({ done: 10, total: 40 }, 'Exporting', 0, 100_000)).toBe('10 of 40 turns searched (running for 1m 40s)');
    expect(progressLine({ done: 40, total: 40 }, '40 positions done (0 failed, 6.0s each)', 0, 5_000)).not.toContain('left');
    expect(progressLine(null, '', 0, 5_000)).toBe('Running for 5s');
    expect(progressLine({ done: 0, total: 0 }, '', 0, 5_000)).toBe('Running for 5s');
  });
});
