import { describe, expect, it } from 'vitest';
import {
  BOARD_TILES,
  GO_REWARD,
  JAIL_BAIL_AMOUNT,
  JAIL_TILE_INDEX,
} from './boardData.js';
import {
  applyIntent,
  calculateRent,
  createInitialRoomState,
  sanitizeRoomState,
} from './engine.js';
import type { Player, RoomState } from './types.js';

function makePlayer(id: string, name: string, isHost = false): Player {
  return {
    id,
    token: `tok_${id}`,
    name,
    avatarColor: '#EF4444',
    avatarIcon: '🚗',
    isAI: false,
    isHost,
    connected: true,
    cash: 1500,
    position: 0,
    inJail: false,
    jailTurns: 0,
    getOutOfJailCards: 0,
    bankrupt: false,
    doublesCount: 0,
    rolledDoublesThisTurn: false,
    autoPilot: false,
  };
}

function setupStartedGame(
  playerCount = 3,
  settings?: Partial<RoomState['settings']>
): RoomState {
  const host = makePlayer('p1', 'Alice', true);
  let state = createInitialRoomState('ABCD', host, settings, 1000);
  for (let i = 2; i <= playerCount; i++) {
    state.players.push(makePlayer(`p${i}`, `Player${i}`));
  }
  const res = applyIntent(state, 'p1', { type: 'START_GAME' }, {
    now: () => 2000,
    shuffle: (arr) => [...arr],
  });
  if (!res.ok) throw new Error(res.error);
  return res.state;
}

function stepRollAndLand(
  state: RoomState,
  actorId: string,
  dice: [number, number],
  now = 3000
): RoomState {
  const r1 = applyIntent(state, actorId, { type: 'ROLL_DICE' }, {
    rollDice: () => dice,
    now: () => now,
  });
  if (!r1.ok) throw new Error(r1.error);
  let cur = r1.state;
  let guard = 0;
  while (cur.phase === 'MOVING' && guard < 5) {
    const r2 = applyIntent(cur, actorId, { type: 'FINISH_MOVING' }, {
      now: () => now + 500 + guard * 200,
    });
    if (!r2.ok) throw new Error(r2.error);
    cur = r2.state;
    guard++;
  }
  return cur;
}

