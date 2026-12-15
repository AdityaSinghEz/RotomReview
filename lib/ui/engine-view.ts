/**
 * How an engine review is shown on the review page.
 *
 * Everything here turns a {@link ReviewData} into HTML text or small plain values, so the tests can
 * check the numbers and the escaping without a browser. A review came from another program, so every
 * piece of text is escaped and every number is checked before it is written into the page.
 */

import { toId } from '../catalog/record';
import type { JobProgress } from '../helper/protocol';
import { secondsEach } from '../helper/progress';
import type { MoveReview, ReviewData, ReviewTurn, Slot } from '../review/review-data';
import { escapeText, type EvalMark, type EvalPoint } from './charts';

/** Words for each verdict, in the order they are listed. */
const TAG_TEXT: [string, string][] = [
  ['best', 'Best'],
  ['good', 'Good'],
  ['good prediction', 'Good prediction'],
  ['inaccuracy', 'Inaccuracy'],
  ['mistake', 'Mistake'],
  ['blunder', 'Blunder'],
  ['forced', 'Forced'],
  ['unknown', 'Not judged'],
];

const tagText = (tag: string): string => TAG_TEXT.find(([id]) => id === tag)?.[1] ?? 'Not judged';

/** A short symbol for each verdict, so a verdict never depends on its colour alone (the marks follow chess notation). */
const TAG_ICON: Record<string, string> = { best: '★', good: '✓', 'good prediction': '!', inaccuracy: '?!', mistake: '?', blunder: '??', forced: '→', unknown: '–' };

/** The short symbol for a verdict, such as `??` for a blunder. */
export const tagIcon = (tag: string): string => TAG_ICON[tag] ?? '–';

/** The verdict's name as it is written in a sentence: `Mistake`, `Good prediction`. */
export const verdictWord = (tag: string): string => tagText(tag);

/** CSS class for a verdict: `good prediction` becomes `good-prediction`. */
export function tagClass(tag: string): string {
  return TAG_TEXT.some(([id]) => id === tag) ? tag.replace(/\s+/g, '-') : 'unknown';
}

/** A number for display: rounded, or `?` when it is not a finite number. */
const n = (value: unknown): string => (typeof value === 'number' && Number.isFinite(value) ? String(Math.round(value)) : '?');

const other = (slot: Slot): Slot => (slot === 'p1' ? 'p2' : 'p1');

/** Which side the account played, from the two player names in the replay; `null` when not known. */
export function slotFromPlayers(players: readonly [string, string] | null, account: string): Slot | null {
  if (players === null) return null;
  const me = toId(account);
  if (toId(players[0]) === me) return 'p1';
  if (toId(players[1]) === me) return 'p2';
  return null;
}

/** The player's chance of winning at the start of each turn. */
export function evalPoints(data: ReviewData, you: Slot): EvalPoint[] {
  return data.turns.map((turn) => ({ turn: turn.turn, you: you === 'p1' ? turn.p1 : turn.p2 }));
}

const isCostly = (tag: string): boolean => tag === 'mistake' || tag === 'blunder';

/** The costly moves to mark on the chart: the player's own, and the opponent's. */
export function evalMarks(data: ReviewData, you: Slot): EvalMark[] {
  const marks: EvalMark[] = [];
  for (const turn of data.turns) {
    const mine = turn.sides[you];
    const theirs = turn.sides[other(you)];
    if (isCostly(mine.tag)) marks.push({ turn: turn.turn, kind: 'error', text: `You: ${mine.label} (${tagText(mine.tag)}${mine.cost === null ? '' : `, cost ${n(mine.cost)} points`})` });
    if (isCostly(theirs.tag)) marks.push({ turn: turn.turn, kind: 'gift', text: `Opponent: ${theirs.label} (${tagText(theirs.tag)}${theirs.cost === null ? '' : `, cost ${n(theirs.cost)} points`})` });
  }
  return marks;
}

