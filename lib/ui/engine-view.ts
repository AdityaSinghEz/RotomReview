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
  return `<span class="badge ${tagClass(move.tag)}"${rough}>${escapeText(tagText(move.tag))}${showScore ? ` ${n(move.score)}` : ''}${move.approximate ? '~' : ''}</span>`;
}

/** The lines under a verdict: what it cost, what was better, whether it got read, and the Tera grade. */
export function moveNotes(move: MoveReview): string[] {
  const notes: string[] = [];
  const costly = move.tag === 'inaccuracy' || move.tag === 'mistake' || move.tag === 'blunder';
  if (move.cost !== null && move.cost >= 2 && move.bestMove !== null && (costly || move.tag === 'good' || move.tag === 'good prediction')) {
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
        `<tr><td class="num">${n(turn.turn)}<div class="meta">${n(you === 'p1' ? turn.p1 : turn.p2)}%</div></td>` +
        `<td>${moveCell(turn.sides[you], true)}</td><td>${moveCell(turn.sides[other(you)], true)}</td></tr>`,
    )
    .join('');
  return `<table><thead><tr><th>Turn<div class="meta">your chance</div></th><th>You</th><th>Opponent</th></tr></thead><tbody>${rows}</tbody></table>`;
}

const tile = (value: string, label: string): string => `<div class="tile"><b>${escapeText(value)}</b><span>${escapeText(label)}</span></div>`;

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

/** The headline numbers: both players' move scores, costly moves and times read. */
export function summaryTiles(data: ReviewData, you: Slot): string {
  const mine = data.summary[you];
  const theirs = data.summary[other(you)];
  const score = (side: { average: number | null; judged: number }): string => (side.average === null ? 'n/a' : `${n(side.average)}/100`);
  const costly = (counts: Record<string, number>): number => (counts.mistake ?? 0) + (counts.blunder ?? 0);
  return (
    '<div class="tiles">' +
    tile(score(mine), `your move score (${n(mine.judged)} moves)`) +
    tile(score(theirs), `their move score (${n(theirs.judged)} moves)`) +
    tile(`${costly(mine.counts)} - ${costly(theirs.counts)}`, 'mistakes and blunders (you - them)') +
    tile(`${gotReadCount(data, you)} - ${gotReadCount(data, other(you))}`, 'times read (you - them)') +
    '</div>' +
    `<div class="counts"><b>You</b> ${tagCounts(mine.counts)}</div><div class="counts"><b>Them</b> ${tagCounts(theirs.counts)}</div>`
  );
}

/** Luck smaller than this many points is not worth listing. */
const LUCK_THRESHOLD = 15;

/** The turns worth a look: the costliest moves, the times the player was read, and the biggest swings of luck. */
export function momentsHtml(data: ReviewData, you: Slot): string {
  const byTurn = new Map(data.turns.map((turn) => [turn.turn, turn]));
  const list = (title: string, items: string[], none: string): string =>
    `<div class="moment-list"><h4>${escapeText(title)}</h4>${items.length === 0 ? `<p class="meta">${escapeText(none)}</p>` : `<ul>${items.map((item) => `<li>${item}</li>`).join('')}</ul>`}</div>`;

  const misses = data.summary[you].biggestMisses.map((miss) => {
    const better = byTurn.get(miss.turn)?.sides[you].bestMove ?? null;
    return `<b>Turn ${n(miss.turn)}</b>: ${escapeText(miss.label)} cost ${n(miss.cost)} points${better === null ? '' : `. Better: ${escapeText(better)}`}`;
  });
  const read = data.turns
    .filter((turn) => turn.sides[you].gotRead)
    .slice(0, 5)
    .map((turn) => {
      const reply = turn.sides[you].reply;
      return `<b>Turn ${n(turn.turn)}</b>: ${escapeText(turn.sides[you].label)}${reply === null ? '' : ` was punished by ${escapeText(reply.label)}`}`;
    });
  const luck = data.turns
    .filter((turn) => turn.luck !== null && Math.abs(turn.luck) >= LUCK_THRESHOLD)
    .sort((a, b) => Math.abs(b.luck ?? 0) - Math.abs(a.luck ?? 0))
    .slice(0, 4)
    .map((turn) => {
      const forYou = you === 'p1' ? (turn.luck ?? 0) : -(turn.luck ?? 0);
      return `<b>Before turn ${n(turn.turn)}</b>: ${forYou > 0 ? '+' : '-'}${n(Math.abs(forYou))} points ${forYou > 0 ? 'your way' : 'against you'}, beyond the moves played (a crit, miss or roll, or something revealed)`;
    });

  return `<div class="moments">${list('Your costliest moves', misses, 'No move cost you 5 points or more.')}${list('Where you got read', read, 'None.')}${list('Swings of luck', luck, 'No big swings.')}</div>`;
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
