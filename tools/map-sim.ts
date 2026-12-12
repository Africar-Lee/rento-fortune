/**
 * Headless games with the server AI, to judge whether a map plays well.
 *
 *   npm run map:sim -- <file.map.json> [--games 200] [--players 4] [--turn-limit 30] [--seed 1] [--json]
 *
 * Reports average rounds, decision rate (share of dice moves with two or more destinations),
 * how games end, seat win rate, landing frequency and rent per district.
 * Exit codes: 0 ok, 1 the map has errors or a game got stuck, 2 usage or I/O problem.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  DEFAULT_TURN_LIMIT,
  applyIntent,
  calculateRent,
  createInitialRoomState,
  createPlayer,
  getPlayerNetWorth,
  validateMap,
} from '@rento/shared';
import type { ClientIntent, CompiledMap, EngineDeps, RoomState } from '@rento/shared';
import { chooseAIIntent } from '../server/src/aiPlayer.js';

const USAGE = `用法：
  npm run map:sim -- <地图文件.map.json> [--games 200] [--players 4] [--turn-limit ${DEFAULT_TURN_LIMIT}] [--goal 净资产] [--seed 1] [--json]
  --goal 覆盖地图的 rules.goalNetWorth（0 = 不设胜利目标）`;

/** Decision-rate target from the phase 2 brief. */
const TARGET_DECISION_RATE = 0.6;
/** A district earning less than this share of its lot-weighted fair share of rent counts as cold. */
const COLD_DISTRICT_RATIO = 0.4;
/** Safety valve: a game that needs more intents than this is reported as stuck. */
const MAX_INTENTS_PER_GAME = 40_000;

export interface SimOptions {
  games: number;
  players: number;
  turnLimit: number;
  seed: number;
  /** Net-worth goal; undefined = the map's rules.goalNetWorth, 0 = off. */
  goal?: number;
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

export interface SimReport {
  map: { id: string; name: string; tiles: number; districts: number; junctions: number; goalNetWorth: number };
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
  avgBankruptcies: number;
  gamesWithBankruptcy: number;
  avgTollsPerGame: number;
  avgTradesProposed: number;
  avgTradesAccepted: number;
  avgMonopolies: number;
  avgHousesAtEnd: number;
  avgRentPerGame: number;
  avgWinnerShare: number;
  seatWinRate: number[];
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
  opts: { players: number; turnLimit: number; goal?: number },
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
    avatarIcon: 'car',
    isAI: true,
    isHost: i === 0,
    connected: true,
  });

  const overrides = { turnLimit: opts.turnLimit, ...(opts.goal !== undefined ? { goalNetWorth: opts.goal } : {}) };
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

export function simulate(map: CompiledMap, opts: SimOptions): SimReport {
  const rng = mulberry32(opts.seed);
  const landings = new Array<number>(map.tiles.length).fill(0);
  const rent = new Map<string, number>();
  const records: GameRecord[] = [];
  for (let g = 0; g < opts.games; g++) records.push(simulateGame(map, opts, rng, landings, rent));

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
    avgBankruptcies: avg((r) => r.bankruptcies),
    gamesWithBankruptcy: done.filter((r) => r.bankruptcies > 0).length / n,
    avgTollsPerGame: Math.round(avg((r) => r.tollsPaid)),
    avgTradesProposed: avg((r) => r.tradesProposed),
    avgTradesAccepted: avg((r) => r.tradesAccepted),
    avgMonopolies: avg((r) => r.monopolies),
    avgHousesAtEnd: avg((r) => r.housesAtEnd),
    avgRentPerGame: Math.round(avg((r) => r.rentTotal)),
    avgWinnerShare: avg((r) => r.winnerShare),
    seatWinRate: seatWins.map((w) => w / n),
    landing,
    rentByGroup,
    targets: {
      decisionRate: decisionRate >= TARGET_DECISION_RATE,
      noColdDistrict: rentByGroup.every((g) => !g.cold),
      noStuckGames: stuck === 0,
    },
  };
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const mark = (ok: boolean) => (ok ? '达标' : '未达标');