/** The verdict as a coloured label with its score. */
export function badge(move: MoveReview): string {
  const showScore = move.score !== null && move.tag !== 'forced' && move.tag !== 'unknown';
  const rough = move.approximate ? ' title="The engine rates this move only roughly"' : '';
  const icon = `<span class="icon" aria-hidden="true">${TAG_ICON[move.tag] ?? '–'}</span>`;
  return `<span class="badge ${tagClass(move.tag)}"${rough}>${icon}${escapeText(tagText(move.tag))}${showScore ? ` <span class="num">${n(move.score)}</span>` : ''}${move.approximate ? '~' : ''}</span>`;
}

/**
 * The lines under a verdict: what it cost, what was better, whether it got read, and the Tera grade.
 *
 * @param includeCost - False when the cost and the better move are already said elsewhere on the page.
 */
export function moveNotes(move: MoveReview, includeCost = true): string[] {
  const notes: string[] = [];
  const costly = move.tag === 'inaccuracy' || move.tag === 'mistake' || move.tag === 'blunder';
  if (includeCost && move.cost !== null && move.cost >= 2 && move.bestMove !== null && (costly || move.tag === 'good' || move.tag === 'good prediction')) {
    notes.push(`Cost ${n(move.cost)} points. Better: ${escapeText(move.bestMove)} (win chance ${n(move.after)}% → ${n(move.afterBest)}%)`);
  }
  if (move.reply !== null && move.gotRead) {
    notes.push(`Got read: against ${escapeText(move.reply.label)} this was ${n(move.reply.value)}%, ${escapeText(move.reply.bestMove)} would have been ${n(move.reply.best)}%`);
  } else if (move.reply !== null && move.tag === 'good prediction') {
    notes.push(`The engine dislikes it overall, but it was the right move against ${escapeText(move.reply.label)}`);
  }
  if (move.tera !== null) {
    notes.push(`Tera: ${escapeText(move.tera.grade)}. ${escapeText(move.tera.note)}${move.tera.gain === null ? '' : ` (${move.tera.gain >= 0 ? '+' : ''}${n(move.tera.gain)} points)`}`);
  }
  return notes;
}

/** A table cell's content for one move: the verdict, then its notes. `withLabel` adds the move's name first. */
export function moveCell(move: MoveReview, withLabel: boolean): string {
  const notes = moveNotes(move).map((note) => `<div class="note-line">${note}</div>`).join('');
  return `${withLabel ? `<span class="move">${escapeText(move.label)}</span> ` : ''}${badge(move)}${notes}`;
}

/** The verdict for one side on one turn of the review, or an empty string when that turn was not reviewed. */
export function turnCell(data: ReviewData, turn: number, slot: Slot): string {
  const found = data.turns.find((t) => t.turn === turn);
  return found === undefined ? '' : `<div class="verdict">${moveCell(found.sides[slot], false)}</div>`;
}

/** The review's turns as a table, for a game that has no saved log. */
export function reviewTurnsTable(data: ReviewData, you: Slot): string {
  const rows = data.turns
    .map(
      (turn: ReviewTurn) =>
        `<tr data-turn="${n(turn.turn)}"><td class="num"><button type="button" class="turn-link" data-turn="${n(turn.turn)}">${n(turn.turn)}</button><div class="meta">${n(you === 'p1' ? turn.p1 : turn.p2)}%</div></td>` +
        `<td>${moveCell(turn.sides[you], true)}</td><td>${moveCell(turn.sides[other(you)], true)}</td></tr>`,
    )
    .join('');
  return `<table><thead><tr><th>Turn<div class="meta">your chance</div></th><th>You</th><th>Opponent</th></tr></thead><tbody>${rows}</tbody></table>`;
}

/** Counts of each verdict for one side as small labels, best first. */
export function tagCounts(counts: Record<string, number>): string {
  return TAG_TEXT.filter(([id]) => (counts[id] ?? 0) > 0)
    .map(([id, text]) => `<span class="badge ${tagClass(id)}">${n(counts[id])} ${escapeText(text.toLowerCase())}</span>`)
    .join(' ');
}

/** How many of a side's moves got read. */
export function gotReadCount(data: ReviewData, slot: Slot): number {
  return data.turns.filter((turn) => turn.sides[slot].gotRead).length;
}

/** Luck smaller than this many points is not worth listing. */
export const LUCK_THRESHOLD = 15;

