import { describe, expect, it } from 'vitest';
import { onlyVersion, simFolderName, versionFromInputLog } from '../lib/replay/version';

const HASH = 'de1cf598c73dfedafff02be52375a62c94ed9ed0';

describe('versionFromInputLog', () => {
  it('reads the build from the first line', () => {
    expect(versionFromInputLog(`>version ${HASH}\n>start {}`)).toEqual({ full: HASH, short: 'de1cf598' });
  });

  it('returns null when the version line is missing or malformed', () => {
    expect(versionFromInputLog(undefined)).toBeNull();
    expect(versionFromInputLog('>start {}')).toBeNull();
    expect(versionFromInputLog('>version abcdef12')).toBeNull();
  });
});

describe('simFolderName', () => {
  it('names the folder after the short hash', () => {
    expect(simFolderName({ short: 'b8f23c99' })).toBe('ps-sim-b8f23c99');
  });
});

describe('onlyVersion', () => {
  const other = '2e0a9513aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const found = new Map([
    [HASH, { version: { full: HASH, short: 'de1cf598' }, games: 3 }],
    [other, { version: { full: other, short: '2e0a9513' }, games: 1 }],
  ]);

  it('keeps every build when no prefix is given', () => {
    expect(onlyVersion(found, undefined).size).toBe(2);
  });

  it('keeps only the build that starts with the prefix, in any case', () => {
    expect([...onlyVersion(found, 'DE1CF598').keys()]).toEqual([HASH]);
    expect([...onlyVersion(found, '2e0a').keys()]).toEqual([other]);
  });

  it('keeps nothing for an empty prefix or one that matches no build', () => {
    expect(onlyVersion(found, '').size).toBe(0);
    expect(onlyVersion(found, 'ffffffff').size).toBe(0);
  });
});
