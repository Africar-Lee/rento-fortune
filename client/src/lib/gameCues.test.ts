import { describe, expect, it } from 'vitest';
import type { PublicRoomState } from '@rento/shared';
import { cuesFor, hopStepMs } from './gameCues';
import { coinCount } from './sound';

type P = { id: string; cash: number; inJail?: boolean; bankrupt?: boolean };
function room(over: Partial<Omit<PublicRoomState, 'players'>> & { players?: P[] } = {}): PublicRoomState {
  const players = (over.players ?? [
    { id: 'me', cash: 1500 },
    { id: 'bob', cash: 1500 },
  ]).map((p) => ({ inJail: false, bankrupt: false, ...p }));
  return {
    roomCode: 'ABCDE',
    phase: 'ROLL',
    currentPlayerIndex: 0,
    logs: [],
    properties: {},
    lastDice: null,
    lastMove: null,
    trade: null,
    winnerId: null,
    ...over,
    players,
  } as unknown as PublicRoomState;
}
const names = (cues: ReturnType<typeof cuesFor>) => cues.map((c) => c.cue);
const log = (id: string, type: string) => ({ id, type, message: '', timestamp: 0 });

describe('game sounds', () => {
  it('rolls, walks, lands and then pays rent, in board time', () => {
    const prev = room();
    const next = room({
      phase: 'ACTION_PENDING',
      logs: [log('l1', 'ROLL'), log('l2', 'RENT')] as PublicRoomState['logs'],
      lastDice: [2, 3],
      lastMove: { playerId: 'me', from: 0, to: 5, steps: [1, 2, 3, 4, 5], passedGo: false, seq: 1 },
      players: [
        { id: 'me', cash: 1450 },
        { id: 'bob', cash: 1550 },
      ],
    });
    const cues = cuesFor(prev, next, 'me');
    expect(names(cues)).toEqual(['dice', 'step', 'step', 'step', 'step', 'land', 'coinOut']);
    const land = (5 * hopStepMs(5)) / 1000;
    expect(cues.find((c) => c.cue === 'land')?.delay).toBeCloseTo(land);
    expect(cues.find((c) => c.cue === 'coinOut')?.delay).toBeGreaterThan(land);

    // Bob hears his rent come in, and my walk more quietly.
    const bobs = cuesFor(prev, next, 'bob');
    expect(bobs.find((c) => c.cue === 'coinIn')).toMatchObject({ amount: 50 });
    expect(bobs.find((c) => c.cue === 'dice')?.gain).toBeLessThan(1);
  });

  it('plays a purchase instead of money going out, and a gavel after an auction', () => {
    const bought = room({ properties: { 3: { ownerId: 'me', houses: 0, mortgaged: false } } as PublicRoomState['properties'], players: [{ id: 'me', cash: 1400 }, { id: 'bob', cash: 1500 }] });
    expect(names(cuesFor(room(), bought, 'me'))).toEqual(['buy']);
    expect(names(cuesFor(room({ phase: 'AUCTION' }), bought, 'me'))).toEqual(['gavel']);
  });

  it('marks passing start, doubles, jail, my turn and the end', () => {
    const passed = room({
      currentPlayerIndex: 0,
      lastMove: { playerId: 'me', from: 30, to: 2, steps: [31, 0, 1, 2], passedGo: true, seq: 4 },
      players: [{ id: 'me', cash: 1700 }, { id: 'bob', cash: 1500 }],
    });
    expect(names(cuesFor(room(), passed, 'me'))).toContain('passStart');

    const doubles = room({ logs: [log('r', 'ROLL')] as PublicRoomState['logs'], lastDice: [4, 4] });
    expect(names(cuesFor(room(), doubles, 'me'))).toEqual(['dice', 'doubles']);

    const jailed = room({ players: [{ id: 'me', cash: 1500 }, { id: 'bob', cash: 1500, inJail: true }] });
    expect(cuesFor(room(), jailed, 'me')).toEqual([{ cue: 'jail', delay: 0, gain: 0.55 }]);

    expect(names(cuesFor(room({ currentPlayerIndex: 1 }), room({ currentPlayerIndex: 0 }), 'me'))).toEqual(['turn']);
    expect(names(cuesFor(room({ phase: 'WAITING' }), room(), 'me'))).toEqual(['start', 'turn']);
    expect(names(cuesFor(room(), room({ phase: 'GAME_OVER', winnerId: 'me' }), 'me'))).toEqual(['win']);
    expect(names(cuesFor(room(), room({ phase: 'GAME_OVER', winnerId: 'bob' }), 'me'))).toEqual(['gameOver']);
  });

  it('stays quiet when catching up after a reconnect, apart from my turn', () => {
    const many = Array.from({ length: 20 }, (_, i) => log(`x${i}`, 'ROLL')) as PublicRoomState['logs'];
    const next = room({ logs: many, lastDice: [1, 1], players: [{ id: 'me', cash: 900 }, { id: 'bob', cash: 1500 }] });
    expect(cuesFor(room({ currentPlayerIndex: 1 }), next, 'me')).toEqual([{ cue: 'turn' }]);
  });

  it('gives more coins for more money', () => {
    expect(coinCount(10)).toBe(2);
    expect(coinCount(200)).toBeGreaterThan(coinCount(20));
    expect(coinCount(100000)).toBe(6);
  });
});