/** Plural names for the verdict counts line. */
const TAG_PLURAL: Record<string, string> = {
  best: 'best',
  good: 'good',
  'good prediction': 'good predictions',
  inaccuracy: 'inaccuracies',
  mistake: 'mistakes',
  blunder: 'blunders',
  forced: 'forced',
  unknown: 'not judged',
};

/** The verdict counts as one sentence fragment, best first: `35 best, 10 good, 7 mistakes`. */
export function countsLine(counts: Record<string, number>): string {
  const parts = TAG_TEXT.filter(([id]) => (counts[id] ?? 0) > 0).map(([id]) => `${n(counts[id])} ${id === 'mistake' && counts[id] === 1 ? 'mistake' : id === 'blunder' && counts[id] === 1 ? 'blunder' : id === 'inaccuracy' && counts[id] === 1 ? 'inaccuracy' : id === 'good prediction' && counts[id] === 1 ? 'good prediction' : (TAG_PLURAL[id] ?? id)}`);
  return parts.join(', ');
}

/**
 * One whole bar split into the verdicts of a side's moves, best first, with a gap between parts.
 *
 * The widths are the counts, so the bar shows the shape of a game at a glance. The numbers are in
 * the line under the bar and in each part's tooltip, so the colours are never the only way to read it.
 */
export function verdictBar(counts: Record<string, number>): string {
  const shown = TAG_TEXT.filter(([id]) => (counts[id] ?? 0) > 0);
  if (shown.length === 0) return '';
  const parts = shown
    .map(([id, text]) => `<span class="seg ${tagClass(id)}" style="flex-grow:${Math.max(0, Math.round(counts[id] ?? 0))}" title="${n(counts[id])} ${escapeText(text.toLowerCase())}"></span>`)
    .join('');
  return `<div class="verdict-bar" role="img" aria-label="${escapeText(countsLine(counts))}">${parts}</div>`;
}

/** How many of a side's moves got read, as a short sentence; empty when none did. */
const readLine = (count: number): string => (count === 0 ? '' : `<p class="score-sub">Got read ${count} ${count === 1 ? 'time' : 'times'}.</p>`);

/**
 * Both players' average move score with the shape of their verdicts under it.
 *
 * Scores are out of 100 and are the average over every move the engine could judge.
 */
export function scorePanelHtml(data: ReviewData, you: Slot): string {
  const row = (name: string, className: string, slot: Slot): string => {
    const side = data.summary[slot];
    const value = side.average === null ? '–' : n(side.average);
    const label = side.average === null ? `${name}: no score` : `${name}: average move score ${n(side.average)} out of 100`;
    return (
      `<div class="score-row ${className}"><div class="score-head"><span class="swatch" aria-hidden="true"></span><span class="score-name">${escapeText(name)}</span>` +
      `<span class="score-value" aria-label="${escapeText(label)}">${value}<span class="out-of">/100</span></span></div>` +
      `${verdictBar(side.counts)}<p class="score-sub">${escapeText(countsLine(side.counts)) || 'No moves were judged.'}</p>${readLine(gotReadCount(data, slot))}</div>`
    );
  };
  return `${row('You', 'you', you)}${row('Opponent', 'them', other(you))}`;
}

/** The player's costliest moves as buttons that open that turn: up to five mistakes and blunders, worst first. */
export function keyMomentsHtml(data: ReviewData, you: Slot): string {
  const costly = data.turns
    .filter((turn) => isCostly(turn.sides[you].tag))
    .sort((a, b) => (b.sides[you].cost ?? 0) - (a.sides[you].cost ?? 0))
    .slice(0, 5);
  if (costly.length === 0) return '<p class="meta">None of your moves was a mistake or a blunder.</p>';
  const items = costly.map((turn) => {
    const move = turn.sides[you];
    const cost = move.cost === null ? '' : `<span class="moment-cost">−${n(move.cost)}</span>`;
    const label = `Turn ${n(turn.turn)}, ${move.label}${move.cost === null ? '' : `, cost ${n(move.cost)} points`}`;
    return `<li><button type="button" class="moment" data-turn="${n(turn.turn)}" aria-label="${escapeText(label)}"><span class="moment-turn">Turn ${n(turn.turn)}</span><span class="moment-move">${escapeText(move.label)}</span>${cost}</button></li>`;
  });
  return `<ul class="moment-list">${items.join('')}</ul>`;
}

