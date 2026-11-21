/**
 * Saved battle logs.
 *
 * A game's log is the list of raw server messages the client received for its room, in order.
 * Playing them back through the battle tracker rebuilds the game, so the log is all that has to
 * be kept. It is the player's own view of the battle: nothing the client was not shown.
 */

import type { KeyValueStorage } from '../catalog/storage';

const PREFIX = 'ps-review-log:';

/** Storage key of a room's log. */
export function logKey(roomId: string): string {
  return `${PREFIX}${roomId}`;
}

/** Saves a room's log, replacing what was stored. */
export async function saveLog(storage: KeyValueStorage, roomId: string, chunks: readonly string[]): Promise<void> {
  await storage.set({ [logKey(roomId)]: [...chunks] });
}

/** Loads a room's log, or `null` if none is stored or the stored value is unusable. */
export async function loadLog(storage: KeyValueStorage, roomId: string): Promise<string[] | null> {
  try {
    const stored = (await storage.get(logKey(roomId)))[logKey(roomId)];
    return Array.isArray(stored) && stored.every((item) => typeof item === 'string') ? (stored as string[]) : null;
  } catch {
    return null;
  }
}
