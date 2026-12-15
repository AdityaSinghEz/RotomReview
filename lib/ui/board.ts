/**
 * The battle scene: the position of one turn, laid out the way a Showdown battle looks.
 *
 * The opponent's Pokémon is at the top right and the player's at the bottom left, each with a plate
 * for its name, HP, status and stat changes. A row of dots stands for each team (one per Pokémon,
 * coloured by how hurt it is), and the weather and field sit above. Below the scene is a short list
 * of what happened. Every name comes from a game log, so all text is escaped here, and the numbers
 * are checked before they are written. Colour is never the only cue: HP always has its percentage
 * beside it, and a status or a Tera type is written out.
 *
 * Sprites are pictures from the Pokémon Showdown site. Each image carries a second address to try
 * when the first fails; the page swaps it in (see `watchSprites` in the review page) and the plate
 * still names the Pokémon if neither loads.
 */

import type { BoardLine, BoardMon, BoardSide, BoardSlot, BoardSnapshot, BoardTurn } from '../battle/board';
import { statName, statusName } from '../battle/board';
import { escapeText } from './charts';

/** Which moment of a turn the scene shows. */
export type Phase = 'start' | 'after';

/** Text to show beside each side's Pokémon, already escaped HTML (for example a move and its verdict). */
export type Callouts = Partial<Record<BoardSlot, string>>;

const STAT_ORDER = ['atk', 'def', 'spa', 'spd', 'spe', 'accuracy', 'evasion'];

/** A whole-number percentage from an HP fraction, or `null` when there is none. */
export function percentOfHp(hp: number | null): number | null {
  return typeof hp === 'number' && Number.isFinite(hp) ? Math.min(100, Math.max(0, Math.round(hp * 100))) : null;
}

/** The colour band of an HP value, so a bar can be coloured without the page doing any arithmetic. */
export function hpBand(hp: number | null): 'high' | 'mid' | 'low' | 'none' {
  const percent = percentOfHp(hp);
  if (percent === null) return 'none';
  return percent > 50 ? 'high' : percent >= 20 ? 'mid' : 'low';
}

const chip = (text: string, className = ''): string => `<span class="chip${className === '' ? '' : ` ${className}`}">${escapeText(text)}</span>`;

/** `+2 Attack` or `−1 Speed`, in the usual stat order. */
export function boostChips(boosts: Record<string, number>): string[] {
  const ids = Object.keys(boosts).filter((id) => (boosts[id] ?? 0) !== 0);
  ids.sort((x, y) => (STAT_ORDER.indexOf(x) + 1 || 99) - (STAT_ORDER.indexOf(y) + 1 || 99));
  return ids.map((id) => {
    const value = boosts[id] ?? 0;
    return `${value > 0 ? '+' : '−'}${Math.abs(value)} ${statName(id)}`;
  });
}

/** Species whose names have a hyphen that the sprite files do not keep. */
const HYPHENATED: [string, string][] = [
  ['ho-oh', 'hooh'],
  ['jangmo-o', 'jangmoo'],
  ['hakamo-o', 'hakamoo'],
  ['kommo-o', 'kommoo'],
];

/**
 * The file name of a species' sprite on the Showdown site: lower case, no punctuation, with one
 * hyphen before the form (`Rotom-Wash` is `rotom-wash`, `Urshifu-Rapid-Strike` is `urshifu-rapidstrike`).
 */
export function spriteId(species: string): string {
  let name = species.toLowerCase().trim();
  for (const [from, to] of HYPHENATED) if (name === from || name.startsWith(`${from}-`)) name = to + name.slice(from.length);
  const [base = '', ...form] = name.split('-');
  const clean = (text: string): string => text.replace(/[^a-z0-9]/g, '');
  const joined = clean(form.join(''));
  return joined === '' ? clean(base) : `${clean(base)}-${joined}`;
}

/** Where a species' sprite is, and a plainer picture to try when it is missing. `back` is the view from behind. */
export function spriteUrls(species: string, back: boolean): { primary: string; fallback: string } {
  const id = spriteId(species);
  return {
    primary: `https://play.pokemonshowdown.com/sprites/ani${back ? '-back' : ''}/${id}.gif`,
    fallback: `https://play.pokemonshowdown.com/sprites/gen5${back ? '-back' : ''}/${id}.png`,
  };
}

