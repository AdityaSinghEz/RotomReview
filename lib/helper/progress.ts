/**
 * Reading the progress lines that the review's steps print.
 */

/** Positions searched so far, from a line like `12 positions done (0 failed, 7.3s each)`; otherwise `null`. */
export function searchedSoFar(line: string): number | null {
  const match = /^(\d+) positions done\b/.exec(line.trim());
  return match ? Number(match[1]) : null;
}

/** How many positions an export file holds: its non-empty lines. */
export function countLines(text: string): number {
  return text.split('\n').filter((line) => line.trim() !== '').length;
}

/** Splits streamed output into whole lines, keeping a trailing partial line for the next chunk. */
export function splitLines(pending: string, chunk: string): { lines: string[]; rest: string } {
  const parts = (pending + chunk).split(/\r?\n/);
  const rest = parts.pop() ?? '';
  return { lines: parts.filter((line) => line !== ''), rest };
}

/** Keeps only the last `limit` entries of a list, for a log tail. */
export function tail<T>(items: readonly T[], limit: number): T[] {
  return items.length <= limit ? [...items] : items.slice(items.length - limit);
}

/** Seconds per position from a progress line like `12 positions done (0 failed, 7.3s each)`; otherwise `null`. */
export function secondsEach(line: string): number | null {
  const match = /\b(\d+(?:\.\d+)?)s each\b/.exec(line);
  return match ? Number(match[1]) : null;
}
