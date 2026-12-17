import { describe, expect, it } from 'vitest';
import { DEFAULT_SEARCH, describeSearch, parseSearchSettings, searchArguments } from '../lib/helper/settings';

describe('reading the search settings', () => {
  it('uses the tested defaults when nothing is given', () => {
    expect(parseSearchSettings({})).toEqual(DEFAULT_SEARCH);
    expect(DEFAULT_SEARCH).toEqual({ iterations: 40000, threads: 1, qIterations: 4000 });
  });

  it('reads each setting and leaves the others alone', () => {
    expect(parseSearchSettings({ threads: '4' })).toEqual({ ...DEFAULT_SEARCH, threads: 4 });
    expect(parseSearchSettings({ 'q-iterations': '2000' })).toEqual({ ...DEFAULT_SEARCH, qIterations: 2000 });
    expect(parseSearchSettings({ iterations: '20000', threads: '2', 'q-iterations': '1000' })).toEqual({ iterations: 20000, threads: 2, qIterations: 1000 });
  });

  it('accepts 0 to turn the equal-effort values off', () => {
    expect(parseSearchSettings({ 'q-iterations': '0' }).qIterations).toBe(0);
  });

  it('refuses a value that is not a whole number in range, naming the option', () => {
    const bad: [string, string][] = [['threads', '0'], ['threads', '65'], ['threads', '2.5'], ['threads', 'many'], ['threads', ''], ['iterations', '10'], ['iterations', '-5'], ['q-iterations', '-1'], ['q-iterations', 'x']];
    for (const [name, text] of bad) {
      expect(() => parseSearchSettings({ [name]: text })).toThrow();
    }
    let message = '';
    try {
      parseSearchSettings({ threads: 'many' });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain('--threads');
    expect(message).toContain('"many"');
  });
});

describe('using the settings', () => {
  it('gives search.py all three arguments, always', () => {
    expect(searchArguments(DEFAULT_SEARCH)).toEqual(['--iterations', '40000', '--threads', '1', '--q-iterations', '4000']);
    expect(searchArguments({ iterations: 20000, threads: 4, qIterations: 0 })).toEqual(['--iterations', '20000', '--threads', '4', '--q-iterations', '0']);
  });

  it('describes them, and says so when they differ from the tested ones', () => {
    expect(describeSearch(DEFAULT_SEARCH)).toBe('40000 iterations, 1 thread, 4000 for equal-effort values');
    expect(describeSearch({ ...DEFAULT_SEARCH, threads: 4 })).toContain('4 threads');
    expect(describeSearch({ ...DEFAULT_SEARCH, threads: 4 })).toContain('not the tested defaults');
    expect(describeSearch({ ...DEFAULT_SEARCH, qIterations: 0 })).toContain('OFF');
  });
});