function printReport(r: SimReport): void {
  const out: string[] = [];
  out.push(`地图 ${r.map.name}（${r.map.id}）：${r.map.tiles} 格，${r.map.districts} 区，${r.map.junctions} 个岔路口`);
  const goal = r.options.goal ?? r.map.goalNetWorth;
  out.push(
    `模拟 ${r.games} 局，${r.options.players} 名 AI，轮数上限 ${r.options.turnLimit || '无'}，` +
      `胜利目标 ${goal ? `$${goal}` : '无'}，种子 ${r.options.seed}`
  );
  if (r.stuck) out.push(`卡死 ${r.stuck} 局：${r.errors.join('；')}`);
  out.push('');
  out.push(`决策率        ${pct(r.decisionRate)}（目标 ≥ ${pct(TARGET_DECISION_RATE)}，${mark(r.targets.decisionRate)}）；有选择时平均 ${r.avgOptionsWhenChoosing.toFixed(2)} 个落点`);
  out.push(`平均轮数      ${r.avgRounds.toFixed(1)}（中位数 ${r.medianRounds}），平均 ${r.avgTurns.toFixed(0)} 个回合`);
  out.push(
    `结束方式      破产决出 ${pct(r.endByBankruptcy)}，达到目标 ${pct(r.endByGoal)}，到轮数上限 ${pct(r.endByTurnLimit)}`
  );
  out.push(`破产          平均每局 ${r.avgBankruptcies.toFixed(2)} 人，${pct(r.gamesWithBankruptcy)} 的对局有人破产`);
  out.push(`租金与过路费  平均每局租金 $${r.avgRentPerGame}，过路费 $${r.avgTollsPerGame}`);
  out.push(`胜负差距      赢家平均握有全场 ${pct(r.avgWinnerShare)} 的净资产（${r.options.players} 人平分为 ${pct(1 / r.options.players)}）`);
  out.push(`交易          平均每局提出 ${r.avgTradesProposed.toFixed(1)} 次，成交 ${r.avgTradesAccepted.toFixed(1)} 次；同时集齐的区最多 ${r.avgMonopolies.toFixed(1)} 个，终局房屋 ${r.avgHousesAtEnd.toFixed(1)} 栋`);
  out.push(`座位胜率      ${r.seatWinRate.map((w, i) => `${i + 1} 号 ${pct(w)}`).join('，')}`);
  out.push('');
  out.push('落点频率最高：');
  for (const t of r.landing.slice(0, 8)) out.push(`  ${pct(t.share).padStart(6)}  ${t.name}（${t.id}，${t.type}）`);
  out.push('落点频率最低：');
  for (const t of r.landing.slice(-8).reverse()) out.push(`  ${pct(t.share).padStart(6)}  ${t.name}（${t.id}，${t.type}）`);
  out.push('');
  out.push(`各区租金（每局平均）：${mark(r.targets.noColdDistrict)}`);
  for (const g of r.rentByGroup) {
    out.push(`  ${g.name.padEnd(8, '　')} ${String(g.lots).padStart(2)} 块  $${String(g.rentPerGame).padStart(5)}  ${pct(g.share).padStart(6)}${g.cold ? '  冷门' : ''}`);
  }
  process.stdout.write(`${out.join('\n')}\n`);
}

function parseArgs(argv: string[]): { file: string; opts: SimOptions; json: boolean } {
  let file = '';
  const opts: SimOptions = { games: 200, players: 4, turnLimit: DEFAULT_TURN_LIMIT, seed: 1 };
  let json = false;
  const num = (v: string | undefined, name: string, min: number, max: number) => {
    const x = Number(v);
    if (!Number.isInteger(x) || x < min || x > max) {
      process.stderr.write(`${name} 需要 ${min}–${max} 的整数\n${USAGE}\n`);
      process.exit(2);
    }
    return x;
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') json = true;
    else if (a === '--games') opts.games = num(argv[++i], '--games', 1, 100_000);
    else if (a === '--players') opts.players = num(argv[++i], '--players', 2, 6);
    else if (a === '--turn-limit') opts.turnLimit = num(argv[++i], '--turn-limit', 0, 1000);
    else if (a === '--seed') opts.seed = num(argv[++i], '--seed', 0, 2 ** 31);
    else if (a === '--goal') opts.goal = num(argv[++i], '--goal', 0, 10_000_000);
    else if (a.startsWith('-')) {
      process.stderr.write(`未知参数 ${a}\n${USAGE}\n`);
      process.exit(2);
    } else file = a;
  }
  if (!file) {
    process.stderr.write(`${USAGE}\n`);
    process.exit(2);
  }
  return { file, opts, json };
}

function main(): void {
  const { file, opts, json } = parseArgs(process.argv.slice(2));
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(path.resolve(file), 'utf8'));
  } catch (err) {
    process.stderr.write(`读取失败：${(err as Error).message}\n`);
    process.exit(2);
  }
  const result = validateMap(raw);
  if (!result.compiled) {
    process.stderr.write(`地图有 ${result.errorCount} 个错误，先运行 npm run map:check -- ${file}\n`);
    process.exit(1);
  }
  const report = simulate(result.compiled, opts);
  if (json) process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  else printReport(report);
  process.exit(report.stuck ? 1 : 0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main();
