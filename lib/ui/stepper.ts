/**
 * The pieces of the turn viewer: one turn of an engine review at a time.
 *
 * The page is laid out like a game-review screen: the win-chance bar beside the battle scene, a
 * card with one plain sentence about the player's move, a list of every turn and the buttons that
 * step through them. Everything here turns a {@link ReviewData} into HTML text or plain numbers, so
 * the tests can check the content and the escaping without a browser. A review came from another
 * program, so every piece of text is escaped and every number is checked before it is written.
 */

import type { MoveReview, ReviewData, ReviewTurn, Slot } from '../review/review-data';
import { escapeText } from './charts';
import { badge, LUCK_THRESHOLD, moveNotes, tagClass, tagIcon, verdictWord } from './engine-view';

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

/**
 * The win-chance bar that stands beside the scene: the opponent's share on top, the player's below.
 *
 * @param chance - The player's chance of winning, 0 to 100, or `null` when it is not known.
 */
export function evalBarHtml(chance: number | null): string {
  const safe = percent(chance);
  if (safe === null) return '<div class="vbar unknown" role="img" aria-label="Win chance not available"></div>';
  const mine = Math.round(safe);
  const theirs = 100 - mine;
  return (
    `<div class="vbar" role="img" aria-label="Your chance of winning ${mine}%, the opponent's ${theirs}%">` +
    `<div class="vbar-them" style="flex-grow:${theirs}"></div><div class="vbar-you" style="flex-grow:${mine}"></div>` +
    `<span class="vbar-label">${mine}%</span></div>`
  );
}

/** The player's win chance at a position, for the bar beside the scene. */
export function chanceAt(data: ReviewData, you: Slot, position: number): number | null {
  return chanceOf(data.turns[clampIndex(data, position)], you);
}

/** The change in the player's chance since the last turn, as a signed number and a direction class. */
function change(now: number | null, before: number | null): { text: string; short: string; direction: 'up' | 'down' | 'flat' } | null {
  if (now === null || before === null) return null;
  const diff = Math.round(now - before);
  if (diff === 0) return { text: 'No change since the last turn', short: '0', direction: 'flat' };
  const sign = diff > 0 ? '+' : '−';
  return { text: `${sign}${Math.abs(diff)} since the last turn`, short: `${sign}${Math.abs(diff)}`, direction: diff > 0 ? 'up' : 'down' };
}

/** A line about luck on this turn, or an empty string when it was small. */
function luckNote(turn: ReviewTurn, you: Slot): string {
  if (turn.luck === null || !Number.isFinite(turn.luck) || Math.abs(turn.luck) < LUCK_THRESHOLD) return '';
  const forYou = you === 'p1' ? turn.luck : -turn.luck;
  return `Luck: ${forYou > 0 ? '+' : '-'}${n(Math.abs(forYou))} points ${forYou > 0 ? 'your way' : 'against you'} since the last turn, beyond the moves played (a crit, a miss, a roll, or something revealed).`;
}

/** The extra notes about one side's move, shown under "Details". */
function moveDetails(title: string, move: MoveReview, costIsSaid: boolean): string {
  const after = costIsSaid && move.after !== null ? [`Win chance after this move: ${n(move.after)}%`] : [];
  return [...after, ...moveNotes(move, !costIsSaid)].map((note) => `<p class="move-line"><b>${escapeText(title)}:</b> ${note}</p>`).join('');
}

/** One side's row: the move, its verdict and any log line that differs. */
function moveRow(title: string, className: string, move: MoveReview, logLines: readonly string[]): string {
  const log = logDiffers(move.label, logLines)
    ? `<p class="move-line log">The battle log shows: ${logLines.map(escapeText).join('; ')}</p>`
    : '';
  return (
    `<li class="move-row ${className} tone-${tagClass(move.tag)}"><div class="move-top"><span class="who">${escapeText(title)}</span>` +
    `<strong class="move-name">${escapeText(move.label)}</strong>${badge(move)}</div>${log}</li>`
  );
}

/**
 * The review card for one turn: a sentence about the player's move with its verdict symbol and the
 * change in win chance, a row for each side, and the buttons that jump between key moments.
 *
 * The jump buttons carry `data-step` values `prev-moment` and `next-moment`, and are disabled when
 * there is nowhere to go that way.
 */
