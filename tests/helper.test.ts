import { describe, expect, it } from 'vitest';
import { HelperClient, type FetchLike } from '../lib/helper/client';
import { checkRequest, corsHeaders, isExtensionOrigin, safeReplayId } from '../lib/helper/guard';
import { countLines, searchedSoFar, secondsEach, splitLines, tail } from '../lib/helper/progress';
import { isHelperInfo, isJobStatus } from '../lib/helper/protocol';
import { buildReviewData, type ExportedPosition } from '../lib/review/review-data';

const EXT = 'chrome-extension://iicajodhofalblonhkdbflklakhipeel';
const post = { method: 'POST', origin: EXT, host: '127.0.0.1:8765', contentType: 'application/json', port: 8765 };

describe('who may use the helper', () => {
  it('accepts only extension origins', () => {
    expect(isExtensionOrigin(EXT)).toBe(true);
    expect(isExtensionOrigin('moz-extension://abc-123')).toBe(true);
    expect(isExtensionOrigin('https://play.pokemonshowdown.com')).toBe(false);
    expect(isExtensionOrigin('chrome-extension://abc/evil')).toBe(false);
    expect(isExtensionOrigin(undefined)).toBe(false);
  });

  it('lets the extension start a review', () => {
    expect(checkRequest(post)).toEqual({ ok: true });
  });

  it('refuses a website, whatever it asks for', () => {
    expect(checkRequest({ ...post, origin: 'https://evil.example' }).ok).toBe(false);
    expect(checkRequest({ ...post, method: 'GET', origin: 'https://evil.example' }).ok).toBe(false);
  });

  it('refuses a start that carries no origin or the wrong content type', () => {
    expect(checkRequest({ ...post, origin: undefined })).toMatchObject({ ok: false, status: 403 });
    expect(checkRequest({ ...post, contentType: 'text/plain' })).toMatchObject({ ok: false, status: 415 });
    expect(checkRequest({ ...post, contentType: undefined })).toMatchObject({ ok: false, status: 415 });
  });

  it('refuses a request whose Host is not the loopback address', () => {
    expect(checkRequest({ ...post, host: 'evil.example:8765' })).toMatchObject({ ok: false, status: 403 });
    expect(checkRequest({ ...post, host: undefined })).toMatchObject({ ok: false, status: 403 });
    expect(checkRequest({ ...post, host: 'localhost:8765' }).ok).toBe(true);
    expect(checkRequest({ ...post, host: '127.0.0.1:9999' }).ok).toBe(false);
  });

  it('answers reads without an origin, and refuses other methods', () => {
    expect(checkRequest({ ...post, method: 'GET', origin: undefined, contentType: undefined }).ok).toBe(true);
    expect(checkRequest({ ...post, method: 'DELETE' })).toMatchObject({ ok: false, status: 405 });
  });

  it('allows the extension to read the answer, and nobody else', () => {
    expect(corsHeaders(EXT)['Access-Control-Allow-Origin']).toBe(EXT);
    expect(corsHeaders('https://evil.example')).toEqual({});
    expect(corsHeaders(undefined)).toEqual({});
  });

  it('holds a replay id to the shape of a real one before it is used in a file name', () => {
    expect(safeReplayId('gen9randombattle-2701773375')).toBe('gen9randombattle-2701773375');
    expect(safeReplayId('gen9randombattle-2701773375-abcdefpw')).toBe('gen9randombattle-2701773375-abcdefpw');
    for (const bad of ['../secret', 'a/b-1', 'gen9randombattle', '', 'x-1-y-z', 'x-1\n', 42, null, undefined, 'gen9randombattle-1'.padEnd(300, 'a')]) {
      expect(safeReplayId(bad)).toBeNull();
    }
  });
});

describe('reading progress lines', () => {
  it('finds how many positions are done', () => {
    expect(searchedSoFar('12 positions done (0 failed, 7.3s each)')).toBe(12);
    expect(searchedSoFar('  3 positions done (1 failed, 0.5s each)')).toBe(3);
    expect(searchedSoFar('Searched 12 positions, 0 failed.')).toBeNull();
    expect(searchedSoFar('done')).toBeNull();
  });

  it('reads the seconds per position', () => {
    expect(secondsEach('12 positions done (0 failed, 7.3s each)')).toBe(7.3);
    expect(secondsEach('40 positions done (0 failed, 70s each)')).toBe(70);
    expect(secondsEach('Exporting turn 4')).toBeNull();
  });

  it('counts the rows of an export', () => {
    expect(countLines('{"a":1}\n{"a":2}\n\n')).toBe(2);
    expect(countLines('')).toBe(0);
  });

  it('splits streamed output into whole lines and keeps the unfinished one', () => {
    const first = splitLines('', 'one\ntwo\nthr');
    expect(first).toEqual({ lines: ['one', 'two'], rest: 'thr' });
    expect(splitLines(first.rest, 'ee\r\nfour\n')).toEqual({ lines: ['three', 'four'], rest: '' });
  });

  it('keeps the end of a list', () => {
    expect(tail([1, 2, 3, 4], 2)).toEqual([3, 4]);
    expect(tail([1], 5)).toEqual([1]);
  });
});

function sampleReview() {
  const id = 'gen9randombattle-1-pw';
  const states: ExportedPosition[] = [1, 2].map((turn) => ({ id, turn, played: { p1: 'shadowball', p2: 'irontail' } }));
  const results = [1, 2].map((turn) => ({
    id,
    turn,
    p1: [{ engine: 'shadowball', visits: 100, score: 60 }, { engine: 'sludgewave', visits: 10, score: 4 }],
    p2: [{ engine: 'irontail', visits: 100, score: 40 }],
  }));
  const review = buildReviewData(states, results, id, { builtAt: 5, players: ['Alice', 'Bob'] });
  if (review === null) throw new Error('no review');
  return review;
}

