/**
 * Keeps every battle the signed-in account plays, including games that end early.
 *
 * Saving a game when it ends misses the games a player leaves: forfeiting and closing the room, or
 * closing the tab, can happen before any end message is handled. This archive instead writes the
 * game down as it goes. A record is created as soon as the first turn starts and is updated as the
 * game ends, so a game that is never finished still leaves a record and a log.
 */

import { parseBattleRoomId, parseMessage } from '../protocol/parser';
import { SUPPORTED_FORMAT, toId } from '../catalog/record';
import { loadCatalog, saveRecord, type KeyValueStorage } from '../catalog/storage';
import { listForAccount } from '../catalog/store';
import type { CatalogRecord, GameOutcome, GameResult } from '../catalog/types';
import { saveLog } from './logs';

/** What is known about one battle room while it is open. */
interface Room {
  format: string;
  players: { p1: string | null; p2: string | null };
  turn: number;
  winner: string | null;
  ended: boolean;
  /** Name of the player a forfeit message named, if one was seen. */
  forfeitBy: string | null;
  /** True once the server closed the room (`|deinit`) before the game ended. */
  closed: boolean;
  /** Raw messages received for this room. */
  chunks: string[];
  /** True when the log has changes that are not yet saved. */
  dirty: boolean;
}

/** Called once when a game the account played finishes normally or by forfeit. */
export type EndedListener = (roomId: string) => void;

/** `Name forfeited.` as the server words it in a battle log. */
const FORFEIT_PATTERN = /^(.+) forfeited\.$/;

export class LiveArchive {
  private readonly rooms = new Map<string, Room>();
  private readonly endListeners: EndedListener[] = [];
  private account: string | null = null;

  /**
   * @param storage - Where records and logs are kept.
   * @param now - The clock, replaceable in tests.
   */
  constructor(
    private readonly storage: KeyValueStorage,
    private readonly now: () => number = Date.now,
  ) {}

  /** Registers a listener for games that end, for example to save a replay. */
  onEnded(listener: EndedListener): void {
    this.endListeners.push(listener);
  }

  /** Sets the signed-in account, or `null` for a guest. Only that account's games are kept. */
  setAccount(name: string | null): void {
    this.account = name;
  }

  /**
   * Feeds one raw server message in.
   *
   * Resolves once anything that had to be saved immediately has been written. The log itself is
   * written later by {@link flush}, except when the game ends or the account leaves the room.
   */
  async ingest(raw: string): Promise<void> {
    const { roomId, events } = parseMessage(raw);
    const info = parseBattleRoomId(roomId);
    if (info === null) return;
    let room = this.rooms.get(roomId);
    if (room === undefined) {
      room = { format: info.format, players: { p1: null, p2: null }, turn: 0, winner: null, ended: false, forfeitBy: null, closed: false, chunks: [], dirty: false };
      this.rooms.set(roomId, room);
    }
    // The server sends the whole log again when a room is rejoined, so start over.
    if (events.some((event) => event.command === 'init')) {
      Object.assign(room, { players: { p1: null, p2: null }, turn: 0, winner: null, ended: false, forfeitBy: null, closed: false, chunks: [] });
    }
    room.chunks.push(raw);
    room.dirty = true;

    let started = false;
    let finished = false;
    let left = false;
    for (const event of events) {
      const [first, second] = event.args;
      switch (event.command) {
        case 'player':
          if ((first === 'p1' || first === 'p2') && second) room.players[first] = second;
          break;
        case 'turn': {
          const turn = Number(first);
          if (Number.isInteger(turn)) {
            started = started || (room.turn === 0 && turn >= 1);
            room.turn = turn;
          }
          break;
        }
        case '-message':
        case 'raw': {
          const match = FORFEIT_PATTERN.exec(event.args.join('|').trim());
          if (match) room.forfeitBy = match[1] ?? null;
          break;
        }
        case 'win':
          room.winner = first ?? null;
          finished = !room.ended;
          room.ended = true;
          break;
        case 'tie':
          room.winner = null;
          finished = !room.ended;
          room.ended = true;
          break;
        case 'deinit':
          left = !room.ended;
          if (left) room.closed = true;
          break;
        default:
          break;
      }
    }

    if (this.sideOf(room) === null || toId(room.format) !== SUPPORTED_FORMAT) return;
    if (finished || left || started) await this.save(roomId, room);
    if (finished) for (const listener of this.endListeners) listener(roomId);
  }

  /** Writes out the logs that changed since the last call. */
  async flush(): Promise<void> {
    for (const [roomId, room] of this.rooms) {
      if (!room.dirty || this.sideOf(room) === null || toId(room.format) !== SUPPORTED_FORMAT) continue;
      room.dirty = false;
      await saveLog(this.storage, roomId, room.chunks);
    }
  }

  /**
   * Marks games that were still in progress when the page last closed as left.
   *
   * Rooms open in this page are skipped, since they are still being played.
   */
  async reconcile(): Promise<void> {
    if (this.account === null) return;
    const store = await loadCatalog(this.storage);
    for (const record of listForAccount(store, this.account)) {
      if (record.outcome !== 'playing' || this.rooms.has(record.roomId)) continue;
      await saveRecord(this.storage, { ...record, outcome: 'left', result: 'unknown' });
    }
  }

  /** Which side the signed-in account plays in a room, or `null` if it is only watching. */
  private sideOf(room: Room): 'p1' | 'p2' | null {
    if (this.account === null) return null;
    const me = toId(this.account);
    if (room.players.p1 !== null && toId(room.players.p1) === me) return 'p1';
    if (room.players.p2 !== null && toId(room.players.p2) === me) return 'p2';
    return null;
  }

  private async save(roomId: string, room: Room): Promise<void> {
    const side = this.sideOf(room);
    if (side === null || this.account === null) return;
    const me = toId(this.account);
    const opponent = (side === 'p1' ? room.players.p2 : room.players.p1) ?? 'unknown';
    let outcome: GameOutcome = 'playing';
    let result: GameResult = 'unknown';
    if (room.ended) {
      outcome = room.forfeitBy !== null ? 'forfeit' : 'finished';
      result = room.winner === null ? 'tie' : toId(room.winner) === me ? 'win' : 'loss';
    } else if (room.closed) {
      // The room was closed before the game ended. A forfeit message naming the account is a loss.
      if (room.forfeitBy !== null && toId(room.forfeitBy) === me) {
        outcome = 'forfeit';
        result = 'loss';
      } else {
        outcome = 'left';
      }
    }
    const record: CatalogRecord = {
      roomId,
      replayId: null,
      format: room.format,
      account: this.account,
      opponent,
      result,
      turns: Math.max(0, room.turn),
      endedAt: this.now(),
      outcome,
    };
    await saveRecord(this.storage, record);
    if (outcome !== 'playing') {
      room.dirty = false;
      await saveLog(this.storage, roomId, room.chunks);
    }
  }
}
