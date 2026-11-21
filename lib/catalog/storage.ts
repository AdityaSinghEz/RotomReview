/**
 * Reading and writing the catalog through an injected storage.
 *
 * The extension passes `browser.storage.local`; tests pass a fake. Storage can
 * fail or come back empty, so every read falls back to a safe default.
 */

import { addRecord, attachReplayId, emptyStore } from './store';
import type { CatalogRecord, CatalogStore } from './types';

/** The small part of the browser's storage interface this module needs. */
export interface KeyValueStorage {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}

const CATALOG_KEY = 'ps-review-catalog';

function isStore(value: unknown): value is CatalogStore {
  if (typeof value !== 'object' || value === null) return false;
  const accounts = (value as { accounts?: unknown }).accounts;
  return typeof accounts === 'object' && accounts !== null;
}

/** Loads the catalog, or an empty one if nothing usable is stored. */
export async function loadCatalog(storage: KeyValueStorage): Promise<CatalogStore> {
  try {
    const stored = (await storage.get(CATALOG_KEY))[CATALOG_KEY];
    return isStore(stored) ? stored : emptyStore();
  } catch {
    return emptyStore();
  }
}

/** Adds a game to the saved catalog. */
export async function saveRecord(storage: KeyValueStorage, record: CatalogRecord): Promise<void> {
  const store = addRecord(await loadCatalog(storage), record);
  await storage.set({ [CATALOG_KEY]: store });
}

/** Attaches a replay id to a saved game, if that game is in the catalog. */
export async function saveReplayId(
  storage: KeyValueStorage,
  account: string,
  roomId: string,
  replayId: string,
): Promise<void> {
  const store = attachReplayId(await loadCatalog(storage), account, roomId, replayId);
  await storage.set({ [CATALOG_KEY]: store });
}
