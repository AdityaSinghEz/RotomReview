/**
 * The board of a game, turn by turn, rebuilt from its saved log.
 *
 * Playing the log through {@link boardsFromLog} gives, for every turn, how the field looked when the
 * turn began, how it looked when the turn was over, and a short list of what happened in between.
 * The review page draws this so the player sees the position instead of having to remember it.
 *
 * Only what the log shows is here, which is what the player was shown: a Pokémon that never came
 * out is not listed, and the opponent's HP is a percentage. Substitutes, confusion and a few other
 * conditions are kept; the rest of a Pokémon's volatile state is not.
 */

import { parseMessage, type ProtocolEvent } from '../protocol/parser';

export type BoardSlot = 'p1' | 'p2';

/** One Pokémon of a team, as far as the log has shown it. */
export interface BoardMon {
  /** The name it is shown under in the battle (its nickname, which is the species in a Random Battle). */
  name: string;
  species: string;
  /** HP as a fraction of full, or `null` when never reported. */
  hp: number | null;
  /** Status code such as `brn`, or `null`. */
  status: string | null;
  /** Tera type once terastallized. */
  tera: string | null;
  fainted: boolean;
  active: boolean;
}

/** One side of the field. */
export interface BoardSide {
  /** Player name, once announced. */
  player: string | null;
  /** Team size announced at the start, or `null` when not seen. */
  teamSize: number | null;
  /** Pokémon seen so far, in the order they first appeared. */
  mons: BoardMon[];
  /** Stat changes of the Pokémon in play, keyed by stat id (`atk`, `def`, `spa`, `spd`, `spe`, `accuracy`, `evasion`). */
  boosts: Record<string, number>;
  /** Short conditions on the Pokémon in play, such as `Substitute`. */
  volatiles: string[];
  /** Conditions on this side of the field, such as hazards and screens, with a layer count where there is one. */
  conditions: Record<string, number>;
}

/** The whole board at one moment. */
export interface BoardSnapshot {
  sides: Record<BoardSlot, BoardSide>;
  /** The weather's name, or `null` when there is none. */
  weather: string | null;
  /** Terrain and other field-wide effects, such as Trick Room. */
  field: string[];
}

/** One line of what happened in a turn. `side` is whose Pokémon it is about, `null` for the field or the game. */
export interface BoardLine {
  side: BoardSlot | null;
  text: string;
}

/** One turn of the game. Turn 0 is the leads. */
export interface BoardTurn {
  turn: number;
  /** The board when the turn began, before anyone chose a move. */
  start: BoardSnapshot;
  /** The board when the turn was over. */
  after: BoardSnapshot;
  lines: BoardLine[];
}

const emptySide = (): BoardSide => ({ player: null, teamSize: null, mons: [], boosts: {}, volatiles: [], conditions: {} });
const emptyBoard = (): BoardSnapshot => ({ sides: { p1: emptySide(), p2: emptySide() }, weather: null, field: [] });

/** A copy that later changes cannot reach. */
function copyOf(board: BoardSnapshot): BoardSnapshot {
  const side = (s: BoardSide): BoardSide => ({
    ...s,
    mons: s.mons.map((m) => ({ ...m })),
    boosts: { ...s.boosts },
    volatiles: [...s.volatiles],
    conditions: { ...s.conditions },
  });
  return { sides: { p1: side(board.sides.p1), p2: side(board.sides.p2) }, weather: board.weather, field: [...board.field] };
}

const STAT_NAMES: Record<string, string> = { atk: 'Attack', def: 'Defense', spa: 'Sp. Atk', spd: 'Sp. Def', spe: 'Speed', accuracy: 'Accuracy', evasion: 'Evasion' };

/** The display name of a stat id. */
export const statName = (id: string): string => STAT_NAMES[id] ?? id;

const STATUS_NAMES: Record<string, string> = { brn: 'Burned', par: 'Paralyzed', psn: 'Poisoned', tox: 'Badly poisoned', slp: 'Asleep', frz: 'Frozen' };

/** The display word for a status code. */
export const statusName = (code: string): string => STATUS_NAMES[code] ?? code;

