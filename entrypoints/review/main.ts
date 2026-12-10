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
import {
  evalMarks,
  evalPoints,
  keyMomentsHtml,
  luckHtml,
  progressLine,
  reviewTurnsTable,
  scorePanelHtml,
  slotFromPlayers,
  trustNote,
  turnCell,
  verdictGuideHtml,
} from '../../lib/ui/engine-view';
import { clampIndex, indexOfTurn, stepperHtml, stepToMoment, type TurnContext } from '../../lib/ui/stepper';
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

/** A shorter date and time for the game list. */
const shortWhen = (ms: number): string => new Date(ms).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

const plural = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;

/** The result as a word for a label: Win, Loss, Draw, Left or Unfinished. */
function resultWord(record: CatalogRecord): string {
  if (record.outcome === 'left') return 'Left';
  if (record.outcome === 'playing') return 'Unfinished';
  return { win: 'Win', loss: 'Loss', tie: 'Draw', unknown: 'Unfinished' }[record.result];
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
  const rate = decided === 0 ? '–' : `${Math.round((wins / decided) * 100)}%`;
  const recent = games.slice(0, 20).map((g) => g.result).reverse();
  overview.innerHTML =
    '<h2 class="side-title">Your record</h2>' +
    `<div class="record"><span><b>${wins}</b> ${wins === 1 ? 'win' : 'wins'}</span><span><b>${losses}</b> ${losses === 1 ? 'loss' : 'losses'}</span><span><b>${rate}</b> win rate</span></div>` +
    resultBar(results) +
    (recent.length > 1 ? `<p class="meta">Last ${recent.length} games, oldest to newest</p>${formDots(recent)}` : '');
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
  if (shown.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'meta empty-list';
    empty.textContent = 'No games match this filter.';
    gameList.replaceChildren(empty);
    return;
  }
  gameList.replaceChildren(
    ...shown.map((record) => {
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `game ${record.result}`;
      if (record.roomId === selected) button.setAttribute('aria-current', 'true');
      const status = replayStatus(record);
      const flag = status === 'replay saved' ? '' : `<span class="game-flag">${status === 'in progress' ? 'In progress' : 'No replay'}</span>`;
      button.innerHTML =
        `<span class="game-top"><span class="game-opp">vs ${escapeText(record.opponent)}</span><span class="pill ${record.result}">${escapeText(resultWord(record))}</span></span>` +
        `<span class="game-sub"><span>${escapeText(shortWhen(record.endedAt))}</span><span>${escapeText(plural(record.turns, 'turn', 'turns'))}</span></span>${flag}`;
      button.addEventListener('click', () => {
        selected = record.roomId;
        window.history.replaceState(null, '', `#${encodeURIComponent(record.roomId)}`);
        renderList();
        void renderDetail(record);
      });
      item.append(button);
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
  section.className = view.kind === 'review' ? 'engine slim' : 'engine panel';
  let html = '<h3>Engine review</h3>';

  switch (view.kind) {
    case 'review': {
      const { data, you } = view;
      html =
        `<div class="engine-bar"><span class="meta">Engine review from ${escapeText(when(data.builtAt))}</span><button type="button" class="small" data-action="rerun">Run again</button></div>`;
      if (you === null) html += '<div class="note">This review could not be matched to a side, so it is not shown.</div>';
      break;
    }
    case 'no-replay':
      html =
        '<h3>The engine needs this game\'s replay</h3>' +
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
      html =
        '<h3>Review this game with the engine</h3>' +
        '<p>The engine replays this game turn by turn and grades every move for both players. It takes about three minutes; the first game on a new Showdown version takes longer while that version is built.</p>' +
        problems.map((p) => `<div class="note">${p}</div>`).join('') +
        `<button type="button" class="primary" data-action="start"${info.python && info.model ? '' : ' disabled'}>Run engine review</button>`;
      break;
    }
    case 'running': {
      const { status } = view;
      html =
        `<h3>Reviewing this game</h3><p><b>${escapeText(STEP_TEXT[status.step])}</b></p>${progressBar(status)}` +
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
    const jump = review !== null && reviewSlot !== null && review.turns.some((t) => t.turn === turn.turn);
    const number = turn.turn === 0 ? 'Leads' : jump ? `<button type="button" class="turn-link" data-turn="${turn.turn}">${turn.turn}</button>` : String(turn.turn);
    html += `<tr${jump ? ` data-turn="${turn.turn}"` : ''}><td class="num">${number}</td><td>${say(you)}</td><td>${say(other)}</td></tr>`;
  }
  return `${html}</tbody></table>`;
}

/** What the battle log shows one side doing on a turn, as short lines. */
function actionLines(state: NonNullable<ReturnType<BattleTracker['get']>>, turnNumber: number, slot: 'p1' | 'p2'): string[] {
  const turn = state.turns.find((t) => t.turn === turnNumber);
  if (turn === undefined) return [];
  return turn.actions.filter((a) => a.side === slot && a.viaEffect === null && a.kind !== 'drag').map((a) => `${a.pokemon}: ${describeAction(a)}`);
}

/** The key handler of the review on screen, so the next game's review can replace it. */
let stepperKeys: ((event: KeyboardEvent) => void) | null = null;

function dropKeys(): void {
  if (stepperKeys !== null) document.removeEventListener('keydown', stepperKeys);
  stepperKeys = null;
}

/** What the page can ask of the review on screen. */
interface ReviewView {
  /** Opens a turn and brings the turn viewer into view. */
  select(turn: number): void;
}

/**
 * Draws the engine review in a box: the win-chance timeline, the turn viewer, the scores and the
 * biggest mistakes. Picking a turn anywhere (the timeline, the mistakes list, the buttons, the arrow
 * keys) shows it in the viewer and marks it on the timeline.
 *
 * Returns `null` when the review has no turns.
 */
function mountReview(host: HTMLElement, review: ReviewData, slot: Slot, state: ReturnType<BattleTracker['get']>, you: 'p1' | 'p2' | null): ReviewView | null {
  dropKeys();
  if (review.turns.length === 0) {
    host.innerHTML = '<div class="note">This review has no turns to show.</div>';
    return null;
  }
  host.innerHTML =
    '<section class="panel timeline"><div class="panel-head"><h3>Win chance</h3><p class="hint">Your chance of winning at the start of each turn. Select a turn to look at it.</p></div>' +
    '<div class="chart-wrap" data-slot="chart"></div>' +
    '<div class="legend"><span><i class="key error"></i>Your mistake or blunder</span><span><i class="key gift"></i>Opponent\'s mistake or blunder</span></div></section>' +
    '<div class="review-grid"><section class="panel viewer" data-slot="viewer"></section><div class="side-stack">' +
    `<section class="panel"><div class="panel-head"><h3>Move scores</h3><p class="hint">Average out of 100 over every move the engine could grade.</p></div>${scorePanelHtml(review, slot)}</section>` +
    `<section class="panel"><div class="panel-head"><h3>Your biggest mistakes</h3></div>${keyMomentsHtml(review, slot)}</section></div></div>`;

  const chartBox = host.querySelector<HTMLElement>('[data-slot="chart"]') as HTMLElement;
  const viewer = host.querySelector<HTMLElement>('[data-slot="viewer"]') as HTMLElement;
  const points = evalPoints(review, slot);
  const marks = evalMarks(review, slot);
  const tip = document.createElement('div');
  tip.className = 'tip';
  tip.hidden = true;

  let position = 0;
  const contextFor = (index: number): TurnContext | undefined => {
    const turn = review.turns[index];
    if (state === undefined || state === null || you === null || turn === undefined) return undefined;
    return { you: actionLines(state, turn.turn, you), them: actionLines(state, turn.turn, you === 'p1' ? 'p2' : 'p1') };
  };
  /** The width the chart was last drawn at, so a resize only redraws it when the width really changed. */
  let drawnWidth = 0;
  const drawChart = (): void => {
    // Drawn at the width it is shown at, so its text keeps its size on a narrow screen.
    drawnWidth = Math.round(Math.min(760, Math.max(300, chartBox.clientWidth || 720)));
    const chart = evalChart(points, marks, drawnWidth, drawnWidth < 520 ? 220 : 260, review.turns[position]?.turn ?? null);
    chartBox.innerHTML = chart === '' ? '<p class="meta">There are too few turns to draw a chart.</p>' : chart;
    chartBox.append(tip);
  };
  const show = (index: number, focus: string | null): void => {
    position = clampIndex(review, index);
    viewer.innerHTML = `${stepperHtml(review, slot, position, contextFor(position))}<p class="kbd-tip">Tip: the ← and → keys step through the turns.</p>`;
    drawChart();
    if (focus !== null) viewer.querySelector<HTMLButtonElement>(`button[data-step="${focus}"]:not([disabled])`)?.focus();
  };
  const go = (step: string): void => {
    const moment = (direction: 1 | -1): number => stepToMoment(review, slot, position, direction) ?? position;
    const next: Record<string, number> = { prev: position - 1, next: position + 1, 'prev-moment': moment(-1), 'next-moment': moment(1) };
    if (step in next) show(next[step] as number, step);
  };
  const select = (turn: number): void => {
    const index = indexOfTurn(review, turn);
    if (index === null) return;
    show(index, null);
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    viewer.scrollIntoView({ block: 'nearest', behavior: calm ? 'auto' : 'smooth' });
  };

  viewer.addEventListener('click', (event) => {
    const button = (event.target as Element).closest<HTMLButtonElement>('button[data-step]');
    if (button !== null && !button.disabled) go(button.dataset.step ?? '');
  });
  host.addEventListener('click', (event) => {
    const moment = (event.target as Element).closest<HTMLElement>('button.moment');
    if (moment !== null) select(Number(moment.dataset.turn));
  });
  const hitOf = (event: Event): SVGElement | null => (event.target as Element | null)?.closest<SVGElement>('rect.hit') ?? null;
  chartBox.addEventListener('click', (event) => {
    const hit = hitOf(event);
    const index = hit === null ? null : indexOfTurn(review, Number(hit.dataset.turn));
    if (index !== null) show(index, null);
  });
  chartBox.addEventListener('pointermove', (event) => {
    const hit = hitOf(event);
    if (hit === null) {
      tip.hidden = true;
      return;
    }
    tip.textContent = hit.dataset.tip ?? '';
    tip.hidden = false;
    const box = chartBox.getBoundingClientRect();
    const half = tip.offsetWidth / 2 + 4;
    tip.style.left = `${Math.min(Math.max(event.clientX - box.left, half), Math.max(half, box.width - half))}px`;
    tip.style.top = `${event.clientY - box.top}px`;
  });
  chartBox.addEventListener('pointerleave', () => {
    tip.hidden = true;
  });

  stepperKeys = (event: KeyboardEvent): void => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const tag = (event.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (event.key === 'ArrowLeft') go('prev');
    else if (event.key === 'ArrowRight') go('next');
    else return;
    event.preventDefault();
  };
  document.addEventListener('keydown', stepperKeys);
  show(0, null);
  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(() => {
      if (chartBox.clientWidth > 0 && Math.abs(Math.min(760, Math.max(300, chartBox.clientWidth)) - drawnWidth) > 8) drawChart();
    }).observe(chartBox);
  }
  return { select };
}

/** A fold-away section: a title that opens and closes a body. */
const fold = (title: string, body: string, open: boolean): string =>
  `<details class="fold"${open ? ' open' : ''}><summary>${escapeText(title)}</summary><div class="fold-body">${body}</div></details>`;

async function renderDetail(record: CatalogRecord): Promise<void> {
  const token = ++renderToken;
  stopPolling();
  const [chunks, review] = await Promise.all([
    loadLog(browser.storage.local, record.roomId),
    record.replayId === null ? Promise.resolve(null) : loadReview(browser.storage.local, record.replayId),
  ]);
  if (token !== renderToken) return;

  const tracker = new BattleTracker();
  if (chunks !== null) for (const chunk of chunks) tracker.ingest(chunk);
  const state = chunks === null ? undefined : tracker.get(record.roomId);
  const you = state ? slotOf(state, record.account) : null;
  const reviewSlot = review === null ? null : slotFromPlayers(review.players, record.account);
  const reviewShown = review !== null && reviewSlot !== null;

  let head =
    `<div class="game-head"><h2 class="game-title">You vs ${escapeText(record.opponent)}</h2><div class="game-meta"><span class="pill ${record.result}">${escapeText(resultWord(record))}</span>` +
    `<span>${escapeText(when(record.endedAt))}</span><span>${escapeText(plural(record.turns, 'turn', 'turns'))}</span>${record.outcome === 'forfeit' ? '<span>Ended by forfeit</span>' : ''}</div></div>`;
  if (record.outcome === 'left' || record.outcome === 'playing') {
    head += '<div class="note">You left this game before it ended, so the result is not known. The turns played so far are shown.</div>';
  }
  const top = document.createElement('div');
  top.innerHTML = head;

  const section = document.createElement('section');
  const reviewHost = document.createElement('div');
  reviewHost.className = 'review';
  const folds = document.createElement('div');
  folds.className = 'folds';

  let view: ReviewView | null = null;
  if (reviewShown) view = mountReview(reviewHost, review, reviewSlot, state, you);
  else dropKeys();

  if (state && you !== null) {
    const stats = statsOf(state, you);
    const tile = (value: string, label: string): string => `<div class="tile"><b>${escapeText(value)}</b><span>${escapeText(label)}</span></div>`;
    const statsHtml =
      '<div class="tiles">' +
      tile(`${stats.knockoutsFor} - ${stats.knockoutsAgainst}`, 'knockouts (you - them)') +
      tile(`${stats.critsFor} - ${stats.critsAgainst}`, 'crits (yours - theirs)') +
      tile(`${stats.missesFor} - ${stats.missesAgainst}`, 'misses (yours - theirs)') +
      tile(stats.youTera === null ? 'never' : `turn ${stats.youTera}`, 'your Tera') +
      tile(stats.themTera === null ? 'never' : `turn ${stats.themTera}`, 'their Tera') +
      '</div><div class="legend"><span><i class="key you"></i>You</span><span><i class="key them"></i>Opponent</span>' +
      '<span><i class="key ko"></i>Knockout</span><span><i class="key tera"></i>Terastallized</span></div>' +
      healthChart(seriesOf(state, you), momentsOf(state, you)) +
      (reviewShown ? `<h4>Swings of luck</h4>${luckHtml(review, reviewSlot)}` : '');
    folds.innerHTML = fold('All turns', turnTable(state, you, review, reviewSlot), !reviewShown) + fold('Game stats', statsHtml, false);
  } else if (reviewShown) {
    folds.innerHTML = fold('All turns', reviewTurnsTable(review, reviewSlot), false) + fold('Game stats', `<h4>Swings of luck</h4>${luckHtml(review, reviewSlot)}`, false);
  } else if (chunks === null) {
    folds.innerHTML = '<div class="note">The log for this game was not saved, so there is no chart or turn list. Games from before live saving was added have no log.</div>';
  } else {
    folds.innerHTML = '<div class="note">This game\'s log could not be read.</div>';
  }
  if (reviewShown) folds.insertAdjacentHTML('beforeend', fold('About these grades', `${verdictGuideHtml()}<p class="meta">${trustNote(review)}</p>`, false));

  folds.addEventListener('click', (event) => {
    const link = (event.target as Element).closest<HTMLElement>('[data-turn]');
    if (link !== null && view !== null) view.select(Number(link.dataset.turn));
  });

  detail.replaceChildren(top, section, reviewHost, folds);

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
