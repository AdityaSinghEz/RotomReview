/**
 * The engine review of one game as plain data for the review page.
 *
 * `scripts/engine-report.ts` prints a game's review as text. This builds the same numbers (the eval
 * bar, each move's verdict and score, the "got read" flags, the Tera grades and the summary) as a
 * JSON-friendly object, so the review page can draw them. The grading calls are the same ones the
 * report makes, in the same order, so the page and the report agree.
 */

import { bestExpectedValue, judgeWithEngine, judgeWithQ, rootValue, type EnginePositionResult } from './engine-results';
import { judgeAgainstReply } from './reply';
import { chanceAfterMoves, luckSwing, summarize, verdictFor, winChances, type VerdictTag } from './verdict';

export type Slot = 'p1' | 'p2';

/** The part of an exported position the review needs: which turn it is and what each side played. */
export interface ExportedPosition {
  id: string;
  turn: number;
  played: { p1: string | null; p2: string | null };
}

/** Turns an engine id into a display name. `kind` says whether the id names a move or a Pokemon. */
export type NameOf = (kind: 'move' | 'pokemon', id: string) => string;

/** How the engine's Tera decision for a move was graded. */
export interface TeraReview {
  action: 'used' | 'held';
  grade: string;
  note: string;
  /** Win probability gained by Terastallizing now, in points, or `null` when not measured. */
  gain: number | null;
}

/** One side's move in one turn, with its grade. Percentages are 0 to 100. */
export interface MoveReview {
  /** The engine's name for the choice, for example `closecombat`, `closecombat-tera` or `switch greattusk`. */
  played: string | null;
  /** Display text for the choice. */
  label: string;
  tag: VerdictTag;
  /** 0 to 100, or `null` when the move could not be judged. */
  score: number | null;
  /** True when the engine's number for this move is rough, so the grade is less certain. */
  approximate: boolean;
  /** Win chance after this move, and after the engine's best move. */
  after: number | null;
  afterBest: number | null;
  /** Points of win chance the move gave up against the best move, never negative. */
  cost: number | null;
  /** Display text for the engine's best move, when it was not the move played. */
  bestMove: string | null;
  /** True when the opponent's actual reply punished this move (and the move was not a good prediction). */
  gotRead: boolean;
  /** How the move did against the reply that was actually played. */
  reply: { label: string; value: number; best: number; bestMove: string } | null;
  tera: TeraReview | null;
}

/** One turn: the bar and both sides' moves. */
export interface ReviewTurn {
  turn: number;
  /** Side one's win chance at the start of the turn, and side two's (they add to 100). */
  p1: number;
  p2: number;
  /** Points the position moved beyond what the two moves explain, in side one's favour; `null` for the first turn. */
  luck: number | null;
  sides: { p1: MoveReview; p2: MoveReview };
}

/** A costly move, for the "biggest misses" list. */
export interface Miss {
  turn: number;
  label: string;
  cost: number;
}

/** One side's totals over the game. */
export interface SideSummary {
  /** Average 0-100 score over the moves counted, or `null` when none could be judged. */
  average: number | null;
  judged: number;
  approximate: number;
  counts: Record<string, number>;
  biggestMisses: Miss[];
}

/** The engine review of one game. */
export interface ReviewData {
  version: 1;
  /** Replay id of the game. */
  id: string;
  builtAt: number;
  /** The two players' names in the replay, side one first, when known. */
  players: [string, string] | null;
  turns: ReviewTurn[];
  summary: { p1: SideSummary; p2: SideSummary };
  /** How far the next turn differed from what the played moves predicted: average and average size, in points. */
  barCheck: { mean: number; spread: number } | null;
  /** Turns that were exported but could not be searched, so they have no grade. */
  skipped: number;
}

/** Options for {@link buildReviewData}. */
export interface BuildOptions {
  nameOf?: NameOf;
  builtAt?: number;
  players?: [string, string] | null;
}

/** Fallback display name: the id with a capital letter. Real names come from the Showdown data. */
export const plainName: NameOf = (_kind, id) => (id === '' ? id : id.charAt(0).toUpperCase() + id.slice(1));