const WEATHER_NAMES: Record<string, string> = {
  raindance: 'Rain',
  sunnyday: 'Sun',
  sandstorm: 'Sandstorm',
  snow: 'Snow',
  snowscape: 'Snow',
  hail: 'Hail',
  desolateland: 'Harsh sun',
  primordialsea: 'Heavy rain',
  deltastream: 'Strong winds',
};

/** Conditions on a Pokémon worth showing, by the id the log uses. */
const VOLATILES: Record<string, string> = {
  substitute: 'Substitute',
  confusion: 'Confused',
  leechseed: 'Leech Seed',
  taunt: 'Taunt',
  encore: 'Encore',
  torment: 'Torment',
  yawn: 'Drowsy',
  saltcure: 'Salt Cure',
  syrupbomb: 'Syrup Bomb',
  curse: 'Cursed',
  nightmare: 'Nightmare',
};

const idOf = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]/g, '');

/** `move: Stealth Rock` or `ability: Intimidate` as the bare name. */
const bareEffect = (text: string): string => text.trim().replace(/^(?:move|item|ability|condition|effect):\s*/i, '').trim();

/** Splits an identifier like `p1a: Latias` into its side and name. */
function identOf(text: string | undefined): { side: BoardSlot; name: string } | null {
  if (text === undefined) return null;
  const match = /^(p[12])[a-z]?:\s*(.+)$/.exec(text);
  return match ? { side: match[1] as BoardSlot, name: match[2] as string } : null;
}

/** The side named at the start of `p1: Player`. */
function sideOf(text: string | undefined): BoardSlot | null {
  const match = text === undefined ? null : /^(p[12])\b/.exec(text);
  return match ? (match[1] as BoardSlot) : null;
}

/** HP as a fraction, a status code and whether it fainted, from a condition such as `45/100 par` or `0 fnt`. */
function parseCondition(text: string | undefined): { hp: number | null; status: string | null; fainted: boolean } {
  const [first = '', second] = (text ?? '').trim().split(/\s+/);
  let hp: number | null = null;
  const pair = /^(\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)$/.exec(first);
  if (pair) hp = Number(pair[2]) > 0 ? Number(pair[1]) / Number(pair[2]) : null;
  else if (first === '0') hp = 0;
  const fainted = second === 'fnt' || hp === 0;
  return { hp, status: second !== undefined && second !== 'fnt' ? second : null, fainted };
}

/** The species at the front of `Latias, L82, F`. */
const speciesOf = (details: string | undefined): string => (details ?? '').split(',')[0]?.trim() ?? '';

const percentOf = (fraction: number): number => Math.round(fraction * 100);

/** Plays a log through and keeps the board as it goes. */
class Replayer {
  board = emptyBoard();
  readonly turns: BoardTurn[] = [];
  private current: { turn: number; start: BoardSnapshot; lines: BoardLine[] } = { turn: 0, start: emptyBoard(), lines: [] };

  /** The Pokémon in a slot, found by its name. */
  private mon(side: BoardSlot, name: string): BoardMon | undefined {
    return this.board.sides[side].mons.find((m) => m.name === name);
  }

  private activeOf(side: BoardSlot): BoardMon | undefined {
    return this.board.sides[side].mons.find((m) => m.active);
  }

  private say(side: BoardSlot | null, text: string): void {
    this.current.lines.push({ side, text });
  }

  /** Adds to the last line, such as "It was super effective" after a move. */
  private append(text: string): void {
    const last = this.current.lines[this.current.lines.length - 1];
    if (last !== undefined) last.text = `${last.text} ${text}`;
  }

  private close(nextTurn: number | null): void {
    this.turns.push({ turn: this.current.turn, start: this.current.start, after: copyOf(this.board), lines: this.current.lines });
    if (nextTurn !== null) this.current = { turn: nextTurn, start: copyOf(this.board), lines: [] };
  }

  /** Ends the last turn, after the final event of the log. */
  finish(): BoardTurn[] {
    // A log with no turn line has nothing to show.
    if (this.turns.length === 0 && this.current.lines.length === 0 && this.board.sides.p1.mons.length === 0) return [];
    this.close(null);
    // The leads have no beginning to show: their start is the board once they are out.
    const leads = this.turns[0];
    if (leads !== undefined && leads.turn === 0) leads.start = copyOf(leads.after);
    return this.turns;
  }