export function cardHtml(data: ReviewData, you: Slot, position: number, context?: TurnContext): string {
  if (data.turns.length === 0) return '';
  const index = clampIndex(data, position);
  const turn = data.turns[index] as ReviewTurn;
  const now = chanceOf(turn, you);
  const delta = change(now, chanceOf(data.turns[index - 1], you));
  const mine = turn.sides[you];
  const luck = luckNote(turn, you);
  const theirs = turn.sides[other(you)];
  const details =
    (luck === '' ? '' : `<p class="luck">${escapeText(luck)}</p>`) + moveDetails('You', mine, true) + moveDetails('Opponent', theirs, false);
  const jump = (step: string, text: string, disabled: boolean): string =>
    `<button type="button" class="link" data-step="${step}"${disabled ? ' disabled' : ''}>${escapeText(text)}</button>`;
  return (
    `<div class="card-body" aria-live="polite"><div class="card-top"><span class="big-icon tone-${tagClass(mine.tag)}" aria-hidden="true">${escapeText(tagIcon(mine.tag))}</span>` +
    `<p class="headline tone-${tagClass(mine.tag)}">${escapeText(moveHeadline(mine))}</p>` +
    `${delta === null ? '' : `<span class="swing ${delta.direction}" title="${escapeText(delta.text)}">${escapeText(delta.short)}</span>`}</div>` +
    `<div class="evalrow"><span>Your chance of winning: ${now === null ? 'not available' : `${Math.round(now)}%`}</span></div>` +
    `<ol class="moves">${moveRow('You', 'you', mine, context?.you ?? [])}${moveRow('Opponent', 'them', theirs, context?.them ?? [])}</ol>` +
    (details === '' ? '' : `<details class="more"><summary>Details</summary>${details}</details>`) +
    '</div>' +
    `<div class="viewer-jump">${jump('prev-moment', '‹ Previous key moment', stepToMoment(data, you, index, -1) === null)}${jump('next-moment', 'Next key moment ›', stepToMoment(data, you, index, 1) === null)}</div>`
  );
}

const ICON = (path: string): string => `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false"><path fill="currentColor" d="${path}"/></svg>`;
const ICONS = {
  first: 'M6 5h2v14H6zM20 5v14L9 12z',
  prev: 'M15.4 6 14 4.6 6.6 12 14 19.4 15.4 18 9.4 12z',
  play: 'M8 5v14l11-7z',
  pause: 'M6 5h4v14H6zM14 5h4v14h-4z',
  next: 'M8.6 6 10 4.6 17.4 12 10 19.4 8.6 18l6-6z',
  last: 'M16 5h2v14h-2zM4 5v14l11-7z',
};

/**
 * The row of buttons under the scene: first turn, previous, play or pause, next, last turn.
 *
 * Each carries a `data-step` value (`first`, `prev`, `play`, `next`, `last`) and a text label for
 * screen readers. The play button is a toggle, so it reports whether it is playing.
 */
export function controlsHtml(position: number, total: number, playing: boolean): string {
  const atStart = position <= 0;
  const atEnd = position >= total - 1;
  const button = (step: string, label: string, icon: string, disabled: boolean, extra = ''): string =>
    `<button type="button" class="ctl" data-step="${step}" aria-label="${escapeText(label)}"${extra}${disabled ? ' disabled' : ''}>${ICON(icon)}</button>`;
  return (
    '<div class="controls" role="group" aria-label="Move through the turns">' +
    button('first', 'First turn', ICONS.first, atStart) +
    button('prev', 'Previous turn', ICONS.prev, atStart) +
    button('play', playing ? 'Pause' : 'Play the game', playing ? ICONS.pause : ICONS.play, total < 2 || (atEnd && !playing), ` aria-pressed="${playing}"`) +
    button('next', 'Next turn', ICONS.next, atEnd) +
    button('last', 'Last turn', ICONS.last, atEnd) +
    '</div>'
  );
}

/** One side's move in the turn list: the verdict symbol and the move. */
function listCell(move: MoveReview, className: string): string {
  return (
    `<span class="cell ${className}"><span class="mark tone-${tagClass(move.tag)}" title="${escapeText(verdictWord(move.tag))}" aria-label="${escapeText(verdictWord(move.tag))}">${escapeText(tagIcon(move.tag))}</span>` +
    `<span class="cell-label">${escapeText(move.label)}</span></span>`
  );
}

/**
 * Every turn as a row, with both sides' moves and their verdict symbols, the way a game's move list
 * reads. The row at `position` is marked as the current one. A row is a button with `data-turn`.
 */
export function moveListHtml(data: ReviewData, you: Slot, position: number): string {
  if (data.turns.length === 0) return '';
  const index = clampIndex(data, position);
  const rows = data.turns
    .map((turn, i) => {
      const costly = isCostly(turn.sides[you]) || turn.sides[you].gotRead;
      return (
        `<li><button type="button" class="turnrow${costly ? ' key' : ''}" data-turn="${n(turn.turn)}"${i === index ? ' aria-current="true"' : ''}>` +
        `<span class="tn">${n(turn.turn)}</span>${listCell(turn.sides[you], 'you')}${listCell(turn.sides[other(you)], 'them')}</button></li>`
      );
    })
    .join('');
  return `<div class="turnlist-head" aria-hidden="true"><span></span><span>You</span><span>Opponent</span></div><ol class="turnlist">${rows}</ol>`;
}
