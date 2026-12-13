/**
 * Headless games between computer players, to judge whether a map plays well.
 * Pure and browser-safe (seeded RNG, no Node imports): the map:sim CLI and the map editor's
 * balance check (in a web worker) both run on it.
 */
import { chooseAIIntent } from './ai.js';
import { applyIntent, calculateRent, createInitialRoomState, createPlayer, getPlayerNetWorth, passTollOwed } from './engine.js';
import { DEFAULT_HOUSE_RULES, mergeHouseRules } from './map/economy.js';
import type { EngineDeps } from './engine.js';
import type { CompiledMap, MapHouseRules } from './map/types.js';
import type { ClientIntent, RoomState } from './types.js';

/** Decision-rate target for choice-heavy maps (phase 2 brief). */
export const TARGET_DECISION_RATE = 0.6;
/** A district earning less than this share of its lot-weighted fair share of rent counts as cold. */
export const COLD_DISTRICT_RATIO = 0.4;
/** Safety valve: a game that needs more intents than this is reported as stuck. */
const MAX_INTENTS_PER_GAME = 40_000;

export interface SimOptions {
  games: number;
  players: number;
  turnLimit: number;
  seed: number;
  /** Net-worth goal; undefined = the map's rules.goalNetWorth, 0 = off. */
  goal?: number;
  /** House-rule overrides on top of the map's rules.houseRules. */
  houseRules?: Partial<MapHouseRules>;
}

export interface GameRecord {
  rounds: number;
  turns: number;
  end: 'bankruptcy' | 'goal' | 'turn_limit' | 'stuck';
  winnerSeat: number | null;
  bankruptcies: number;
  diceMoves: number;
  decisionMoves: number;
  optionsOffered: number;
  tollsPaid: number;
  tradesProposed: number;
  tradesAccepted: number;
  /** Most districts owned whole by single players at any point in the game. */
  monopolies: number;
  housesAtEnd: number;
  /** Rent charged on landings, all players together. */
  rentTotal: number;
  /** Winner's share of all net worth at the end (0.25 = even split in a 4-player game). */
  winnerShare: number;
  error?: string;
}

