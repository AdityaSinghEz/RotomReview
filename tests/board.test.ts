import { describe, expect, it } from 'vitest';
import { boardsFromLog, turnOf } from '../lib/battle/board';
import { boardHtml, boostChips, hpBand, percentOfHp, remainingOf, spriteId, spriteUrls } from '../lib/ui/board';
import { SAMPLE_BATTLE, message } from './fixtures';

const boards = boardsFromLog([SAMPLE_BATTLE]);
const turn = (n: number) => turnOf(boards, n) as NonNullable<ReturnType<typeof turnOf>>;
const active = (side: 'p1' | 'p2', board: 'start' | 'after', n: number) => turn(n)[board].sides[side].mons.find((m) => m.active);

describe('boardsFromLog', () => {
  it('has one entry per turn, starting with the leads', () => {
    expect(boards.map((b) => b.turn)).toEqual([0, 1, 2, 3, 4]);
  });

  it('shows the leads on the board once they are out', () => {
    expect(turn(0).start.sides.p1.mons.map((m) => m.species)).toEqual(['Zoroark']);
    expect(turn(0).lines.map((l) => l.text)).toEqual(['Sent out Zoroark.', 'Sent out Hydrapple.']);
  });

  it('keeps the board as it was when the turn began and as it was when it ended', () => {
    expect(active('p2', 'start', 1)?.hp).toBe(1);
    expect(active('p2', 'after', 1)?.hp).toBeCloseTo(0.65);
    expect(active('p1', 'start', 1)?.hp).toBe(1);
    expect(active('p1', 'after', 1)?.hp).toBeCloseTo(150 / 310);
    // The end of one turn is the start of the next.
    expect(turn(1).after).toEqual(turn(2).start);
  });

  it('does not let later turns change an earlier snapshot', () => {
    expect(active('p2', 'after', 1)?.species).toBe('Hydrapple');
    expect(turn(3).after.sides.p2.mons.find((m) => m.species === 'Hydrapple')?.fainted).toBe(true);
    expect(turn(1).after.sides.p2.mons.find((m) => m.species === 'Hydrapple')?.fainted).toBe(false);
  });

  it('describes a move with its result and what it cost', () => {
    expect(turn(1).lines.map((l) => l.text)).toEqual([
      'Zoroark used Dark Pulse. Hydrapple lost 35%.',
      'Hydrapple used Earth Power. It was super effective. A critical hit! Zoroark lost 52%.',
    ]);
    expect(turn(1).lines.map((l) => l.side)).toEqual(['p1', 'p2']);
  });

  it('records a switch, a Tera, a miss, a faint and a replacement', () => {
    expect(turn(2).lines.map((l) => l.text)).toEqual(['Sent out Gengar.', 'Hydrapple terastallized into Dragon.', 'Hydrapple used Draco Meteor. It missed.']);
    expect(active('p2', 'after', 2)?.tera).toBe('Dragon');
    expect(turn(3).lines.map((l) => l.text)).toContain('Hydrapple fainted.');
    expect(active('p2', 'after', 3)?.species).toBe('Kingambit');
    expect(turn(3).after.sides.p2.mons.map((m) => m.active)).toEqual([false, true]);
  });

  it('records a status that stops a move, and the winner', () => {
    expect(turn(4).lines[0]?.text).toBe('Kingambit is fully paralyzed.');
    expect(turn(4).lines.at(-1)).toEqual({ side: null, text: 'Alice won the battle.' });
  });

  it('knows the team size', () => {
    expect(turn(1).start.sides.p1.teamSize).toBe(6);
    expect(turn(1).start.sides.p1.player).toBe('Alice');
  });

  it('returns nothing for an empty or unrelated log', () => {
    expect(boardsFromLog([])).toEqual([]);
    expect(boardsFromLog(['|updateuser| Alice|1|1'])).toEqual([]);
  });

  it('starts over when the server sends the log again', () => {
    const again = boardsFromLog([SAMPLE_BATTLE, message('|init|battle'), SAMPLE_BATTLE]);
    expect(again.map((b) => b.turn)).toEqual([0, 1, 2, 3, 4]);
    expect(again[1]?.start.sides.p1.mons).toHaveLength(1);
  });
});