  private setHp(side: BoardSlot, name: string, condition: string | undefined): { before: number | null; after: number | null; mon: BoardMon } | null {
    const mon = this.mon(side, name);
    if (mon === undefined) return null;
    const parsed = parseCondition(condition);
    const before = mon.hp;
    mon.hp = parsed.hp;
    mon.status = parsed.fainted ? null : parsed.status;
    return { before, after: parsed.hp, mon };
  }

  private changeBoost(side: BoardSlot, stat: string | undefined, delta: number): void {
    if (stat === undefined || !Number.isFinite(delta)) return;
    const boosts = this.board.sides[side].boosts;
    const next = Math.max(-6, Math.min(6, (boosts[stat] ?? 0) + delta));
    if (next === 0) delete boosts[stat];
    else boosts[stat] = next;
  }

  /** Brings a Pokémon in, whether it was sent out or dragged. */
  private enter(event: ProtocolEvent, verb: 'sent out' | 'dragged out'): void {
    const who = identOf(event.args[0]);
    if (who === null) return;
    const side = this.board.sides[who.side];
    for (const m of side.mons) m.active = false;
    side.boosts = {};
    side.volatiles = [];
    const details = event.args[1];
    const condition = parseCondition(event.args[2]);
    let mon = this.mon(who.side, who.name);
    if (mon === undefined) {
      mon = { name: who.name, species: speciesOf(details) || who.name, hp: null, status: null, tera: null, fainted: false, active: false };
      side.mons.push(mon);
    }
    mon.species = speciesOf(details) || mon.species;
    mon.hp = condition.hp;
    mon.status = condition.fainted ? null : condition.status;
    mon.fainted = condition.fainted;
    mon.active = true;
    this.say(who.side, `${verb === 'sent out' ? 'Sent out' : 'Dragged out'} ${mon.species}.`);
  }

