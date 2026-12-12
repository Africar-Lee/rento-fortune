import { describe, expect, it } from 'vitest';
import { chooseAIIntent } from './ai.js';
import { applyIntent, createInitialRoomState, createPlayer, switchRoomMap } from './engine.js';
import { compileMap } from './map/compile.js';
import { DEFAULT_HOUSE_RULES, mergeHouseRules } from './map/economy.js';
import type { MapDef } from './map/types.js';
import { validateMap } from './map/validate.js';
import type { ClientIntent, EngineResult, Player, RoomSettingsPatch, RoomState } from './types.js';

/**
 * A 4x3 one-way ring, clockwise:
 *   start  a1   a2   st
 *   gtj               b1
 *   jail   b3   ch   b2
 */
function ringDef(houseRules?: MapDef['rules'] extends infer R ? (R extends { houseRules?: infer H } ? H : never) : never): MapDef {
  return {
    id: 'rules-ring',
    name: '村规环',
    rules: { startCash: 1500, passStartBonus: 200, ...(houseRules ? { houseRules } : {}) },
    districts: [
      { id: 'a', name: '甲区', color: '#FF0000', tier: 1 },
      { id: 'b', name: '乙区', color: '#00FF00', tier: 2 },
    ],
    tiles: [
      { id: 'start', type: 'start', at: [0, 0] },
      { id: 'a1', type: 'property', district: 'a', name: '甲一', at: [1, 0] },
      { id: 'a2', type: 'property', district: 'a', name: '甲二', at: [2, 0] },
      { id: 'st', type: 'transit', name: '车站', at: [3, 0] },
      { id: 'b1', type: 'property', district: 'b', name: '乙一', at: [3, 1] },
      { id: 'b2', type: 'property', district: 'b', name: '乙二', at: [3, 2] },
      { id: 'ch', type: 'chance', at: [2, 2] },
      { id: 'b3', type: 'property', district: 'b', name: '乙三', at: [1, 2] },
      { id: 'jail', type: 'jail', at: [0, 2] },
      { id: 'gtj', type: 'go_to_jail', at: [0, 1] },
    ],
    routes: [{ id: 'ring', loop: true, tiles: ['start', 'a1', 'a2', 'st', 'b1', 'b2', 'ch', 'b3', 'jail', 'gtj'] }],
    decks: { chance: [{ id: 'gift', title: '红包', text: '领 $10。', effect: { kind: 'gain', amount: 10 } }] },
  };
}

const MAP = compileMap(ringDef());
const idx = (id: string) => MAP.byId[id].index;
const seat = (id: string, isHost = false) => ({
  id,
  token: `t_${id}`,
  name: id,
  avatarColor: '#000000',
  avatarIcon: 'square',
  isAI: false,
  isHost,
  connected: true,
});

function ok(res: EngineResult): RoomState {
  if (!res.ok) throw new Error(res.error);
  return res.state;
}

function act(state: RoomState, actor: string, intent: ClientIntent, dice?: [number, number]) {
  return applyIntent(state, MAP, actor, intent, { now: () => 1, rollDice: dice ? () => dice : undefined, shuffle: (a) => [...a] });
}

function started(settings?: RoomSettingsPatch): RoomState {
  const state = createInitialRoomState('HR', seat('p1', true), MAP, settings, 0);
  state.players.push(createPlayer(MAP, seat('p2'), state.settings.startingCash));
  return ok(act(state, 'p1', { type: 'START_GAME' }));
}

const P = (state: RoomState, id: string): Player => state.players.find((p) => p.id === id)!;

/** Moves p1 from `from` (arrived from `cameFrom`) by `dice` and resolves the landing. */
function moveP1(state: RoomState, from: string, cameFrom: string, dice: [number, number]): RoomState {
  const p = P(state, 'p1');
  p.position = idx(from);
  p.trail = [idx(cameFrom)];
  let cur = ok(act(state, 'p1', { type: 'ROLL_DICE' }, dice));
  for (let g = 0; cur.phase === 'MOVING' && g < 4; g++) cur = ok(act(cur, 'p1', { type: 'FINISH_MOVING' }));
  return cur;
}