describe('what the board tracks', () => {
  const log = message(
    '|player|p1|Alice|1|1500',
    '|player|p2|Bob|2|1480',
    '|teamsize|p1|6',
    '|teamsize|p2|6',
    '|switch|p1a: Gyarados|Gyarados, L80, M|100/100',
    '|switch|p2a: Rotom|Rotom-Wash, L85|100/100',
    '|turn|1',
    '|-weather|RainDance|[from] ability: Drizzle|[of] p1a: Pelipper',
    '|-weather|RainDance|[upkeep]',
    '|-fieldstart|move: Electric Terrain',
    '|-sidestart|p2: Bob|move: Stealth Rock',
    '|-sidestart|p2: Bob|Spikes',
    '|-sidestart|p2: Bob|Spikes',
    '|move|p1a: Gyarados|Dragon Dance|p1a: Gyarados',
    '|-boost|p1a: Gyarados|atk|1',
    '|-boost|p1a: Gyarados|spe|1',
    '|-status|p2a: Rotom|brn',
    '|-damage|p2a: Rotom|88/100 brn|[from] brn',
    '|-start|p2a: Rotom|move: Substitute',
    '|turn|2',
    '|-unboost|p1a: Gyarados|atk|2',
    '|-damage|p1a: Gyarados|90/100|[from] item: Life Orb',
    '|switch|p2a: Heatran|Heatran, L82|100/100',
    '|-damage|p2a: Heatran|88/100|[from] Stealth Rock',
    '|turn|3',
    '|-clearallboost',
    '|-sideend|p2: Bob|move: Stealth Rock',
    '|-fieldend|move: Electric Terrain',
    '|-weather|none',
    '|turn|4',
  );
  const b = boardsFromLog([log]);
  const at = (n: number) => b.find((t) => t.turn === n) as NonNullable<(typeof b)[number]>;

  it('tracks weather and terrain, ignoring the upkeep reminders', () => {
    expect(at(1).after.weather).toBe('Rain');
    expect(at(1).after.field).toEqual(['Electric Terrain']);
    expect(at(1).lines.filter((l) => l.text.startsWith('Rain'))).toHaveLength(1);
    expect(at(3).after.weather).toBeNull();
    expect(at(3).after.field).toEqual([]);
  });

  it('tracks hazards with their layers, and removes them', () => {
    expect(at(1).after.sides.p2.conditions).toEqual({ 'Stealth Rock': 1, Spikes: 2 });
    expect(at(3).after.sides.p2.conditions).toEqual({ Spikes: 2 });
    expect(at(1).after.sides.p1.conditions).toEqual({});
  });

  it('tracks stat changes and clears them on a switch or a reset', () => {
    expect(at(1).after.sides.p1.boosts).toEqual({ atk: 1, spe: 1 });
    expect(at(2).after.sides.p1.boosts).toEqual({ atk: -1, spe: 1 });
    expect(at(3).after.sides.p1.boosts).toEqual({});
    expect(at(2).after.sides.p2.boosts).toEqual({});
  });

  it('tracks status and a substitute, and drops both when the Pokémon switches out', () => {
    expect(at(1).after.sides.p2.mons[0]?.status).toBe('brn');
    expect(at(1).after.sides.p2.volatiles).toEqual(['Substitute']);
    expect(at(2).after.sides.p2.volatiles).toEqual([]);
    // The burn stays on the Pokémon that is on the bench.
    expect(at(2).after.sides.p2.mons[0]?.status).toBe('brn');
    expect(at(2).after.sides.p2.mons[0]?.active).toBe(false);
  });

  it('describes damage from an effect on its own line', () => {
    expect(at(2).lines.map((l) => l.text)).toContain('Gyarados lost 10% of its HP (Life Orb).');
    expect(at(2).lines.map((l) => l.text)).toContain('Heatran lost 12% of its HP (Stealth Rock).');
  });

  it('uses the species from the details, not the nickname', () => {
    expect(at(1).after.sides.p2.mons[0]?.species).toBe('Rotom-Wash');
  });
});

