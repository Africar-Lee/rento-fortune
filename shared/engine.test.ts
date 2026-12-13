import { describe, expect, it } from 'vitest';
import {
  applyIntent,
  calculateRent,
  createInitialRoomState,
  createPlayer,
  exitsFrom,
  getPlayerNetWorth,
  hasDistrictMonopoly,
  listMoveOptions,
  listMoveOptionsFrom,
  sanitizeRoomState,
  switchRoomMap,
} from './engine.js';
import type { EngineResult } from './types.js';
import { compileMap } from './map/compile.js';
import type { MapDef } from './map/types.js';
import { validateMap } from './map/validate.js';
import type { Player, RoomSettingsPatch, RoomState } from './types.js';

/**
 * Test city: a 5×5 one-way ring (clockwise) with a two-way street across the middle row.
 *
 *   start  n1   n2   ch   st1
 *   gtj                   e1
 *   u1 ⇄  m1 ⇄ st2 ⇄ m2 ⇄ e2
 *   fate                  tax
 *   rest  s2  toll  s1   jail
 *
 * u1 and e2 are junctions (ring or cross street).
 */
function testMapDef(): MapDef {
  return {
    id: 'test-city',
    name: '测试城',
    rules: { startCash: 1500, passStartBonus: 200, jailBail: 50, maxJailTurns: 3 },
    districts: [
      { id: 'north', name: '北区', color: '#FF0000', tier: 1 },
      { id: 'east', name: '东区', color: '#00FF00', tier: 2 },
      { id: 'south', name: '南区', color: '#0000FF', tier: 3 },
      { id: 'mid', name: '中区', color: '#FFFF00', tier: 4 },
    ],
    tiles: [
      { id: 'start', type: 'start', at: [0, 0] },
      { id: 'n1', type: 'property', district: 'north', name: '北一', at: [1, 0] },
      { id: 'n2', type: 'property', district: 'north', name: '北二', at: [2, 0] },
      { id: 'ch', type: 'chance', at: [3, 0] },
      { id: 'st1', type: 'transit', name: '一号站', at: [4, 0] },
      { id: 'e1', type: 'property', district: 'east', name: '东一', at: [4, 1] },
      { id: 'e2', type: 'property', district: 'east', name: '东二', at: [4, 2] },
      { id: 'tax', type: 'tax', at: [4, 3] },
      { id: 'jail', type: 'jail', at: [4, 4] },
      { id: 's1', type: 'property', district: 'south', name: '南一', at: [3, 4] },
      { id: 'toll', type: 'toll', name: '南桥', at: [2, 4], fee: 30 },
      { id: 's2', type: 'property', district: 'south', name: '南二', at: [1, 4] },
      { id: 'rest', type: 'rest', at: [0, 4] },
      { id: 'fate', type: 'fate', at: [0, 3] },
      { id: 'u1', type: 'utility', name: '水厂', at: [0, 2] },
      { id: 'gtj', type: 'go_to_jail', at: [0, 1] },
      { id: 'm1', type: 'property', district: 'mid', name: '中一', at: [1, 2] },
      { id: 'st2', type: 'transit', name: '二号站', at: [2, 2] },
      { id: 'm2', type: 'property', district: 'mid', name: '中二', at: [3, 2] },
    ],
    routes: [
      {
        id: 'ring',
        loop: true,
        tiles: ['start', 'n1', 'n2', 'ch', 'st1', 'e1', 'e2', 'tax', 'jail', 's1', 'toll', 's2', 'rest', 'fate', 'u1', 'gtj'],
      },
      { id: 'cross', twoWay: true, tiles: ['u1', 'm1', 'st2', 'm2', 'e2'] },
    ],
    decks: {
      chance: [
        { id: 'back3', title: '倒车', text: '后退 3 格。', effect: { kind: 'move_steps', steps: -3 } },
        {
          id: 'to-station',
          title: '赶车',
          text: '前往最近的车站，有主则付双倍租金。',
          effect: { kind: 'move_nearest', tileType: 'transit', rentMultiplier: 2 },
        },
        { id: 'bonus', title: '奖金', text: '领 $50。', effect: { kind: 'gain', amount: 50 } },
      ],
      fate: [
        { id: 'gift', title: '红包', text: '领 $100。', effect: { kind: 'gain', amount: 100 } },
        { id: 'fate-station', title: '换乘', text: '前往最近的车站。', effect: { kind: 'move_nearest', tileType: 'transit' } },
        { id: 'jail-free', title: '保释卡', text: '免费出狱一次。', effect: { kind: 'jail_free' } },
      ],
    },
  };
}

const MAP = compileMap(testMapDef());
const idx = (id: string) => MAP.byId[id].index;

function base(id: string, name: string, isHost = false) {
  return {
    id,
    token: `tok_${id}`,
    name,
    avatarColor: '#EF4444',
    avatarIcon: 'square',
    isAI: false,
    isHost,
    connected: true,
  };
}

function ok(res: EngineResult): RoomState {
  if (!res.ok) throw new Error(res.error);
  return res.state;
}

function act(state: RoomState, actorId: string, intent: Parameters<typeof applyIntent>[3], dice?: [number, number]) {
  return applyIntent(state, MAP, actorId, intent, { now: () => 3000, rollDice: dice ? () => dice : undefined });
}

function setupStartedGame(playerCount = 3, settings?: RoomSettingsPatch): RoomState {
  const state = createInitialRoomState('ABCD', base('p1', 'Alice', true), MAP, settings, 1000);
  for (let i = 2; i <= playerCount; i++) {
    state.players.push(createPlayer(MAP, base(`p${i}`, `Player${i}`), state.settings.startingCash));
  }
  return ok(applyIntent(state, MAP, 'p1', { type: 'START_GAME' }, { now: () => 2000, shuffle: (arr) => [...arr] }));
}

