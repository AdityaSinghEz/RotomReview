import { browser } from 'wxt/browser';
import { loadLog } from '../../lib/archive/logs';
import { loadReview, saveReview } from '../../lib/archive/reviews';
import { BattleTracker } from '../../lib/battle/state';
import { describeAction } from '../../lib/battle/summary';
import { replayMatchesRoom } from '../../lib/catalog/record';
import { loadCatalog, saveReplayId } from '../../lib/catalog/storage';
import { accountNames, describeRecord, listForAccount, replayStatus, reviewCommand } from '../../lib/catalog/store';
import type { CatalogRecord, GameResult } from '../../lib/catalog/types';
import { HelperClient } from '../../lib/helper/client';
import { STEP_TEXT, type HelperInfo, type JobStatus } from '../../lib/helper/protocol';
import { replayIdFromLink } from '../../lib/replay/link';
import type { ReviewData, Slot } from '../../lib/review/review-data';
import { escapeText, evalChart, formDots, healthChart, resultBar } from '../../lib/ui/charts';
import { evalMarks, evalPoints, momentsHtml, progressLine, reviewTurnsTable, slotFromPlayers, summaryTiles, trustNote, turnCell } from '../../lib/ui/engine-view';
import { momentsOf, seriesOf, slotOf, statsOf } from '../../lib/ui/summary';

/**
 * The review page: every saved game, a win/loss overview, and for the selected game its engine
 * review (win chance over time, a verdict for every move), the team-health chart and the turn table.
 *
 * The engine review is worked out by the local helper (`npm run helper`), because the engine needs
 * Python and the Showdown simulator, which a browser extension cannot run. The page asks the helper
 * to review the game's replay, shows its progress, and keeps the finished review in the extension's
 * storage so it can be opened again without the helper.
 */

type Filter = 'all' | GameResult;
const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'win', label: 'Wins' },
  { id: 'loss', label: 'Losses' },
  { id: 'unknown', label: 'Unfinished' },
];

/** How often the page asks the helper how far a running review has got. */
const POLL_MS = 2000;

const accountSelect = document.getElementById('account') as HTMLSelectElement;
const overview = document.getElementById('overview') as HTMLDivElement;
const filtersBox = document.getElementById('filters') as HTMLDivElement;
const gameList = document.getElementById('games') as HTMLUListElement;
const detail = document.getElementById('detail') as HTMLElement;

const helper = new HelperClient();

let games: CatalogRecord[] = [];
let filter: Filter = 'all';
let selected: string | null = decodeHash();

/** Bumped every time a game is drawn, so an answer that arrives for an earlier game is ignored. */
let renderToken = 0;
let pollTimer: ReturnType<typeof setTimeout> | null = null;

/** What the engine panel is showing. */
type EngineView =
  | { kind: 'review'; data: ReviewData; you: Slot | null }
  | { kind: 'no-replay' }
  | { kind: 'checking' }
  | { kind: 'offline' }
  | { kind: 'ready'; info: HelperInfo }
  | { kind: 'running'; status: Extract<JobStatus, { status: 'running' }> }
  | { kind: 'failed'; status: Extract<JobStatus, { status: 'failed' }> }
  | { kind: 'busy'; currentId: string };

