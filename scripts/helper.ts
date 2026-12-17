/**
 * The local helper: runs the engine review for the review page.
 *
 * Usage:
 *   npm run helper
 *   npm run helper -- --python .venv\Scripts\python.exe --sim-root .. --port 8765
 *   npm run helper -- --threads 4 --q-iterations 2000
 *   npm run helper -- --model path\to\model-rich.json
 *
 * `--iterations`, `--threads` and `--q-iterations` set how hard the engine searches (see
 * `lib/helper/settings.ts`). The seconds each review's search took is printed when it ends.
 *
 * A browser extension cannot run Python or the Showdown simulator, so this small program does it on
 * the player's own computer. The review page asks it to review one replay; it then runs the same
 * steps as `npm run engine:review` (download the replay, build the Showdown version it needs, export
 * every turn, search every turn with poke-engine) and writes the result as JSON for the page to draw.
 *
 * It listens on the loopback address only, serves one review at a time, and only answers the
 * extension's own pages (see `lib/helper/guard.ts`). Nothing leaves the computer except the replay
 * download and, the first time a Showdown version is needed, the fetch of its source from GitHub.
 */

import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { delimiter, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { checkRequest, corsHeaders, safeReplayId } from '../lib/helper/guard';
import { countLines, searchedSoFar, splitLines, tail } from '../lib/helper/progress';
import { describeSearch, parseSearchSettings, searchArguments } from '../lib/helper/settings';
import { isBundled, stepArgs, withPath } from '../lib/helper/steps';
import { HELPER_PORT, STEP_TEXT, type HelperInfo, type JobProgress, type JobStatus, type JobStep } from '../lib/helper/protocol';
import { simFolderName, versionFromInputLog } from '../lib/replay/version';
import type { EnginePositionResult } from '../lib/review/engine-results';
import { buildReviewData, isReviewData, plainName, type ExportedPosition, type NameOf, type ReviewData } from '../lib/review/review-data';

/** The project folder: the one above `scripts`. */
const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

/** Largest request body accepted. A request is only a replay id. */
const MAX_BODY = 4096;

/** True when this is the packaged helper, whose steps are compiled files in `app`, not TypeScript run through `tsx`. */
const BUNDLED = isBundled(import.meta.url);

/** The folder holding the packaged files. */
const APP_DIR = join(ROOT, 'app');

interface Job {
  id: string;
  step: JobStep;
  detail: string;
  progress: JobProgress | null;
  startedAt: number;
  log: string[];
  child: ChildProcess | null;
  cancelled: boolean;
  error: string | null;
  review: ReviewData | null;
}

/** An error that carries the HTTP status to answer with. */
class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const { values } = parseArgs({
  options: {
    port: { type: 'string', default: String(HELPER_PORT) },
    python: { type: 'string' },
    'sim-root': { type: 'string', default: '..' },
    data: { type: 'string', default: 'data' },
    iterations: { type: 'string' },
    threads: { type: 'string' },
    'q-iterations': { type: 'string' },
    model: { type: 'string' },
  },
});
const PORT = Number(values.port);
const DATA = resolve(ROOT, values.data ?? 'data');
const SIM_ROOT = resolve(ROOT, values['sim-root'] ?? '..');
/** The trained model the export step reads: the one given, or `model-rich.json` in the data folder. */
const MODEL = values.model === undefined ? join(DATA, 'model-rich.json') : resolve(ROOT, values.model);

/**
 * The program folders the packaged helper carries, put first on the search path of the steps it starts so that `git`
 * and `npm` are found on a computer that has neither. Empty in the project, which uses the computer's own.
 */
const BUNDLED_TOOLS = BUNDLED ? ['runtime/node', 'runtime/git/cmd'].map((dir) => join(ROOT, dir)).filter((dir) => existsSync(dir)) : [];

let SEARCH: ReturnType<typeof parseSearchSettings>;
try {
  SEARCH = parseSearchSettings(values);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}

/** The python to run: the one given, the project's virtual environment, or whatever `python` is. */
function choosePython(): string {
  // A path is made absolute from where the helper was started, since its steps run from the helper's own folder.
  if (values.python !== undefined) return /[\\/]/.test(values.python) ? resolve(values.python) : values.python;
  const venv = join(ROOT, process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python');
  return existsSync(venv) ? venv : (process.env.PYTHON ?? 'python');
}
const PYTHON = choosePython();

function pythonWorks(): boolean {
  const result = spawnSync(PYTHON, ['--version'], { timeout: 8000, stdio: 'ignore' });
  return result.status === 0;
}
let pythonOk = pythonWorks();

const jobs = new Map<string, Job>();
let running: Job | null = null;

const parseJsonl = <T>(text: string): T[] =>
  text
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as T);

const reviewPath = (id: string): string => join(DATA, 'reviews', `${id}.json`);

async function readSavedReview(id: string): Promise<ReviewData | null> {
  try {
    const saved: unknown = JSON.parse(await readFile(reviewPath(id), 'utf8'));
    return isReviewData(saved) ? saved : null;
  } catch {
    return null;
  }
}

async function statusOf(id: string): Promise<JobStatus> {
  const job = jobs.get(id);
  if (job) {
    if (job.review !== null) return { status: 'done', id, review: job.review };
    if (job.error !== null) return { status: 'failed', id, step: job.step, error: job.error, log: tail(job.log, 30) };
    return { status: 'running', id, step: job.step, detail: job.detail, progress: job.progress, startedAt: job.startedAt };
  }
  const saved = await readSavedReview(id);
  return saved ? { status: 'done', id, review: saved } : { status: 'none', id };
}

function setStep(job: Job, step: JobStep, detail?: string): void {
  job.step = step;
  job.detail = detail ?? STEP_TEXT[step];
  console.log(`[${job.id}] ${STEP_TEXT[step]}`);
}

/**
 * Runs one program and waits for it. Each output line goes to the job's log and becomes its detail
 * line; `onLine` can read it for progress. Rejects when the program fails, cannot start, or the job
 * was cancelled.
 */
function runStep(job: Job, command: string, args: string[], onLine?: (line: string) => void): Promise<void> {
  return new Promise((resolveStep, rejectStep) => {
    const child = spawn(command, args, {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...withPath(process.env, BUNDLED_TOOLS, delimiter), PYTHONUNBUFFERED: '1', PYTHONIOENCODING: 'utf-8', GIT_TERMINAL_PROMPT: '0' },
    });
    job.child = child;
    const pending = { out: '', err: '' };
    const take = (key: 'out' | 'err', chunk: Buffer): void => {
      const { lines, rest } = splitLines(pending[key], chunk.toString('utf8'));
      pending[key] = rest;
      for (const line of lines) {
        job.log.push(line);
        if (job.log.length > 400) job.log.splice(0, job.log.length - 400);
        job.detail = line.slice(0, 160);
        onLine?.(line);
      }
    };
    child.stdout?.on('data', (chunk: Buffer) => take('out', chunk));
    child.stderr?.on('data', (chunk: Buffer) => take('err', chunk));
    child.on('error', (error) => rejectStep(new Error(`Could not start ${command}: ${error.message}`)));
    child.on('close', (code) => {
      job.child = null;
      if (job.cancelled) rejectStep(new Error('Cancelled'));
      else if (code === 0) resolveStep();
      else rejectStep(new Error(`A step failed (exit ${code ?? 'none'}). Last lines: ${tail(job.log, 5).join(' | ')}`));
    });
  });
}