describe('boardHtml', () => {
  it('shows the opponent above the player, with HP as a number as well as a bar', () => {
    const html = boardHtml(turn(1), 'p1', 'after');
    expect(html.indexOf('class="foe"')).toBeLessThan(html.indexOf('class="ally"'));
    expect(html).toContain('65%');
    expect(html).toContain('48%');
    expect(html).toContain('aria-label="Hydrapple: 65% HP"');
  });

  it('shows the start of the turn or the result, as asked', () => {
    expect(boardHtml(turn(1), 'p1', 'start')).toContain('100%');
    expect(boardHtml(turn(1), 'p1', 'start')).not.toContain('class="hp-text">65%');
    expect(boardHtml(turn(1), 'p1', 'start')).toContain('data-phase="start" aria-pressed="true"');
    expect(boardHtml(turn(1), 'p1', 'after')).toContain('data-phase="after" aria-pressed="true"');
  });

  it('has no switch for the leads', () => {
    const html = boardHtml(turn(0), 'p1', 'start');
    expect(html).not.toContain('data-phase');
    expect(html).toContain('The leads');
  });

  it('shows the opponent from the front and the player from behind, with a plainer picture to fall back on', () => {
    const html = boardHtml(turn(1), 'p1', 'start');
    expect(html).toContain('sprites/ani/hydrapple.gif');
    expect(html).toContain('data-fallback="https://play.pokemonshowdown.com/sprites/gen5/hydrapple.png"');
    expect(html).toContain('sprites/ani-back/zoroark.gif');
  });

  it('lists what happened, marking whose it is', () => {
    const html = boardHtml(turn(1), 'p1', 'start');
    expect(html).toContain('<li class="line you"><span class="line-who">You</span><span>Zoroark used Dark Pulse. Hydrapple lost 35%.</span></li>');
    expect(html).toContain('<li class="line them"><span class="line-who">Opponent</span>');
  });

  it('draws a dot for every Pokémon on a team, struck out when fainted and hollow when not seen', () => {
    const html = boardHtml(turn(3), 'p1', 'after');
    expect(html).toContain('5 left');
    expect(html).toContain('class="pip out"');
    expect((html.match(/class="pip unseen"/g) ?? []).length).toBe(8);
    expect(html).toContain('title="Hydrapple: fainted"');
    expect(html).toContain('4 not seen yet');
  });

  it('shows what each side played after the turn, and not before it', () => {
    const callouts = { p1: '<b>Shadowball</b>', p2: 'Irontail' };
    expect(boardHtml(turn(1), 'p1', 'after', callouts)).toContain('<div class="callout"><b>Shadowball</b></div>');
    expect(boardHtml(turn(1), 'p1', 'start', callouts)).not.toContain('callout');
  });

  it('marks Tera and status, with the word and not only a colour', () => {
    expect(boardHtml(turn(2), 'p1', 'after')).toContain('Tera Dragon');
    expect(boardHtml(turn(4), 'p1', 'start')).toContain('Kingambit');
  });

  it('escapes every name that came from the game', () => {
    const evil = message(
      '|player|p1|<img src=x onerror=alert(1)>|1|1500',
      '|player|p2|Bob|2|1480',
      '|switch|p1a: A|<b>Evil</b>, L80|100/100',
      '|switch|p2a: B|Bee, L80|100/100',
      '|switch|p1a: C|<i>Bench</i>, L80|100/100',
      '|turn|1',
      '|-sidestart|p1: x|move: <script>alert(1)</script>',
    );
    const html = boardHtml((boardsFromLog([evil]).find((t) => t.turn === 1)) as NonNullable<ReturnType<typeof turnOf>>, 'p1', 'after');
    expect(html).not.toMatch(/<(script|img[^>]*onerror|b|i)\b/);
    expect(html).toContain('&lt;i&gt;Bench&lt;/i&gt;');
    expect(html).toContain('&lt;b&gt;Evil&lt;/b&gt;');
    expect(html).toContain('&lt;script&gt;');
    // The picture's address is built from the name, so it must not be able to leave the attribute.
    expect(html).not.toMatch(/src="[^"]*[<>]/);
  });

  it('survives a board with no Pokémon in play', () => {
    const emptySide = { player: null, teamSize: null, mons: [], boosts: {}, volatiles: [], conditions: {} };
    const html = boardHtml({ turn: 5, start: boards[0]!.start, after: { sides: { p1: emptySide, p2: { ...emptySide } }, weather: null, field: [] }, lines: [] }, 'p1', 'after');
    expect(html).toContain('No Pokémon in play');
  });
});