/** Full report, as printed by `npm run map:sim`. */
export interface SimReport {
  map: {
    id: string;
    name: string;
    tiles: number;
    districts: number;
    junctions: number;
    goalNetWorth: number;
    /** House rules the games ran with (map's, plus overrides). */
    houseRules: Required<MapHouseRules>;
  };
  options: SimOptions;
  games: number;
  stuck: number;
  errors: string[];
  avgRounds: number;
  medianRounds: number;
  avgTurns: number;
  decisionRate: number;
  avgOptionsWhenChoosing: number;
  endByBankruptcy: number;
  endByGoal: number;
  endByTurnLimit: number;
  /** Game counts per ending (the fractions above are of finished games). */
  endCounts: { bankruptcy: number; goal: number; turn_limit: number; stuck: number };
  avgBankruptcies: number;
  gamesWithBankruptcy: number;
  /** Count of finished games with at least one bankruptcy. */
  bankruptcyGames: number;
  avgTollsPerGame: number;
  avgTradesProposed: number;
  avgTradesAccepted: number;
  avgMonopolies: number;
  avgHousesAtEnd: number;
  avgRentPerGame: number;
  avgWinnerShare: number;
  seatWinRate: number[];
  seatWins: number[];
  /** Average landings per game, indexed like map.tiles. */
  landingsPerGame: number[];
  landing: Array<{ id: string; name: string; type: string; share: number }>;
  rentByGroup: Array<{ group: string; name: string; lots: number; rentPerGame: number; share: number; cold: boolean }>;
  targets: { decisionRate: boolean; noColdDistrict: boolean; noStuckGames: boolean };
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Which player acts next, exactly as the server schedules AI turns. */
function nextAction(state: RoomState, map: CompiledMap): { actor: string; intent: ClientIntent } | null {
  const current = state.players[state.currentPlayerIndex];
  if (state.phase === 'AUCTION' && state.auction) {
    for (const p of state.players) {
      if (p.bankrupt) continue;
      const intent = chooseAIIntent(state, map, p.id);
      if (intent) return { actor: p.id, intent };
    }
    return { actor: current.id, intent: { type: 'FINALIZE_AUCTION' } };
  }
  if (state.phase === 'TRADING' && state.trade) {
    const intent = chooseAIIntent(state, map, state.trade.responderId);
    return intent ? { actor: state.trade.responderId, intent } : null;
  }
  const intent = chooseAIIntent(state, map, current.id);
  return intent ? { actor: current.id, intent } : null;
}

/** Group key for rent statistics: the district, or the tile type for transit and utilities. */
function rentGroup(map: CompiledMap, tileIndex: number): string | null {
  const t = map.tiles[tileIndex];
  if (!t) return null;
  if (t.type === 'property') return t.district;
  if (t.type === 'transit' || t.type === 'utility') return `#${t.type}`;
  return null;
}

/** Rent the actor owes for the tile they are resolving, or 0. */
function rentDue(state: RoomState, map: CompiledMap, actorId: string): { group: string; amount: number } | null {
  const actor = state.players.find((p) => p.id === actorId);
  if (!actor) return null;
  const own = state.properties[actor.position];
  if (!own || own.ownerId === actorId) return null;
  const group = rentGroup(map, actor.position);
  if (!group) return null;
  const dice = state.lastDice ? state.lastDice[0] + state.lastDice[1] : 7;
  const amount = calculateRent(state, map, actor.position, dice, state.pendingMoveModifiers ?? undefined).amount;
  return amount > 0 ? { group, amount } : null;
}

function countMonopolies(state: RoomState, map: CompiledMap): number {
  return map.districts.filter((d) => {
    const owners = new Set<string | undefined>(d.tileIds.map((id) => state.properties[map.byId[id].index]?.ownerId));
    return owners.size === 1 && !owners.has(undefined);
  }).length;
}

export function simulateGame(
  map: CompiledMap,
  opts: { players: number; turnLimit: number; goal?: number; houseRules?: Partial<MapHouseRules> },
  rng: () => number,
  landings: number[],
  rent: Map<string, number>
): GameRecord {
  const deps: EngineDeps = {
    now: () => 0,
    rollDice: () => [1 + Math.floor(rng() * 6), 1 + Math.floor(rng() * 6)],
    shuffle: <T>(items: T[]) => {
      const arr = [...items];
      for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
      }
      return arr;
    },
  };
  const seat = (i: number) => ({
    id: `ai${i}`,
    token: `t${i}`,
    name: `AI ${i + 1}`,
    avatarColor: '#000000',
    avatarIcon: 'square',
    isAI: true,
    isHost: i === 0,
    connected: true,
  });

  const overrides = {
    turnLimit: opts.turnLimit,
    ...(opts.goal !== undefined ? { goalNetWorth: opts.goal } : {}),
    ...(opts.houseRules ? { houseRules: opts.houseRules } : {}),
  };
  let state = createInitialRoomState('SIM', seat(0), map, overrides, 0);
  for (let i = 1; i < opts.players; i++) state.players.push(createPlayer(map, seat(i), state.settings.startingCash));
  const started = applyIntent(state, map, 'ai0', { type: 'START_GAME' }, deps);
  if (!started.ok) throw new Error(started.error);
  state = started.state;

  const rec: GameRecord = {
    rounds: 0,
    turns: 0,
    end: 'stuck',
    winnerSeat: null,
    bankruptcies: 0,
    diceMoves: 0,
    decisionMoves: 0,
    optionsOffered: 0,
    tollsPaid: 0,
    tradesProposed: 0,
    tradesAccepted: 0,
    monopolies: 0,
    housesAtEnd: 0,
    rentTotal: 0,
    winnerShare: 0,
  };
  let peakMonopolies = 0;

