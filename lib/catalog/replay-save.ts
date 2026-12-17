/**
 * Saves a private replay for a game that just ended, and keeps trying while the server is silent.
 *
 * Two commands are typed into the battle room: `/hidereplay`, so the replay is not listed
 * publicly, and then `/savereplay`. The server answers a save with a popup that holds the replay's
 * link, which the caller reports through {@link ReplaySaver.confirm}.
 *
 * A game that ends by forfeit is usually left at once, so the save must not depend on the page
 * staying open. A save that is still waiting for its second command is sent immediately when the
 * page is hidden, and a save the server never confirms is sent once more before giving up.
 */

/** Pause between the two commands, so the server handles them in order. */
export const COMMAND_GAP_MS = 1500;

/** How long to wait for the server's confirmation before sending `/savereplay` again. */
export const RETRY_AFTER_MS = 12_000;

/** How many times `/savereplay` is sent for one game, the first send included. */
export const MAX_SAVE_ATTEMPTS = 2;

/** Handle returned by a timer, opaque to this module. */
type TimerHandle = unknown;

export interface ReplaySaverOptions {
  /** Types a command into a battle room. */
  send: (roomId: string, text: string) => void;
  /** Called once when every attempt for a room went unconfirmed. */
  onGiveUp?: (roomId: string) => void;
  /** Starts a timer. Replaceable in tests. */
  schedule?: (callback: () => void, ms: number) => TimerHandle;
  /** Stops a timer started with `schedule`. Replaceable in tests. */
  cancel?: (handle: TimerHandle) => void;
  gapMs?: number;
  retryMs?: number;
  maxAttempts?: number;
}

/** What is known about one save in progress. */
interface Pending {
  /** How many times `/savereplay` has been sent. */
  attempts: number;
  timer: TimerHandle;
}

export class ReplaySaver {
  private readonly pending = new Map<string, Pending>();
  private readonly send: (roomId: string, text: string) => void;
  private readonly onGiveUp: (roomId: string) => void;
  private readonly schedule: (callback: () => void, ms: number) => TimerHandle;
  private readonly cancel: (handle: TimerHandle) => void;
  private readonly gapMs: number;
  private readonly retryMs: number;
  private readonly maxAttempts: number;

  constructor(options: ReplaySaverOptions) {
    this.send = options.send;
    this.onGiveUp = options.onGiveUp ?? (() => undefined);
    this.schedule = options.schedule ?? ((callback, ms) => setTimeout(callback, ms));
    this.cancel = options.cancel ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
    this.gapMs = options.gapMs ?? COMMAND_GAP_MS;
    this.retryMs = options.retryMs ?? RETRY_AFTER_MS;
    this.maxAttempts = options.maxAttempts ?? MAX_SAVE_ATTEMPTS;
  }

  /**
   * Starts saving a room's replay.
   *
   * @returns `false` if a save for this room is already in progress.
   */
  request(roomId: string): boolean {
    if (this.pending.has(roomId)) return false;
    this.send(roomId, '/hidereplay');
    const timer = this.schedule(() => this.sendSave(roomId), this.gapMs);
    this.pending.set(roomId, { attempts: 0, timer });
    return true;
  }

  /** Records that the server confirmed the replay, which ends the save for that room. */
  confirm(roomId: string): void {
    const entry = this.pending.get(roomId);
    if (entry === undefined) return;
    this.cancel(entry.timer);
    this.pending.delete(roomId);
  }

  /**
   * Sends `/savereplay` now for every save that is still waiting out the gap.
   *
   * Called when the page is hidden or closing, when the waiting timer may never fire.
   */
  flushNow(): void {
    for (const [roomId, entry] of [...this.pending]) {
      if (entry.attempts > 0) continue;
      this.cancel(entry.timer);
      this.sendSave(roomId);
    }
  }

  /** True while at least one save has not been confirmed or given up. */
  hasPending(): boolean {
    return this.pending.size > 0;
  }

  private sendSave(roomId: string): void {
    const entry = this.pending.get(roomId);
    if (entry === undefined) return;
    if (entry.attempts >= this.maxAttempts) {
      this.pending.delete(roomId);
      this.onGiveUp(roomId);
      return;
    }
    entry.attempts += 1;
    this.send(roomId, '/savereplay');
    entry.timer = this.schedule(() => this.sendSave(roomId), this.retryMs);
  }
}

/** Longest notice text that is passed on. */
const NOTICE_LIMIT = 240;

/**
 * Finds the text of a server notice that may explain a refused save.
 *
 * The server answers a refused command with a popup or with an error line in the room. This is
 * read only to be shown in the console while a save is in progress, so a refusal is visible
 * instead of silent.
 *
 * @param message - A raw message from the server.
 * @returns The notice with markup removed and shortened, or `null` if the message holds none.
 */
export function noticeText(message: string): string | null {
  for (const line of message.split('\n')) {
    const isNotice = line.startsWith('|popup|') || line.includes('message-error') || line.includes('/error ');
    if (!isNotice) continue;
    const text = line
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^(?:\|+(?:popup|html))*\|*\s*/, '');
    if (text !== '') return text.length > NOTICE_LIMIT ? `${text.slice(0, NOTICE_LIMIT)}…` : text;
  }
  return null;
}