/** The biggest swings of luck, as a list; empty text when there were none. */
export function luckHtml(data: ReviewData, you: Slot): string {
  const items = data.turns
    .filter((turn) => turn.luck !== null && Math.abs(turn.luck) >= LUCK_THRESHOLD)
    .sort((a, b) => Math.abs(b.luck ?? 0) - Math.abs(a.luck ?? 0))
    .slice(0, 4)
    .map((turn) => {
      const forYou = you === 'p1' ? (turn.luck ?? 0) : -(turn.luck ?? 0);
      return `<li><b>Before turn ${n(turn.turn)}</b>: ${forYou > 0 ? '+' : '-'}${n(Math.abs(forYou))} points ${forYou > 0 ? 'your way' : 'against you'}, beyond the moves played (a crit, a miss, a damage roll, or something revealed)</li>`;
    });
  return items.length === 0 ? '<p class="meta">No big swings of luck.</p>' : `<ul class="plain-list">${items.join('')}</ul>`;
}

/** What each verdict means, taken from the bands the grades use (points of win chance lost). */
export function verdictGuideHtml(): string {
  const rows: [string, string][] = [
    ['best', 'Lost under 2 points compared with the engine\'s top choice.'],
    ['good', 'Lost under 5 points.'],
    ['good prediction', 'The engine disliked the move overall, but it was right against what the opponent actually played.'],
    ['inaccuracy', 'Lost 5 to 10 points.'],
    ['mistake', 'Lost 10 to 20 points.'],
    ['blunder', 'Lost 20 points or more.'],
    ['forced', 'The only legal choice.'],
    ['unknown', 'The engine could not grade this turn.'],
  ];
  return `<div class="guide">${rows
    .map(([id, text]) => `<div class="guide-row"><span class="badge ${tagClass(id)}"><span class="icon" aria-hidden="true">${TAG_ICON[id] ?? '–'}</span>${escapeText(tagText(id))}</span><span>${escapeText(text)}</span></div>`)
    .join('')}</div>`;
}

/** One decimal place, or `?` when the value is not a finite number. */
const one = (value: unknown): string => (typeof value === 'number' && Number.isFinite(value) ? (Math.round(value * 10) / 10).toFixed(1) : '?');

/** A line about how much to trust the review: skipped turns, the bar check and the caveat on the grades. */
export function trustNote(data: ReviewData): string {
  const parts: string[] = [];
  if (data.skipped > 0) parts.push(`${n(data.skipped)} ${data.skipped === 1 ? 'turn' : 'turns'} could not be searched and ${data.skipped === 1 ? 'has' : 'have'} no grade.`);
  if (data.barCheck !== null) {
    const { mean, spread } = data.barCheck;
    parts.push(`Bar check: the next turn differed from what the played moves predicted by ${mean >= 0 ? '+' : ''}${one(mean)} points on average, ${one(spread)} either way.`);
  }
  parts.push("Grades are the engine's opinion and have not yet been checked against stronger players, so treat close calls as rough.");
  return parts.map(escapeText).join(' ');
}

/** Seconds as `45s`, `3m 05s` or `1h 02m`. */
export function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.round(Number.isFinite(seconds) ? seconds : 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
  if (m > 0) return `${m}m ${String(s).padStart(2, '0')}s`;
  return `${s}s`;
}

/**
 * The progress line for a review that is running, as plain text (escape it before writing it into a page).
 *
 * The time left comes from the search's own measured seconds per position, so it is a measurement of
 * this game's pace so far, not a guess; it is left out until the search has reported a pace.
 */
export function progressLine(progress: JobProgress | null, detail: string, startedAt: number, now: number): string {
  const elapsed = formatDuration((now - startedAt) / 1000);
  if (progress === null || progress.total <= 0) return `Running for ${elapsed}`;
  const done = Math.max(0, Math.min(progress.done, progress.total));
  const each = secondsEach(detail);
  const left = each !== null && done < progress.total ? `, about ${formatDuration(each * (progress.total - done))} left` : '';
  return `${done} of ${progress.total} turns searched${left} (running for ${elapsed})`;
}