async function hasInputLog(path: string): Promise<boolean> {
  try {
    return typeof (JSON.parse(await readFile(path, 'utf8')) as { inputlog?: unknown }).inputlog === 'string';
  } catch {
    return false;
  }
}

/** Display names from the Showdown data, when it can be loaded; capitalised ids otherwise. */
async function loadNames(): Promise<NameOf> {
  try {
    const sim = (await import('@pkmn/sim')) as unknown as {
      Dex?: { moves: { get(id: string): { exists?: boolean; name?: string } }; species: { get(id: string): { exists?: boolean; name?: string } } };
    };
    const dex = sim.Dex;
    if (dex === undefined) return plainName;
    return (kind, id) => {
      try {
        const entry = kind === 'move' ? dex.moves.get(id) : dex.species.get(id);
        if (entry.exists !== false && typeof entry.name === 'string' && entry.name !== '') return entry.name;
      } catch {
        // fall through to the plain name
      }
      return plainName(kind, id);
    };
  } catch {
    return plainName;
  }
}

function playersOf(replay: { players?: unknown }): [string, string] | null {
  const p = replay.players;
  return Array.isArray(p) && p.length >= 2 && typeof p[0] === 'string' && typeof p[1] === 'string' ? [p[0], p[1]] : null;
}

async function runJob(job: Job): Promise<void> {
  const id = job.id;
  const rawPath = join(DATA, 'raw', `${id}.json`);
  const states = join(DATA, `engine-states-${id}.jsonl`);
  const results = join(DATA, `engine-results-${id}.jsonl`);
  try {
    if (!pythonOk) pythonOk = pythonWorks();
    if (!pythonOk) throw new Error(`Python was not found (${PYTHON}). Start the helper with --python .venv\\Scripts\\python.exe`);
    const model = MODEL;
    if (!existsSync(model)) throw new Error(`${model} is missing. The export step needs it (npm run model:train-rich).`);

    setStep(job, 'download');
    if (!(await hasInputLog(rawPath))) {
      await runStep(job, process.execPath, [...stepArgs('download-replays', BUNDLED, APP_DIR), '--replay', id, '--out', DATA]);
      if (!(await hasInputLog(rawPath))) throw new Error('The replay could not be downloaded, or it has no input log. A private replay needs the full link, including its secret part.');
    }

    const replay = JSON.parse(await readFile(rawPath, 'utf8')) as { inputlog?: string; players?: unknown };
    const version = versionFromInputLog(replay.inputlog);
    if (!version) throw new Error('This replay has no Showdown version in its input log, so it cannot be re-simulated.');
    if (!existsSync(join(SIM_ROOT, simFolderName(version), 'dist', 'sim', 'index.js'))) {
      setStep(job, 'sim');
      await runStep(job, process.execPath, [...stepArgs('setup-sim', BUNDLED, APP_DIR), '--data', DATA, '--root', SIM_ROOT, '--only', version.short]);
    }

    setStep(job, 'export');
    await runStep(job, process.execPath, [
      ...stepArgs('engine-export', BUNDLED, APP_DIR),
      '--id', id, '--every', '1', '--rollouts', '0',
      '--data', DATA, '--model', model, '--sim-root', SIM_ROOT, '--out', states,
    ]);
    const total = countLines(await readFile(states, 'utf8'));
    if (total === 0) throw new Error('No turns could be exported from this replay.');

    setStep(job, 'search');
    job.progress = { done: 0, total };
    const searchStarted = Date.now();
    await runStep(job, PYTHON, ['tools/engine/search.py', states, results, ...searchArguments(SEARCH)], (line) => {
      const done = searchedSoFar(line);
      if (done !== null) job.progress = { done: Math.min(done, total), total };
    });
    const searchSeconds = (Date.now() - searchStarted) / 1000;
    console.log(`[${id}] search took ${searchSeconds.toFixed(0)}s for ${total} positions (${(searchSeconds / total).toFixed(1)}s each), ${describeSearch(SEARCH)}`);

    setStep(job, 'report');
    const review = buildReviewData(parseJsonl<ExportedPosition>(await readFile(states, 'utf8')), parseJsonl<EnginePositionResult>(await readFile(results, 'utf8')), id, {
      nameOf: await loadNames(),
      builtAt: Date.now(),
      players: playersOf(replay),
    });
    if (review === null) throw new Error('The search gave no usable result for any turn.');
    await mkdir(join(DATA, 'reviews'), { recursive: true });
    await writeFile(reviewPath(id), JSON.stringify(review));
    job.review = review;
    console.log(`[${id}] done: ${review.turns.length} turns reviewed`);
  } catch (error) {
    job.error = job.cancelled ? 'Cancelled' : error instanceof Error ? error.message : String(error);
    console.warn(`[${id}] ${job.error}`);
  } finally {
    if (running === job) running = null;
  }
}