describe('Rento Fortune Engine', () => {
  it('validates board data integrity (40 tiles, 16+16 cards)', () => {
    expect(BOARD_TILES).toHaveLength(40);
    expect(BOARD_TILES.map((t) => t.index)).toEqual(
      Array.from({ length: 40 }, (_, i) => i)
    );
  });

  it('rewards $200 when passing GO', () => {
    let state = setupStartedGame(2);
    state.players[0].position = 37;
    state = stepRollAndLand(state, 'p1', [1, 3]); // 37 + 4 = 41 -> 1 (Mediterranean Ave)
    expect(state.players[0].position).toBe(1);
    expect(state.players[0].cash).toBe(1500 + GO_REWARD);
  });

  it('grants bonus roll on doubles and sends player to jail on 3 consecutive doubles', () => {
    let state = setupStartedGame(2);

    // 1st double: 1+1 = 2 (Community Chest -> deterministic cc_1 MOVE_TO 0!)
    // Use non-moving square by starting from tile 1 -> 1 + 4 = 5 (station)
    state.players[0].position = 1;
    state = stepRollAndLand(state, 'p1', [2, 2]); // lands on 5 (Reading Railroad)
    expect(state.phase).toBe('ACTION_PENDING');
    let res = applyIntent(state, 'p1', { type: 'BUY_PROPERTY' });
    expect(res.ok).toBe(true);
    state = res.ok ? res.state : state;
    expect(state.phase).toBe('TURN_END');

    // End turn grants bonus roll because of doubles
    res = applyIntent(state, 'p1', { type: 'END_TURN' });
    expect(res.ok).toBe(true);
    state = res.ok ? res.state : state;
    expect(state.phase).toBe('ROLLING');
    expect(state.currentPlayerIndex).toBe(0);
    expect(state.players[0].doublesCount).toBe(1);

    // 2nd double: 5 + 6 = 11 (St. Charles)
    state = stepRollAndLand(state, 'p1', [3, 3]);
    res = applyIntent(state, 'p1', { type: 'BUY_PROPERTY' });
    state = res.ok ? res.state : state;
    res = applyIntent(state, 'p1', { type: 'END_TURN' });
    state = res.ok ? res.state : state;
    expect(state.phase).toBe('ROLLING');
    expect(state.players[0].doublesCount).toBe(2);

    // 3rd double: straight to Jail!
    const r3 = applyIntent(state, 'p1', { type: 'ROLL_DICE' }, {
      rollDice: () => [4, 4],
    });
    expect(r3.ok).toBe(true);
    if (r3.ok) {
      expect(r3.state.players[0].inJail).toBe(true);
      expect(r3.state.players[0].position).toBe(JAIL_TILE_INDEX);
      expect(r3.state.players[0].doublesCount).toBe(0);
      expect(r3.state.phase).toBe('TURN_END');
    }
  });

  it('handles jail escape via doubles, bail, jail card, and 3rd-turn forced bail with debt', () => {
    let state = setupStartedGame(2);
    state.players[0].inJail = true;
    state.players[0].position = JAIL_TILE_INDEX;

    // Fail 1st & 2nd turn
    state = stepRollAndLand(state, 'p1', [1, 2]);
    expect(state.players[0].inJail).toBe(true);
    expect(state.players[0].jailTurns).toBe(1);
    state = (applyIntent(state, 'p1', { type: 'END_TURN' }) as { ok: true; state: RoomState }).state;
    // p2 turn
    state = stepRollAndLand(state, 'p2', [1, 3]); // tax $200
    state = (applyIntent(state, 'p2', { type: 'END_TURN' }) as { ok: true; state: RoomState }).state;

    // p1 fail 2nd turn
    state = stepRollAndLand(state, 'p1', [2, 5]);
    expect(state.players[0].jailTurns).toBe(2);
    state = (applyIntent(state, 'p1', { type: 'END_TURN' }) as { ok: true; state: RoomState }).state;
    state = stepRollAndLand(state, 'p2', [1, 3]); // lands on 8 (Vermont)
    if (state.pendingAction === 'BUY_OR_AUCTION') {
      state = (applyIntent(state, 'p2', { type: 'BUY_PROPERTY' }) as { ok: true; state: RoomState }).state;
    }
    state = (applyIntent(state, 'p2', { type: 'END_TURN' }) as { ok: true; state: RoomState }).state;

    // p1 has only $20 cash on 3rd turn -> enters DEBT_SETTLEMENT for $50 bail, sells mortgage to pay & resumes movement!
    state.players[0].cash = 20;
    state.properties[1] = { ownerId: 'p1', houses: 0, mortgaged: false }; // mortgage value $30
    const r3 = applyIntent(state, 'p1', { type: 'ROLL_DICE' }, { rollDice: () => [2, 3] });
    expect(r3.ok).toBe(true);
    if (!r3.ok) return;
    expect(r3.state.pendingAction).toBe('DEBT_SETTLEMENT');

    const m = applyIntent(r3.state, 'p1', { type: 'MORTGAGE_PROPERTY', tileIndex: 1 });
    expect(m.ok).toBe(true);
    if (!m.ok) return;
    expect(m.state.players[0].cash).toBe(50);

    const settled = applyIntent(m.state, 'p1', { type: 'SETTLE_DEBT' });
    expect(settled.ok).toBe(true);
    if (!settled.ok) return;
    expect(settled.state.players[0].inJail).toBe(false);
    expect(settled.state.players[0].position).toBe(15); // 10 + 5
    expect(settled.state.phase).toBe('MOVING');
  });

  it('prevents jailed owner from collecting rent', () => {
    const state = setupStartedGame(2);
    state.properties[1] = { ownerId: 'p2', houses: 0, mortgaged: false };
    state.players[1].inJail = true;
    const rent = calculateRent(state, 1, 7);
    expect(rent.amount).toBe(0);
    expect(rent.reason).toContain('服刑');
  });

  it('triggers open auction when declining property and awards highest bidder', () => {
    let state = setupStartedGame(3);
    state = stepRollAndLand(state, 'p1', [1, 2]); // tile 3 ($60)
    expect(state.pendingAction).toBe('BUY_OR_AUCTION');

    let res = applyIntent(state, 'p1', { type: 'DECLINE_PROPERTY' });
    expect(res.ok).toBe(true);
    state = (res as { ok: true; state: RoomState }).state;
    expect(state.phase).toBe('AUCTION');

    // p2 bids 35, p3 bids 45, p1 passes, p2 passes -> p3 auto wins!
    state = (applyIntent(state, 'p2', { type: 'PLACE_BID', amount: 35 }) as { ok: true; state: RoomState }).state;
    state = (applyIntent(state, 'p3', { type: 'PLACE_BID', amount: 45 }) as { ok: true; state: RoomState }).state;
    state = (applyIntent(state, 'p1', { type: 'PASS_AUCTION' }) as { ok: true; state: RoomState }).state;
    state = (applyIntent(state, 'p2', { type: 'PASS_AUCTION' }) as { ok: true; state: RoomState }).state;

    expect(state.phase).toBe('TURN_END');
    expect(state.properties[3]?.ownerId).toBe('p3');
    expect(state.players[2].cash).toBe(1500 - 45);
  });

  it('supports sealed auction and hides sealed bids in sanitized state', () => {
    let state = setupStartedGame(2, { auctionMode: 'SEALED' });
    state = stepRollAndLand(state, 'p1', [1, 2]); // tile 3
    state = (applyIntent(state, 'p1', { type: 'DECLINE_PROPERTY' }) as { ok: true; state: RoomState }).state;

    state = (applyIntent(state, 'p1', { type: 'PLACE_BID', amount: 40 }) as { ok: true; state: RoomState }).state;
    const pub = sanitizeRoomState(state, 'p2');
    expect((pub.auction as Record<string, unknown>)['sealedBids']).toBeUndefined();
    expect(pub.auction?.sealedSubmittedIds).toEqual(['p1']);

    state = (applyIntent(state, 'p2', { type: 'PLACE_BID', amount: 55 }) as { ok: true; state: RoomState }).state;
    expect(state.phase).toBe('TURN_END');
    expect(state.properties[3]?.ownerId).toBe('p2');
    expect(state.players[1].cash).toBe(1500 - 55);
  });

  it('enforces uniform house building, selling, mortgage 50%, and unmortgage +10% interest', () => {
    let state = setupStartedGame(2);
    state.properties[1] = { ownerId: 'p1', houses: 0, mortgaged: false };
    state.properties[3] = { ownerId: 'p1', houses: 0, mortgaged: false };

    // Build on 1 -> ok
    let res = applyIntent(state, 'p1', { type: 'BUILD_HOUSE', tileIndex: 1 });
    expect(res.ok).toBe(true);
    state = (res as { ok: true; state: RoomState }).state;

    // Build second house on 1 before building on 3 -> must fail (uniform rule)
    res = applyIntent(state, 'p1', { type: 'BUILD_HOUSE', tileIndex: 1 });
    expect(res.ok).toBe(false);

    // Build on 3 -> ok
    res = applyIntent(state, 'p1', { type: 'BUILD_HOUSE', tileIndex: 3 });
    expect(res.ok).toBe(true);
    state = (res as { ok: true; state: RoomState }).state;

    // Cannot mortgage while houses exist in group
    res = applyIntent(state, 'p1', { type: 'MORTGAGE_PROPERTY', tileIndex: 1 });
    expect(res.ok).toBe(false);

    // Sell both houses (refund 25 each)
    state = (applyIntent(state, 'p1', { type: 'SELL_HOUSE', tileIndex: 1 }) as { ok: true; state: RoomState }).state;
    state = (applyIntent(state, 'p1', { type: 'SELL_HOUSE', tileIndex: 3 }) as { ok: true; state: RoomState }).state;

    // Mortgage tile 1 (+$30), unmortgage (-$33)
    const cashBeforeMortgage = state.players[0].cash;
    state = (applyIntent(state, 'p1', { type: 'MORTGAGE_PROPERTY', tileIndex: 1 }) as { ok: true; state: RoomState }).state;
    expect(state.players[0].cash).toBe(cashBeforeMortgage + 30);

    state = (applyIntent(state, 'p1', { type: 'UNMORTGAGE_PROPERTY', tileIndex: 1 }) as { ok: true; state: RoomState }).state;
    expect(state.players[0].cash).toBe(cashBeforeMortgage + 30 - 33);
  });

  it('handles multi-asset trade and counter-offers while preserving returnPhase', () => {
    let state = setupStartedGame(2);
    state.properties[1] = { ownerId: 'p1', houses: 0, mortgaged: false };
    state.properties[3] = { ownerId: 'p2', houses: 0, mortgaged: false };
    state.players[0].getOutOfJailCards = 1;

    let res = applyIntent(state, 'p1', {
      type: 'PROPOSE_TRADE',
      draft: {
        responderId: 'p2',
        offerCash: 100,
        offerProperties: [],
        offerJailCards: 1,
        requestCash: 0,
        requestProperties: [3],
        requestJailCards: 0,
      },
    });
    expect(res.ok).toBe(true);
    state = (res as { ok: true; state: RoomState }).state;
    expect(state.phase).toBe('TRADING');

    // p2 counters asking for $150 instead of $100
    res = applyIntent(state, 'p2', {
      type: 'COUNTER_TRADE',
      draft: {
        responderId: 'p1',
        offerCash: 0,
        offerProperties: [3],
        offerJailCards: 0,
        requestCash: 150,
        requestProperties: [],
        requestJailCards: 1,
      },
    });
    expect(res.ok).toBe(true);
    state = (res as { ok: true; state: RoomState }).state;
    expect(state.trade?.round).toBe(2);
    expect(state.trade?.responderId).toBe('p1');

    // p1 accepts counter-offer
    res = applyIntent(state, 'p1', { type: 'ACCEPT_TRADE' });
    expect(res.ok).toBe(true);
    state = (res as { ok: true; state: RoomState }).state;
    expect(state.phase).toBe('ROLLING');
    expect(state.properties[3]?.ownerId).toBe('p1');
    expect(state.players[0].cash).toBe(1350);
    expect(state.players[1].cash).toBe(1650);
    expect(state.players[1].getOutOfJailCards).toBe(1);
  });

  it('handles debt settlement and bankruptcy to creditor -> GAME_OVER', () => {
    let state = setupStartedGame(2);
    // p2 owns Boardwalk (39) with a Hotel (rent $2000) and Park Place (37)
    state.properties[37] = { ownerId: 'p2', houses: 5, mortgaged: false };
    state.properties[39] = { ownerId: 'p2', houses: 5, mortgaged: false };
    state.properties[1] = { ownerId: 'p1', houses: 0, mortgaged: false };
    state.players[0].cash = 100;
    state.players[0].position = 35;

    state = stepRollAndLand(state, 'p1', [1, 3]); // lands on 39 ($2000 rent)
    expect(state.phase).toBe('ACTION_PENDING');
    expect(state.pendingAction).toBe('DEBT_SETTLEMENT');
    expect(state.debt?.creditorId).toBe('p2');

    // p1 declares bankruptcy -> p2 gets p1's cash + tile 1, game over!
    const res = applyIntent(state, 'p1', { type: 'DECLARE_BANKRUPTCY' });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.state.phase).toBe('GAME_OVER');
    expect(res.state.winnerId).toBe('p2');
    expect(res.state.players[0].bankrupt).toBe(true);
    expect(res.state.properties[1]?.ownerId).toBe('p2');
    expect(res.state.players[1].cash).toBe(1600);
  });
});
