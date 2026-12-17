import { describe, expect, it } from 'vitest';
import { isBundled, stepArgs, withPath } from '../lib/helper/steps';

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

describe('withPath', () => {
  it('puts the folders in front of the existing path', () => {
    expect(withPath({ PATH: '/usr/bin', HOME: '/h' }, ['/a', '/b'], ':')).toEqual({ PATH: '/a:/b:/usr/bin', HOME: '/h' });
  });
  it('reuses the Windows spelling instead of adding a second variable', () => {
    const result = withPath({ Path: 'C:\\Windows', SystemRoot: 'C:\\Windows' }, ['C:\\pkg\\node'], ';');
    expect(result).toEqual({ Path: 'C:\\pkg\\node;C:\\Windows', SystemRoot: 'C:\\Windows' });
    expect(Object.keys(result).filter((k) => k.toLowerCase() === 'path')).toHaveLength(1);
  });
  it('sets the path when there is none or it is empty, without a trailing separator', () => {
    expect(withPath({}, ['/a'], ':')).toEqual({ PATH: '/a' });
    expect(withPath({ PATH: '' }, ['/a'], ':')).toEqual({ PATH: '/a' });
  });
  it('returns an equal copy for no folders and never changes its input', () => {
    const env = { PATH: '/x' };
    const result = withPath(env, [], ':');
    expect(result).toEqual(env);
    expect(result).not.toBe(env);
    withPath(env, ['/a'], ':');
    expect(env).toEqual({ PATH: '/x' });
  });
});