describe('house rules: revisit upgrades', () => {
  it('does nothing extra in the classic set mode', () => {
    const s = started();
    s.properties[idx('a2')] = { ownerId: 'p1', houses: 0, mortgaged: false };
    const after = moveP1(s, 'gtj', 'jail', [1, 2]);
    expect(after.phase).toBe('TURN_END');
  });

  it('offers one level on landing on your own lot, and charges the house cost', () => {
    const s = started({ houseRules: { buildMode: 'revisit' } });
    s.properties[idx('a2')] = { ownerId: 'p1', houses: 0, mortgaged: false };
    const offer = moveP1(s, 'gtj', 'jail', [1, 2]);
    expect(offer.phase).toBe('ACTION_PENDING');
    expect(offer.pendingAction).toBe('UPGRADE_OR_SKIP');
    expect(offer.pendingTileIndex).toBe(idx('a2'));
    const cash = P(offer, 'p1').cash;
    const done = ok(act(offer, 'p1', { type: 'UPGRADE_PROPERTY' }));
    expect(done.properties[idx('a2')].houses).toBe(1);
    expect(P(done, 'p1').cash).toBe(cash - MAP.tiles[idx('a2')].houseCost!);
    expect(done.phase).toBe('TURN_END');
    expect(done.pendingAction).toBeNull();
  });

  it('stops offering at revisitMaxLevel and never for mortgaged lots or stations', () => {
    const capped = started({ houseRules: { buildMode: 'both', revisitMaxLevel: 2 } });
    capped.properties[idx('a2')] = { ownerId: 'p1', houses: 2, mortgaged: false };
    expect(moveP1(capped, 'gtj', 'jail', [1, 2]).phase).toBe('TURN_END');

    const mortgaged = started({ houseRules: { buildMode: 'revisit' } });
    mortgaged.properties[idx('a2')] = { ownerId: 'p1', houses: 0, mortgaged: true };
    expect(moveP1(mortgaged, 'gtj', 'jail', [1, 2]).phase).toBe('TURN_END');

    const station = started({ houseRules: { buildMode: 'revisit' } });
    station.properties[idx('st')] = { ownerId: 'p1', houses: 0, mortgaged: false };
    expect(moveP1(station, 'gtj', 'jail', [2, 2]).phase).toBe('TURN_END');
  });

  it('still shows the offer without enough cash; upgrading fails, skipping moves on', () => {
    const s = started({ houseRules: { buildMode: 'revisit' } });
    s.properties[idx('a2')] = { ownerId: 'p1', houses: 0, mortgaged: false };
    P(s, 'p1').cash = 0;
    const offer = moveP1(s, 'gtj', 'jail', [1, 2]);
    P(offer, 'p1').cash = 10; // the start bonus was paid on the way; take it back
    expect(offer.pendingAction).toBe('UPGRADE_OR_SKIP');
    const res = act(offer, 'p1', { type: 'UPGRADE_PROPERTY' });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toContain('现金不足');
    const skipped = ok(act(offer, 'p1', { type: 'SKIP_UPGRADE' }));
    expect(skipped.phase).toBe('TURN_END');
    expect(skipped.properties[idx('a2')].houses).toBe(0);
  });

  it('disables set building in revisit mode and keeps it in both mode', () => {
    const own = (s: RoomState) => {
      s.properties[idx('a1')] = { ownerId: 'p1', houses: 0, mortgaged: false };
      s.properties[idx('a2')] = { ownerId: 'p1', houses: 0, mortgaged: false };
      return s;
    };
    const revisit = own(started({ houseRules: { buildMode: 'revisit' } }));
    const r = act(revisit, 'p1', { type: 'BUILD_HOUSE', tileIndex: idx('a1') });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain('村规');
    const both = own(started({ houseRules: { buildMode: 'both' } }));
    expect(act(both, 'p1', { type: 'BUILD_HOUSE', tileIndex: idx('a1') }).ok).toBe(true);
  });

  it('sells houses on a non-set lot one at a time without the even rule; other lots stay tradeable', () => {
    const s = started({ houseRules: { buildMode: 'revisit' } });
    s.properties[idx('b1')] = { ownerId: 'p1', houses: 2, mortgaged: false };
    s.properties[idx('b2')] = { ownerId: 'p1', houses: 0, mortgaged: false };
    s.properties[idx('b3')] = { ownerId: 'p2', houses: 3, mortgaged: false };
    expect(act(s, 'p1', { type: 'MORTGAGE_PROPERTY', tileIndex: idx('b1') }).ok).toBe(false);
    // b2 has no houses of its own; p2's houses on b3 do not block it.
    expect(act(s, 'p1', { type: 'MORTGAGE_PROPERTY', tileIndex: idx('b2') }).ok).toBe(true);
    let cur = ok(act(s, 'p1', { type: 'SELL_HOUSE', tileIndex: idx('b1') }));
    expect(cur.properties[idx('b1')].houses).toBe(1);
    expect(P(cur, 'p1').cash).toBe(P(s, 'p1').cash + Math.floor(MAP.tiles[idx('b1')].houseCost! / 2));
    cur = ok(act(cur, 'p1', { type: 'SELL_HOUSE', tileIndex: idx('b1') }));
    expect(cur.properties[idx('b1')].houses).toBe(0);
    expect(act(cur, 'p1', { type: 'MORTGAGE_PROPERTY', tileIndex: idx('b1') }).ok).toBe(true);
  });

  it('lets the AI upgrade with a cash reserve and skip without one', () => {
    const s = started({ houseRules: { buildMode: 'revisit' } });
    s.properties[idx('a2')] = { ownerId: 'p1', houses: 0, mortgaged: false };
    const offer = moveP1(s, 'gtj', 'jail', [1, 2]);
    expect(chooseAIIntent(offer, MAP, 'p1')).toEqual({ type: 'UPGRADE_PROPERTY' });
    P(offer, 'p1').cash = MAP.tiles[idx('a2')].houseCost!;
    expect(chooseAIIntent(offer, MAP, 'p1')).toEqual({ type: 'SKIP_UPGRADE' });
  });
});