const TERA_SUFFIX = '-tera';
const SWITCH_PREFIX = 'switch ';

/** Display text for an engine choice: `Close Combat`, `Close Combat (Tera)` or `switch to Great Tusk`. */
export function labelFor(engine: string | null, nameOf: NameOf = plainName): string {
  if (engine === null) return '?';
  if (engine.startsWith(SWITCH_PREFIX)) return `switch to ${nameOf('pokemon', engine.slice(SWITCH_PREFIX.length))}`;
  if (engine.endsWith(TERA_SUFFIX)) return `${nameOf('move', engine.slice(0, -TERA_SUFFIX.length))} (Tera)`;
  return nameOf('move', engine);
}

/** The best move named by the engine is a plain move id (Tera variants are merged), or `switch x`. */
const bestLabel = (id: string | null, nameOf: NameOf): string | null => (id === null ? null : labelFor(id, nameOf));

const points = (fraction: number): number => Math.round(fraction * 100);

/** Grades one side's move for one position. Returns the move review and the numbers the bar needs. */
function reviewMove(
  result: EnginePositionResult,
  name: Slot,
  played: string | null,
  other: string | null,
  nameOf: NameOf,
): { move: MoveReview; value: number | null } {
  const judgement = judgeWithEngine(result[name] ?? [], played, result.q?.[name], other);
  const reply = result.matrix ? judgeAgainstReply(result.matrix, name, played, other) : null;
  const verdict = verdictFor(judgement, reply);

  const v = judgement.vsReply;
  const gotRead = v !== null && v.best - v.value >= 0.15 && verdict.tag !== 'good prediction';
  const judged = judgement.value !== null && judgement.top !== null && judgement.grade !== 'forced';
  const cost = judgement.value !== null && judgement.top !== null ? Math.max(0, points(judgement.top - judgement.value)) : null;

  const tera = judgement.tera;
  const showTera = tera !== null && (tera.action === 'used' || tera.grade !== 'best');

  const move: MoveReview = {
    played,
    label: labelFor(played, nameOf),
    tag: verdict.tag,
    score: verdict.score,
    approximate: verdict.approximate,
    after: judged && judgement.value !== null ? points(judgement.value) : null,
    afterBest: judged && judgement.top !== null ? points(judgement.top) : null,
    cost,
    bestMove: judged ? bestLabel(judgement.topMove, nameOf) : null,
    gotRead,
    reply: v === null ? null : { label: labelFor(v.reply, nameOf), value: points(v.value), best: points(v.best), bestMove: labelFor(v.bestMove, nameOf) },
    tera: showTera && tera !== null ? { action: tera.action, grade: tera.grade, note: tera.note, gain: tera.gain === null ? null : points(tera.gain) } : null,
  };
  // After both real moves, not the average over the replies the opponent might have made.
  const value = name === 'p1' && judgement.vsReply ? judgement.vsReply.value : judgement.value;
  return { move, value };
}

/**
 * Builds the review of one game from its exported positions and the search results.
 *
 * Positions with no usable search result (the search failed or the file has no row) are left out and
 * counted in `skipped`.
 *
 * @param states - Every exported position; other games' rows are ignored.
 * @param results - Every search result.
 * @param id - The replay id of the game to review.
 * @returns The review, or `null` when no position of the game was searched.
 */
