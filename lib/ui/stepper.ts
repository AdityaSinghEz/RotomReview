/**
 * The turn viewer: one turn of an engine review at a time.
 *
 * It opens with one plain sentence about the player's move, then the win-chance bar, then what each
 * side played and how the engine graded it. Everything here turns a {@link ReviewData} into HTML text
 * or plain numbers, so the tests can check the content and the escaping without a browser. A review
 * came from another program, so every piece of text is escaped and every number is checked before
 * it is written.
 */

import type { MoveReview, ReviewData, ReviewTurn, Slot } from '../review/review-data';
import { escapeText } from './charts';
import { badge, LUCK_THRESHOLD, moveNotes, tagClass, verdictWord } from './engine-view';

/** Lines from the battle log for the turn being shown, one list per side. */
export interface TurnContext {
  you: readonly string[];
  them: readonly string[];
}

const other = (slot: Slot): Slot => (slot === 'p1' ? 'p2' : 'p1');

/** A number for display: rounded, or `?` when it is not a finite number. */
const n = (value: unknown): string => (typeof value === 'number' && Number.isFinite(value) ? String(Math.round(value)) : '?');

/** A percentage kept inside 0 to 100, or `null` when it is not a finite number. */
function percent(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : null;
}

/** The player's chance of winning at the start of a turn, or `null` when it is not usable. */
function chanceOf(turn: ReviewTurn | undefined, you: Slot): number | null {
  return turn === undefined ? null : percent(you === 'p1' ? turn.p1 : turn.p2);
}

/** Keeps a turn position inside the review, rounding down; an empty review has no position. */
export function clampIndex(data: ReviewData, index: number): number {
  const last = data.turns.length - 1;
  if (last < 0 || !Number.isFinite(index)) return 0;
  return Math.min(last, Math.max(0, Math.floor(index)));
}

/** The position of a turn number in the review, or `null` when that turn was not reviewed. */
export function indexOfTurn(data: ReviewData, turn: number): number | null {
  const found = data.turns.findIndex((t) => t.turn === turn);
  return found < 0 ? null : found;
}

const isCostly = (move: MoveReview): boolean => move.tag === 'mistake' || move.tag === 'blunder';

/** Positions of the player's turns worth a stop: a mistake, a blunder or a move that got read. */
export function keyMoments(data: ReviewData, you: Slot): number[] {
  const found: number[] = [];
  data.turns.forEach((turn, index) => {
    const mine = turn.sides[you];
    if (isCostly(mine) || mine.gotRead) found.push(index);
  });
  return found;
}

/**
 * The next key moment after (or before) a position, or `null` when there is none that way.
 *
 * @param direction - 1 for later turns, -1 for earlier ones.
 */
export function stepToMoment(data: ReviewData, you: Slot, from: number, direction: 1 | -1): number | null {
  const moments = keyMoments(data, you);
  const found = direction === 1 ? moments.find((index) => index > from) : [...moments].reverse().find((index) => index < from);
  return found ?? null;
}

/**
 * One plain sentence about a move: what it was, and for a costly one what it cost and what was better.
 *
 * It is plain text; escape it before writing it into a page.
 */
export function moveHeadline(move: MoveReview): string {
  const better = move.bestMove !== null && move.bestMove !== move.label ? ` ${move.bestMove} was better.` : '';
  const cost = move.cost !== null && move.cost >= 1 ? ` cost ${n(move.cost)} ${Math.round(move.cost) === 1 ? 'point' : 'points'}` : '';
  switch (move.tag) {
    case 'best':
      return `Best move: ${move.label}.`;
    case 'good':
      return `Good move: ${move.label}.${move.cost !== null && move.cost >= 2 ? better.replace('was better', 'was slightly better') : ''}`;
    case 'good prediction':
      return `Good prediction: ${move.label} was right against what they actually played.`;
    case 'inaccuracy':
    case 'mistake':
    case 'blunder':
      return `${verdictWord(move.tag)}: ${move.label}${cost}.${better}`;
    case 'forced':
      return `Only choice: ${move.label}.`;
    default:
      return 'This move could not be judged.';
  }
}

/** Keeps letters and digits only, lower case, and drops the word Tera, to compare a move name with a log line. */
const plain = (text: string): string => text.toLowerCase().replace(/tera(stallized|stallize)?/g, '').replace(/[^a-z0-9]/g, '');

/**
 * True when the battle log shows something other than the move the engine graded.
 *
 * That happens when a Pokémon faints before it moves: the log has no move for it, but the replay
 * records what was chosen. The page then shows both, so the grade is never attached to a move that
 * was not played.
 */
export function logDiffers(label: string, lines: readonly string[]): boolean {
  if (lines.length === 0) return false;
  const wanted = plain(label);
  return wanted !== '' && !lines.some((line) => plain(line).includes(wanted));
}

