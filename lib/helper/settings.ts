/**
 * How hard the engine searches, as chosen when the helper is started.
 *
 * Fewer iterations is faster and rougher; more threads use more of the computer's cores. Lowering
 * `qIterations` shortens the equal-effort values that grade each choice, and `0` turns them off,
 * which brings back the bias where the engine's favourite move looks better than it is. None of
 * these has been compared against the default for grade accuracy, so the defaults are the
 * settings the project was tested with.
 */
export interface SearchSettings {
  /** Iterations of each main search of a position. */
  iterations: number;
  /** Threads the engine may use for one search. */
  threads: number;
  /** Iterations used to value each choice one turn ahead; `0` turns those values off. */
  qIterations: number;
}

/** The settings the project was tested with. */
export const DEFAULT_SEARCH: SearchSettings = { iterations: 40000, threads: 1, qIterations: 4000 };

/** What the command line gave, as the text the user typed. */
export interface SearchInput {
  iterations?: string;
  threads?: string;
  'q-iterations'?: string;
}

function whole(name: string, text: string | undefined, min: number, max: number, fallback: number): number {
  if (text === undefined) return fallback;
  const value = Number(text);
  if (text.trim() === '' || !Number.isInteger(value) || value < min || value > max) {
    throw new Error(`--${name} must be a whole number from ${min} to ${max}, not "${text}"`);
  }
  return value;
}

/** Reads the three settings, filling in the defaults; throws a sentence naming the first bad value. */
export function parseSearchSettings(input: SearchInput): SearchSettings {
  return {
    iterations: whole('iterations', input.iterations, 1000, 2_000_000, DEFAULT_SEARCH.iterations),
    threads: whole('threads', input.threads, 1, 64, DEFAULT_SEARCH.threads),
    qIterations: whole('q-iterations', input['q-iterations'], 0, 200_000, DEFAULT_SEARCH.qIterations),
  };
}

/** The arguments to give `tools/engine/search.py` for these settings. */
export function searchArguments(settings: SearchSettings): string[] {
  return ['--iterations', String(settings.iterations), '--threads', String(settings.threads), '--q-iterations', String(settings.qIterations)];
}

/** One line for the helper's start-up message. */
export function describeSearch(settings: SearchSettings): string {
  const text = `${settings.iterations} iterations, ${settings.threads} thread${settings.threads === 1 ? '' : 's'}, ${settings.qIterations} for equal-effort values`;
  const changed = (Object.keys(DEFAULT_SEARCH) as (keyof SearchSettings)[]).some((key) => settings[key] !== DEFAULT_SEARCH[key]);
  const off = settings.qIterations === 0 ? ' (equal-effort values OFF: grades are less reliable)' : '';
  return `${text}${changed ? ' (not the tested defaults)' : ''}${off}`;
}