describe('what the page and the helper say to each other', () => {
  it('recognises the helper from its own description only', () => {
    expect(isHelperInfo({ app: 'ps-review-helper', python: true, model: false, currentId: null })).toBe(true);
    expect(isHelperInfo({ app: 'ps-review-helper', python: true, model: false, currentId: 'x-1' })).toBe(true);
    expect(isHelperInfo({ app: 'something-else', python: true, model: true, currentId: null })).toBe(false);
    expect(isHelperInfo({ app: 'ps-review-helper', python: 'yes', model: true, currentId: null })).toBe(false);
    expect(isHelperInfo(null)).toBe(false);
  });

  it('checks each kind of status', () => {
    expect(isJobStatus({ status: 'none', id: 'x-1' })).toBe(true);
    expect(isJobStatus({ status: 'running', id: 'x-1', step: 'search', detail: 'x', progress: { done: 1, total: 4 }, startedAt: 1 })).toBe(true);
    expect(isJobStatus({ status: 'running', id: 'x-1', step: 'queued', detail: 'x', progress: null, startedAt: 1 })).toBe(true);
    expect(isJobStatus({ status: 'running', id: 'x-1', step: 'nonsense', detail: 'x', progress: null, startedAt: 1 })).toBe(false);
    expect(isJobStatus({ status: 'running', id: 'x-1', step: 'search', detail: 'x', progress: { done: 'a', total: 4 }, startedAt: 1 })).toBe(false);
    expect(isJobStatus({ status: 'failed', id: 'x-1', step: 'export', error: 'boom', log: [] })).toBe(true);
    expect(isJobStatus({ status: 'failed', id: 'x-1', step: 'export', error: 'boom' })).toBe(false);
    expect(isJobStatus({ status: 'mystery', id: 'x-1' })).toBe(false);
    expect(isJobStatus({ status: 'none' })).toBe(false);
  });

  it('accepts a finished status only when its review is well formed', () => {
    const review = sampleReview();
    expect(isJobStatus({ status: 'done', id: review.id, review })).toBe(true);
    expect(isJobStatus({ status: 'done', id: review.id, review: { version: 1 } })).toBe(false);
    expect(isJobStatus({ status: 'done', id: review.id, review: { ...review, turns: [{ turn: 1 }] } })).toBe(false);
  });
});

/** A fetch that answers from a table of path to body and records what it was asked. */
function fakeFetch(answers: Record<string, unknown>, calls: { url: string; method?: string; body?: string }[] = []): FetchLike {
  return async (url, init) => {
    calls.push({ url, method: init?.method, body: init?.body });
    const path = url.replace('http://helper.test', '');
    if (!(path in answers)) return { ok: false, json: async () => ({}) };
    return { ok: true, json: async () => answers[path] };
  };
}

describe('the page-side helper client', () => {
  const info = { app: 'ps-review-helper', python: true, model: true, currentId: null };

  it('reads what the helper says about itself', async () => {
    const client = new HelperClient(fakeFetch({ '/info': info }), 'http://helper.test');
    expect(await client.info()).toEqual(info);
  });

  it('treats a helper that is not running as an ordinary answer, not an error', async () => {
    const down: FetchLike = async () => {
      throw new TypeError('Failed to fetch');
    };
    const client = new HelperClient(down, 'http://helper.test');
    expect(await client.info()).toBeNull();
    expect(await client.status('gen9randombattle-1')).toBeNull();
    expect(await client.start('gen9randombattle-1')).toBeNull();
    expect(await client.cancel()).toBe(false);
  });

  it('ignores an answer that is not what the helper would say', async () => {
    const client = new HelperClient(fakeFetch({ '/info': { app: 'other' }, '/reviews/gen9randombattle-1': { status: 'mystery', id: 'x' } }), 'http://helper.test');
    expect(await client.info()).toBeNull();
    expect(await client.status('gen9randombattle-1')).toBeNull();
  });

  it('asks about one replay by its encoded id', async () => {
    const calls: { url: string; method?: string; body?: string }[] = [];
    const client = new HelperClient(fakeFetch({ '/reviews/gen9randombattle-1-pw': { status: 'none', id: 'gen9randombattle-1-pw' } }, calls), 'http://helper.test');
    expect(await client.status('gen9randombattle-1-pw')).toEqual({ status: 'none', id: 'gen9randombattle-1-pw' });
    expect(calls[0]?.method).toBe('GET');
  });

  it('starts a review with the id and the force flag in a JSON body', async () => {
    const calls: { url: string; method?: string; body?: string }[] = [];
    const running = { status: 'running', id: 'gen9randombattle-1', step: 'queued', detail: 'Waiting to start', progress: null, startedAt: 1 };
    const client = new HelperClient(fakeFetch({ '/reviews': running }, calls), 'http://helper.test');
    expect(await client.start('gen9randombattle-1', true)).toEqual(running);
    expect(calls[0]?.method).toBe('POST');
    expect(JSON.parse(calls[0]?.body ?? '{}')).toEqual({ id: 'gen9randombattle-1', force: true });
  });

  it('cancels', async () => {
    const client = new HelperClient(fakeFetch({ '/cancel': { ok: true } }), 'http://helper.test');
    expect(await client.cancel()).toBe(true);
  });
});