function player(state: RoomState, id: string): Player {
  return state.players.find((p) => p.id === id)!;
}

/** Puts a player on a tile, as if they had just arrived from `cameFrom`. */
function place(state: RoomState, id: string, tileId: string, cameFrom?: string): void {
  const p = player(state, id);
  p.position = idx(tileId);
  p.trail = cameFrom ? [idx(cameFrom)] : [];
}

/** Rolls, optionally picks a destination, then resolves every move until the turn settles. */
function roll(state: RoomState, id: string, dice: [number, number], choose?: number): RoomState {
  let cur = ok(act(state, id, { type: 'ROLL_DICE' }, dice));
  if (cur.phase === 'CHOOSING_PATH') {
    if (choose === undefined) throw new Error('unexpected CHOOSING_PATH');
    cur = ok(act(cur, id, { type: 'CHOOSE_PATH', optionIndex: choose }));
  }
  for (let guard = 0; cur.phase === 'MOVING' && guard < 5; guard++) {
    cur = ok(act(cur, id, { type: 'FINISH_MOVING' }));
  }
  return cur;
}

/** Ends the current player's turn without moving (for players a test does not care about). */
function skipTurn(state: RoomState, id: string): RoomState {
  expect(state.players[state.currentPlayerIndex].id).toBe(id);
  state.phase = 'TURN_END';
  return ok(act(state, id, { type: 'END_TURN' }));
}

describe('test map', () => {
  it('is a valid map with junctions at both ends of the cross street', () => {
    const r = validateMap(testMapDef());
    expect(r.issues.filter((i) => i.severity === 'error')).toEqual([]);
    expect(MAP.byId.u1.isJunction).toBe(true);
    expect(MAP.byId.e2.isJunction).toBe(true);
  });
});

describe('room setup', () => {
  it('takes starting cash and map id from the map', () => {
    const rich = compileMap({ ...testMapDef(), rules: { startCash: 2000 } });
    const state = createInitialRoomState('ROOM', base('p1', 'Alice', true), rich);
    expect(state.settings.startingCash).toBe(2000);
    expect(state.settings.mapId).toBe('test-city');
    expect(state.settings.turnLimit).toBeGreaterThan(0);
    expect(state.players[0].cash).toBe(2000);
    expect(state.players[0].position).toBe(idx('start'));
    expect(state.decks.chance).toEqual(['back3', 'to-station', 'bonus']);
    expect(state.round).toBe(1);
  });
});

