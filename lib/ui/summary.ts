/**
 * What the review page shows about one game, worked out from the tracked battle.
 *
 * Everything here is plain data. The page turns it into charts and text, and the tests check the
 * numbers without a browser.
 */

import { toId } from '../catalog/record';
import type { BattleState, PlayerSlot } from '../battle/types';

/** Both teams after one turn. Team health is a percentage of a full team, or `null` if unknown. */
export interface TurnPoint {
  turn: number;
  you: number | null;
  them: number | null;
  youLeft: number | null;
  themLeft: number | null;
}

/** Something worth marking on the chart. */
export interface Moment {
  turn: number;
  side: 'you' | 'them';
  kind: 'faint' | 'tera' | 'crit' | 'miss';
  text: string;
}

/** Counts shown beside the chart. */
export interface GameStats {
  critsFor: number;
  critsAgainst: number;
  missesFor: number;
  missesAgainst: number;
  /** Turn each side Terastallized, or `null` if it never did. */
  youTera: number | null;
  themTera: number | null;
  knockoutsFor: number;
  knockoutsAgainst: number;
}

/** The slot the account played, or `null` if it is neither player. */
export function slotOf(state: Readonly<BattleState>, account: string): PlayerSlot | null {
  const me = toId(account);
  if (state.players.p1 && toId(state.players.p1.name) === me) return 'p1';
  if (state.players.p2 && toId(state.players.p2.name) === me) return 'p2';
  return null;
}

const other = (slot: PlayerSlot): PlayerSlot => (slot === 'p1' ? 'p2' : 'p1');

/** Team health as a percentage of a full team: 6 Pokemon at full health is 100. */
function percent(teamHp: number | null, size: number | null): number | null {
  if (teamHp === null || size === null || size <= 0) return null;
  return Math.max(0, Math.min(100, (teamHp / size) * 100));
}

/** Both teams' health and Pokemon remaining at the end of each turn. */
export function seriesOf(state: Readonly<BattleState>, you: PlayerSlot): TurnPoint[] {
  const points: TurnPoint[] = [];
  for (const record of state.turns) {
    const end = record.endState;
    if (end === null) continue;
    const mine = end[you];
    const theirs = end[other(you)];
    points.push({
      turn: record.turn,
      you: percent(mine.teamHp, state.sides[you].teamSize),
      them: percent(theirs.teamHp, state.sides[other(you)].teamSize),
      youLeft: mine.remaining,
      themLeft: theirs.remaining,
    });
  }
  return points;
}

/** Faints, Terastallizations, crits and misses, in turn order. */
export function momentsOf(state: Readonly<BattleState>, you: PlayerSlot): Moment[] {
  const out: Moment[] = [];
  const who = (slot: PlayerSlot): 'you' | 'them' => (slot === you ? 'you' : 'them');
  for (const record of state.turns) {
    for (const faint of record.faints) {
      out.push({ turn: record.turn, side: who(faint.side), kind: 'faint', text: `${faint.pokemon} fainted` });
    }
    for (const action of record.actions) {
      if (action.tera !== null) {
        out.push({ turn: record.turn, side: who(action.side), kind: 'tera', text: `${action.pokemon} Terastallized (${action.tera})` });
      }
    }
    for (const luck of record.luck) {
      if (luck.kind === 'crit') out.push({ turn: record.turn, side: who(luck.side), kind: 'crit', text: `Critical hit on ${luck.pokemon}` });
      if (luck.kind === 'miss') out.push({ turn: record.turn, side: who(luck.side), kind: 'miss', text: `${luck.pokemon} missed` });
    }
  }
  return out;
}

/** The counts for a game. A crit "for" the player is one that landed on the opponent. */
export function statsOf(state: Readonly<BattleState>, you: PlayerSlot): GameStats {
  const stats: GameStats = {
    critsFor: 0, critsAgainst: 0, missesFor: 0, missesAgainst: 0,
    youTera: null, themTera: null, knockoutsFor: 0, knockoutsAgainst: 0,
  };
  for (const record of state.turns) {
    for (const luck of record.luck) {
      if (luck.kind === 'crit') {
        if (luck.side === you) stats.critsAgainst++;
        else stats.critsFor++;
      }
      if (luck.kind === 'miss') {
        if (luck.side === you) stats.missesFor++;
        else stats.missesAgainst++;
      }
    }
    for (const faint of record.faints) {
      if (faint.side === you) stats.knockoutsAgainst++;
      else stats.knockoutsFor++;
    }
    for (const action of record.actions) {
      if (action.tera === null) continue;
      if (action.side === you) stats.youTera ??= record.turn;
      else stats.themTera ??= record.turn;
    }
  }
  return stats;
}