export function buildReviewData(
  states: readonly ExportedPosition[],
  results: readonly EnginePositionResult[],
  id: string,
  options: BuildOptions = {},
): ReviewData | null {
  const nameOf = options.nameOf ?? plainName;
  const byKey = new Map(results.map((r) => [`${r.id}:${r.turn}`, r]));
  const mine = states.filter((s) => s.id === id);
  const rows = mine
    .flatMap((state) => {
      const result = byKey.get(`${state.id}:${state.turn}`);
      return result && result.error === undefined && result.p1 && result.p2 ? [{ state, result }] : [];
    })
    .sort((a, b) => a.state.turn - b.state.turn);
  if (rows.length === 0) return null;

  const turns: ReviewTurn[] = [];
  const tally: Record<Slot, ReturnType<typeof verdictFor>[]> = { p1: [], p2: [] };
  const misses: Record<Slot, Miss[]> = { p1: [], p2: [] };
  const swings: number[] = [];
  let afterPrevious: number | null = null;

  for (const { state, result } of rows) {
    // The bar comes from side one's full-information table alone, so it is one consistent evaluation.
    const yours = bestExpectedValue(result.bar?.p1) ?? bestExpectedValue(result.q?.p1);
    const chances = yours !== null ? winChances(yours, null) : winChances(rootValue(result.p1 ?? []), rootValue(result.p2 ?? []));
    const swing = luckSwing(afterPrevious, chances.p1);
    if (swing !== null) swings.push(swing);

    const values: Record<Slot, number | null> = { p1: null, p2: null };
    const sides = {} as { p1: MoveReview; p2: MoveReview };
    for (const name of ['p1', 'p2'] as const) {
      const played = state.played[name] ?? null;
      const other = state.played[name === 'p1' ? 'p2' : 'p1'] ?? null;
      const { move, value } = reviewMove(result, name, played, other, nameOf);
      sides[name] = move;
      values[name] = value;
      tally[name].push({ tag: move.tag, approximate: move.approximate, score: move.score });
      if (move.cost !== null && move.cost > 0 && move.bestMove !== null) misses[name].push({ turn: state.turn, label: move.label, cost: move.cost });
    }
    turns.push({ turn: state.turn, p1: chances.p1, p2: chances.p2, luck: swing, sides });

    // Baseline for luck: the full-information value of the pair actually played.
    const barPair =
      result.bar?.p1 && state.played.p1 && state.played.p2 ? judgeWithQ(result.bar.p1, state.played.p1, state.played.p2)?.vsReply?.value : undefined;
    afterPrevious = barPair !== undefined && barPair !== null ? 100 * barPair : chanceAfterMoves(values.p1, result.q?.p1 ? null : values.p2);
  }

  const side = (name: Slot): SideSummary => {
    const sum = summarize(tally[name]);
    return {
      average: sum.average,
      judged: sum.judged,
      approximate: sum.approximate,
      counts: sum.counts,
      biggestMisses: [...misses[name]].sort((a, b) => b.cost - a.cost).slice(0, 3).filter((m) => m.cost >= 5),
    };
  };
  const mean = swings.length === 0 ? null : swings.reduce((a, b) => a + b, 0) / swings.length;
  const spread = swings.length === 0 ? null : swings.reduce((a, b) => a + Math.abs(b), 0) / swings.length;

  return {
    version: 1,
    id,
    builtAt: options.builtAt ?? 0,
    players: options.players ?? null,
    turns,
    summary: { p1: side('p1'), p2: side('p2') },
    barCheck: mean === null || spread === null ? null : { mean: Math.round(mean * 10) / 10, spread: Math.round(spread * 10) / 10 },
    skipped: mine.length - rows.length,
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function isMoveReview(value: unknown): value is MoveReview {
  return isRecord(value) && typeof value.label === 'string' && typeof value.tag === 'string' && typeof value.gotRead === 'boolean';
}

function isSideSummary(value: unknown): value is SideSummary {
  return isRecord(value) && isRecord(value.counts) && Array.isArray(value.biggestMisses) && (value.average === null || typeof value.average === 'number');
}

/**
 * True when a value read from storage or from the helper has the shape of a {@link ReviewData}.
 *
 * It is checked before anything is drawn, because the value crossed a process boundary. The page
 * also escapes every text it writes into HTML.
 */
export function isReviewData(value: unknown): value is ReviewData {
  if (!isRecord(value) || value.version !== 1 || typeof value.id !== 'string' || !Array.isArray(value.turns)) return false;
  if (!isRecord(value.summary) || !isSideSummary(value.summary.p1) || !isSideSummary(value.summary.p2)) return false;
  return value.turns.every(
    (turn) =>
      isRecord(turn) &&
      typeof turn.turn === 'number' &&
      typeof turn.p1 === 'number' &&
      typeof turn.p2 === 'number' &&
      isRecord(turn.sides) &&
      isMoveReview(turn.sides.p1) &&
      isMoveReview(turn.sides.p2),
  );
}
