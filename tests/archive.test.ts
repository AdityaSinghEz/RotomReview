import { describe, expect, it } from 'vitest';
import { loadLog } from '../lib/archive/logs';
import { LiveArchive } from '../lib/archive/live';
import { loadCatalog, type KeyValueStorage } from '../lib/catalog/storage';
import { listForAccount } from '../lib/catalog/store';

const ROOM = 'battle-gen9randombattle-501';

function fake(): KeyValueStorage {
  const data: Record<string, unknown> = {};
  return {
    async get(key) {
      return key in data ? { [key]: data[key] } : {};
    },
    async set(items) {
      Object.assign(data, items);
    },
  };
}

const msg = (...lines: string[]) => [`>${ROOM}`, ...lines].join('\n');
const start = msg('|player|p1|Alice|1|1500', '|player|p2|Bob|2|1480', '|start', '|turn|1');

async function games(storage: KeyValueStorage) {
  return listForAccount(await loadCatalog(storage), 'Alice');
}

describe('live archive', () => {
  it('records a game as soon as its first turn starts', async () => {
    const storage = fake();
    const archive = new LiveArchive(storage, () => 1000);
    archive.setAccount('Alice');
    await archive.ingest(start);
    const [record] = await games(storage);
    expect(record).toMatchObject({ roomId: ROOM, opponent: 'Bob', outcome: 'playing', result: 'unknown', turns: 1 });
  });

  it('records a finished game with its result and log', async () => {
    const storage = fake();
    const archive = new LiveArchive(storage, () => 1000);
    archive.setAccount('Alice');
    const ended: string[] = [];
    archive.onEnded((room) => ended.push(room));
    await archive.ingest(start);
    await archive.ingest(msg('|turn|2'));
    await archive.ingest(msg('|win|Alice'));
    const [record] = await games(storage);
    expect(record).toMatchObject({ outcome: 'finished', result: 'win', turns: 2 });
    expect(ended).toEqual([ROOM]);
    expect(await loadLog(storage, ROOM)).toHaveLength(3);
  });

  it('keeps a game the account forfeited and left before any win message', async () => {
    const storage = fake();
    const archive = new LiveArchive(storage, () => 1000);
    archive.setAccount('Alice');
    await archive.ingest(start);
    await archive.ingest(msg('|-message|Alice forfeited.'));
    await archive.ingest(msg('|deinit'));
    const [record] = await games(storage);
    expect(record).toMatchObject({ outcome: 'forfeit', result: 'loss' });
    expect(await loadLog(storage, ROOM)).not.toBeNull();
  });

  it('marks a game left when the room closes without a forfeit message', async () => {
    const storage = fake();
    const archive = new LiveArchive(storage, () => 1000);
    archive.setAccount('Alice');
    await archive.ingest(start);
    await archive.ingest(msg('|deinit'));
    expect((await games(storage))[0]).toMatchObject({ outcome: 'left', result: 'unknown' });
  });

  it('counts an opponent forfeit with a win message as a finished win by forfeit', async () => {
    const storage = fake();
    const archive = new LiveArchive(storage, () => 1000);
    archive.setAccount('Alice');
    await archive.ingest(start);
    await archive.ingest(msg('|-message|Bob forfeited.', '|win|Alice'));
    expect((await games(storage))[0]).toMatchObject({ outcome: 'forfeit', result: 'win' });
  });

  it('marks a game left after the page closed mid-game', async () => {
    const storage = fake();
    const first = new LiveArchive(storage, () => 1000);
    first.setAccount('Alice');
    await first.ingest(start);
    const later = new LiveArchive(storage, () => 2000);
    later.setAccount('Alice');
    await later.reconcile();
    expect((await games(storage))[0]).toMatchObject({ outcome: 'left', result: 'unknown' });
  });

  it('does not touch a game that is still open in this page', async () => {
    const storage = fake();
    const archive = new LiveArchive(storage, () => 1000);
    archive.setAccount('Alice');
    await archive.ingest(start);
    await archive.reconcile();
    expect((await games(storage))[0]?.outcome).toBe('playing');
  });

  it('ignores games the account only watched and other formats', async () => {
    const storage = fake();
    const archive = new LiveArchive(storage, () => 1000);
    archive.setAccount('Carol');
    await archive.ingest(start);
    await archive.flush();
    expect(await games(storage)).toEqual([]);
    expect(await loadLog(storage, ROOM)).toBeNull();
    const other = new LiveArchive(storage, () => 1000);
    other.setAccount('Alice');
    await other.ingest(`>battle-gen9ou-5\n|player|p1|Alice|1\n|player|p2|Bob|2\n|turn|1`);
    expect(await games(storage)).toEqual([]);
  });

  it('starts over when the server sends the room log again', async () => {
    const storage = fake();
    const archive = new LiveArchive(storage, () => 1000);
    archive.setAccount('Alice');
    await archive.ingest(start);
    await archive.ingest(msg('|init|battle', '|player|p1|Alice|1', '|player|p2|Bob|2', '|turn|1'));
    await archive.flush();
    expect(await loadLog(storage, ROOM)).toHaveLength(1);
  });

  it('writes the log on flush', async () => {
    const storage = fake();
    const archive = new LiveArchive(storage, () => 1000);
    archive.setAccount('Alice');
    await archive.ingest(start);
    await archive.ingest(msg('|turn|2'));
    await archive.flush();
    expect(await loadLog(storage, ROOM)).toHaveLength(2);
  });
});