function sprite(mon: BoardMon | undefined, back: boolean): string {
  if (mon === undefined || spriteId(mon.species) === '') return '<div class="sprite-box empty"></div>';
  const { primary, fallback } = spriteUrls(mon.species, back);
  return (
    `<div class="sprite-box${mon.fainted ? ' fainted' : ''}"><img class="sprite" src="${escapeText(primary)}" data-fallback="${escapeText(fallback)}" ` +
    `alt="" decoding="async" referrerpolicy="no-referrer" /></div>`
  );
}

function hpBar(mon: BoardMon): string {
  const percent = percentOfHp(mon.hp);
  const text = mon.fainted ? 'Fainted' : percent === null ? 'HP not known' : `${percent}%`;
  const width = mon.fainted ? 0 : (percent ?? 0);
  return (
    `<div class="hp-row"><div class="hp ${mon.fainted ? 'none' : hpBand(mon.hp)}" role="img" aria-label="${escapeText(`${mon.species}: ${text === 'Fainted' ? 'fainted' : `${text} HP`}`)}">` +
    `<span style="width:${width}%"></span></div><span class="hp-text">${escapeText(text)}</span></div>`
  );
}

function plate(mon: BoardMon | undefined, side: BoardSide, callout: string | undefined): string {
  if (mon === undefined) return '<div class="plate empty"><p class="meta">No Pokémon in play</p></div>';
  const chips = [
    mon.tera === null ? '' : chip(`Tera ${mon.tera}`, 'tera'),
    mon.status === null ? '' : chip(statusName(mon.status), 'status'),
    ...side.volatiles.map((v) => chip(v)),
    ...boostChips(side.boosts).map((b) => chip(b, b.startsWith('+') ? 'up' : 'down')),
  ].join('');
  return (
    `<div class="plate"><div class="mon-title"><strong>${escapeText(mon.species)}</strong></div>${hpBar(mon)}` +
    `${chips === '' ? '' : `<div class="chips">${chips}</div>`}${callout === undefined ? '' : `<div class="callout">${callout}</div>`}</div>`
  );
}

/** How many Pokémon of a side have not yet come out, or 0 when the team size is not known. */
function unseen(side: BoardSide): number {
  return side.teamSize === null ? 0 : Math.max(0, side.teamSize - side.mons.length);
}

/** How many Pokémon a side still has, or `null` when the team size is not known. */
export function remainingOf(side: BoardSide): number | null {
  return side.teamSize === null ? null : Math.max(0, side.teamSize - side.mons.filter((m) => m.fainted).length);
}

/** One dot per Pokémon: coloured by HP, struck out when fainted, hollow when not seen yet. */
function pips(side: BoardSide, title: string): string {
  const seen = side.mons.map((m) => {
    const percent = percentOfHp(m.hp);
    const text = m.fainted ? `${m.species}: fainted` : `${m.species}: ${percent === null ? 'HP not known' : `${percent}%`}${m.status === null ? '' : `, ${statusName(m.status).toLowerCase()}`}`;
    return `<li class="pip ${m.fainted ? 'out' : hpBand(m.hp)}${m.active ? ' on' : ''}" title="${escapeText(text)}" aria-label="${escapeText(text)}"></li>`;
  });
  const hidden = Array.from({ length: unseen(side) }, () => '<li class="pip unseen" title="Not seen yet" aria-label="Not seen yet"></li>');
  const left = remainingOf(side);
  return `<div class="pips-row"><ul class="pips" aria-label="${escapeText(title)}">${[...seen, ...hidden].join('')}</ul>${left === null ? '' : `<span class="count">${left} left</span>`}</div>`;
}

function benchItem(mon: BoardMon): string {
  const percent = percentOfHp(mon.hp);
  const state = mon.fainted ? 'Fainted' : percent === null ? '?' : `${percent}%`;
  return (
    `<li class="mini${mon.fainted ? ' down' : ''}"><span class="mini-name">${escapeText(mon.species)}</span>` +
    `<span class="mini-hp ${mon.fainted ? 'none' : hpBand(mon.hp)}" aria-hidden="true"><span style="width:${mon.fainted ? 0 : (percent ?? 0)}%"></span></span>` +
    `<span class="mini-text">${escapeText(state)}${mon.status === null || mon.fainted ? '' : `, ${escapeText(statusName(mon.status).toLowerCase())}`}</span></li>`
  );
}

