import { browser } from 'wxt/browser';
import { LiveArchive } from '../lib/archive/live';
import { BattleTracker } from '../lib/battle/state';
import { decisionTable } from '../lib/battle/summary';
import { accountFromMessage, replayIdFromMessage } from '../lib/catalog/record';
import { ReplaySaver, noticeText } from '../lib/catalog/replay-save';
import { loadCatalog, saveReplayId } from '../lib/catalog/storage';
import { findGameForReplay, needsReplay } from '../lib/catalog/store';
import { BRIDGE_SOURCE, isRawMessage, type SendCommandMessage } from '../lib/messaging';

/** How long after a message the game's log is written to storage. */
const FLUSH_DELAY_MS = 1000;

/** Asks the MAIN-world script to type a command into a battle room. */
function sendCommand(roomId: string, text: string): void {
  const message: SendCommandMessage = { source: BRIDGE_SOURCE, type: 'send', roomId, text };
  window.postMessage(message, window.location.origin);
}

/**
 * Isolated-world content script.
 *
 * Receives raw server messages from the MAIN-world hook and keeps every game the signed-in
 * account plays. A game is written down while it is played, so one that is forfeited, left or cut
 * off by closing the tab is still kept. When a game ends, a private replay is saved (the engine review
 * needs it) and the replay's link is recorded when the server confirms it. The save is sent at once
 * if the page is hidden before it went out, and once more if the server never confirms it.
 */
export default defineContentScript({
  matches: ['https://play.pokemonshowdown.com/*'],
  runAt: 'document_start',

  main() {
    const tracker = new BattleTracker();
    const archive = new LiveArchive(browser.storage.local);
    const saved = new Set<string>();
    const saver = new ReplaySaver({
      send: sendCommand,
      onGiveUp: (roomId) =>
        console.warn(`[ps-review] no replay confirmation for ${roomId}; the server did not accept the save, see the notices above`),
    });
    let account: string | null = null;
    let flushTimer: ReturnType<typeof setTimeout> | null = null;
    console.info('[ps-review] listener ready (v0.6.0, every game and its replay are saved)');

    const flush = (): void => {
      if (flushTimer !== null) clearTimeout(flushTimer);
      flushTimer = null;
      archive.flush().catch((error: unknown) => console.warn('[ps-review] could not save a game log', error));
    };

    archive.onEnded((roomId) => {
      void (async () => {
        try {
          if (account === null || saved.has(roomId)) return;
          if (!needsReplay(await loadCatalog(browser.storage.local), account, roomId)) return;
          saved.add(roomId);
          // Private first, so the replay is not listed publicly.
          saver.request(roomId);
          console.info(`[ps-review] saving a private replay for ${roomId}; keep this tab open for a few seconds`);
        } catch (error) {
          console.warn('[ps-review] could not start the replay save', error);
        }
      })();
    });

    tracker.onBattleEnd((state) => {
      console.info(`[ps-review] battle ended, decisions (${state.turns.length - 1} turns)`);
      console.table(decisionTable(state));
    });

    // The page can close in the middle of a game; write the log while it still can.
    window.addEventListener('pagehide', () => {
      saver.flushNow();
      flush();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'hidden') return;
      saver.flushNow();
      flush();
    });

    window.addEventListener('message', (event: MessageEvent) => {
      if (event.source !== window || event.origin !== window.location.origin) return;
      if (!isRawMessage(event.data)) return;
      const data = event.data.data;

      const name = accountFromMessage(data);
      if (name !== undefined) {
        account = name;
        archive.setAccount(name);
        // Games left in progress by an earlier page are marked as left.
        archive.reconcile().catch((error: unknown) => console.warn('[ps-review] could not update old games', error));
      }

      // A saved-replay confirmation, from automatic saving or from the Upload button.
      const replayId = replayIdFromMessage(data);
      if (replayId !== null && account !== null) {
        const signedIn = account;
        void (async () => {
          try {
            const game = findGameForReplay(await loadCatalog(browser.storage.local), signedIn, replayId);
            if (game === null) return;
            await saveReplayId(browser.storage.local, signedIn, game.roomId, replayId);
            saver.confirm(game.roomId);
            console.info(`[ps-review] replay saved for ${game.roomId}: ${replayId}`);
          } catch (error) {
            console.warn('[ps-review] could not store the replay id', error);
          }
        })();
      }

      // While a save is waiting for the server, show any notice that could explain a refusal.
      if (replayId === null && saver.hasPending()) {
        const notice = noticeText(data);
        if (notice !== null) console.warn(`[ps-review] server notice during a replay save: ${notice}`);
      }

      tracker.ingest(data);
      archive
        .ingest(data)
        .then(() => {
          if (flushTimer === null) flushTimer = setTimeout(flush, FLUSH_DELAY_MS);
        })
        .catch((error: unknown) => console.warn('[ps-review] could not save the game', error));
    });
  },
});
