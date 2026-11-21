import { sendToRoom, waitForHost, wrapReceive } from '../lib/hook';
import { BRIDGE_SOURCE, isSendMessage, type RawServerMessage } from '../lib/messaging';

/**
 * MAIN-world content script.
 *
 * Runs in the page's own JavaScript context so it can reach the Showdown
 * client's globals. Its only job is to forward every raw server message to the
 * isolated-world listener; all parsing and state live there. It also relays
 * the listener's requests to type a command into a battle room.
 */
export default defineContentScript({
  matches: ['https://play.pokemonshowdown.com/*'],
  world: 'MAIN',
  runAt: 'document_start',

  async main() {
    const found = await waitForHost(window as unknown as Record<string, unknown>);
    if (!found) {
      console.warn('[ps-review] Showdown client not found; no battles will be tracked.');
      return;
    }

    wrapReceive(found.host, (data) => {
      const message: RawServerMessage = { source: BRIDGE_SOURCE, type: 'raw', data };
      window.postMessage(message, window.location.origin);
    });
    // The isolated world asks for commands to be typed into a battle room
    // (for example `/savereplay`), because only this world can reach the client.
    window.addEventListener('message', (event: MessageEvent) => {
      if (event.source !== window || event.origin !== window.location.origin) return;
      if (!isSendMessage(event.data)) return;
      const { roomId, text } = event.data;
      if (!roomId.startsWith('battle-') || !text.startsWith('/')) return;
      if (!sendToRoom(found.host, roomId, text)) {
        console.warn(`[ps-review] could not send ${text} to ${roomId}`);
      }
    });
    console.info(`[ps-review] hooked into Showdown client via window.${found.name}`);
  },
});
