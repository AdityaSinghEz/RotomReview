import { describe, expect, it } from 'vitest';
import { COMMAND_GAP_MS, MAX_SAVE_ATTEMPTS, RETRY_AFTER_MS, ReplaySaver, noticeText } from '../lib/catalog/replay-save';

/** A manual clock, so timers can be advanced without waiting. */
function harness(options: { onGiveUp?: (roomId: string) => void } = {}) {
  let now = 0;
  let nextId = 1;
  const timers = new Map<number, { at: number; run: () => void }>();
  const sent: Array<[string, string]> = [];
  const saver = new ReplaySaver({
    send: (roomId, text) => sent.push([roomId, text]),
    onGiveUp: options.onGiveUp,
    schedule: (run, ms) => {
      const id = nextId++;
      timers.set(id, { at: now + ms, run });
      return id;
    },
    cancel: (handle) => {
      timers.delete(handle as number);
    },
  });
  const advance = (ms: number): void => {
    const end = now + ms;
    for (;;) {
      const due = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (due === undefined) break;
      timers.delete(due[0]);
      now = due[1].at;
      due[1].run();
    }
    now = end;
  };
  return { saver, sent, advance, timers };
}

const ROOM = 'battle-gen9randombattle-1';

describe('ReplaySaver', () => {
  it('hides the replay at once and saves it after the gap', () => {
    const { saver, sent, advance } = harness();
    expect(saver.request(ROOM)).toBe(true);
    expect(sent).toEqual([[ROOM, '/hidereplay']]);
    advance(COMMAND_GAP_MS - 1);
    expect(sent).toHaveLength(1);
    advance(1);
    expect(sent).toEqual([[ROOM, '/hidereplay'], [ROOM, '/savereplay']]);
  });

  it('ignores a second request for a room that is already saving', () => {
    const { saver, sent } = harness();
    expect(saver.request(ROOM)).toBe(true);
    expect(saver.request(ROOM)).toBe(false);
    expect(sent).toEqual([[ROOM, '/hidereplay']]);
  });

  it('sends the save immediately when flushed, and not a second time later', () => {
    const { saver, sent, advance } = harness();
    saver.request(ROOM);
    saver.flushNow();
    expect(sent).toEqual([[ROOM, '/hidereplay'], [ROOM, '/savereplay']]);
    advance(COMMAND_GAP_MS + 1000);
    expect(sent.filter(([, text]) => text === '/savereplay')).toHaveLength(1);
  });

  it('does not send again when flushed after the save went out', () => {
    const { saver, sent, advance } = harness();
    saver.request(ROOM);
    advance(COMMAND_GAP_MS);
    saver.flushNow();
    expect(sent.filter(([, text]) => text === '/savereplay')).toHaveLength(1);
  });

  it('sends the save once more when the server stays silent, then gives up', () => {
    const gaveUp: string[] = [];
    const { saver, sent, advance } = harness({ onGiveUp: (roomId) => gaveUp.push(roomId) });
    saver.request(ROOM);
    advance(COMMAND_GAP_MS);
    expect(sent.filter(([, text]) => text === '/savereplay')).toHaveLength(1);
    advance(RETRY_AFTER_MS);
    expect(sent.filter(([, text]) => text === '/savereplay')).toHaveLength(MAX_SAVE_ATTEMPTS);
    expect(gaveUp).toEqual([]);
    advance(RETRY_AFTER_MS);
    expect(sent.filter(([, text]) => text === '/savereplay')).toHaveLength(MAX_SAVE_ATTEMPTS);
    expect(gaveUp).toEqual([ROOM]);
    expect(saver.hasPending()).toBe(false);
  });

  it('stops retrying once the server confirms', () => {
    const gaveUp: string[] = [];
    const { saver, sent, advance, timers } = harness({ onGiveUp: (roomId) => gaveUp.push(roomId) });
    saver.request(ROOM);
    advance(COMMAND_GAP_MS);
    saver.confirm(ROOM);
    expect(saver.hasPending()).toBe(false);
    expect(timers.size).toBe(0);
    advance(RETRY_AFTER_MS * 3);
    expect(sent.filter(([, text]) => text === '/savereplay')).toHaveLength(1);
    expect(gaveUp).toEqual([]);
  });

  it('cancels the waiting save when confirmed before it went out', () => {
    const { saver, sent, advance } = harness();
    saver.request(ROOM);
    saver.confirm(ROOM);
    advance(COMMAND_GAP_MS * 2);
    expect(sent).toEqual([[ROOM, '/hidereplay']]);
  });

  it('keeps rooms apart', () => {
    const { saver, sent, advance } = harness();
    saver.request('battle-a-1');
    saver.request('battle-b-2');
    saver.confirm('battle-a-1');
    advance(COMMAND_GAP_MS);
    expect(sent.filter(([, text]) => text === '/savereplay')).toEqual([['battle-b-2', '/savereplay']]);
  });

  it('allows a new request after a room was confirmed', () => {
    const { saver } = harness();
    saver.request(ROOM);
    saver.confirm(ROOM);
    expect(saver.request(ROOM)).toBe(true);
  });
});

describe('noticeText', () => {
  it('reads a popup with its markup removed', () => {
    expect(noticeText('|popup||html|<p>You can <b>not</b> do that.</p>')).toBe('You can not do that.');
  });

  it('reads an error line from a room', () => {
    expect(noticeText('>battle-x-1\n|html|<div class="message-error">Only players can save.</div>')).toBe('Only players can save.');
  });

  it('shortens a long notice', () => {
    const text = noticeText(`|popup|${'a'.repeat(500)}`) ?? '';
    expect(text.length).toBeLessThanOrEqual(241);
    expect(text.endsWith('…')).toBe(true);
  });

  it('returns null for ordinary battle lines', () => {
    expect(noticeText('>battle-x-1\n|move|p1a: A|Tackle|p2a: B\n|turn|3')).toBeNull();
    expect(noticeText('|popup|   ')).toBeNull();
  });
});