  for (let n = 0; n < MAX_INTENTS_PER_GAME && state.phase !== 'GAME_OVER'; n++) {
    const next = nextAction(state, map);
    if (!next) {
      rec.error = `no AI action in phase ${state.phase}`;
      break;
    }
    const { actor, intent } = next;

    if (intent.type === 'FINISH_MOVING') {
      const pos = state.players.find((p) => p.id === actor)?.position;
      if (pos !== undefined) landings[pos] += 1;
    }
    const resolvesLanding =
      intent.type === 'FINISH_MOVING' ||
      (intent.type === 'SETTLE_DEBT' && state.debt?.postDebtTransition === 'RESOLVE_LANDING');
    const due = resolvesLanding ? rentDue(state, map, actor) : null;
    const seqBefore = state.moveSeq;
    const cashBefore = state.players.find((p) => p.id === actor)?.cash ?? 0;

    const res = applyIntent(state, map, actor, intent, deps);
    if (!res.ok) {
      rec.error = `${intent.type} rejected: ${res.error}`;
      break;
    }
    const after = res.state;

    if (intent.type === 'ROLL_DICE' && (after.phase === 'CHOOSING_PATH' || after.moveSeq !== seqBefore)) {
      rec.diceMoves += 1;
      if (after.phase === 'CHOOSING_PATH' && after.pendingMove) {
        rec.decisionMoves += 1;
        rec.optionsOffered += after.pendingMove.options.length;
      }
    }
    if (due) {
      rent.set(due.group, (rent.get(due.group) ?? 0) + due.amount);
      rec.rentTotal += due.amount;
    }
    if (intent.type === 'PROPOSE_TRADE') rec.tradesProposed += 1;
    if (intent.type === 'ACCEPT_TRADE') rec.tradesAccepted += 1;
    if (['ACCEPT_TRADE', 'BUY_PROPERTY', 'FINALIZE_AUCTION', 'PLACE_BID', 'PASS_AUCTION'].includes(intent.type)) {
      peakMonopolies = Math.max(peakMonopolies, countMonopolies(after, map));
    }
    if (after.moveSeq !== seqBefore && after.lastMove) {
      const tolls = after.lastMove.steps.reduce((sum, i) => sum + (map.tiles[i]?.type === 'toll' ? map.tiles[i].fee ?? 0 : 0), 0);
      const paidNow = after.debt?.postDebtTransition === 'RESOLVE_LANDING' ? 0 : tolls;
      rec.tollsPaid += Math.min(paidNow, cashBefore + (after.lastMove.passedGo ? map.rules.passStartBonus : 0));
      // Chokepoint tolls count as income of the chokepoint's district (ownership does not change mid-move).
      after.lastMove.steps.slice(0, -1).forEach((i) => {
        const owed = passTollOwed(state, map, i, actor);
        const group = owed ? rentGroup(map, i) : null;
        if (!owed || !group) return;
        rent.set(group, (rent.get(group) ?? 0) + owed.amount);
        rec.rentTotal += owed.amount;
      });
    }
    state = after;
  }

  rec.monopolies = Math.max(peakMonopolies, countMonopolies(state, map));
  rec.housesAtEnd = Object.values(state.properties).reduce((sum, o) => sum + o.houses, 0);
  rec.rounds = state.round;
  rec.turns = state.turnNumber;
  rec.bankruptcies = state.players.filter((p) => p.bankrupt).length;
  if (state.phase === 'GAME_OVER') {
    rec.winnerSeat = state.players.findIndex((p) => p.id === state.winnerId);
    const goal = state.settings.goalNetWorth ?? 0;
    const reachedGoal =
      goal > 0 && state.winnerId !== null && getPlayerNetWorth(state, map, state.winnerId) >= goal;
    rec.end = rec.bankruptcies >= opts.players - 1 ? 'bankruptcy' : reachedGoal ? 'goal' : 'turn_limit';
    const worths = state.players.map((p) => getPlayerNetWorth(state, map, p.id));
    const total = worths.reduce((a, b) => a + b, 0);
    const winnerWorth = rec.winnerSeat >= 0 ? worths[rec.winnerSeat] : 0;
    rec.winnerShare = total > 0 ? winnerWorth / total : 1;
  } else if (!rec.error) {
    rec.error = `no result after ${MAX_INTENTS_PER_GAME} intents (phase ${state.phase})`;
  }
  return rec;
}