describe('movement', () => {
  it('pays the start bonus when passing start', () => {
    let state = setupStartedGame(2);
    place(state, 'p1', 'gtj', 'u1');
    state = roll(state, 'p1', [1, 2]);
    expect(player(state, 'p1').position).toBe(idx('n2'));
    expect(player(state, 'p1').cash).toBe(1700);
    expect(state.lastMove?.steps).toEqual([idx('start'), idx('n1'), idx('n2')]);
    expect(state.lastMove?.passedGo).toBe(true);
    expect(player(state, 'p1').trail).toEqual([idx('u1'), idx('gtj'), idx('start'), idx('n1')]);
  });

  it('pays the start bonus when landing on start, and caps the trail', () => {
    let state = setupStartedGame(2);
    place(state, 'p1', 'fate', 'rest');
    player(state, 'p1').trail = [...Array.from({ length: 63 }, () => idx('s2')), idx('rest')];
    state = roll(state, 'p1', [1, 2], 0);
    expect(player(state, 'p1').position).toBe(idx('start'));
    expect(player(state, 'p1').cash).toBe(1700);
    expect(player(state, 'p1').trail).toHaveLength(64);
    expect(player(state, 'p1').trail.at(-1)).toBe(idx('gtj'));
  });

  it('never U-turns on a two-way street', () => {
    const state = setupStartedGame(2);
    place(state, 'p1', 'st2', 'm1');
    expect(listMoveOptions(state, MAP, 'p1', 2)).toEqual([
      { to: idx('e2'), path: [idx('m2'), idx('e2')], passesStart: false, tollTotal: 0 },
    ]);
    // Without a trail both directions are open.
    player(state, 'p1').trail = [];
    expect(listMoveOptions(state, MAP, 'p1', 2).map((o) => o.to)).toEqual([idx('e2'), idx('u1')]);

    const moved = roll((place(state, 'p1', 'st2', 'm1'), state), 'p1', [1, 1]);
    expect(player(moved, 'p1').position).toBe(idx('e2'));
  });

  it('allows a U-turn only when it is the only exit', () => {
    const def = testMapDef();
    def.tiles.push({ id: 'stub', type: 'rest', at: [1, 1] });
    def.routes.push({ id: 'spur', twoWay: true, tiles: ['m1', 'stub'] });
    const map = compileMap(def);
    const stub = map.byId.stub.index;
    const m1 = map.byId.m1.index;
    expect(exitsFrom(map, stub, m1)).toEqual([m1]);
    expect(exitsFrom(map, m1, stub)).toEqual([map.byId.st2.index, map.byId.u1.index]);
  });

  it('asks for a destination when a roll can end on more than one tile', () => {
    let state = setupStartedGame(2);
    place(state, 'p1', 'fate', 'rest');
    state = ok(act(state, 'p1', { type: 'ROLL_DICE' }, [1, 3]));
    expect(state.phase).toBe('CHOOSING_PATH');
    expect(state.pendingMove?.steps).toBe(4);
    expect(state.pendingMove?.options.map((o) => o.to)).toEqual([idx('n1'), idx('m2')]);
    expect(state.pendingMove?.options[0]).toMatchObject({ passesStart: true, tollTotal: 0 });

    expect(act(state, 'p1', { type: 'FINISH_MOVING' }).ok).toBe(false);
    expect(act(state, 'p1', { type: 'ROLL_DICE' }).ok).toBe(false);
    expect(act(state, 'p2', { type: 'CHOOSE_PATH', optionIndex: 1 }).ok).toBe(false);
    expect(act(state, 'p1', { type: 'CHOOSE_PATH', optionIndex: 5 }).ok).toBe(false);

    state = ok(act(state, 'p1', { type: 'CHOOSE_PATH', optionIndex: 1 }));
    expect(state.phase).toBe('MOVING');
    expect(state.pendingMove).toBeNull();
    expect(state.lastMove?.steps).toEqual([idx('u1'), idx('m1'), idx('st2'), idx('m2')]);
    state = ok(act(state, 'p1', { type: 'FINISH_MOVING' }));
    expect(state.pendingAction).toBe('BUY_OR_AUCTION');
    expect(state.pendingTileIndex).toBe(idx('m2'));
    expect(player(state, 'p1').cash).toBe(1500);
    expect(player(state, 'p1').trail).toEqual([idx('rest'), idx('fate'), idx('u1'), idx('m1'), idx('st2')]);
  });

  describe('path preference for one destination', () => {
    /**
     * Two five-step branches from s to m (top through a0..a3, bottom through b0..b3), and a way
     * back m → r2 → r1 → s.
     */
    function diamond(opts: { start: string; tolls: string[] }) {
      const ids = [
        ['a0', 0, 0], ['a1', 1, 0], ['a2', 2, 0], ['a3', 3, 0],
        ['s', 0, 1], ['r1', 1, 1], ['r2', 2, 1], ['m', 3, 1],
        ['b0', 0, 2], ['b1', 1, 2], ['b2', 2, 2], ['b3', 3, 2],
      ] as const;
      const def: MapDef = {
        id: 'diamond',
        name: '菱形',
        districts: [],
        tiles: ids.map(([id, x, y]) => ({
          id,
          type: id === opts.start ? 'start' : opts.tolls.includes(id) ? 'toll' : 'rest',
          at: [x, y] as [number, number],
          ...(opts.tolls.includes(id) ? { name: '收费站', fee: 40 } : {}),
        })),
        routes: [
          { id: 'top', tiles: ['s', 'a0', 'a1', 'a2', 'a3', 'm'] },
          { id: 'bottom', tiles: ['s', 'b0', 'b1', 'b2', 'b3', 'm'] },
          { id: 'back', tiles: ['m', 'r2', 'r1', 's'] },
        ],
      };
      return compileMap(def);
    }

    it('keeps the toll-free path', () => {
      const map = diamond({ start: 'r1', tolls: ['a2'] });
      const options = listMoveOptionsFrom(map, map.byId.s.index, undefined, 5);
      expect(options).toHaveLength(1);
      expect(options[0].tollTotal).toBe(0);
      expect(options[0].path.map((i) => map.tiles[i].id)).toEqual(['b0', 'b1', 'b2', 'b3', 'm']);
    });

    it('prefers passing start over a lower toll', () => {
      const map = diamond({ start: 'b1', tolls: ['b2'] });
      const [option] = listMoveOptionsFrom(map, map.byId.s.index, undefined, 5);
      expect(option).toMatchObject({ passesStart: true, tollTotal: 40 });
      expect(map.tiles[option.path[0]].id).toBe('b0');
    });

    it('falls back to the default order on a tie', () => {
      const map = diamond({ start: 'r1', tolls: [] });
      const [option] = listMoveOptionsFrom(map, map.byId.s.index, undefined, 5);
      expect(map.tiles[option.path[0]].id).toBe('a0');
    });
  });
});