async function startReview(id: string, force: boolean): Promise<JobStatus> {
  if (running !== null) {
    if (running.id === id) return statusOf(id);
    throw new HttpError(409, `Another review (${running.id}) is still running. Wait for it, or cancel it first.`);
  }
  if (!force) {
    const current = await statusOf(id);
    if (current.status === 'done') return current;
  }
  const job: Job = { id, step: 'queued', detail: STEP_TEXT.queued, progress: null, startedAt: Date.now(), log: [], child: null, cancelled: false, error: null, review: null };
  jobs.set(id, job);
  running = job;
  void runJob(job);
  return statusOf(id);
}

function cancelRunning(): void {
  if (running === null) return;
  running.cancelled = true;
  running.child?.kill();
}

function info(): HelperInfo {
  if (!pythonOk) pythonOk = pythonWorks();
  return { app: 'ps-review-helper', python: pythonOk, model: existsSync(MODEL), currentId: running?.id ?? null };
}

function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(JSON.stringify(body));
}

function readBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolveBody, rejectBody) => {
    let size = 0;
    const parts: Buffer[] = [];
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        rejectBody(new HttpError(413, 'Request too large'));
        req.destroy();
        return;
      }
      parts.push(chunk);
    });
    req.on('end', () => {
      try {
        resolveBody(JSON.parse(Buffer.concat(parts).toString('utf8') || '{}'));
      } catch {
        rejectBody(new HttpError(400, 'Not valid JSON'));
      }
    });
    req.on('error', rejectBody);
  });
}

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
  const cors = corsHeaders(origin);
  const decision = checkRequest({
    method: req.method ?? 'GET',
    origin,
    host: req.headers.host,
    contentType: req.headers['content-type'],
    port: PORT,
  });
  if (!decision.ok) return send(res, decision.status, { error: decision.reason }, cors);
  if (req.method === 'OPTIONS') {
    res.writeHead(204, cors);
    res.end();
    return;
  }

  const path = new URL(req.url ?? '/', `http://127.0.0.1:${PORT}`).pathname;
  if (req.method === 'GET' && path === '/info') return send(res, 200, info(), cors);
  if (req.method === 'GET' && path.startsWith('/reviews/')) {
    const id = safeReplayId(decodeURIComponent(path.slice('/reviews/'.length)));
    if (id === null) throw new HttpError(400, 'Not a replay id');
    return send(res, 200, await statusOf(id), cors);
  }
  if (req.method === 'POST' && path === '/reviews') {
    const body = (await readBody(req)) as { id?: unknown; force?: unknown };
    const id = safeReplayId(body.id);
    if (id === null) throw new HttpError(400, 'Not a replay id');
    return send(res, 200, await startReview(id, body.force === true), cors);
  }
  if (req.method === 'POST' && path === '/cancel') {
    cancelRunning();
    return send(res, 200, { ok: true }, cors);
  }
  throw new HttpError(404, 'Not found');
}

const server = createServer((req, res) => {
  handle(req, res).catch((error: unknown) => {
    const status = error instanceof HttpError ? error.status : 500;
    const message = error instanceof HttpError ? error.message : 'The helper hit an error';
    if (status === 500) console.error(error);
    if (!res.headersSent) send(res, status, { error: message }, corsHeaders(typeof req.headers.origin === 'string' ? req.headers.origin : undefined));
  });
});

server.on('error', (error: NodeJS.ErrnoException) => {
  console.error(error.code === 'EADDRINUSE' ? `Port ${PORT} is already in use. Is the helper already running? Close it, or pick another port with --port.` : error);
  process.exit(1);
});

process.on('SIGINT', () => {
  cancelRunning();
  process.exit(0);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`RotomReview helper is running at http://127.0.0.1:${PORT}`);
  console.log(`  project:  ${ROOT}${BUNDLED ? '   (packaged)' : ''}`);
  console.log(`  python:   ${PYTHON}${pythonOk ? '' : '   <- NOT FOUND, pass --python'}`);
  console.log(`  sims in:  ${SIM_ROOT}`);
  console.log(`  search:   ${describeSearch(SEARCH)}`);
  console.log('Leave this window open while you review games. Press Ctrl+C to stop.');
});