/** Plays `opts.games` games and reports everything map:sim prints. */
export function runSimulation(
  map: CompiledMap,
  opts: SimOptions,
  onProgress?: (done: number, total: number) => void
): SimReport {
  const rng = mulberry32(opts.seed);
  const landings = new Array<number>(map.tiles.length).fill(0);
  const rent = new Map<string, number>();
  const records: GameRecord[] = [];
  for (let g = 0; g < opts.games; g++) {
    records.push(simulateGame(map, opts, rng, landings, rent));
    onProgress?.(g + 1, opts.games);
  }

  const done = records.filter((r) => r.end !== 'stuck');
  const n = Math.max(1, done.length);
  const avg = (f: (r: GameRecord) => number) => done.reduce((s, r) => s + f(r), 0) / n;
  const rounds = done.map((r) => r.rounds).sort((a, b) => a - b);
  const diceMoves = done.reduce((s, r) => s + r.diceMoves, 0);
  const decisionMoves = done.reduce((s, r) => s + r.decisionMoves, 0);
  const optionsOffered = done.reduce((s, r) => s + r.optionsOffered, 0);

  const seatWins = new Array<number>(opts.players).fill(0);
  for (const r of done) if (r.winnerSeat !== null && r.winnerSeat >= 0) seatWins[r.winnerSeat] += 1;

  const totalLandings = landings.reduce((s, x) => s + x, 0) || 1;
  const landing = map.tiles
    .map((t) => ({ id: t.id, name: t.name, type: t.type, share: landings[t.index] / totalLandings }))
    .sort((a, b) => b.share - a.share);

  const groups: Array<{ group: string; name: string; lots: number }> = [
    ...map.districts.map((d) => ({ group: d.id, name: d.name, lots: d.tileIds.length })),
    ...(map.transitIds.length ? [{ group: '#transit', name: '交通', lots: map.transitIds.length }] : []),
    ...(map.utilityIds.length ? [{ group: '#utility', name: '公用事业', lots: map.utilityIds.length }] : []),
  ];
  const totalRent = [...rent.values()].reduce((s, x) => s + x, 0) || 1;
  // A district's fair share of district rent is proportional to its number of lots.
  const districtLots = map.districts.reduce((s, d) => s + d.tileIds.length, 0) || 1;
  const districtRent = map.districts.reduce((s, d) => s + (rent.get(d.id) ?? 0), 0) || 1;
  const rentByGroup = groups.map((g) => {
    const amount = rent.get(g.group) ?? 0;
    const isDistrict = !g.group.startsWith('#');
    return {
      ...g,
      rentPerGame: Math.round(amount / n),
      share: amount / totalRent,
      cold: isDistrict && amount / districtRent < (g.lots / districtLots) * COLD_DISTRICT_RATIO,
    };
  });

  const decisionRate = diceMoves ? decisionMoves / diceMoves : 0;
  const stuck = records.length - done.length;
  return {
    map: {
      id: map.id,
      name: map.name,
      tiles: map.tiles.length,
      districts: map.districts.length,
      junctions: map.junctionIds.length,
      goalNetWorth: map.rules.goalNetWorth ?? 0,
      houseRules: mergeHouseRules(map.rules.houseRules, opts.houseRules),
    },
    options: opts,
    games: records.length,
    stuck,
    errors: [...new Set(records.filter((r) => r.error).map((r) => r.error!))].slice(0, 5),
    avgRounds: avg((r) => r.rounds),
    medianRounds: rounds.length ? rounds[Math.floor(rounds.length / 2)] : 0,
    avgTurns: avg((r) => r.turns),
    decisionRate,
    avgOptionsWhenChoosing: decisionMoves ? optionsOffered / decisionMoves : 0,
    endByBankruptcy: done.filter((r) => r.end === 'bankruptcy').length / n,
    endByGoal: done.filter((r) => r.end === 'goal').length / n,
    endByTurnLimit: done.filter((r) => r.end === 'turn_limit').length / n,
    endCounts: {
      bankruptcy: done.filter((r) => r.end === 'bankruptcy').length,
      goal: done.filter((r) => r.end === 'goal').length,
      turn_limit: done.filter((r) => r.end === 'turn_limit').length,
      stuck,
    },
    avgBankruptcies: avg((r) => r.bankruptcies),
    gamesWithBankruptcy: done.filter((r) => r.bankruptcies > 0).length / n,
    bankruptcyGames: done.filter((r) => r.bankruptcies > 0).length,
    avgTollsPerGame: Math.round(avg((r) => r.tollsPaid)),
    avgTradesProposed: avg((r) => r.tradesProposed),
    avgTradesAccepted: avg((r) => r.tradesAccepted),
    avgMonopolies: avg((r) => r.monopolies),
    avgHousesAtEnd: avg((r) => r.housesAtEnd),
    avgRentPerGame: Math.round(avg((r) => r.rentTotal)),
    avgWinnerShare: avg((r) => r.winnerShare),
    seatWinRate: seatWins.map((w) => w / n),
    seatWins,
    landingsPerGame: landings.map((x) => x / Math.max(1, records.length)),
    landing,
    rentByGroup,
    targets: {
      decisionRate: decisionRate >= TARGET_DECISION_RATE,
      noColdDistrict: rentByGroup.every((g) => !g.cold),
      noStuckGames: stuck === 0,
    },
  };
}