describe('chokepoint pass tolls', () => {
  // The test city with tolls for passing 北二 (25) and 东一 (25).
  const TOLL_MAP = compileMap({
    ...testMapDef(),
    tiles: testMapDef().tiles.map((t) => (t.id === 'n2' || t.id === 'e1' ? { ...t, passToll: 25 } : t)),
  });
  const at = (id: string) => TOLL_MAP.byId[id].index;
  /** Applies the intent and, like the server after the animation, finishes the move. */
  const go = (state: RoomState, who: string, intent: Parameters<typeof applyIntent>[3], dice?: [number, number]) => {
    const deps = { now: () => 3000, rollDice: dice ? () => dice : undefined };
    let cur = ok(applyIntent(state, TOLL_MAP, who, intent, deps));
    for (let guard = 0; cur.phase === 'MOVING' && guard < 5; guard++) cur = ok(applyIntent(cur, TOLL_MAP, who, { type: 'FINISH_MOVING' }, deps));
    return cur;
  };
  const started = (players = 2) => {
    const state = createInitialRoomState('ABCD', base('p1', '甲', true), TOLL_MAP, undefined, 1000);
    for (let i = 2; i <= players; i++) state.players.push(createPlayer(TOLL_MAP, base(`p${i}`, `玩家${i}`), state.settings.startingCash));
    return ok(applyIntent(state, TOLL_MAP, 'p1', { type: 'START_GAME' }, { now: () => 2000, shuffle: (arr) => [...arr] }));
  };
  const own = (state: RoomState, tileId: string, ownerId: string, extra: { mortgaged?: boolean } = {}) => {
    state.properties[at(tileId)] = { ownerId, houses: 0, mortgaged: extra.mortgaged ?? false };
  };
  const put = (state: RoomState, id: string, tileId: string, cameFrom: string) => {
    const p = player(state, id);
    p.position = at(tileId);
    p.trail = [at(cameFrom)];
  };

  it('compiles and validates the passToll field', () => {
    expect(TOLL_MAP.byId.e1.passToll).toBe(25);
    expect(TOLL_MAP.byId.e2.passToll).toBeNull();
    const r = validateMap({ ...testMapDef(), tiles: testMapDef().tiles.map((t) => (t.id === 'tax' ? { ...t, passToll: 9 } : t)) });
    expect(r.issues.some((i) => i.code === 'OVERRIDE_IGNORED' && i.path.endsWith('passToll'))).toBe(true);
  });

  it('charges the owner when a player passes, and only rent when a player stops there', () => {
    let state = started();
    own(state, 'e1', 'p2');
    put(state, 'p1', 'ch', 'n2');
    state = go(state, 'p1', { type: 'ROLL_DICE' }, [1, 2]); // ch → st1 → e1 → e2
    expect(player(state, 'p1').position).toBe(at('e2'));
    expect(player(state, 'p1').cash).toBe(1500 - 25);
    expect(player(state, 'p2').cash).toBe(1500 + 25);
    expect(state.logs.some((l) => l.message.includes('过路费：东一'))).toBe(true);

    let other = started();
    own(other, 'e1', 'p2');
    put(other, 'p1', 'ch', 'n2');
    other = go(other, 'p1', { type: 'ROLL_DICE' }, [1, 1]); // ch → st1 → e1: stops on it
    const rent = calculateRent(other, TOLL_MAP, at('e1'), 2).amount;
    expect(player(other, 'p1').cash).toBe(1500 - rent);
    expect(other.logs.some((l) => l.message.includes('过路费'))).toBe(false);
  });

  it('doubles for the whole district and skips mortgaged lots and jailed owners', () => {
    let state = started();
    own(state, 'e1', 'p2');
    own(state, 'e2', 'p2');
    put(state, 'p1', 'ch', 'n2');
    state = go(state, 'p1', { type: 'ROLL_DICE' }, [1, 2]);
    const rentE2 = calculateRent(state, TOLL_MAP, at('e2'), 3).amount;
    expect(player(state, 'p1').cash).toBe(1500 - 50 - rentE2);

    let mortgaged = started();
    own(mortgaged, 'e1', 'p2', { mortgaged: true });
    put(mortgaged, 'p1', 'ch', 'n2');
    mortgaged = go(mortgaged, 'p1', { type: 'ROLL_DICE' }, [1, 2]);
    expect(player(mortgaged, 'p1').cash).toBe(1500);

    let jailed = started();
    jailed.settings.houseRules = { ...jailed.settings.houseRules!, rentInJail: false };
    own(jailed, 'e1', 'p2');
    player(jailed, 'p2').inJail = true;
    put(jailed, 'p1', 'ch', 'n2');
    jailed = go(jailed, 'p1', { type: 'ROLL_DICE' }, [1, 2]);
    expect(player(jailed, 'p1').cash).toBe(1500);
  });

  it('shows the toll on the route choice', () => {
    const state = started();
    own(state, 'e1', 'p2');
    put(state, 'p1', 'ch', 'n2');
    const [option] = listMoveOptions(state, TOLL_MAP, 'p1', 3);
    expect(option.tollTotal).toBe(25);
    expect(listMoveOptions(state, TOLL_MAP, 'p2', 3)[0]?.tollTotal ?? 0).toBe(0);
  });

  it('turns the first unpaid toll into a debt and waives the rest of that walk', () => {
    let state = started(3);
    own(state, 'n2', 'p2');
    own(state, 'e1', 'p3');
    player(state, 'p1').cash = 10;
    put(state, 'p1', 'start', 'gtj');
    state = go(state, 'p1', { type: 'ROLL_DICE' }, [2, 4]); // start → … → e1 → e2
    expect(player(state, 'p1').position).toBe(at('e2'));
    expect(state.debt).toMatchObject({ creditorId: 'p2', amount: 25, postDebtTransition: 'RESOLVE_LANDING' });
    expect(player(state, 'p3').cash).toBe(1500);
    expect(state.logs.some((l) => l.message.includes('免付给 玩家3 的过路费'))).toBe(true);
  });
});

describe('tolls', () => {
  it('charges a toll passed on the way', () => {
    let state = setupStartedGame(2);
    place(state, 'p1', 's1', 'jail');
    state = roll(state, 'p1', [1, 2]);
    expect(player(state, 'p1').position).toBe(idx('rest'));
    expect(player(state, 'p1').cash).toBe(1470);
    expect(state.phase).toBe('TURN_END');
  });

  it('charges a toll landed on, into the pot when the jackpot rule is on', () => {
    let state = setupStartedGame(2, { freeParkingJackpot: true });
    place(state, 'p1', 'jail', 'tax');
    state = roll(state, 'p1', [1, 1]);
    expect(player(state, 'p1').position).toBe(idx('toll'));
    expect(player(state, 'p1').cash).toBe(1470);
    expect(state.freeParkingPot).toBe(30);
  });

  it('turns an unpaid toll into a debt, then resolves the landing', () => {
    let state = setupStartedGame(2);
    const mortgage = Math.floor(MAP.byId.n1.price! / 2);
    state.properties[idx('n1')] = { ownerId: 'p1', houses: 0, mortgaged: false };
    player(state, 'p1').cash = 10;
    place(state, 'p1', 's1', 'jail');

    state = ok(act(state, 'p1', { type: 'ROLL_DICE' }, [1, 3]));
    expect(player(state, 'p1').position).toBe(idx('fate'));
    expect(state.phase).toBe('ACTION_PENDING');
    expect(state.pendingAction).toBe('DEBT_SETTLEMENT');
    expect(state.debt).toMatchObject({ creditorId: 'BANK', amount: 30, postDebtTransition: 'RESOLVE_LANDING' });
    expect(act(state, 'p1', { type: 'SETTLE_DEBT' }).ok).toBe(false);

    state = ok(act(state, 'p1', { type: 'MORTGAGE_PROPERTY', tileIndex: idx('n1') }));
    state = ok(act(state, 'p1', { type: 'SETTLE_DEBT' }));
    expect(state.lastCard?.id).toBe('gift');
    expect(player(state, 'p1').cash).toBe(10 + mortgage - 30 + 100);
    expect(state.phase).toBe('TURN_END');
  });
});

