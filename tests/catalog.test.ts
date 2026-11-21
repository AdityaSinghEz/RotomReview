import { describe, expect, it } from 'vitest';
import type { BattleState } from '../lib/battle/types';
import {
  accountFromMessage,
  recordFromBattle,
  replayIdFromMessage,
  replayIdForRoom,
  replayMatchesRoom,
} from '../lib/catalog/record';
import { loadCatalog, saveRecord, saveReplayId, type KeyValueStorage } from '../lib/catalog/storage';
import {
  MAX_PER_ACCOUNT,
  accountNames,
  addRecord,
  attachReplayId,
  describeRecord,
  emptyStore,
  listForAccount,
  reviewCommand,
} from '../lib/catalog/store';
import type { CatalogRecord } from '../lib/catalog/types';

function battle(overrides: Partial<BattleState> = {}): BattleState {
  return {
    roomId: 'battle-gen9randombattle-2701773375',
    format: 'gen9randombattle',
    players: {
      p1: { slot: 'p1', name: 'Meijis', rating: 1500 },
      p2: { slot: 'p2', name: 'cloudyboot', rating: 1480 },
    },
    turn: 24,
    winner: 'Meijis',
    ended: true,
    ratingUpdates: [],
    sides: {} as BattleState['sides'],
    turns: [],
    ...overrides,
  };
}

function record(overrides: Partial<CatalogRecord> = {}): CatalogRecord {
  return {
    roomId: 'battle-gen9randombattle-1',
    replayId: null,
    format: 'gen9randombattle',
    account: 'Meijis',
    opponent: 'cloudyboot',
    result: 'win',
    turns: 20,
    endedAt: 1000,
    ...overrides,
  };
}

describe('recordFromBattle', () => {
  it('records a win from the account side', () => {
    expect(recordFromBattle(battle(), 'Meijis', 5)).toMatchObject({
      account: 'Meijis',
      opponent: 'cloudyboot',
      result: 'win',
      turns: 24,
      replayId: null,
      endedAt: 5,
    });
  });

  it('records a loss and works from the second player slot', () => {
    expect(recordFromBattle(battle({ winner: 'cloudyboot' }), 'Meijis', 5)?.result).toBe('loss');
    expect(recordFromBattle(battle(), 'cloudyboot', 5)).toMatchObject({ opponent: 'Meijis', result: 'loss' });
  });

  it('records a tie when there is no winner', () => {
    expect(recordFromBattle(battle({ winner: null }), 'Meijis', 5)?.result).toBe('tie');
  });

  it('matches names the way Showdown does', () => {
    expect(recordFromBattle(battle(), ' meijis ', 5)).not.toBeNull();
  });

  it('skips games it should not catalogue', () => {
    expect(recordFromBattle(battle({ ended: false }), 'Meijis', 5)).toBeNull();
    expect(recordFromBattle(battle({ format: 'gen9ou' }), 'Meijis', 5)).toBeNull();
    expect(recordFromBattle(battle(), null, 5)).toBeNull();
    expect(recordFromBattle(battle(), 'someone else', 5)).toBeNull();
  });
});

describe('reading server messages', () => {
  const popup =
    '|popup||html|<p>Your replay has been uploaded! It\'s available at:</p><p> <a class="no-panel-intercept" href="https://replay.pokemonshowdown.com/gen9randombattle-2701773375-abc123def456pw" target="_blank">link</a> <copytext value="x">Copy</copytext>';

  it('finds the replay id, including the secret part', () => {
    expect(replayIdFromMessage(popup)).toBe('gen9randombattle-2701773375-abc123def456pw');
  });

  it('ignores other popups and ordinary messages', () => {
    expect(replayIdFromMessage('|popup|Something else href="https://x.com/a-1"')).toBeNull();
    expect(replayIdFromMessage('|c|someone|hello')).toBeNull();
  });

  it('matches a replay id to its room', () => {
    expect(replayIdForRoom('battle-gen9randombattle-5')).toBe('gen9randombattle-5');
    expect(replayMatchesRoom('gen9randombattle-5', 'battle-gen9randombattle-5')).toBe(true);
    expect(replayMatchesRoom('gen9randombattle-5-abcpw', 'battle-gen9randombattle-5')).toBe(true);
    expect(replayMatchesRoom('gen9randombattle-50', 'battle-gen9randombattle-5')).toBe(false);
    expect(replayMatchesRoom('gen9randombattle-6', 'battle-gen9randombattle-5')).toBe(false);
  });

  it('reads the signed-in account and treats guests as no account', () => {
    expect(accountFromMessage('|updateuser| Meijis|1|266|{}')).toBe('Meijis');
    expect(accountFromMessage('|updateuser| Guest 123|0|266|{}')).toBeNull();
    expect(accountFromMessage('>lobby\n|updateuser| Meijis|1|266|{}')).toBe('Meijis');
    expect(accountFromMessage('|c|someone|hi')).toBeUndefined();
  });
});

