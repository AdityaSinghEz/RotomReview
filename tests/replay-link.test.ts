import { describe, expect, it } from 'vitest';
import { replayIdFromLink } from '../lib/replay/link';

describe('replayIdFromLink', () => {
  it('reads a public replay link and a bare id', () => {
    expect(replayIdFromLink('https://replay.pokemonshowdown.com/gen9randombattle-2701773375')).toBe('gen9randombattle-2701773375');
    expect(replayIdFromLink('gen9randombattle-2701773375')).toBe('gen9randombattle-2701773375');
  });

  it('keeps the secret part of a private replay', () => {
    expect(replayIdFromLink('https://replay.pokemonshowdown.com/gen9randombattle-2701773375-abc123def456pw')).toBe(
      'gen9randombattle-2701773375-abc123def456pw',
    );
  });

  it('ignores a query, a fragment, a trailing slash and a .json suffix', () => {
    expect(replayIdFromLink('https://replay.pokemonshowdown.com/gen9randombattle-5.json')).toBe('gen9randombattle-5');
    expect(replayIdFromLink('https://replay.pokemonshowdown.com/gen9randombattle-5/?x=1')).toBe('gen9randombattle-5');
    expect(replayIdFromLink('  gen9randombattle-5#turn=3  ')).toBe('gen9randombattle-5');
  });

  it('rejects text that is not a replay', () => {
    expect(replayIdFromLink('')).toBeNull();
    expect(replayIdFromLink('hello world')).toBeNull();
    expect(replayIdFromLink('https://example.com/page')).toBeNull();
  });
});