describe('cards', () => {
  it('walks back along the trail for a negative move_steps', () => {
    let state = setupStartedGame(2);
    place(state, 'p1', 'start', 'gtj');
    state = ok(act(state, 'p1', { type: 'ROLL_DICE' }, [1, 2]));
    state = ok(act(state, 'p1', { type: 'FINISH_MOVING' }));
    expect(state.lastCard?.id).toBe('back3');
    expect(state.phase).toBe('MOVING');
    expect(state.lastMove?.steps).toEqual([idx('n2'), idx('n1'), idx('start')]);
    expect(state.lastMove?.passedGo).toBe(false);
    expect(player(state, 'p1').position).toBe(idx('start'));
    expect(player(state, 'p1').trail).toEqual([idx('gtj')]);

    state = ok(act(state, 'p1', { type: 'FINISH_MOVING' }));
    expect(state.phase).toBe('TURN_END');
    expect(player(state, 'p1').cash).toBe(1500);
  });

  it('move_nearest takes the shortest way through junctions', () => {
    let state = setupStartedGame(2);
    state.decks.fate = ['fate-station', 'gift', 'jail-free'];
    place(state, 'p1', 'toll', 's1');
    state = roll(state, 'p1', [1, 2]);
    expect(state.lastCard?.id).toBe('fate-station');
    expect(state.lastMove?.steps).toEqual([idx('u1'), idx('m1'), idx('st2')]);
    expect(state.pendingAction).toBe('BUY_OR_AUCTION');
    expect(state.pendingTileIndex).toBe(idx('st2'));
  });

  it('move_nearest applies its rent multiplier on an owned tile', () => {
    let state = setupStartedGame(2);
    state.decks.chance = ['to-station', 'back3', 'bonus'];
    state.properties[idx('st1')] = { ownerId: 'p2', houses: 0, mortgaged: false };
    place(state, 'p1', 'start', 'gtj');
    state = roll(state, 'p1', [1, 2]);
    const rent = MAP.byId.st1.rent![0] * 2;
    expect(player(state, 'p1').position).toBe(idx('st1'));
    expect(player(state, 'p1').cash).toBe(1500 - rent);
    expect(player(state, 'p2').cash).toBe(1500 + rent);
  });
});