/** The bar: the player's share in the player's colour, the opponent's in theirs, with a gap between. */
function bar(chance: number | null): string {
  if (chance === null) return '<div class="evalbar unknown" role="img" aria-label="Win chance not available"></div>';
  const mine = Math.round(chance);
  const theirs = 100 - mine;
  return (
    `<div class="evalbar" role="img" aria-label="Your chance of winning ${mine}%, the opponent's ${theirs}%">` +
    `<div class="bar-you" style="flex-grow:${mine}"><span>${mine}%</span></div>` +
    `<div class="bar-them" style="flex-grow:${theirs}"><span>${theirs}%</span></div></div>`
  );
}

/** The change in the player's chance since the last turn, as a signed number and a direction class. */
function change(now: number | null, before: number | null): { text: string; direction: 'up' | 'down' | 'flat' } | null {
  if (now === null || before === null) return null;
  const diff = Math.round(now - before);
  if (diff === 0) return { text: 'No change since the last turn', direction: 'flat' };
  return { text: `${diff > 0 ? '+' : '−'}${Math.abs(diff)} since the last turn`, direction: diff > 0 ? 'up' : 'down' };
}

/** A line about luck on this turn, or an empty string when it was small. */
function luckNote(turn: ReviewTurn, you: Slot): string {
  if (turn.luck === null || !Number.isFinite(turn.luck) || Math.abs(turn.luck) < LUCK_THRESHOLD) return '';
  const forYou = you === 'p1' ? turn.luck : -turn.luck;
  return `Luck: ${forYou > 0 ? '+' : '-'}${n(Math.abs(forYou))} points ${forYou > 0 ? 'your way' : 'against you'} since the last turn, beyond the moves played (a crit, a miss, a roll, or something revealed).`;
}

/** One side's row: the move, its verdict, then the notes and any log line that differs. */
function moveRow(title: string, className: string, move: MoveReview, logLines: readonly string[], costIsSaid: boolean): string {
  const after = costIsSaid && move.after !== null ? `<p class="move-line">Win chance after this move: ${n(move.after)}%</p>` : '';
  const notes = moveNotes(move, !costIsSaid).map((note) => `<p class="move-line">${note}</p>`).join('');
  const log = logDiffers(move.label, logLines)
    ? `<p class="move-line log">The battle log shows: ${logLines.map(escapeText).join('; ')}</p>`
    : '';
  return (
    `<li class="move-row ${className} tone-${tagClass(move.tag)}"><div class="move-top"><span class="who">${escapeText(title)}</span>` +
    `<strong class="move-name">${escapeText(move.label)}</strong>${badge(move)}</div>${after}${notes}${log}</li>`
  );
}

/**
 * The viewer for one turn: the controls, a sentence about the player's move, the win-chance bar and
 * a row for each side.
 *
 * The buttons carry `data-step` values the page wires up: `prev`, `next`, `prev-moment` and
 * `next-moment`. A button is disabled when there is nowhere to go that way.
 */
export function stepperHtml(data: ReviewData, you: Slot, position: number, context?: TurnContext): string {
  if (data.turns.length === 0) return '';
  const index = clampIndex(data, position);
  const turn = data.turns[index] as ReviewTurn;
  const total = data.turns.length;
  const now = chanceOf(turn, you);
  const delta = change(now, chanceOf(data.turns[index - 1], you));
  const mine = turn.sides[you];

  const button = (step: string, className: string, text: string, disabled: boolean): string =>
    `<button type="button" class="${className}" data-step="${step}"${disabled ? ' disabled' : ''}>${escapeText(text)}</button>`;
  const luck = luckNote(turn, you);

  return (
    `<div class="viewer-head"><h3 class="viewer-title">Turn ${n(turn.turn)} <span class="of">of ${total}</span></h3>` +
    `<div class="viewer-nav">${button('prev', 'btn', '‹ Previous', index === 0)}${button('next', 'btn', 'Next ›', index === total - 1)}</div></div>` +
    `<div class="viewer-jump">${button('prev-moment', 'link', '‹ Previous key moment', stepToMoment(data, you, index, -1) === null)}` +
    `${button('next-moment', 'link', 'Next key moment ›', stepToMoment(data, you, index, 1) === null)}</div>` +
    `<div aria-live="polite"><p class="headline tone-${tagClass(mine.tag)}">${escapeText(moveHeadline(mine))}</p>` +
    `<div class="evalrow"><span>Your chance of winning</span>${delta === null ? '' : `<span class="delta ${delta.direction}">${escapeText(delta.text)}</span>`}</div>${bar(now)}` +
    (luck === '' ? '' : `<p class="luck">${escapeText(luck)}</p>`) +
    `<ol class="moves">${moveRow('You', 'you', mine, context?.you ?? [], true)}${moveRow('Opponent', 'them', turn.sides[other(you)], context?.them ?? [], false)}</ol></div>`
  );
}
