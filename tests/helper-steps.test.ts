import { describe, expect, it } from 'vitest';
import { isBundled, stepArgs } from '../lib/helper/steps';

describe('isBundled', () => {
  it('is true for a packaged file and false for TypeScript source', () => {
    expect(isBundled('file:///C:/helper/app/helper.mjs')).toBe(true);
    expect(isBundled('file:///x/app/helper.js')).toBe(true);
    expect(isBundled('file:///C:/Projects/Showdown%20Extension/scripts/helper.ts')).toBe(false);
  });
});

describe('stepArgs', () => {
  it('runs a TypeScript step through tsx from the project', () => {
    expect(stepArgs('engine-export', false, '/ignored')).toEqual(['--import', 'tsx', 'scripts/engine-export.ts']);
  });
  it('runs a packaged step as a file in the app folder', () => {
    expect(stepArgs('setup-sim', true, '/pkg/app')).toEqual(['/pkg/app/setup-sim.mjs']);
  });
  it('does not double a trailing separator, on either kind', () => {
    expect(stepArgs('download-replays', true, 'C:\\pkg\\app\\')).toEqual(['C:\\pkg\\app/download-replays.mjs']);
    expect(stepArgs('download-replays', true, '/pkg/app/')).toEqual(['/pkg/app/download-replays.mjs']);
  });
});