  apply(event: ProtocolEvent): void {
    const [a, b, c, d] = event.args;
    switch (event.command) {
      case 'player': {
        const slot = a === 'p1' || a === 'p2' ? a : null;
        if (slot !== null && b) this.board.sides[slot].player = b;
        break;
      }
      case 'teamsize': {
        const slot = a === 'p1' || a === 'p2' ? a : null;
        const size = Number(b);
        if (slot !== null && Number.isInteger(size)) this.board.sides[slot].teamSize = size;
        break;
      }
      case 'turn': {
        const turn = Number(a);
        if (Number.isInteger(turn)) this.close(turn);
        break;
      }
      case 'switch':
        this.enter(event, 'sent out');
        break;
      case 'drag':
        this.enter(event, 'dragged out');
        break;
      case 'replace':
      case 'detailschange':
      case '-formechange': {
        const who = identOf(a);
        const mon = who === null ? undefined : this.mon(who.side, who.name);
        const species = speciesOf(b);
        if (mon !== undefined && species !== '') mon.species = species;
        break;
      }
      case 'move': {
        const who = identOf(a);
        if (who !== null) this.say(who.side, `${this.mon(who.side, who.name)?.species ?? who.name} used ${b ?? 'a move'}.`);
        break;
      }
      case 'cant': {
        const who = identOf(a);
        if (who === null) break;
        const reasons: Record<string, string> = { slp: 'is asleep', par: 'is fully paralyzed', frz: 'is frozen', flinch: 'flinched', recharge: 'must recharge' };
        this.say(who.side, `${this.mon(who.side, who.name)?.species ?? who.name} ${reasons[b ?? ''] ?? `could not move${b ? ` (${bareEffect(b)})` : ''}`}.`);
        break;
      }
      case '-supereffective':
        this.append('It was super effective.');
        break;
      case '-resisted':
        this.append('It was not very effective.');
        break;
      case '-immune':
        this.append('It had no effect.');
        break;
      case '-crit':
        this.append('A critical hit!');
        break;
      case '-miss':
        this.append('It missed.');
        break;
      case '-fail':
        this.append('It failed.');
        break;
      case '-hitcount':
        if (b !== undefined) this.append(`Hit ${b} times.`);
        break;
      case '-damage':
      case '-heal': {
        const who = identOf(a);
        if (who === null) break;
        const result = this.setHp(who.side, who.name, b);
        if (result === null || result.before === null || result.after === null) break;
        const points = percentOf(Math.abs(result.after - result.before));
        if (points === 0) break;
        const from = c !== undefined && c.startsWith('[from]') ? bareEffect(c.slice(6)) : null;
        const verb = event.command === '-damage' ? 'lost' : 'recovered';
        const text = `${result.mon.species} ${verb} ${points}% of its HP${from === null ? '' : ` (${from})`}.`;
        // Damage from a move reads as part of the move line; anything else stands alone.
        if (from === null && event.command === '-damage') this.append(`${result.mon.species} lost ${points}%.`);
        else this.say(who.side, text);
        break;
      }
      case '-sethp': {
        const who = identOf(a);
        if (who !== null) this.setHp(who.side, who.name, b);
        break;
      }
      case 'faint': {
        const who = identOf(a);
        const mon = who === null ? undefined : this.mon(who.side, who.name);
        if (who === null || mon === undefined) break;
        mon.hp = 0;
        mon.fainted = true;
        mon.active = false;
        mon.status = null;
        this.board.sides[who.side].boosts = {};
        this.board.sides[who.side].volatiles = [];
        this.say(who.side, `${mon.species} fainted.`);
        break;
      }
      case '-status': {
        const who = identOf(a);
        const mon = who === null ? undefined : this.mon(who.side, who.name);
        if (who === null || mon === undefined || b === undefined) break;
        mon.status = b;
        this.say(who.side, `${mon.species} was ${statusName(b).toLowerCase()}.`);
        break;
      }
      case '-curestatus': {
        const who = identOf(a);
        const mon = who === null ? undefined : this.mon(who.side, who.name);
        if (who === null || mon === undefined) break;
        mon.status = null;
        this.say(who.side, `${mon.species} is no longer ${b ? statusName(b).toLowerCase() : 'affected'}.`);
        break;
      }
      case '-cureteam': {
        const who = identOf(a);
        const side = who?.side ?? sideOf(a);
        if (side !== null) for (const m of this.board.sides[side].mons) m.status = null;
        break;
      }
      case '-terastallize': {
        const who = identOf(a);
        const mon = who === null ? undefined : this.mon(who.side, who.name);
        if (who === null || mon === undefined || b === undefined) break;
        mon.tera = b;
        this.say(who.side, `${mon.species} terastallized into ${b}.`);
        break;
      }
      case '-boost':
      case '-unboost': {
        const who = identOf(a);
        const amount = Number(c);
        if (who === null || !Number.isFinite(amount)) break;
        this.changeBoost(who.side, b, event.command === '-boost' ? amount : -amount);
        const species = this.mon(who.side, who.name)?.species ?? who.name;
        const strength = amount >= 3 ? (event.command === '-boost' ? ' drastically' : ' severely') : amount === 2 ? (event.command === '-boost' ? ' sharply' : ' harshly') : '';
        this.say(who.side, `${species}'s ${statName(b ?? '')} ${event.command === '-boost' ? 'rose' : 'fell'}${strength}.`);
        break;
      }
      case '-setboost': {
        const who = identOf(a);
        const value = Number(c);
        if (who === null || b === undefined || !Number.isFinite(value)) break;
        if (value === 0) delete this.board.sides[who.side].boosts[b];
        else this.board.sides[who.side].boosts[b] = Math.max(-6, Math.min(6, value));
        break;
      }
      case '-clearboost':
      case '-clearnegativeboost':
      case '-clearpositiveboost': {
        const who = identOf(a);
        if (who === null) break;
        const boosts = this.board.sides[who.side].boosts;
        for (const stat of Object.keys(boosts)) {
          const value = boosts[stat] ?? 0;
          const clear = event.command === '-clearboost' || (event.command === '-clearnegativeboost' ? value < 0 : value > 0);
          if (clear) delete boosts[stat];
        }
        break;
      }
      case '-clearallboost':
        this.board.sides.p1.boosts = {};
        this.board.sides.p2.boosts = {};
        break;
      case '-invertboost': {
        const who = identOf(a);
        if (who === null) break;
        const boosts = this.board.sides[who.side].boosts;
        for (const stat of Object.keys(boosts)) boosts[stat] = -(boosts[stat] ?? 0);
        break;
      }
      case '-start': {
        const who = identOf(a);
        const label = b === undefined ? undefined : VOLATILES[idOf(bareEffect(b))];
        if (who === null || label === undefined) break;
        const list = this.board.sides[who.side].volatiles;
        if (!list.includes(label)) list.push(label);
        this.say(who.side, `${this.activeOf(who.side)?.species ?? who.name}: ${label}.`);
        break;
      }
      case '-end': {
        const who = identOf(a);
        const label = b === undefined ? undefined : VOLATILES[idOf(bareEffect(b))];
        if (who === null || label === undefined) break;
        const list = this.board.sides[who.side].volatiles;
        const at = list.indexOf(label);
        if (at >= 0) list.splice(at, 1);
        break;
      }
      case '-sidestart': {
        const side = sideOf(a);
        if (side === null || b === undefined) break;
        const name = bareEffect(b);
        const conditions = this.board.sides[side].conditions;
        conditions[name] = (conditions[name] ?? 0) + 1;
        this.say(side, `${name} was set up.`);
        break;
      }
      case '-sideend': {
        const side = sideOf(a);
        if (side === null || b === undefined) break;
        const name = bareEffect(b);
        delete this.board.sides[side].conditions[name];
        this.say(side, `${name} ended.`);
        break;
      }
      case '-weather': {
        if ((b ?? '').includes('[upkeep]')) break;
        if (a === undefined) break;
        const name = a === 'none' ? null : (WEATHER_NAMES[idOf(a)] ?? a);
        if (name !== this.board.weather) this.say(null, name === null ? 'The weather cleared.' : `${name} began.`);
        this.board.weather = name;
        break;
      }
      case '-fieldstart': {
        if (a === undefined) break;
        const name = bareEffect(a);
        if (!this.board.field.includes(name)) this.board.field.push(name);
        this.say(null, `${name} began.`);
        break;
      }
      case '-fieldend': {
        if (a === undefined) break;
        const name = bareEffect(a);
        this.board.field = this.board.field.filter((f) => f !== name);
        this.say(null, `${name} ended.`);
        break;
      }
      case '-ability': {
        const who = identOf(a);
        if (who !== null && b !== undefined && d === undefined && (c === undefined || c === 'boost')) this.say(who.side, `${this.mon(who.side, who.name)?.species ?? who.name}'s ${b}.`);
        break;
      }
      case '-enditem': {
        const who = identOf(a);
        if (who !== null && b !== undefined) this.say(who.side, `${this.mon(who.side, who.name)?.species ?? who.name}'s ${b} was used up.`);
        break;
      }
      case '-message': {
        if (a !== undefined && /forfeited|inactivity/.test(a)) this.say(null, a);
        break;
      }
      case 'win':
        if (a !== undefined) this.say(null, `${a} won the battle.`);
        break;
      case 'tie':
        this.say(null, 'The battle ended in a tie.');
        break;
      default:
        break;
    }
  }
}

/**
 * Rebuilds the board for every turn of a game.
 *
 * @param chunks - A game's saved log: the raw server messages for its room, in order.
 * @returns One entry per turn, starting with the leads as turn 0; empty when the log shows no game.
 */
export function boardsFromLog(chunks: readonly string[]): BoardTurn[] {
  let replay = new Replayer();
  for (const chunk of chunks) {
    for (const event of parseMessage(chunk).events) {
      // The server sends the whole log again when a room is rejoined, so start over.
      if (event.command === 'init') replay = new Replayer();
      else replay.apply(event);
    }
  }
  return replay.finish();
}

/** The turn with this number, or `undefined`. */
export function turnOf(boards: readonly BoardTurn[], turn: number): BoardTurn | undefined {
  return boards.find((t) => t.turn === turn);
}