describe('dice and jail', () => {
  it('grants a bonus roll on doubles and jails on the third double', () => {
    let state = setupStartedGame(2);
    state = roll(state, 'p1', [2, 2]);
    expect(player(state, 'p1').position).toBe(idx('st1'));
    state = ok(act(state, 'p1', { type: 'BUY_PROPERTY' }));
    state = ok(act(state, 'p1', { type: 'END_TURN' }));
    expect(state.phase).toBe('ROLLING');
    expect(state.currentPlayerIndex).toBe(0);
    expect(player(state, 'p1').doublesCount).toBe(1);

    state = roll(state, 'p1', [1, 1]);
    expect(player(state, 'p1').position).toBe(idx('e2'));
    state = ok(act(state, 'p1', { type: 'BUY_PROPERTY' }));
    state = ok(act(state, 'p1', { type: 'END_TURN' }));
    expect(player(state, 'p1').doublesCount).toBe(2);

    state = ok(act(state, 'p1', { type: 'ROLL_DICE' }, [4, 4]));
    expect(player(state, 'p1').inJail).toBe(true);
    expect(player(state, 'p1').position).toBe(idx('jail'));
    expect(player(state, 'p1').trail).toEqual([]);
    expect(player(state, 'p1').doublesCount).toBe(0);
    expect(state.phase).toBe('TURN_END');
  });

  it('allows rolling directly from TURN_END after doubles and avoids fake ROLL logs on END_TURN', () => {
    let state = setupStartedGame(2);
    state = roll(state, 'p1', [2, 2]);
    expect(player(state, 'p1').position).toBe(idx('st1'));
    state = ok(act(state, 'p1', { type: 'BUY_PROPERTY' }));
    expect(state.phase).toBe('TURN_END');
    expect(player(state, 'p1').rolledDoublesThisTurn).toBe(true);

    // Direct ROLL_DICE from TURN_END actually rolls new dice and moves.
    const seqBefore = state.moveSeq;
    state = roll(state, 'p1', [1, 2], 0);
    expect(state.lastDice).toEqual([1, 2]);
    expect(state.moveSeq).toBe(seqBefore + 1);
    expect(player(state, 'p1').position).not.toBe(idx('st1'));
    expect(player(state, 'p1').rolledDoublesThisTurn).toBe(false);
    expect(player(state, 'p1').doublesCount).toBe(0);

    // END_TURN bonus-roll path (used by AI) must not emit a fake type:'ROLL' log.
    if (state.pendingAction === 'BUY_OR_AUCTION') {
      state = ok(act(state, 'p1', { type: 'BUY_PROPERTY' }));
    }
    state = ok(act(state, 'p1', { type: 'END_TURN' }));
    state = roll(state, 'p2', [1, 1]);
    if (state.pendingAction === 'BUY_OR_AUCTION') {
      state = ok(act(state, 'p2', { type: 'BUY_PROPERTY' }));
    }
    const rollLogsBefore = state.logs.filter((l) => l.type === 'ROLL').length;
    state = ok(act(state, 'p2', { type: 'END_TURN' }));
    expect(state.phase).toBe('ROLLING');
    expect(state.logs.filter((l) => l.type === 'ROLL').length).toBe(rollLogsBefore);
  });

  it('pays bail or uses a jail card', () => {
    let state = setupStartedGame(2);
    const p1 = player(state, 'p1');
    p1.inJail = true;
    p1.position = idx('jail');
    state = ok(act(state, 'p1', { type: 'PAY_JAIL_BAIL' }));
    expect(player(state, 'p1')).toMatchObject({ inJail: false, cash: 1450 });

    player(state, 'p1').inJail = true;
    expect(act(state, 'p1', { type: 'USE_JAIL_CARD' }).ok).toBe(false);
    player(state, 'p1').getOutOfJailCards = 1;
    state = ok(act(state, 'p1', { type: 'USE_JAIL_CARD' }));
    expect(player(state, 'p1')).toMatchObject({ inJail: false, getOutOfJailCards: 0 });
  });

  it('forces bail on the last jail turn, through a debt when cash is short', () => {
    let state = setupStartedGame(2);
    const p1 = player(state, 'p1');
    p1.inJail = true;
    p1.position = idx('jail');

    state = roll(state, 'p1', [1, 2]);
    expect(player(state, 'p1')).toMatchObject({ inJail: true, jailTurns: 1 });
    state = ok(act(state, 'p1', { type: 'END_TURN' }));
    state = skipTurn(state, 'p2');
    state = roll(state, 'p1', [2, 5]);
    expect(player(state, 'p1').jailTurns).toBe(2);
    state = ok(act(state, 'p1', { type: 'END_TURN' }));
    state = skipTurn(state, 'p2');

    // Third failure: bail is due but cash is short, so it becomes a debt that resumes the move.
    const mortgage = Math.floor(MAP.byId.n1.price! / 2) + Math.floor(MAP.byId.n2.price! / 2);
    player(state, 'p1').cash = 49;
    state.properties[idx('n1')] = { ownerId: 'p1', houses: 0, mortgaged: false };
    state.properties[idx('n2')] = { ownerId: 'p1', houses: 0, mortgaged: false };
    state = ok(act(state, 'p1', { type: 'ROLL_DICE' }, [2, 3]));
    expect(state.debt).toMatchObject({ amount: 50, postDebtTransition: 'RESUME_JAIL_MOVE', resumeDice: [2, 3] });

    state = ok(act(state, 'p1', { type: 'MORTGAGE_PROPERTY', tileIndex: idx('n1') }));
    state = ok(act(state, 'p1', { type: 'MORTGAGE_PROPERTY', tileIndex: idx('n2') }));
    state = ok(act(state, 'p1', { type: 'SETTLE_DEBT' }));
    // The resumed five steps from jail pass the 30 toll and stop on fate.
    expect(player(state, 'p1').inJail).toBe(false);
    expect(player(state, 'p1').position).toBe(idx('fate'));
    expect(player(state, 'p1').cash).toBe(49 + mortgage - 50 - 30);
    expect(state.phase).toBe('MOVING');
  });
});

describe('rent and districts', () => {
  it('doubles base rent for a district monopoly', () => {
    const state = setupStartedGame(2);
    state.properties[idx('n1')] = { ownerId: 'p2', houses: 0, mortgaged: false };
    const base = MAP.byId.n1.rent![0];
    expect(calculateRent(state, MAP, idx('n1'), 7).amount).toBe(base);
    expect(hasDistrictMonopoly(state, MAP, 'north', 'p2')).toBe(false);
    state.properties[idx('n2')] = { ownerId: 'p2', houses: 0, mortgaged: false };
    expect(hasDistrictMonopoly(state, MAP, 'north', 'p2')).toBe(true);
    expect(calculateRent(state, MAP, idx('n1'), 7).amount).toBe(base * 2);
  });

  it('lets a jailed owner collect rent unless the house rule turns it off', () => {
    const state = setupStartedGame(2);
    state.properties[idx('n1')] = { ownerId: 'p2', houses: 0, mortgaged: false };
    player(state, 'p2').inJail = true;
    expect(calculateRent(state, MAP, idx('n1'), 7).amount).toBeGreaterThan(0);

    const strict = setupStartedGame(2, { houseRules: { rentInJail: false } });
    strict.properties[idx('n1')] = { ownerId: 'p2', houses: 0, mortgaged: false };
    player(strict, 'p2').inJail = true;
    const rent = calculateRent(strict, MAP, idx('n1'), 7);
    expect(rent.amount).toBe(0);
    expect(rent.reason).toContain('服刑');
  });

  it('enforces even building per district, selling, mortgage 50% and redemption +10%', () => {
    let state = setupStartedGame(2);
    state.properties[idx('e1')] = { ownerId: 'p1', houses: 0, mortgaged: false };
    expect(act(state, 'p1', { type: 'BUILD_HOUSE', tileIndex: idx('e1') }).ok).toBe(false);

    state.properties[idx('n1')] = { ownerId: 'p1', houses: 0, mortgaged: false };
    state.properties[idx('n2')] = { ownerId: 'p1', houses: 0, mortgaged: false };
    state = ok(act(state, 'p1', { type: 'BUILD_HOUSE', tileIndex: idx('n1') }));
    expect(act(state, 'p1', { type: 'BUILD_HOUSE', tileIndex: idx('n1') }).ok).toBe(false);
    state = ok(act(state, 'p1', { type: 'BUILD_HOUSE', tileIndex: idx('n2') }));
    expect(act(state, 'p1', { type: 'MORTGAGE_PROPERTY', tileIndex: idx('n1') }).ok).toBe(false);

    state = ok(act(state, 'p1', { type: 'SELL_HOUSE', tileIndex: idx('n1') }));
    state = ok(act(state, 'p1', { type: 'SELL_HOUSE', tileIndex: idx('n2') }));

    const price = MAP.byId.n1.price!;
    const before = player(state, 'p1').cash;
    state = ok(act(state, 'p1', { type: 'MORTGAGE_PROPERTY', tileIndex: idx('n1') }));
    expect(player(state, 'p1').cash).toBe(before + Math.floor(price / 2));
    state = ok(act(state, 'p1', { type: 'UNMORTGAGE_PROPERTY', tileIndex: idx('n1') }));
    expect(player(state, 'p1').cash).toBe(before + Math.floor(price / 2) - Math.ceil((price / 2) * 1.1));
  });
});