/** The game named in the address (`review.html#<room id>`), set by the popup's Review button. */
function decodeHash(): string | null {
  try {
    const text = decodeURIComponent(window.location.hash.replace(/^#/, ''));
    return text === '' ? null : text;
  } catch {
    return null;
  }
}

const when = (ms: number): string => new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function resultLabel(record: CatalogRecord): string {
  if (record.outcome === 'left') return 'LEFT';
  if (record.outcome === 'playing') return 'UNFINISHED';
  return record.result.toUpperCase();
}

function stopPolling(): void {
  if (pollTimer !== null) clearTimeout(pollTimer);
  pollTimer = null;
}

function renderOverview(): void {
  const results = games.map((g) => g.result);
  const wins = results.filter((r) => r === 'win').length;
  const losses = results.filter((r) => r === 'loss').length;
  const decided = wins + losses;
  const rate = decided === 0 ? '-' : `${Math.round((wins / decided) * 100)}%`;
  const recent = games.slice(0, 20).map((g) => g.result).reverse();
  overview.innerHTML =
    `${resultBar(results)}<div class="totals">${games.length} games · ${wins} wins · ${losses} losses · win rate ${rate}</div>` +
    `<div class="meta">Last ${recent.length}, oldest to newest</div>${formDots(recent)}`;
}

function renderFilters(): void {
  filtersBox.replaceChildren(
    ...FILTERS.map(({ id, label }) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.setAttribute('aria-pressed', String(filter === id));
      button.addEventListener('click', () => {
        filter = id;
        renderFilters();
        renderList();
      });
      return button;
    }),
  );
}

function renderList(): void {
  const shown = games.filter((g) => filter === 'all' || g.result === filter);
  gameList.replaceChildren(
    ...shown.map((record) => {
      const item = document.createElement('li');
      item.className = 'game';
      item.setAttribute('aria-selected', String(record.roomId === selected));
      const row = document.createElement('div');
      row.className = 'row';
      const title = document.createElement('span');
      title.textContent = `vs ${record.opponent}`;
      const result = document.createElement('span');
      result.className = record.result;
      result.textContent = resultLabel(record);
      row.append(title, result);
      const meta = document.createElement('div');
      meta.className = 'meta';
      meta.textContent = `${when(record.endedAt)} · ${record.turns} turns · ${replayStatus(record)}`;
      item.append(row, meta);
      item.addEventListener('click', () => {
        selected = record.roomId;
        window.history.replaceState(null, '', `#${encodeURIComponent(record.roomId)}`);
        renderList();
        void renderDetail(record);
      });
      return item;
    }),
  );
}

/** One line of the engine panel's progress bar. */
function progressBar(status: Extract<JobStatus, { status: 'running' }>): string {
  const p = status.progress;
  const value = p !== null && p.total > 0 ? Math.round((Math.max(0, Math.min(p.done, p.total)) / p.total) * 100) : null;
  return value === null ? '<progress aria-label="Review progress"></progress>' : `<progress max="100" value="${value}" aria-label="Review progress">${value}%</progress>`;
}

/** Writes the engine panel for one state of the review and connects its buttons. */
function drawEngine(section: HTMLElement, record: CatalogRecord, view: EngineView, token: number): void {
  const run = (kind: 'start' | 'rerun' | 'status'): void => void talkToHelper(record, section, token, kind);
  let html = '<h3>Engine review</h3>';

  switch (view.kind) {
    case 'review': {
      const { data, you } = view;
      html =
        `<div class="engine-head"><h3>Engine review</h3><span class="meta">Reviewed ${escapeText(when(data.builtAt))} · <button type="button" data-action="rerun">Run again</button></span></div>`;
      if (you === null) {
        html += '<div class="note">This review could not be matched to a side, so it is not shown.</div>';
      } else {
        const chart = evalChart(evalPoints(data, you), evalMarks(data, you));
        html +=
          summaryTiles(data, you) +
          '<h4>Your chance of winning</h4>' +
          '<div class="legend"><span><i style="background:var(--loss)"></i>Your mistake or blunder</span><span><i style="background:var(--win)"></i>Opponent\'s mistake or blunder</span></div>' +
          (chart === '' ? '<p class="meta">Too few turns to draw a chart.</p>' : chart) +
          momentsHtml(data, you) +
          `<p class="meta">${trustNote(data)}</p>`;
      }
      break;
    }
    case 'no-replay':
      html +=
        '<div class="note">No replay was saved for this game, and the engine needs the replay to play the game back turn by turn.</div>' +
        '<p class="meta">The extension saves a private replay by itself when a game ends, as long as the Showdown tab stays open for a few seconds. ' +
        'If you have this game\'s replay link (for example from the Upload button in the battle room), paste it here:</p>' +
        '<form class="inline" data-form="replay"><input type="text" name="link" placeholder="https://replay.pokemonshowdown.com/gen9randombattle-..." aria-label="Replay link or id" />' +
        '<button type="submit" class="primary">Add replay</button></form><p class="meta" data-slot="message"></p>';
      break;
    case 'checking':
      html += '<p class="meta">Looking for the helper on this computer…</p>';
      break;
    case 'offline': {
      const command = reviewCommand(record);
      html +=
        '<p>The engine runs on your computer through a small helper program, and it is not running.</p>' +
        '<p class="meta">Open PowerShell in the project folder and run this, then leave the window open:</p><pre>npm run helper</pre>' +
        '<button type="button" class="primary" data-action="status">Check again</button>' +
        (command === null ? '' : `<details><summary>Or run the review by hand</summary><pre>${escapeText(command)}</pre></details>`);
      break;
    }
    case 'ready': {
      const { info } = view;
      const problems: string[] = [];
      if (!info.python) problems.push('The helper cannot find Python. Stop it and start it with <code>npm run helper -- --python .venv\\Scripts\\python.exe</code>.');
      if (!info.model) problems.push('<code>data/model-rich.json</code> is missing, which the first step needs (<code>npm run model:train-rich</code>).');
      html +=
        '<p>Re-plays this game turn by turn and has the engine grade every move for both players. It takes about three minutes; the first game on a new Showdown version takes longer while that version is built.</p>' +
        problems.map((p) => `<div class="note">${p}</div>`).join('') +
        `<button type="button" class="primary" data-action="start"${info.python && info.model ? '' : ' disabled'}>Run engine review</button>`;
      break;
    }
    case 'running': {
      const { status } = view;
      html +=
        `<p><b>${escapeText(STEP_TEXT[status.step])}</b></p>${progressBar(status)}` +
        `<p class="meta">${escapeText(progressLine(status.progress, status.detail, status.startedAt, Date.now()))}</p>` +
        `<p class="meta mono">${escapeText(status.detail)}</p><button type="button" data-action="cancel">Cancel</button>`;
      break;
    }
    case 'failed': {
      const { status } = view;
      html +=
        `<div class="note error">The review stopped: ${escapeText(status.error)}</div>` +
        (status.log.length === 0 ? '' : `<details><summary>What the helper printed</summary><pre>${escapeText(status.log.join('\n'))}</pre></details>`) +
        '<button type="button" class="primary" data-action="start">Try again</button>';
      break;
    }
    case 'busy':
      html +=
        `<div class="note">The helper is busy reviewing another game (${escapeText(view.currentId)}). Reviews run one at a time; try again when it has finished.</div>` +
        '<button type="button" data-action="status">Check again</button>';
      break;
  }

  section.innerHTML = html;
  section.querySelector('[data-action="start"]')?.addEventListener('click', () => run('start'));
  section.querySelector('[data-action="rerun"]')?.addEventListener('click', () => run('rerun'));
  section.querySelector('[data-action="status"]')?.addEventListener('click', () => run('status'));
  section.querySelector('[data-action="cancel"]')?.addEventListener('click', () => {
    void helper.cancel().then(() => run('status'));
  });
  section.querySelector('form[data-form="replay"]')?.addEventListener('submit', (event) => {
    event.preventDefault();
    const input = section.querySelector('input[name="link"]') as HTMLInputElement | null;
    const message = section.querySelector('[data-slot="message"]');
    void addReplay(record, input?.value ?? '').then((problem) => {
      if (problem !== null && message) message.textContent = problem;
    });
  });
}

/** Attaches a pasted replay link or id to a game. Returns a sentence about what is wrong, or `null` when it worked. */
async function addReplay(record: CatalogRecord, text: string): Promise<string | null> {
  const id = replayIdFromLink(text);
  if (id === null) return 'That does not look like a replay link or id.';
  if (!replayMatchesRoom(id, record.roomId)) return 'That replay is for a different game: its battle number does not match this one.';
  await saveReplayId(browser.storage.local, record.account, record.roomId, id);
  await load(record.account);
  return null;
}

/**
 * Asks the helper about this game's review and draws the answer.
 *
 * `status` only looks, `start` begins a review (or returns a finished one) and `rerun` forces a new
 * one. While a review runs it asks again every {@link POLL_MS}; when the helper has a finished
 * review it is stored and the whole game is drawn again with it.
 */
async function talkToHelper(record: CatalogRecord, section: HTMLElement, token: number, kind: 'status' | 'start' | 'rerun'): Promise<void> {
  const id = record.replayId;
  if (id === null) return;
  stopPolling();
  const draw = (view: EngineView): void => {
    if (token === renderToken) drawEngine(section, record, view, token);
  };
  if (kind !== 'status') draw({ kind: 'checking' });

  const status = kind === 'status' ? await helper.status(id) : await helper.start(id, kind === 'rerun');
  if (token !== renderToken) return;

  if (status === null) {
    const info = await helper.info();
    if (info !== null && info.currentId !== null && info.currentId !== id) draw({ kind: 'busy', currentId: info.currentId });
    else draw({ kind: 'offline' });
    return;
  }

  switch (status.status) {
    case 'none': {
      const info = await helper.info();
      draw(info === null ? { kind: 'offline' } : { kind: 'ready', info });
      return;
    }
    case 'running':
      draw({ kind: 'running', status });
      pollTimer = setTimeout(() => void talkToHelper(record, section, token, 'status'), POLL_MS);
      return;
    case 'failed':
      draw({ kind: 'failed', status });
      return;
    case 'done':
      await saveReview(browser.storage.local, status.review);
      if (token === renderToken) await renderDetail(record);
      return;
  }
}

/** The turn table: what each side did, with the engine's verdict under each move when there is a review. */
function turnTable(state: NonNullable<ReturnType<BattleTracker['get']>>, you: 'p1' | 'p2', review: ReviewData | null, reviewSlot: Slot | null): string {
  const other = you === 'p1' ? 'p2' : 'p1';
  let html = '<table><thead><tr><th>Turn</th><th>You</th><th>Opponent</th></tr></thead><tbody>';
  for (const turn of state.turns) {
    const say = (slot: 'p1' | 'p2'): string => {
      const text =
        turn.actions
          .filter((a) => a.side === slot && a.viaEffect === null && a.kind !== 'drag')
          .map((a) => escapeText(`${a.pokemon}: ${describeAction(a)}`))
          .join('<br>') || '-';
      if (review === null || reviewSlot === null) return text;
      const mine = slot === you;
      return text + turnCell(review, turn.turn, mine ? reviewSlot : reviewSlot === 'p1' ? 'p2' : 'p1');
    };
    html += `<tr><td class="num">${turn.turn === 0 ? 'Leads' : turn.turn}</td><td>${say(you)}</td><td>${say(other)}</td></tr>`;
  }
  return `${html}</tbody></table>`;
}

async function renderDetail(record: CatalogRecord): Promise<void> {
  const token = ++renderToken;
  stopPolling();
  const [chunks, review] = await Promise.all([
    loadLog(browser.storage.local, record.roomId),
    record.replayId === null ? Promise.resolve(null) : loadReview(browser.storage.local, record.replayId),
  ]);
  if (token !== renderToken) return;

  let header = `<h2>${escapeText(describeRecord(record))}</h2><div class="meta">${escapeText(when(record.endedAt))}</div>`;
  if (record.outcome === 'left' || record.outcome === 'playing') {
    header += '<div class="note">You left this game before it ended, so the result is not known. The turns played so far are shown.</div>';
  } else if (record.outcome === 'forfeit') {
    header += '<div class="note">This game ended by forfeit.</div>';
  }

  const tracker = new BattleTracker();
  if (chunks !== null) for (const chunk of chunks) tracker.ingest(chunk);
  const state = chunks === null ? undefined : tracker.get(record.roomId);
  const you = state ? slotOf(state, record.account) : null;
  const reviewSlot = review === null ? null : slotFromPlayers(review.players, record.account);

  const section = document.createElement('section');
  section.className = 'engine';
  const rest = document.createElement('div');

  if (state && you !== null) {
    const stats = statsOf(state, you);
    const tile = (value: string, label: string): string => `<div class="tile"><b>${escapeText(value)}</b><span>${escapeText(label)}</span></div>`;
    rest.innerHTML =
      '<h3>Game overview</h3><div class="tiles">' +
      tile(`${stats.knockoutsFor} - ${stats.knockoutsAgainst}`, 'knockouts (you - them)') +
      tile(`${stats.critsFor} - ${stats.critsAgainst}`, 'crits (yours - theirs)') +
      tile(`${stats.missesFor} - ${stats.missesAgainst}`, 'misses (yours - theirs)') +
      tile(stats.youTera === null ? 'never' : `turn ${stats.youTera}`, 'your Tera') +
      tile(stats.themTera === null ? 'never' : `turn ${stats.themTera}`, 'their Tera') +
      '</div><h4>Team health</h4><div class="legend"><span><i style="background:var(--you)"></i>You</span><span><i style="background:var(--them)"></i>Opponent</span>' +
      '<span><i style="background:var(--loss)"></i>Knockout</span><span><i style="background:#a855f7"></i>Terastallized</span></div>' +
      healthChart(seriesOf(state, you), momentsOf(state, you)) +
      '<h3>Turn by turn</h3>' +
      turnTable(state, you, review, reviewSlot);
  } else if (review !== null && reviewSlot !== null) {
    rest.innerHTML = `<h3>Turn by turn</h3>${reviewTurnsTable(review, reviewSlot)}`;
  } else if (chunks === null) {
    rest.innerHTML = '<div class="note">The log for this game was not saved, so there is no chart or turn list. Games from before live saving was added have no log.</div>';
  } else {
    rest.innerHTML = '<div class="note">This game\'s log could not be read.</div>';
  }

  const top = document.createElement('div');
  top.innerHTML = header;
  detail.replaceChildren(top, section, rest);

  if (review !== null) {
    drawEngine(section, record, { kind: 'review', data: review, you: reviewSlot }, token);
  } else if (record.replayId === null) {
    drawEngine(section, record, { kind: 'no-replay' }, token);
  } else {
    drawEngine(section, record, { kind: 'checking' }, token);
    void talkToHelper(record, section, token, 'status');
  }
}

async function load(account: string | null): Promise<void> {
  const store = await loadCatalog(browser.storage.local);
  const names = accountNames(store);
  accountSelect.replaceChildren(...names.map((name) => Object.assign(document.createElement('option'), { value: name, textContent: name })));
  accountSelect.hidden = names.length < 2;
  const chosen = account !== null && names.includes(account) ? account : (names[0] ?? null);
  if (chosen !== null) accountSelect.value = chosen;
  games = chosen === null ? [] : listForAccount(store, chosen);
  renderOverview();
  renderFilters();
  renderList();
  const first = games.find((g) => g.roomId === selected) ?? games[0];
  if (first) {
    selected = first.roomId;
    renderList();
    await renderDetail(first);
  }
}

accountSelect.addEventListener('change', () => void load(accountSelect.value));
document.getElementById('refresh')?.addEventListener('click', () => void load(accountSelect.value || null));
void load(null);
