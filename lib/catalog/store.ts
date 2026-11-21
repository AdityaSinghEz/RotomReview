/**
 * Keeping the catalog: adding games, attaching replay ids, listing per account.
 *
 * All functions are pure and return a new store, so they can be tested without
 * a browser. `storage.ts` connects them to the extension's storage.
 */

import type { CatalogRecord, CatalogStore } from './types';
import { replayMatchesRoom, toId } from './record';

/** Most games kept per account; older ones are dropped. */
export const MAX_PER_ACCOUNT = 500;

/** An empty store. */
export function emptyStore(): CatalogStore {
  return { accounts: {} };
}

/** Key for an account: its id form, so `Some Name` and `somename` are one account. */
function key(account: string): string {
  return toId(account);
}

/**
 * Adds a game, newest first. A game already in the catalog (same room) is
 * replaced only to keep an existing replay id.
 */
export function addRecord(store: CatalogStore, record: CatalogRecord): CatalogStore {
  const id = key(record.account);
  const existing = store.accounts[id] ?? [];
  const previous = existing.find((r) => r.roomId === record.roomId);
  const merged: CatalogRecord = previous ? { ...record, replayId: record.replayId ?? previous.replayId } : record;
  const others = existing.filter((r) => r.roomId !== record.roomId);
  const list = [merged, ...others].sort((a, b) => b.endedAt - a.endedAt).slice(0, MAX_PER_ACCOUNT);
  return { accounts: { ...store.accounts, [id]: list } };
}

/**
 * Attaches a replay id to the game in a room.
 *
 * @returns The new store, or the same store if no game matches.
 */
export function attachReplayId(store: CatalogStore, account: string, roomId: string, replayId: string): CatalogStore {
  const id = key(account);
  const list = store.accounts[id];
  if (!list?.some((r) => r.roomId === roomId)) return store;
  return {
    accounts: { ...store.accounts, [id]: list.map((r) => (r.roomId === roomId ? { ...r, replayId } : r)) },
  };
}

/** A account's games, newest first. */
export function listForAccount(store: CatalogStore, account: string): CatalogRecord[] {
  return store.accounts[key(account)] ?? [];
}

/** Accounts that have at least one game. */
export function accountNames(store: CatalogStore): string[] {
  return Object.values(store.accounts)
    .map((list) => list[0]?.account)
    .filter((name): name is string => name !== undefined);
}

/** The line shown in the menu for a game, for example `You vs Meijis: win in 24 turns`. */
export function describeRecord(record: CatalogRecord): string {
  const how = record.outcome ?? 'finished';
  if (how === 'left') return `You vs ${record.opponent}: left after ${record.turns} turns`;
  if (how === 'playing') return `You vs ${record.opponent}: unfinished after ${record.turns} turns`;
  const outcome = record.result === 'win' ? 'win' : record.result === 'loss' ? 'loss' : record.result === 'tie' ? 'tie' : 'unknown';
  const forfeit = how === 'forfeit' ? ' (forfeit)' : '';
  return `You vs ${record.opponent}: ${outcome} in ${record.turns} turns${forfeit}`;
}

/**
 * The commands that review a game, once the replay has been saved, one per
 * line. They are on separate lines instead of joined with `&&` because older
 * Windows PowerShell does not accept `&&`; pasted into a terminal, each line
 * runs in turn.
 */
export function reviewCommand(record: CatalogRecord): string | null {
  if (record.replayId === null) return null;
  return [
    `npm run replays:download -- --replay ${record.replayId}`,
    'npm run sim:setup',
    `npm run engine:review -- --id ${record.replayId} --python .venv\\Scripts\\python.exe`,
  ].join('\n');
}

/**
 * Finds the game a saved replay belongs to.
 *
 * @returns The matching game that has no replay id yet, or `null`.
 */
export function findGameForReplay(store: CatalogStore, account: string, replayId: string): CatalogRecord | null {
  return listForAccount(store, account).find((r) => r.replayId === null && replayMatchesRoom(replayId, r.roomId)) ?? null;
}

/**
 * True when a game that just ended still needs its replay saved.
 *
 * A game that already has its replay id is skipped, so opening a finished game again (the server
 * sends its whole log, end included) does not send the save commands a second time.
 */
export function needsReplay(store: CatalogStore, account: string, roomId: string): boolean {
  const game = listForAccount(store, account).find((r) => r.roomId === roomId);
  return game === undefined || game.replayId === null;
}

/** A few words on where a game's replay stands, for the game lists. */
export function replayStatus(record: CatalogRecord): string {
  if (record.replayId !== null) return 'replay saved';
  return (record.outcome ?? 'finished') === 'playing' ? 'in progress' : 'no replay';
}