describe('auctions', () => {
  it('runs an open auction when the property is declined', () => {
    let state = setupStartedGame(3);
    place(state, 'p1', 'gtj', 'u1');
    state = roll(state, 'p1', [1, 2]);
    expect(state.pendingAction).toBe('BUY_OR_AUCTION');
    state = ok(act(state, 'p1', { type: 'DECLINE_PROPERTY' }));
    expect(state.phase).toBe('AUCTION');

    state = ok(act(state, 'p2', { type: 'PLACE_BID', amount: 35 }));
    state = ok(act(state, 'p3', { type: 'PLACE_BID', amount: 45 }));
    state = ok(act(state, 'p1', { type: 'PASS_AUCTION' }));
    state = ok(act(state, 'p2', { type: 'PASS_AUCTION' }));
    expect(state.phase).toBe('TURN_END');
    expect(state.properties[idx('n2')]?.ownerId).toBe('p3');
    expect(player(state, 'p3').cash).toBe(1455);
  });

  it('runs a sealed auction and hides sealed bids from clients', () => {
    let state = setupStartedGame(2, { auctionMode: 'SEALED' });
    place(state, 'p1', 'gtj', 'u1');
    state = roll(state, 'p1', [1, 2]);
    state = ok(act(state, 'p1', { type: 'DECLINE_PROPERTY' }));
    state = ok(act(state, 'p1', { type: 'PLACE_BID', amount: 40 }));
    const pub = sanitizeRoomState(state, 'p2');
    expect((pub.auction as Record<string, unknown>)['sealedBids']).toBeUndefined();
    expect(pub.auction?.sealedSubmittedIds).toEqual(['p1']);
    expect((pub.players[0] as Record<string, unknown>)['token']).toBeUndefined();

    state = ok(act(state, 'p2', { type: 'PLACE_BID', amount: 55 }));
    expect(state.phase).toBe('TURN_END');
    expect(state.properties[idx('n2')]?.ownerId).toBe('p2');
    expect(player(state, 'p2').cash).toBe(1445);
  });
});