describe('house rules: the other switches', () => {
  it('pays double the start bonus only when a move ends exactly on start', () => {
    const plain = started();
    const cash0 = P(plain, 'p1').cash;
    expect(P(moveP1(plain, 'b3', 'ch', [1, 2]), 'p1').cash).toBe(cash0 + 200);

    const double = started({ houseRules: { doubleStartOnLanding: true } });
    expect(P(moveP1(double, 'b3', 'ch', [1, 2]), 'p1').cash).toBe(cash0 + 400);
    // Passing start (not landing on it) pays the normal bonus.
    const passing = started({ houseRules: { doubleStartOnLanding: true } });
    const end = moveP1(passing, 'b3', 'ch', [2, 2]);
    expect(P(end, 'p1').cash).toBeLessThanOrEqual(cash0 + 200);
  });

  it('leaves a declined lot unowned when auctions are off', () => {
    const s = started({ houseRules: { auctionOnDecline: false } });
    const offer = moveP1(s, 'gtj', 'jail', [1, 2]);
    expect(offer.pendingAction).toBe('BUY_OR_AUCTION');
    const declined = ok(act(offer, 'p1', { type: 'DECLINE_PROPERTY' }));
    expect(declined.phase).toBe('TURN_END');
    expect(declined.auction).toBeNull();
    expect(declined.properties[idx('a2')]).toBeUndefined();

    const classic = moveP1(started(), 'gtj', 'jail', [1, 2]);
    expect(ok(act(classic, 'p1', { type: 'DECLINE_PROPERTY' })).phase).toBe('AUCTION');
  });

  it('merges lobby patches safely and resets on a map switch', () => {
    const merged = mergeHouseRules(DEFAULT_HOUSE_RULES, { buildMode: 'nope', revisitMaxLevel: 9, rentInJail: 'yes', auctionOnDecline: false });
    expect(merged).toEqual({ ...DEFAULT_HOUSE_RULES, revisitMaxLevel: 5, auctionOnDecline: false });

    const other = compileMap(ringDef({ buildMode: 'both', revisitMaxLevel: 4 }));
    expect(other.rules.houseRules).toEqual({ ...DEFAULT_HOUSE_RULES, buildMode: 'both', revisitMaxLevel: 4 });
    const s = createInitialRoomState('HR', seat('p1', true), MAP, { houseRules: { rentInJail: false } }, 0);
    expect(s.settings.houseRules.rentInJail).toBe(false);
    switchRoomMap(s, other, MAP);
    expect(s.settings.houseRules).toEqual(other.rules.houseRules);
  });

  it('validates houseRules in map files', () => {
    const bad = ringDef();
    (bad.rules as Record<string, unknown>).houseRules = { buildMode: 'often', revisitMaxLevel: 0, rentInJail: 'no', extra: 1 };
    const codes = validateMap(bad).issues.map((i) => i.code);
    expect(codes).toEqual(expect.arrayContaining(['UNKNOWN_BUILD_MODE', 'OUT_OF_RANGE', 'WRONG_TYPE', 'UNKNOWN_FIELD']));

    const unused = validateMap(ringDef({ buildMode: 'set', revisitMaxLevel: 2 }));
    expect(unused.ok).toBe(true);
    expect(unused.issues.map((i) => i.code)).toContain('UNUSED_HOUSE_RULE');
    expect(validateMap(ringDef({ buildMode: 'both', revisitMaxLevel: 3, doubleStartOnLanding: true })).issues.map((i) => i.code)).toEqual(['MAP_TOO_SMALL']);
  });
});
