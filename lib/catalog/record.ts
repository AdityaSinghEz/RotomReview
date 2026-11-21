/**
 * Building catalog records and reading replay links from server messages.
 */

import { replayIdFromLink } from '../replay/link';
import type { BattleState } from '../battle/types';
import type { CatalogRecord, GameResult } from './types';

/** The only format the review supports. */
export const SUPPORTED_FORMAT = 'gen9randombattle';

/** Lower-cases a name and drops everything except letters and digits, as Showdown does for ids. */
export function toId(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/**
 * Builds the catalog record for a finished battle.
 *
 * @param state - The finished battle as tracked by the extension.
 * @param account - The logged-in Showdown name, or `null` if not signed in.
 * @param now - Time to record when the battle has no better end time.
 * @returns The record, or `null` when the game should not be catalogued: not
 *   finished, an unsupported format, the account is not signed in, or the
 *   account was only watching.
 */
export function recordFromBattle(
  state: Readonly<BattleState>,
  account: string | null,
  now: number,
): CatalogRecord | null {
  if (!state.ended || account === null) return null;
  if (toId(state.format) !== SUPPORTED_FORMAT) return null;
  const me = toId(account);
  const p1 = state.players.p1;
  const p2 = state.players.p2;
  let opponent: string;
  if (p1 && toId(p1.name) === me) opponent = p2?.name ?? 'unknown';
  else if (p2 && toId(p2.name) === me) opponent = p1?.name ?? 'unknown';
  else return null;

  let result: GameResult = 'tie';
  if (state.winner !== null) result = toId(state.winner) === me ? 'win' : 'loss';
  return {
    roomId: state.roomId,
    replayId: null,
    format: state.format,
    account,
    opponent,
    result,
    turns: Math.max(0, state.turn),
    endedAt: now,
  };
}

/** The replay id a battle room will have once saved: the room id without its `battle-` prefix. */
export function replayIdForRoom(roomId: string): string {
  return roomId.replace(/^battle-/, '');
}

/**
 * Finds the replay id in a server message that confirms a saved replay.
 *
 * After a save the server sends a popup that contains the replay's link. The
 * id in that link carries the secret part for a private replay.
 *
 * @param message - A raw message from the server.
 * @returns The id, or `null` if the message is not a save confirmation.
 */
export function replayIdFromMessage(message: string): string | null {
  if (!message.includes('|popup|') || !message.includes('replay has been uploaded')) return null;
  const link = /href="([^"]+)"/.exec(message);
  return link ? replayIdFromLink(link[1] ?? '') : null;
}

/**
 * True if a replay id belongs to the given battle room.
 *
 * Replay ids start with the room's id, with an optional server prefix and an
 * optional secret suffix, so this compares by containment.
 */
export function replayMatchesRoom(replayId: string, roomId: string): boolean {
  const base = replayIdForRoom(roomId);
  return replayId === base || replayId.startsWith(`${base}-`) || replayId.endsWith(`-${base}`) || replayId.includes(`-${base}-`);
}

/**
 * Reads the logged-in account from a server message.
 *
 * The server announces the account with `|updateuser|<name>|<named>|...`,
 * where `named` is `1` once signed in. Guests are not accounts.
 *
 * @returns The name, `null` for a guest, or `undefined` if the message says nothing about the user.
 */
export function accountFromMessage(message: string): string | null | undefined {
  const match = /(?:^|\n)\|updateuser\|([^|]*)\|(\d)\|/.exec(message);
  if (!match) return undefined;
  const name = (match[1] ?? '').trim();
  return match[2] === '1' && name !== '' ? name : null;
}
