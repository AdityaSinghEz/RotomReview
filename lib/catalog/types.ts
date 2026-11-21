/**
 * Data model for the game catalog.
 *
 * The catalog is a per-account list of finished battles, kept so a player can
 * pick any past game from a menu and review it. A record holds only a few
 * fields; the full replay is downloaded by its id when a review is opened.
 */

/** How a game ended for the account that played it. `unknown` is a game that was left unfinished. */
export type GameResult = 'win' | 'loss' | 'tie' | 'unknown';

/**
 * How a game ended.
 *
 * - `finished`: played to the end.
 * - `forfeit`: ended because a player forfeited.
 * - `left`: the account left the room before the game ended and no forfeit was seen.
 * - `playing`: in progress, or the page closed before the game ended.
 */
export type GameOutcome = 'finished' | 'forfeit' | 'left' | 'playing';

/** One game in the catalog. */
export interface CatalogRecord {
  /** Battle room id, for example `battle-gen9randombattle-2701773375`. Unique per game. */
  roomId: string;
  /**
   * Id used to fetch the replay, including the secret part of a private
   * replay's link. `null` until the replay has been saved and its link seen.
   */
  replayId: string | null;
  format: string;
  /** The Showdown account the game was played on. */
  account: string;
  opponent: string;
  result: GameResult;
  turns: number;
  /** When the game ended, in milliseconds since the epoch. */
  endedAt: number;
  /** How the game ended. Records saved by earlier versions have none and count as `finished`. */
  outcome?: GameOutcome;
}

/** Everything the extension keeps: records per account, newest first. */
export interface CatalogStore {
  accounts: Record<string, CatalogRecord[]>;
}