/** What the map editor shows after a balance check. */
export interface SimSummary {
  games: number;
  avgRounds: number;
  /** Share of dice moves with two or more destinations, 0..1. */
  decisionRate: number;
  /** Average options on decision moves. */
  avgOptions: number;
  /** Game counts per ending. */
  ends: { bankruptcy: number; goal: number; turn_limit: number; stuck: number };
  /** Wins per seat index. */
  seatWins: number[];
  /** Games with at least one bankruptcy. */
  bankruptcyGames: number;
  rentPerGame: number;
  tollsPerGame: number;
  /** Tile id → average landings per game. */
  landings: Record<string, number>;
  /** District id → average rent per game. */
  districtRent: Record<string, number>;
  coldDistricts: string[];
  /** Short findings in Chinese. */
  notes: string[];
}

const pct0 = (x: number) => `${Math.round(x * 100)}%`;

/** Short Chinese findings for a report: what looks off and which knob to turn. */
export function simNotes(map: CompiledMap, r: SimReport): string[] {
  const notes: string[] = [];
  const finished = r.games - r.stuck;
  if (r.stuck > 0) notes.push(`有 ${r.stuck} 局卡住没下完：${r.errors[0] ?? '原因不明'}`);
  if (finished === 0) return notes;

  if (map.junctionIds.length === 0) notes.push('地图没有岔路口，全程不用选路');
  else if (map.junctionIds.length <= 2) {
    // Few junctions is a deliberate choice (beginner maps), so this is information, not a problem.
    notes.push(`只有 ${map.junctionIds.length} 个岔路口，${pct0(r.decisionRate)} 的掷骰需要选路，适合新手`);
  } else if (r.decisionRate < TARGET_DECISION_RATE) {
    notes.push(`选择率 ${pct0(r.decisionRate)}，低于 ${pct0(TARGET_DECISION_RATE)}`);
  }

  const limitShare = r.endByTurnLimit;
  if (r.options.turnLimit > 0 && limitShare > 0.6) {
    notes.push(`${pct0(limitShare)} 的对局拖到 ${r.options.turnLimit} 轮上限，节奏偏慢：可调高 rentScale 或降低胜利目标`);
  }
  if (r.avgRounds < 6) notes.push(`平均 ${r.avgRounds.toFixed(1)} 轮就结束，太快：可调低 rentScale 或提高起始资金`);

  if (finished >= 40 && r.seatWinRate.length > 1) {
    const best = Math.max(...r.seatWinRate);
    const worst = Math.min(...r.seatWinRate);
    if (best - worst > 0.1) {
      const seat = r.seatWinRate.indexOf(best) + 1;
      notes.push(`${seat} 号位胜率 ${pct0(best)}，比最低的座位高 ${Math.round((best - worst) * 100)} 个百分点`);
    }
  }

  const cold = r.rentByGroup.filter((g) => g.cold).map((g) => g.name);
  if (cold.length) notes.push(`冷门区：${cold.join('、')}（收到的租金不到应得份额的 40%）`);
  if (r.avgWinnerShare > 0.6) notes.push(`赢家平均握有全场 ${pct0(r.avgWinnerShare)} 的净资产，强弱差距偏大`);
  if (notes.length === 0) notes.push('没发现明显问题');
  return notes;
}