describe('sprites', () => {
  it('builds the file name the way the Showdown site does', () => {
    expect(spriteId('Hydrapple')).toBe('hydrapple');
    expect(spriteId('Rotom-Wash')).toBe('rotom-wash');
    expect(spriteId('Urshifu-Rapid-Strike')).toBe('urshifu-rapidstrike');
    expect(spriteId('Mr. Mime-Galar')).toBe('mrmime-galar');
    expect(spriteId("Farfetch'd")).toBe('farfetchd');
    expect(spriteId('Ho-Oh')).toBe('hooh');
    expect(spriteId('Kommo-o')).toBe('kommoo');
    expect(spriteId('Tapu Koko')).toBe('tapukoko');
    expect(spriteId('')).toBe('');
  });
  it('points at the front and the back pictures', () => {
    expect(spriteUrls('Gengar', false).primary).toBe('https://play.pokemonshowdown.com/sprites/ani/gengar.gif');
    expect(spriteUrls('Gengar', true).primary).toBe('https://play.pokemonshowdown.com/sprites/ani-back/gengar.gif');
    expect(spriteUrls('Gengar', true).fallback).toBe('https://play.pokemonshowdown.com/sprites/gen5-back/gengar.png');
  });
  it('shows no picture for a name that has no usable letters', () => {
    const odd = { ...turn(1), after: { ...turn(1).after } };
    odd.after.sides = { ...odd.after.sides, p2: { ...odd.after.sides.p2, mons: [{ name: '!!', species: '!!', hp: 1, status: null, tera: null, fainted: false, active: true }] } };
    expect(boardHtml(odd, 'p1', 'after')).toContain('sprite-box empty');
  });
});

describe('small helpers', () => {
  it('turns HP into a percentage and a band', () => {
    expect(percentOfHp(0.654)).toBe(65);
    expect(percentOfHp(null)).toBeNull();
    expect(percentOfHp(Number.NaN)).toBeNull();
    expect(percentOfHp(1.7)).toBe(100);
    expect([hpBand(1), hpBand(0.5), hpBand(0.2), hpBand(0.19), hpBand(null)]).toEqual(['high', 'mid', 'mid', 'low', 'none']);
  });

  it('writes stat changes in the usual order with a real minus sign', () => {
    expect(boostChips({ spe: 1, atk: 2, evasion: -1 })).toEqual(['+2 Attack', '+1 Speed', '−1 Evasion']);
    expect(boostChips({ atk: 0 })).toEqual([]);
  });

  it('counts what a side has left', () => {
    expect(remainingOf({ player: null, teamSize: null, mons: [], boosts: {}, volatiles: [], conditions: {} })).toBeNull();
  });
});