describe('store', () => {
  it('adds games newest first and lists them per account', () => {
    let store = emptyStore();
    store = addRecord(store, record({ roomId: 'battle-gen9randombattle-1', endedAt: 100 }));
    store = addRecord(store, record({ roomId: 'battle-gen9randombattle-2', endedAt: 300 }));
    store = addRecord(store, record({ roomId: 'battle-gen9randombattle-3', endedAt: 200 }));
    expect(listForAccount(store, 'meijis').map((r) => r.roomId)).toEqual([
      'battle-gen9randombattle-2',
      'battle-gen9randombattle-3',
      'battle-gen9randombattle-1',
    ]);
    expect(listForAccount(store, 'nobody')).toEqual([]);
    expect(accountNames(store)).toEqual(['Meijis']);
  });

  it('keeps accounts apart', () => {
    let store = addRecord(emptyStore(), record());
    store = addRecord(store, record({ account: 'Other', roomId: 'battle-gen9randombattle-9' }));
    expect(listForAccount(store, 'Meijis')).toHaveLength(1);
    expect(listForAccount(store, 'Other')).toHaveLength(1);
  });

  it('does not duplicate a game and keeps a replay id it already has', () => {
    let store = addRecord(emptyStore(), record());
    store = attachReplayId(store, 'Meijis', 'battle-gen9randombattle-1', 'gen9randombattle-1-abcpw');
    store = addRecord(store, record({ turns: 21 }));
    const list = listForAccount(store, 'Meijis');
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ turns: 21, replayId: 'gen9randombattle-1-abcpw' });
  });

  it('leaves the store alone when attaching to an unknown game', () => {
    const store = addRecord(emptyStore(), record());
    expect(attachReplayId(store, 'Meijis', 'battle-gen9randombattle-404', 'x')).toBe(store);
  });

  it('drops the oldest games past the limit', () => {
    let store = emptyStore();
    for (let i = 0; i < MAX_PER_ACCOUNT + 5; i++) {
      store = addRecord(store, record({ roomId: `battle-gen9randombattle-${i}`, endedAt: i }));
    }
    const list = listForAccount(store, 'Meijis');
    expect(list).toHaveLength(MAX_PER_ACCOUNT);
    expect(list[0]?.endedAt).toBe(MAX_PER_ACCOUNT + 4);
  });

  it('describes a game and builds the review command only once the replay is saved', () => {
    expect(describeRecord(record())).toBe('You vs cloudyboot: win in 20 turns');
    expect(reviewCommand(record())).toBeNull();
    expect(reviewCommand(record({ replayId: 'gen9randombattle-1' }))).toContain('--id gen9randombattle-1');
  });
});

function fakeStorage(initial: Record<string, unknown> = {}, failing = false): KeyValueStorage {
  const data = { ...initial };
  return {
    async get(key) {
      if (failing) throw new Error('storage unavailable');
      return key in data ? { [key]: data[key] } : {};
    },
    async set(items) {
      if (failing) throw new Error('storage unavailable');
      Object.assign(data, items);
    },
  };
}

describe('storage', () => {
  it('saves and reloads games and attaches a replay id', async () => {
    const storage = fakeStorage();
    await saveRecord(storage, record());
    await saveReplayId(storage, 'Meijis', 'battle-gen9randombattle-1', 'gen9randombattle-1-abcpw');
    const store = await loadCatalog(storage);
    expect(listForAccount(store, 'Meijis')[0]?.replayId).toBe('gen9randombattle-1-abcpw');
  });

  it('falls back to defaults when storage is empty, damaged or failing', async () => {
    expect(await loadCatalog(fakeStorage())).toEqual(emptyStore());
    expect(await loadCatalog(fakeStorage({ 'ps-review-catalog': 'garbage' }))).toEqual(emptyStore());
    expect(await loadCatalog(fakeStorage({}, true))).toEqual(emptyStore());
  });
});