function conditionChips(side: BoardSide): string {
  const names = Object.keys(side.conditions);
  if (names.length === 0) return '';
  return `<div class="chips conditions">${names.map((name) => chip((side.conditions[name] ?? 1) > 1 ? `${name} ×${side.conditions[name]}` : name, 'field')).join('')}</div>`;
}

function fieldStrip(board: BoardSnapshot): string {
  const items = [board.weather === null ? '' : chip(board.weather, 'field'), ...board.field.map((f) => chip(f, 'field'))].join('');
  return items === '' ? '' : `<div class="field-strip" aria-label="Weather and field"><div class="chips">${items}</div></div>`;
}

function linesHtml(lines: readonly BoardLine[], you: BoardSlot): string {
  if (lines.length === 0) return '';
  const items = lines
    .map((line) => {
      const who = line.side === null ? 'field' : line.side === you ? 'you' : 'them';
      const label = line.side === null ? 'Field' : line.side === you ? 'You' : 'Opponent';
      return `<li class="line ${who}"><span class="line-who">${label}</span><span>${escapeText(line.text)}</span></li>`;
    })
    .join('');
  return `<div class="happened"><h4>What happened</h4><ol>${items}</ol></div>`;
}

/** The two teams' Pokémon in full, for the fold under the scene. */
function teams(board: BoardSnapshot, you: BoardSlot): string {
  const other: BoardSlot = you === 'p1' ? 'p2' : 'p1';
  const list = (slot: BoardSlot, title: string): string => {
    const side = board.sides[slot];
    const items = side.mons.map(benchItem).join('');
    const hidden = unseen(side);
    return `<div><h5>${escapeText(title)}</h5><ul class="bench">${items}${hidden === 0 ? '' : `<li class="mini unknown"><span class="mini-name">${hidden} not seen yet</span></li>`}</ul></div>`;
  };
  return `<details class="teams"><summary>Both teams</summary><div class="teams-body">${list(other, 'Opponent')}${list(you, 'You')}</div></details>`;
}

/**
 * The scene for one turn.
 *
 * The buttons carry `data-phase` (`start` or `after`) for the page to wire up. The leads (turn 0)
 * have a single position, so they get no switch.
 *
 * @param phase - `start` is the position the player was choosing a move in; `after` is the result.
 * @param callouts - Escaped HTML shown beside a side's Pokémon after the turn, such as the move it used.
 */
export function boardHtml(turn: BoardTurn, you: BoardSlot, phase: Phase, callouts: Callouts = {}): string {
  const board = phase === 'after' || turn.turn === 0 ? turn.after : turn.start;
  const other: BoardSlot = you === 'p1' ? 'p2' : 'p1';
  const button = (value: Phase, text: string): string =>
    `<button type="button" class="seg-btn" data-phase="${value}" aria-pressed="${phase === value}">${escapeText(text)}</button>`;
  const switcher =
    turn.turn === 0 ? '' : `<div class="seg-toggle" role="group" aria-label="Which moment to show">${button('start', 'Before the moves')}${button('after', 'After the moves')}</div>`;
  const shown = phase === 'after' || turn.turn === 0;
  const callout = (slot: BoardSlot): string | undefined => (shown ? callouts[slot] : undefined);
  const foe = board.sides[other].mons.find((m) => m.active);
  const ally = board.sides[you].mons.find((m) => m.active);
  return (
    `<div class="board-head"><h3>${turn.turn === 0 ? 'The leads' : 'The battle'}</h3>${switcher}</div>` +
    `<div class="scene">${fieldStrip(board)}` +
    `<div class="foe"><div class="slot">${plate(foe, board.sides[other], callout(other))}${conditionChips(board.sides[other])}${pips(board.sides[other], "Opponent's team")}</div>${sprite(foe, false)}</div>` +
    `<div class="ally">${sprite(ally, true)}<div class="slot">${plate(ally, board.sides[you], callout(you))}${conditionChips(board.sides[you])}${pips(board.sides[you], 'Your team')}</div></div>` +
    `</div>${linesHtml(turn.lines, you)}${teams(board, you)}`
  );
}
