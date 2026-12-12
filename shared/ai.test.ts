import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { chooseAIIntent, evaluateTrade } from './ai.js';
import { applyIntent, createInitialRoomState, createPlayer } from './engine.js';
import { validateMap } from './map/index.js';
import type { CompiledMap } from './map/types.js';
import type { RoomState } from './types.js';

const mapsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../maps');
const MAP: CompiledMap = validateMap(JSON.parse(fs.readFileSync(path.join(mapsDir, 'lantern-city.map.json'), 'utf8')))
  .compiled!;
const idx = (id: string) => MAP.byId[id].index;

function started(): RoomState {
  const seat = (i: number) => ({ id: `ai${i}`, token: 't', name: `AI${i}`, avatarColor: '#000', avatarIcon: 'x', isAI: true, isHost: i === 0, connected: true });
  const state = createInitialRoomState('T', seat(0), MAP);
  state.players.push(createPlayer(MAP, seat(1), state.settings.startingCash));
  const res = applyIntent(state, MAP, 'ai0', { type: 'START_GAME' }, { shuffle: (a) => [...a] });
  if (!res.ok) throw new Error(res.error);
  return res.state;
}

describe('server AI', () => {
  it('picks a destination in CHOOSING_PATH and avoids a ruinous rent', () => {
    let state = started();
    // From the north-west T-junction a 3-step roll can end on gate-1... or turn into the city.
    const p = state.players[0];
    p.position = idx('chance-n1');
    p.trail = [idx('gate-2')];
    const res = applyIntent(state, MAP, 'ai0', { type: 'ROLL_DICE' }, { rollDice: () => [1, 2] });
    if (!res.ok) throw new Error(res.error);
    state = res.state;
    expect(state.phase).toBe('CHOOSING_PATH');
    const options = state.pendingMove!.options;
    // Make every option but the last a hotel owned by the rival.
    for (const o of options.slice(0, -1)) {
      if (MAP.tiles[o.to].type === 'property') state.properties[o.to] = { ownerId: 'ai1', houses: 5, mortgaged: false };
    }
    const intent = chooseAIIntent(state, MAP, 'ai0');
    expect(intent?.type).toBe('CHOOSE_PATH');
    const chosen = options[(intent as { optionIndex: number }).optionIndex];
    expect(state.properties[chosen.to]?.ownerId).not.toBe('ai1');
  });

  it('charges a premium before handing over the last lot of a district', () => {
    const state = started();
    const [a, b, c] = MAP.districts.find((d) => d.id === 'gate')!.tileIds.map(idx);
    state.properties[a] = { ownerId: 'ai0', houses: 0, mortgaged: false };
    state.properties[b] = { ownerId: 'ai0', houses: 0, mortgaged: false };
    state.properties[c] = { ownerId: 'ai1', houses: 0, mortgaged: false };
    const price = MAP.tiles[c].price!;
    const terms = (cash: number) => ({ offerCash: cash, offerProperties: [], offerJailCards: 0, requestCash: 0, requestProperties: [c], requestJailCards: 0 });
    expect(evaluateTrade(state, MAP, 'ai1', 'ai0', terms(price))).toBe(false);
    expect(evaluateTrade(state, MAP, 'ai1', 'ai0', terms(price * 2))).toBe(true);
  });

  it('proposes a trade that completes its district', () => {
    const state = started();
    const [a, b, c] = MAP.districts.find((d) => d.id === 'gate')!.tileIds.map(idx);
    state.properties[a] = { ownerId: 'ai0', houses: 0, mortgaged: false };
    state.properties[b] = { ownerId: 'ai0', houses: 0, mortgaged: false };
    state.properties[c] = { ownerId: 'ai1', houses: 0, mortgaged: false };
    state.phase = 'TURN_END';
    const intent = chooseAIIntent(state, MAP, 'ai0');
    expect(intent?.type).toBe('PROPOSE_TRADE');
    if (intent?.type !== 'PROPOSE_TRADE') return;
    expect(intent.draft.requestProperties).toEqual([c]);
    // Once a proposal was made this turn, the AI moves on instead of asking again.
    expect(chooseAIIntent({ ...state, tradeProposalsThisTurn: 1 }, MAP, 'ai0')?.type).not.toBe('PROPOSE_TRADE');
  });
});