describe('trades, debt and game end', () => {
  it('handles a counter-offer and returns to the previous phase', () => {
    let state = setupStartedGame(2);
    state.properties[idx('n1')] = { ownerId: 'p1', houses: 0, mortgaged: false };
    state.properties[idx('e1')] = { ownerId: 'p2', houses: 0, mortgaged: false };
    player(state, 'p1').getOutOfJailCards = 1;

    state = ok(
      act(state, 'p1', {
        type: 'PROPOSE_TRADE',
        draft: { responderId: 'p2', offerCash: 100, offerProperties: [], offerJailCards: 1, requestCash: 0, requestProperties: [idx('e1')], requestJailCards: 0 },
      })
    );
    expect(state.phase).toBe('TRADING');
    state = ok(
      act(state, 'p2', {
        type: 'COUNTER_TRADE',
        draft: { responderId: 'p1', offerCash: 0, offerProperties: [idx('e1')], offerJailCards: 0, requestCash: 150, requestProperties: [], requestJailCards: 1 },
      })
    );
    expect(state.trade?.round).toBe(2);
    state = ok(act(state, 'p1', { type: 'ACCEPT_TRADE' }));
    expect(state.phase).toBe('ROLLING');
    expect(state.properties[idx('e1')]?.ownerId).toBe('p1');
    expect(player(state, 'p1').cash).toBe(1350);
    expect(player(state, 'p2')).toMatchObject({ cash: 1650, getOutOfJailCards: 1 });
  });

  it('keeps every round of a trade and writes the terms into the log', () => {
    let state = setupStartedGame(2);
    state.properties[idx('n1')] = { ownerId: 'p1', houses: 0, mortgaged: false };
    state.properties[idx('e1')] = { ownerId: 'p2', houses: 0, mortgaged: false };
    const e1 = MAP.byId.e1.name;
    const n1 = MAP.byId.n1.name;

    state = ok(
      act(state, 'p1', {
        type: 'PROPOSE_TRADE',
        draft: { responderId: 'p2', offerCash: 100, offerProperties: [], offerJailCards: 0, requestCash: 0, requestProperties: [idx('e1')], requestJailCards: 0 },
      })
    );
    expect(state.trade?.history).toEqual([]);
    expect(state.logs.at(-1)?.message).toBe(`Alice 向 Player2 提议交易：给 $100，要 【${e1}】`);

    state = ok(
      act(state, 'p2', {
        type: 'COUNTER_TRADE',
        draft: { responderId: 'p1', offerCash: 0, offerProperties: [idx('e1')], offerJailCards: 0, requestCash: 300, requestProperties: [], requestJailCards: 0 },
      })
    );
    state = ok(
      act(state, 'p1', {
        type: 'COUNTER_TRADE',
        draft: { responderId: 'p2', offerCash: 150, offerProperties: [idx('n1')], offerJailCards: 0, requestCash: 0, requestProperties: [idx('e1')], requestJailCards: 0 },
      })
    );
    expect(state.trade?.round).toBe(3);
    expect(state.trade?.history).toEqual([
      { round: 1, proposerId: 'p1', offerCash: 100, offerProperties: [], offerJailCards: 0, requestCash: 0, requestProperties: [idx('e1')], requestJailCards: 0 },
      { round: 2, proposerId: 'p2', offerCash: 0, offerProperties: [idx('e1')], offerJailCards: 0, requestCash: 300, requestProperties: [], requestJailCards: 0 },
    ]);
    expect(state.logs.at(-2)?.message).toBe(`Player2 还价（第 2 轮）：给 【${e1}】，要 $300`);
    expect(state.logs.at(-1)?.message).toBe(`Alice 还价（第 3 轮）：给 $150 + 【${n1}】，要 【${e1}】`);

    state = ok(act(state, 'p2', { type: 'ACCEPT_TRADE' }));
    expect(state.trade).toBeNull();
    expect(state.logs.at(-1)?.message).toBe(`Player2 接受了 Alice 的报价，成交：Alice 给出 $150 + 【${n1}】，换来 【${e1}】`);
  });

  it('ends the game when a debtor goes bankrupt to a creditor', () => {
    let state = setupStartedGame(2);
    state.properties[idx('e1')] = { ownerId: 'p2', houses: 5, mortgaged: false };
    state.properties[idx('e2')] = { ownerId: 'p2', houses: 5, mortgaged: false };
    state.properties[idx('n1')] = { ownerId: 'p1', houses: 0, mortgaged: false };
    player(state, 'p1').cash = 100;
    place(state, 'p1', 'ch', 'n2');

    state = roll(state, 'p1', [1, 2]);
    expect(player(state, 'p1').position).toBe(idx('e2'));
    expect(state.debt?.creditorId).toBe('p2');

    state = ok(act(state, 'p1', { type: 'DECLARE_BANKRUPTCY' }));
    expect(state.phase).toBe('GAME_OVER');
    expect(state.winnerId).toBe('p2');
    expect(player(state, 'p1').bankrupt).toBe(true);
    expect(state.properties[idx('n1')]?.ownerId).toBe('p2');
    expect(player(state, 'p2').cash).toBe(1600);
  });

  it('ends at the round limit and crowns the highest net worth', () => {
    let state = setupStartedGame(2, { turnLimit: 2 });
    player(state, 'p2').cash = 1000;
    state.properties[idx('m1')] = { ownerId: 'p2', houses: 0, mortgaged: false };
    state.properties[idx('m2')] = { ownerId: 'p2', houses: 0, mortgaged: true };
    // Asset value: full price for m1, half for the mortgaged m2.
    const p2Worth = 1000 + MAP.byId.m1.price! + Math.floor(MAP.byId.m2.price! / 2);
    expect(getPlayerNetWorth(state, MAP, 'p2')).toBe(p2Worth);
    // p2 is behind p1 (1500) only if the lots are worth less than 500; make sure p2 leads.
    player(state, 'p1').cash = p2Worth - 1;

    state = skipTurn(state, 'p1');
    expect(state.round).toBe(1);
    state = skipTurn(state, 'p2');
    expect(state.round).toBe(2);
    state = skipTurn(state, 'p1');
    state = skipTurn(state, 'p2');
    expect(state.phase).toBe('GAME_OVER');
    expect(state.winnerId).toBe('p2');
    expect(state.round).toBe(2);
    expect(state.logs.at(-1)?.type).toBe('WIN');
  });

  it('never ends on rounds when the limit is 0', () => {
    let state = setupStartedGame(2, { turnLimit: 0 });
    for (let i = 0; i < 10; i++) {
      state = skipTurn(state, 'p1');
      state = skipTurn(state, 'p2');
    }
    expect(state.phase).toBe('ROLLING');
    expect(state.round).toBe(11);
  });

  it('crowns a player who ends their own turn at the net-worth goal', () => {
    let state = setupStartedGame(2, { turnLimit: 0, goalNetWorth: 2000 });
    // p2 is over the goal, but only their own turn end counts.
    player(state, 'p2').cash = 2500;
    state = skipTurn(state, 'p1');
    expect(state.phase).toBe('ROLLING');
    // Houses count at cost, so building does not move a player away from the goal.
    player(state, 'p2').cash = 1900;
    state.properties[idx('m1')] = { ownerId: 'p2', houses: 1, mortgaged: false };
    const worth = 1900 + MAP.byId.m1.price! + MAP.byId.m1.houseCost!;
    expect(getPlayerNetWorth(state, MAP, 'p2')).toBe(worth);
    state = skipTurn(state, 'p2');
    expect(state.phase).toBe('GAME_OVER');
    expect(state.winnerId).toBe('p2');
    expect(state.logs.at(-1)?.message).toContain('目标');
  });

  it('takes the goal from the map and follows it across a map switch', () => {
    const def = testMapDef();
    const goalMap = compileMap({ ...def, id: 'goal-map', rules: { ...def.rules, goalNetWorth: 4000 } });
    const state = createInitialRoomState('ABCD', base('p1', 'Alice', true), MAP, undefined, 1000);
    expect(state.settings.goalNetWorth ?? 0).toBe(0);
    switchRoomMap(state, goalMap, MAP);
    expect(state.settings.goalNetWorth).toBe(4000);
    // A goal the host set by hand survives a switch.
    state.settings.goalNetWorth = 5000;
    switchRoomMap(state, MAP, goalMap);
    expect(state.settings.goalNetWorth).toBe(5000);
  });
});
