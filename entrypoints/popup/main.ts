import { browser } from 'wxt/browser';
import { loadCatalog } from '../../lib/catalog/storage';
import { accountNames, describeRecord, listForAccount, replayStatus } from '../../lib/catalog/store';
import type { CatalogRecord } from '../../lib/catalog/types';

/** The popup: the account's game list, each game with a button that opens its review, and a link to the review page. */

const accountSelect = document.getElementById('account') as HTMLSelectElement;
const gameList = document.getElementById('games') as HTMLUListElement;
const empty = document.getElementById('empty') as HTMLParagraphElement;

function formatDate(ms: number): string {
  return new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

/** Address of the review page, optionally opened on one game. */
function reviewUrl(roomId?: string): string {
  const base = browser.runtime.getURL('/review.html' as never);
  return roomId === undefined ? base : `${base}#${encodeURIComponent(roomId)}`;
}

/** One list entry: the game line, when it was played, and a button that opens its review. */
function renderGame(record: CatalogRecord): HTMLLIElement {
  const item = document.createElement('li');

  const row = document.createElement('div');
  row.className = 'row';
  const title = document.createElement('span');
  title.textContent = describeRecord(record);
  const result = document.createElement('span');
  result.className = record.result === 'win' ? 'win' : record.result === 'loss' ? 'loss' : '';
  result.textContent = record.outcome === 'left' ? 'LEFT' : record.outcome === 'playing' ? 'UNFINISHED' : record.result.toUpperCase();
  row.append(title, result);

  const meta = document.createElement('div');
  meta.className = 'meta';
  meta.textContent = `${formatDate(record.endedAt)} · ${replayStatus(record)}`;

  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = 'Review this game';
  button.addEventListener('click', () => {
    void browser.tabs.create({ url: reviewUrl(record.roomId) });
  });

  item.append(row, meta, button);
  return item;
}

async function render(account: string | null): Promise<void> {
  const store = await loadCatalog(browser.storage.local);
  const names = accountNames(store);
  accountSelect.replaceChildren(
    ...names.map((name) => {
      const option = document.createElement('option');
      option.value = name;
      option.textContent = name;
      return option;
    }),
  );
  accountSelect.hidden = names.length < 2;
  const chosen = account !== null && names.includes(account) ? account : (names[0] ?? null);
  if (chosen !== null) accountSelect.value = chosen;

  const games = chosen === null ? [] : listForAccount(store, chosen);
  gameList.replaceChildren(...games.map(renderGame));
  empty.hidden = games.length > 0;
}

async function start(): Promise<void> {
  accountSelect.addEventListener('change', () => void render(accountSelect.value));
  document.getElementById('open-review')?.addEventListener('click', () => {
    void browser.tabs.create({ url: reviewUrl() });
  });
  await render(null);
}

void start();