import { sendToRoom } from '../lib/hook';
import { findGameForReplay, needsReplay, replayStatus } from '../lib/catalog/store';
import { isBridgeMessage, isSendMessage } from '../lib/messaging';

describe('finding the game for a replay', () => {
  it('matches a game that has no replay id yet', () => {
    const store = addRecord(emptyStore(), record({ roomId: 'battle-gen9randombattle-7' }));
    expect(findGameForReplay(store, 'Meijis', 'gen9randombattle-7-abcpw')?.roomId).toBe('battle-gen9randombattle-7');
    expect(findGameForReplay(store, 'Meijis', 'gen9randombattle-8')).toBeNull();
  });

  it('does not match a game that already has its replay id', () => {
    const store = attachReplayId(addRecord(emptyStore(), record({ roomId: 'battle-gen9randombattle-7' })), 'Meijis', 'battle-gen9randombattle-7', 'gen9randombattle-7');
    expect(findGameForReplay(store, 'Meijis', 'gen9randombattle-7')).toBeNull();
  });
});

describe('deciding whether a replay still has to be saved', () => {
  const room = 'battle-gen9randombattle-7';

  it('asks for a replay when the game has none, or is not in the catalog yet', () => {
    expect(needsReplay(emptyStore(), 'Meijis', room)).toBe(true);
    expect(needsReplay(addRecord(emptyStore(), record({ roomId: room })), 'Meijis', room)).toBe(true);
  });

  it('does not ask again once the game has its replay id', () => {
    const store = attachReplayId(addRecord(emptyStore(), record({ roomId: room })), 'Meijis', room, 'gen9randombattle-7-abcpw');
    expect(needsReplay(store, 'Meijis', room)).toBe(false);
  });

  it('keeps the replay id when the same game is saved again by the archive', () => {
    const withReplay = attachReplayId(addRecord(emptyStore(), record({ roomId: room })), 'Meijis', room, 'gen9randombattle-7-abcpw');
    const again = addRecord(withReplay, record({ roomId: room, turns: 30 }));
    expect(needsReplay(again, 'Meijis', room)).toBe(false);
  });
});

describe('replay status text', () => {
  it('says whether a replay is saved, missing or still being played', () => {
    expect(replayStatus(record({ replayId: 'gen9randombattle-1-abcpw' }))).toBe('replay saved');
    expect(replayStatus(record({ outcome: 'playing' }))).toBe('in progress');
    expect(replayStatus(record({ outcome: 'left' }))).toBe('no replay');
    expect(replayStatus(record())).toBe('no replay');
  });
});

describe('sending a command to a room', () => {
  it('uses the room when it can send', () => {
    const sent: string[] = [];
    const host = { rooms: { 'battle-gen9randombattle-1': { send: (t: string) => sent.push(t) } } };
    expect(sendToRoom(host, 'battle-gen9randombattle-1', '/savereplay')).toBe(true);
    expect(sent).toEqual(['/savereplay']);
  });

  it('falls back to the host and reports failure when nothing can send', () => {
    const calls: string[][] = [];
    expect(sendToRoom({ send: (t: string, r: string) => calls.push([t, r]) }, 'battle-x-1', '/savereplay')).toBe(true);
    expect(calls).toEqual([['/savereplay', 'battle-x-1']]);
    expect(sendToRoom({}, 'battle-x-1', '/savereplay')).toBe(false);
    expect(sendToRoom(null, 'battle-x-1', '/savereplay')).toBe(false);
  });

  it('never throws when the client does', () => {
    const host = { rooms: { 'battle-x-1': { send: () => { throw new Error('boom'); } } } };
    expect(sendToRoom(host, 'battle-x-1', '/savereplay')).toBe(false);
  });
});

describe('bridge messages', () => {
  it('accepts raw and send messages from this extension only', () => {
    expect(isBridgeMessage({ source: 'ps-review', type: 'raw', data: 'x' })).toBe(true);
    expect(isSendMessage({ source: 'ps-review', type: 'send', roomId: 'battle-a-1', text: '/savereplay' })).toBe(true);
    expect(isSendMessage({ source: 'someone-else', type: 'send', roomId: 'battle-a-1', text: '/savereplay' })).toBe(false);
    expect(isSendMessage({ source: 'ps-review', type: 'send', roomId: 5, text: '/x' })).toBe(false);
  });
});