/** Runs a balance check and condenses it for the editor. */
export function simulateMap(
  map: CompiledMap,
  opts: SimOptions,
  onProgress?: (done: number, total: number) => void
): SimSummary {
  const r = runSimulation(map, opts, onProgress);
  const landings: Record<string, number> = {};
  map.tiles.forEach((t) => {
    landings[t.id] = r.landingsPerGame[t.index] ?? 0;
  });
  const districtRent: Record<string, number> = {};
  for (const g of r.rentByGroup) if (!g.group.startsWith('#')) districtRent[g.group] = g.rentPerGame;
  return {
    games: r.games,
    avgRounds: r.avgRounds,
    decisionRate: r.decisionRate,
    avgOptions: r.avgOptionsWhenChoosing,
    ends: r.endCounts,
    seatWins: r.seatWins,
    bankruptcyGames: r.bankruptcyGames,
    rentPerGame: r.avgRentPerGame,
    tollsPerGame: r.avgTollsPerGame,
    landings,
    districtRent,
    coldDistricts: r.rentByGroup.filter((g) => g.cold && !g.group.startsWith('#')).map((g) => g.group),
    notes: simNotes(map, r),
  };
}

const BUILD_MODE_TEXT = { set: '集齐全区才能盖', revisit: '停到自己地产上加盖', both: '集齐全区或停留加盖' } as const;

/** One line describing house rules that differ from the classic game, or null when classic. */
export function describeHouseRules(rules: Required<MapHouseRules>): string | null {
  const parts: string[] = [];
  if (rules.buildMode !== DEFAULT_HOUSE_RULES.buildMode) {
    parts.push(`${BUILD_MODE_TEXT[rules.buildMode]}（停留加盖最多 ${rules.revisitMaxLevel === 5 ? '到酒店' : `${rules.revisitMaxLevel} 栋`}）`);
  }
  if (rules.rentInJail !== DEFAULT_HOUSE_RULES.rentInJail) parts.push('坐牢不收租');
  if (rules.doubleStartOnLanding !== DEFAULT_HOUSE_RULES.doubleStartOnLanding) parts.push('正好停在起点领双倍');
  if (rules.auctionOnDecline !== DEFAULT_HOUSE_RULES.auctionOnDecline) parts.push('不买不拍卖');
  return parts.length ? parts.join('，') : null;
}
