/**
 * Small SVG charts for the review page, built as text.
 *
 * Colours come from CSS variables and classes set by the page, so the charts follow light and dark
 * mode. Every number written into the SVG is computed here; any text from a game is escaped.
 */

import type { GameResult } from '../catalog/types';
import type { Moment, TurnPoint } from './summary';

/** Escapes text for use in SVG or HTML. */
export function escapeText(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const round = (value: number): string => (Math.round(value * 10) / 10).toString();

/**
 * Both teams' health over the turns, with markers for knockouts and Terastallization.
 *
 * Health is 0 to 100. A turn without a value breaks the line instead of drawing a false drop.
 */
export function healthChart(points: readonly TurnPoint[], moments: readonly Moment[], width = 640, height = 220): string {
  const left = 36;
  const right = 12;
  const top = 12;
  const bottom = 28;
  const plotW = width - left - right;
  const plotH = height - top - bottom;
  const last = Math.max(1, ...points.map((p) => p.turn));
  const x = (turn: number): number => left + (turn / last) * plotW;
  const y = (value: number): number => top + (1 - value / 100) * plotH;

  const line = (pick: (p: TurnPoint) => number | null): string => {
    let path = '';
    let open = false;
    for (const point of points) {
      const value = pick(point);
      if (value === null) {
        open = false;
        continue;
      }
      path += `${open ? 'L' : 'M'}${round(x(point.turn))} ${round(y(value))} `;
      open = true;
    }
    return path.trim();
  };

  const grid = [0, 25, 50, 75, 100]
    .map((v) => `<line class="grid" x1="${left}" x2="${width - right}" y1="${round(y(v))}" y2="${round(y(v))}"/><text class="axis" x="${left - 6}" y="${round(y(v) + 4)}" text-anchor="end">${v}</text>`)
    .join('');
  const step = Math.max(1, Math.ceil(last / 10));
  const ticks: string[] = [];
  for (let turn = 0; turn <= last; turn += step) {
    ticks.push(`<text class="axis" x="${round(x(turn))}" y="${height - 8}" text-anchor="middle">${turn}</text>`);
  }

  const marks = moments
    .filter((m) => m.kind === 'faint' || m.kind === 'tera')
    .map((m) => {
      const point = points.find((p) => p.turn === m.turn);
      const value = point === undefined ? null : m.side === 'you' ? point.you : point.them;
      if (value === null) return '';
      return `<circle class="mark ${m.kind} ${m.side}" cx="${round(x(m.turn))}" cy="${round(y(value))}" r="4"><title>Turn ${m.turn}: ${escapeText(m.text)}</title></circle>`;
    })
    .join('');

  return `<svg class="chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="Team health by turn">` +
    grid + ticks.join('') +
    `<path class="line them" d="${line((p) => p.them)}"/><path class="line you" d="${line((p) => p.you)}"/>` +
    marks + '</svg>';
}

/** The player's chance of winning, 0 to 100, at the start of a turn. */
export interface EvalPoint {
  turn: number;
  you: number;
}

/** A costly move to mark on the win-chance chart: `error` is the player's own, `gift` the opponent's. */
export interface EvalMark {
  turn: number;
  kind: 'error' | 'gift';
  text: string;
}

/**
 * The player's win chance over the game, with a mark on every turn where a side made a costly move.
 *
 * A circle is the player's own costly move and a diamond is the opponent's, so the two differ by
 * shape and not only by colour. Every turn has an invisible column over it that carries the turn
 * number (`data-turn`) and the text for a tooltip (`data-tip`), which is how the page lets a person
 * point at a turn. The selected turn gets a vertical line and a ring.
 *
 * The values come from the engine review, which is another program's output, so a value that is not
 * a finite number is left out and the rest are clamped to 0 to 100. Returns an empty string when
 * fewer than two turns can be drawn.
 *
 * @param selected - The turn to highlight, or `null` for none.
 */
export function evalChart(points: readonly EvalPoint[], marks: readonly EvalMark[], width = 640, height = 220, selected: number | null = null): string {
  const usable = points
    .filter((p) => Number.isFinite(p.turn) && Number.isFinite(p.you))
    .map((p) => ({ turn: p.turn, you: Math.max(0, Math.min(100, p.you)) }))
    .sort((a, b) => a.turn - b.turn);
  const first = usable[0];
  const last = usable[usable.length - 1];
  if (first === undefined || last === undefined || last.turn <= first.turn) return '';

  const left = 40;
  const right = 16;
  const top = 16;
  const bottom = 30;
  const plotW = width - left - right;
  const plotH = height - top - bottom;
  const span = last.turn - first.turn;
  const x = (turn: number): number => left + ((turn - first.turn) / span) * plotW;
  const y = (value: number): number => top + (1 - value / 100) * plotH;

  const path = usable.map((p, i) => `${i === 0 ? 'M' : 'L'}${round(x(p.turn))} ${round(y(p.you))}`).join(' ');
  const area = `${path} L${round(x(last.turn))} ${round(y(0))} L${round(x(first.turn))} ${round(y(0))} Z`;

  const grid = [0, 25, 50, 75, 100]
    .map((v) => {
      const line = `<line class="grid${v === 50 ? ' mid' : ''}" x1="${left}" x2="${width - right}" y1="${round(y(v))}" y2="${round(y(v))}"/>`;
      return v % 50 === 0 ? `${line}<text class="axis" x="${left - 8}" y="${round(y(v) + 4)}" text-anchor="end">${v}%</text>` : line;
    })
    .join('');
  const step = Math.max(1, Math.ceil(span / 10));
  const ticks: string[] = [];
  for (let turn = Math.ceil(first.turn); turn <= last.turn; turn += step) {
    ticks.push(`<text class="axis" x="${round(x(turn))}" y="${height - 8}" text-anchor="middle">${turn}</text>`);
  }

  const byTurn = new Map(usable.map((p) => [p.turn, p]));
  const dots = marks
    .map((m) => {
      const point = byTurn.get(m.turn);
      if (point === undefined) return '';
      const cx = round(x(point.turn));
      const cy = y(point.you);
      const title = `<title>Turn ${round(m.turn)}: ${escapeText(m.text)}</title>`;
      if (m.kind === 'gift') {
        const d = `M${cx} ${round(cy - 7)} L${round(x(point.turn) + 7)} ${round(cy)} L${cx} ${round(cy + 7)} L${round(x(point.turn) - 7)} ${round(cy)} Z`;
        return `<path class="mark gift" d="${d}">${title}</path>`;
      }
      return `<circle class="mark error" cx="${cx}" cy="${round(cy)}" r="5">${title}</circle>`;
    })
    .join('');

  const notes = new Map<number, string[]>();
  for (const m of marks) notes.set(m.turn, [...(notes.get(m.turn) ?? []), m.text]);
  const column = Math.max(plotW / span, 6);
  const hits = usable
    .map((p) => {
      const tip = [`Turn ${round(p.turn)}: ${Math.round(p.you)}% chance of winning`, ...(notes.get(p.turn) ?? [])].join('\n');
      return `<rect class="hit" data-turn="${round(p.turn)}" data-tip="${escapeText(tip)}" x="${round(x(p.turn) - column / 2)}" y="${top}" width="${round(column)}" height="${round(plotH)}"/>`;
    })
    .join('');

  const picked = selected === null ? undefined : byTurn.get(selected);
  const cursor =
    picked === undefined
      ? ''
      : `<line class="cursor" x1="${round(x(picked.turn))}" x2="${round(x(picked.turn))}" y1="${top}" y2="${round(y(0))}"/>` +
        `<circle class="cursor-dot" cx="${round(x(picked.turn))}" cy="${round(y(picked.you))}" r="6"/>`;

  return `<svg class="chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="Your chance of winning by turn. Use the turn viewer below to step through the game.">` +
    grid + ticks.join('') +
    `<path class="eval-area" d="${area}"/><path class="line you" d="${path}"/>` +
    cursor + dots + hits + '</svg>';
}

/** A bar split into wins, ties, unknown results and losses, in that order. */
export function resultBar(results: readonly GameResult[], width = 320, height = 14): string {
  const total = results.length;
  if (total === 0) return '';
  const order: GameResult[] = ['win', 'tie', 'unknown', 'loss'];
  let offset = 0;
  const parts = order
    .map((kind) => {
      const count = results.filter((r) => r === kind).length;
      if (count === 0) return '';
      const w = (count / total) * width;
      const part = `<rect class="seg ${kind}" x="${round(offset)}" y="0" width="${round(w)}" height="${height}"><title>${count} ${kind}</title></rect>`;
      offset += w;
      return part;
    })
    .join('');
  return `<svg class="bar" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="Wins and losses">${parts}</svg>`;
}

/** One dot per game, oldest first, so a streak is easy to see. */
export function formDots(results: readonly GameResult[], dot = 10, gap = 4): string {
  const width = Math.max(results.length * (dot + gap), 1);
  const circles = results
    .map((kind, index) => `<circle class="seg ${kind}" cx="${index * (dot + gap) + dot / 2}" cy="${dot / 2}" r="${dot / 2}"><title>${kind}</title></circle>`)
    .join('');
  return `<svg class="dots" viewBox="0 0 ${width} ${dot}" width="${width}" height="${dot}" role="img" aria-label="Recent results">${circles}</svg>`;
}
