import { browser } from 'wxt/browser';
import { LiveArchive } from '../lib/archive/live';
import { BattleTracker } from '../lib/battle/state';
import { decisionTable } from '../lib/battle/summary';
import { accountFromMessage, replayIdFromMessage } from '../lib/catalog/record';
import { loadCatalog, saveReplayId } from '../lib/catalog/storage';
import { findGameForReplay, needsReplay } from '../lib/catalog/store';
import { BRIDGE_SOURCE, isRawMessage, type SendCommandMessage } from '../lib/messaging';

/** Pause between the two commands, so the server handles them in order. */
const COMMAND_GAP_MS = 1500;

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
 * needs it) and the replay's link is recorded when the server confirms it.
 */
export default defineContentScript({
  matches: ['https://play.pokemonshowdown.com/*'],
  runAt: 'document_start',

  main() {
    const tracker = new BattleTracker();
    const archive = new LiveArchive(browser.storage.local);
    const saved = new Set<string>();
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
          sendCommand(roomId, '/hidereplay');
          setTimeout(() => sendCommand(roomId, '/savereplay'), COMMAND_GAP_MS);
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
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') flush();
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
            console.info(`[ps-review] replay saved for ${game.roomId}: ${replayId}`);
          } catch (error) {
            console.warn('[ps-review] could not store the replay id', error);
          }
        })();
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
