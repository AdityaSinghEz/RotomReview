import { describe, expect, it } from 'vitest';
import { BattleTracker } from '../lib/battle/state';
import { escapeText, formDots, healthChart, resultBar } from '../lib/ui/charts';
import { momentsOf, seriesOf, slotOf, statsOf } from '../lib/ui/summary';
import { ROOM, SAMPLE_BATTLE } from './fixtures';

function played() {
  const tracker = new BattleTracker();
  tracker.ingest(SAMPLE_BATTLE);
  const state = tracker.get(ROOM);
  if (!state) throw new Error('no state');
  return state;
}

describe('game summary', () => {
  it('finds which side the account played', () => {
    const state = played();
    expect(slotOf(state, 'alice')).toBe('p1');
    expect(slotOf(state, 'Bob')).toBe('p2');
    expect(slotOf(state, 'Carol')).toBeNull();
  });

  it('gives team health as a percentage after each turn', () => {
    const points = seriesOf(played(), 'p1');
    expect(points.length).toBeGreaterThan(0);
    for (const point of points) {
      for (const value of [point.you, point.them]) {
        if (value === null) continue;
        expect(value).toBeGreaterThanOrEqual(0);
        expect(value).toBeLessThanOrEqual(100);
      }
    }
  });

  it('finds the Tera, crit, miss and faint moments from the right side', () => {
    const moments = momentsOf(played(), 'p1');
    expect(moments.find((m) => m.kind === 'tera')?.side).toBe('them');
    expect(moments.find((m) => m.kind === 'crit')?.side).toBe('you');
    expect(moments.some((m) => m.kind === 'miss')).toBe(true);
    expect(moments.some((m) => m.kind === 'faint')).toBe(true);
  });

  it('counts crits and misses for and against the player', () => {
    const stats = statsOf(played(), 'p1');
    expect(stats.critsAgainst).toBe(1);
    expect(stats.critsFor).toBe(0);
    expect(stats.missesAgainst).toBe(1);
    expect(stats.themTera).toBe(2);
    expect(stats.youTera).toBeNull();
  });
});

describe('charts', () => {
  it('escapes text from a game', () => {
    expect(escapeText('<b>"x" & y</b>')).toBe('&lt;b&gt;&quot;x&quot; &amp; y&lt;/b&gt;');
  });

  it('draws both lines without invalid numbers', () => {
    const state = played();
    const svg = healthChart(seriesOf(state, 'p1'), momentsOf(state, 'p1'));
    expect(svg).toContain('class="line you"');
    expect(svg).toContain('class="line them"');
    expect(svg).not.toContain('NaN');
  });

  it('breaks the line at a turn with no value', () => {
    const svg = healthChart(
      [
        { turn: 1, you: 90, them: 90, youLeft: 6, themLeft: 6 },
        { turn: 2, you: null, them: 80, youLeft: null, themLeft: 6 },
        { turn: 3, you: 70, them: 70, youLeft: 6, themLeft: 6 },
      ],
      [],
    );
    const you = /class="line you" d="([^"]*)"/.exec(svg)?.[1] ?? '';
    expect(you.match(/M/g)).toHaveLength(2);
  });

  it('draws an empty chart for a game with no turns', () => {
    expect(healthChart([], [])).toContain('<svg');
  });

  it('sizes the result bar by count', () => {
    const svg = resultBar(['win', 'win', 'loss', 'unknown']);
    expect(svg).toContain('2 win');
    expect(svg).toContain('1 loss');
    expect(resultBar([])).toBe('');
  });

  it('draws one dot per game', () => {
    expect(formDots(['win', 'loss', 'tie']).match(/<circle/g)).toHaveLength(3);
  });
});
