import type { CompiledMap, CompiledTile, MapCard, MapDeckType, MapHouseRules } from './map/types.js';
import { MAP_DECK_TYPES } from './map/types.js';
import { DEFAULT_HOUSE_RULES, MAX_BUILD_LEVEL, mergeHouseRules } from './map/economy.js';
import type {
  ClientIntent,
  DebtContext,
  EngineResult,
  LogType,
  MoveOption,
  Player,
  PublicRoomState,
  RoomSettings,
  RoomSettingsPatch,
  RoomState,
  TradeDraft,
  TradeTerms,
} from './types.js';

export interface EngineDeps {
  rollDice?: () => [number, number];
  now?: () => number;
  shuffle?: <T>(arr: T[]) => T[];
}

export const MAX_CONSECUTIVE_DOUBLES = 3;
/** Longest trail kept per player (for no-U-turn and backward card moves). */
export const TRAIL_CAP = 64;
/** Default round limit for new rooms; 0 would mean unlimited. */
export const DEFAULT_TURN_LIMIT = 20;

export const DEFAULT_SETTINGS: RoomSettings = {
  startingCash: 1500,
  turnTimeoutSec: 45,
  auctionMode: 'OPEN',
  auctionTimeoutSec: 15,
  freeParkingJackpot: false,
  mapId: '',
  turnLimit: DEFAULT_TURN_LIMIT,
  goalNetWorth: 0,
  houseRules: { ...DEFAULT_HOUSE_RULES },
  visibility: 'public',
};

/**
 * Settings for a new room on `map`: the map's starting cash, goal and house rules, then any
 * overrides (house rules as a patch, validated and clamped).
 */
export function defaultSettingsForMap(map: CompiledMap, overrides?: RoomSettingsPatch): RoomSettings {
  const { houseRules: housePatch, ...rest } = overrides ?? {};
  return {
    ...DEFAULT_SETTINGS,
    startingCash: map.rules.startCash,
    goalNetWorth: map.rules.goalNetWorth ?? 0,
    ...rest,
    houseRules: mergeHouseRules(map.rules.houseRules, housePatch),
    mapId: map.id,
  };
}

/** The house rules in force: the room's, else the map's (states built before house rules). */
export function houseRulesOf(state: { settings?: RoomSettings }, map: CompiledMap): Required<MapHouseRules> {
  return state.settings?.houseRules ?? map.rules.houseRules;
}

/** Highest level a revisit upgrade may reach, or 0 when revisit upgrades are off. */
export function revisitCap(state: { settings?: RoomSettings }, map: CompiledMap): number {
  const rules = houseRulesOf(state, map);
  if (rules.buildMode === 'set') return 0;
  return Math.min(MAX_BUILD_LEVEL, rules.revisitMaxLevel);
}

function defaultRollDice(): [number, number] {
  const d1 = Math.floor(Math.random() * 6) + 1;
  const d2 = Math.floor(Math.random() * 6) + 1;
  return [d1, d2];
}

function defaultShuffle<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function uid(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

/* ------------------------------------------------------------------ */
/* Map helpers                                                         */
/* ------------------------------------------------------------------ */

export function tileAt(map: CompiledMap, index: number): CompiledTile | undefined {
  return Number.isInteger(index) ? map.tiles[index] : undefined;
}

export function startIndexOf(map: CompiledMap): number {
  return map.byId[map.startId]?.index ?? 0;
}

export function jailIndexOf(map: CompiledMap): number | null {
  return map.jailId ? map.byId[map.jailId]?.index ?? null : null;
}

function nextIndices(map: CompiledMap, index: number): number[] {
  const tile = map.tiles[index];
  if (!tile) return [];
  return tile.next.map((id) => map.byId[id].index);
}

function prevIndices(map: CompiledMap, index: number): number[] {
  const tile = map.tiles[index];
  if (!tile) return [];
  return tile.prev.map((id) => map.byId[id].index);
}

/**
 * Exits a mover may take from `index`, in next order, having arrived from `cameFrom`.
 * A U-turn is allowed only when it is the only way out.
 */
export function exitsFrom(map: CompiledMap, index: number, cameFrom: number | undefined): number[] {
  const all = nextIndices(map, index);
  if (cameFrom === undefined) return all;
  const forward = all.filter((n) => n !== cameFrom);
  return forward.length > 0 ? forward : all;
}

function lastOf<T>(arr: T[]): T | undefined {
  return arr.length ? arr[arr.length - 1] : undefined;
}

/** The default path: at each tile follow the first non-U-turn exit. */
export function defaultPath(map: CompiledMap, from: number, cameFrom: number | undefined, steps: number): number[] {
  const path: number[] = [];
  let cur = from;
  let prev = cameFrom;
  for (let s = 0; s < steps; s++) {
    const exits = exitsFrom(map, cur, prev);
    if (exits.length === 0) break;
    prev = cur;
    cur = exits[0];
    path.push(cur);
  }
  return path;
}

/**
 * Every destination reachable in exactly `steps` steps from the player's tile (no U-turns),
 * one option per destination. options[0] is the default path's destination (next[0] at every
 * tile). For each destination the kept path prefers passing start, then the lowest toll total,
 * then the first found in default order.
 */
export function listMoveOptions(
  state: RoomState,
  map: CompiledMap,
  playerId: string,
  steps: number
): MoveOption[] {
  const player = getPlayerById(state, playerId);
  if (!player || steps <= 0) return [];
  return listMoveOptionsFrom(map, player.position, lastOf(player.trail), steps, (idx) => passTollOwed(state, map, idx, playerId)?.amount ?? 0);
}

interface PathLabel {
  path: number[];
  /** Exit index taken at each step; lexicographic order = default (DFS) order. */
  key: number[];
  passesStart: boolean;
  toll: number;
}

function lexLess(a: number[], b: number[]): boolean {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i] !== b[i]) return a[i] < b[i];
  }
  return a.length < b.length;
}

function betterLabel(a: PathLabel, b: PathLabel): boolean {
  if (a.passesStart !== b.passesStart) return a.passesStart;
  if (a.toll !== b.toll) return a.toll < b.toll;
  return lexLess(a.key, b.key);
}

/**
 * Exact enumeration without listing every path: a layered search over (tile, came-from) states.
 * Each state keeps its best path with and without a start pass (enough to stay exact under the
 * preference order) plus the smallest default-order key, which sorts the destinations.
 */
export function listMoveOptionsFrom(
  map: CompiledMap,
  from: number,
  cameFrom: number | undefined,
  steps: number,
  /** What the mover owes an owner for passing a tile (not for the tile it stops on). */
  passTollAt: (tileIndex: number) => number = () => 0
): MoveOption[] {
  if (steps <= 0) return [];
  const start = startIndexOf(map);
  type StateEntry = { tile: number; best: [PathLabel | null, PathLabel | null]; minKey: number[] };
  let layer = new Map<string, StateEntry & { prev: number | undefined }>();
  layer.set(`${from}:${cameFrom ?? -1}`, {
    tile: from,
    prev: cameFrom,
    best: [{ path: [], key: [], passesStart: false, toll: 0 }, null],
    minKey: [],
  });

  for (let s = 0; s < steps; s++) {
    const next = new Map<string, StateEntry & { prev: number | undefined }>();
    for (const entry of layer.values()) {
      const exits = exitsFrom(map, entry.tile, entry.prev);
      exits.forEach((n, j) => {
        const k = `${n}:${entry.tile}`;
        let target = next.get(k);
        const minKey = [...entry.minKey, j];
        if (!target) {
          target = { tile: n, prev: entry.tile, best: [null, null], minKey };
          next.set(k, target);
        } else if (lexLess(minKey, target.minKey)) {
          target.minKey = minKey;
        }
        const t = map.tiles[n];
        const fee = (t?.type === 'toll' ? t.fee ?? 0 : 0) + (s < steps - 1 ? passTollAt(n) : 0);
        for (const label of entry.best) {
          if (!label) continue;
          const extended: PathLabel = {
            path: [...label.path, n],
            key: [...label.key, j],
            passesStart: label.passesStart || n === start,
            toll: label.toll + fee,
          };
          const slot = extended.passesStart ? 1 : 0;
          const cur = target.best[slot];
          if (!cur || betterLabel(extended, cur)) target.best[slot] = extended;
        }
      });
    }
    layer = next;
  }

  const byDest = new Map<number, { best: PathLabel; minKey: number[] }>();
  for (const entry of layer.values()) {
    for (const label of entry.best) {
      if (!label) continue;
      const cur = byDest.get(entry.tile);
      if (!cur) {
        byDest.set(entry.tile, { best: label, minKey: entry.minKey });
        continue;
      }
      if (betterLabel(label, cur.best)) cur.best = label;
      if (lexLess(entry.minKey, cur.minKey)) cur.minKey = entry.minKey;
    }
  }

  return [...byDest.entries()]
    .sort((a, b) => (lexLess(a[1].minKey, b[1].minKey) ? -1 : lexLess(b[1].minKey, a[1].minKey) ? 1 : 0))
    .map(([to, { best }]) => ({ to, path: best.path, passesStart: best.passesStart, tollTotal: best.toll }));
}

/**
 * Shortest path (no U-turns) from the player's tile to any tile that satisfies `isTarget`.
 * Ties go to the first found in next order. Returns null when nothing matches.
 */
function shortestPathTo(
  map: CompiledMap,
  from: number,
  cameFrom: number | undefined,
  isTarget: (idx: number) => boolean
): number[] | null {
  type Node = { tile: number; prev: number | undefined; parent: number };
  const nodes: Node[] = [{ tile: from, prev: cameFrom, parent: -1 }];
  const seen = new Set<string>([`${from}:${cameFrom ?? -1}`]);
  for (let head = 0; head < nodes.length; head++) {
    const node = nodes[head];
    if (head > 0 && isTarget(node.tile)) {
      const path: number[] = [];
      for (let k = head; k > 0; k = nodes[k].parent) path.push(nodes[k].tile);
      return path.reverse();
    }
    for (const n of exitsFrom(map, node.tile, node.prev)) {
      const key = `${n}:${node.tile}`;
      if (seen.has(key)) continue;
      seen.add(key);
      nodes.push({ tile: n, prev: node.tile, parent: head });
    }
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Room setup                                                          */
/* ------------------------------------------------------------------ */

export type NewPlayerBase = Omit<
  Player,
  | 'cash'
  | 'position'
  | 'trail'
  | 'inJail'
  | 'jailTurns'
  | 'getOutOfJailCards'
  | 'bankrupt'
  | 'doublesCount'
  | 'rolledDoublesThisTurn'
  | 'autoPilot'
>;

/** A fresh player standing on the map's start tile. */
export function createPlayer(map: CompiledMap, base: NewPlayerBase, startingCash: number): Player {
  return {
    ...base,
    cash: startingCash,
    position: startIndexOf(map),
    trail: [],
    inJail: false,
    jailTurns: 0,
    getOutOfJailCards: 0,
    bankrupt: false,
    doublesCount: 0,
    rolledDoublesThisTurn: false,
    autoPilot: false,
  };
}

function deckIds(map: CompiledMap): Record<MapDeckType, string[]> {
  return {
    chance: map.decks.chance.map((c) => c.id),
    fate: map.decks.fate.map((c) => c.id),
  };
}

export function createInitialRoomState(
  roomCode: string,
  hostPlayer: NewPlayerBase,
  map: CompiledMap,
  settings?: RoomSettingsPatch,
  now: number = Date.now()
): RoomState {
  const mergedSettings = defaultSettingsForMap(map, settings);
  return {
    roomCode,
    phase: 'WAITING',
    pendingAction: null,
    pendingTileIndex: null,
    debt: null,
    auction: null,
    trade: null,
    players: [createPlayer(map, hostPlayer, mergedSettings.startingCash)],
    currentPlayerIndex: 0,
    properties: {},
    decks: deckIds(map),
    lastDice: null,
    lastCard: null,
    pendingMove: null,
    lastMove: null,
    moveSeq: 0,
    pendingMoveModifiers: null,
    turnEndsAt: null,
    winnerId: null,
    endReason: null,
    settings: mergedSettings,
    logs: [
      {
        id: uid('log'),
        timestamp: now,
        type: 'INFO',
        message: `${hostPlayer.name} 创建了房间 ${roomCode}`,
      },
    ],
    freeParkingPot: 0,
    turnNumber: 1,
    round: 1,
    createdAt: now,
    lastActivityAt: now,
  };
}

/**
 * Points a waiting room at another map: resets positions, decks and (unless the host
 * set a custom amount) everyone's starting cash and the net-worth goal.
 */
export function switchRoomMap(state: RoomState, map: CompiledMap, previous: CompiledMap | null): void {
  const usedMapCash = !previous || state.settings.startingCash === previous.rules.startCash;
  const usedMapGoal = !previous || (state.settings.goalNetWorth ?? 0) === (previous.rules.goalNetWorth ?? 0);
  state.settings.mapId = map.id;
  if (usedMapCash) state.settings.startingCash = map.rules.startCash;
  if (usedMapGoal) state.settings.goalNetWorth = map.rules.goalNetWorth ?? 0;
  state.settings.houseRules = { ...map.rules.houseRules };
  state.decks = deckIds(map);
  state.properties = {};
  for (const p of state.players) {
    p.position = startIndexOf(map);
    p.trail = [];
    p.cash = state.settings.startingCash;
  }
}

export function sanitizeRoomState(state: RoomState, viewerPlayerId?: string): PublicRoomState {
  return {
    ...state,
    players: state.players.map(({ token: _token, ...pub }) => pub),
    auction: state.auction
      ? {
          tileIndex: state.auction.tileIndex,
          mode: state.auction.mode,
          highestBid: state.auction.highestBid,
          highestBidderId: state.auction.highestBidderId,
          passedPlayerIds: state.auction.passedPlayerIds,
          sealedSubmittedIds: state.auction.sealedSubmittedIds,
          endsAt: state.auction.endsAt,
          startedByPlayerId: state.auction.startedByPlayerId,
        }
      : null,
    youPlayerId: viewerPlayerId,
  };
}

function addLog(state: RoomState, type: LogType, message: string, now: number): void {
  state.logs.push({ id: uid('log'), timestamp: now, type, message });
  if (state.logs.length > 80) {
    state.logs = state.logs.slice(-80);
  }
}

/* ------------------------------------------------------------------ */
/* Queries                                                             */
/* ------------------------------------------------------------------ */

export function getCurrentPlayer(state: RoomState): Player {
  return state.players[state.currentPlayerIndex];
}

export function getActivePlayers(state: RoomState): Player[] {
  return state.players.filter((p) => !p.bankrupt);
}

export function getPlayerById(state: RoomState, playerId: string): Player | undefined {
  return state.players.find((p) => p.id === playerId);
}

function districtTileIndices(map: CompiledMap, districtId: string): number[] {
  const d = map.districts.find((x) => x.id === districtId);
  return d ? d.tileIds.map((id) => map.byId[id].index) : [];
}

export function hasDistrictMonopoly(
  state: Pick<RoomState, 'properties'>,
  map: CompiledMap,
  districtId: string,
  playerId: string
): boolean {
  const tiles = districtTileIndices(map, districtId);
  return tiles.length > 0 && tiles.every((idx) => state.properties[idx]?.ownerId === playerId);
}

export function hasAnyMortgagedInDistrict(
  state: Pick<RoomState, 'properties'>,
  map: CompiledMap,
  districtId: string
): boolean {
  return districtTileIndices(map, districtId).some((idx) => state.properties[idx]?.mortgaged);
}

export function hasAnyHousesInDistrict(
  state: Pick<RoomState, 'properties'>,
  map: CompiledMap,
  districtId: string
): boolean {
  return districtTileIndices(map, districtId).some((idx) => (state.properties[idx]?.houses ?? 0) > 0);
}

/**
 * Buildings that stop a lot from being mortgaged or traded: its own houses, or, when its owner
 * holds the whole district, houses anywhere in the district (the classic rule). Houses that
 * other players built on their own lots under a revisit house rule do not block it.
 */
export function lotHasBlockingBuildings(
  state: Pick<RoomState, 'properties'>,
  map: CompiledMap,
  tileIndex: number
): boolean {
  const own = state.properties[tileIndex];
  if (!own) return false;
  if (own.houses > 0) return true;
  const district = map.tiles[tileIndex]?.district;
  if (!district) return false;
  return hasDistrictMonopoly(state, map, district, own.ownerId) && hasAnyHousesInDistrict(state, map, district);
}

/** Cash the player could raise by selling every house and mortgaging every lot. */
export function getPropertyMaxLiquidationValue(
  state: Pick<RoomState, 'properties'>,
  map: CompiledMap,
  playerId: string
): number {
  let total = 0;
  for (const [idxStr, own] of Object.entries(state.properties)) {
    if (own.ownerId !== playerId) continue;
    const tile = map.tiles[Number(idxStr)];
    if (!tile) continue;
    if (own.houses > 0 && tile.houseCost) total += own.houses * Math.floor(tile.houseCost / 2);
    if (!own.mortgaged && tile.price) total += Math.floor(tile.price / 2);
  }
  return total;
}

/**
 * Asset value: cash, plus each lot at its price (half if mortgaged), plus houses at cost.
 * Decides the round-limit winner and the net-worth goal. Building does not lower it, so racing
 * for the goal rewards development. getPropertyMaxLiquidationValue is the separate
 * "what could I raise right now" figure used for debts.
 */
export function getPlayerNetWorth(
  state: Pick<RoomState, 'properties' | 'players'>,
  map: CompiledMap,
  playerId: string
): number {
  const player = state.players.find((p) => p.id === playerId);
  if (!player || player.bankrupt) return 0;
  let total = player.cash;
  for (const [idxStr, own] of Object.entries(state.properties)) {
    if (own.ownerId !== playerId) continue;
    const tile = map.tiles[Number(idxStr)];
    if (!tile) continue;
    if (tile.price) total += own.mortgaged ? Math.floor(tile.price / 2) : tile.price;
    if (own.houses > 0 && tile.houseCost) total += own.houses * tile.houseCost;
  }
  return total;
}

/** Mortgage value (half price) and redemption cost (110% of that) of a tile. */
export function mortgageValueOf(tile: CompiledTile): number {
  return Math.floor((tile.price ?? 0) / 2);
}

export function redeemCostOf(tile: CompiledTile): number {
  return Math.ceil(((tile.price ?? 0) / 2) * 1.1);
}

/**
 * What `moverId` pays for passing (not stopping on) tile `tileIndex`: its passToll, doubled when
 * the owner holds the whole district. Nothing when the tile is unowned, the mover's own, or
 * mortgaged, or when the owner is bankrupt or in jail and the house rules waive rent there.
 */
export function passTollOwed(
  state: Pick<RoomState, 'properties' | 'players'> & { settings?: RoomSettings },
  map: CompiledMap,
  tileIndex: number,
  moverId: string
): { ownerId: string; amount: number } | null {
  const tile = map.tiles[tileIndex];
  const own = state.properties[tileIndex];
  if (!tile?.passToll || !own || own.ownerId === moverId || own.mortgaged) return null;
  const owner = state.players.find((p) => p.id === own.ownerId);
  if (!owner || owner.bankrupt) return null;
  if (owner.inJail && !houseRulesOf(state, map).rentInJail) return null;
  const monopoly = tile.district ? hasDistrictMonopoly(state, map, tile.district, own.ownerId) : false;
  return { ownerId: own.ownerId, amount: tile.passToll * (monopoly ? 2 : 1) };
}

export function calculateRent(
  state: Pick<RoomState, 'properties' | 'players'> & { settings?: RoomSettings },
  map: CompiledMap,
  tileIndex: number,
  diceTotal: number,
  options?: RoomState['pendingMoveModifiers']
): { amount: number; reason?: string } {
  const own = state.properties[tileIndex];
  if (!own) return { amount: 0 };
  if (own.mortgaged) return { amount: 0, reason: '该地产已抵押' };

  const owner = state.players.find((p) => p.id === own.ownerId);
  if (!owner || owner.bankrupt) return { amount: 0 };
  if (owner.inJail && !houseRulesOf(state, map).rentInJail) {
    return { amount: 0, reason: `房主 ${owner.name} 正在服刑，免收租金` };
  }

  const tile = map.tiles[tileIndex];
  if (!tile || !tile.rent) return { amount: 0 };

  if (tile.type === 'property') {
    const mult = options?.rentMultiplier ?? 1;
    if (own.houses > 0) {
      return { amount: (tile.rent[own.houses] ?? tile.rent[tile.rent.length - 1]) * mult };
    }
    const base = tile.rent[0];
    const monopoly = tile.district ? hasDistrictMonopoly(state, map, tile.district, own.ownerId) : false;
    return { amount: (monopoly ? base * 2 : base) * mult };
  }

  if (tile.type === 'transit') {
    const owned = map.transitIds.filter((id) => {
      const o = state.properties[map.byId[id].index];
      return o?.ownerId === own.ownerId && !o.mortgaged;
    }).length;
    const baseRent = tile.rent[Math.max(0, owned - 1)] ?? tile.rent[0];
    const mult = options?.stationMultiplier ?? options?.rentMultiplier ?? 1;
    return { amount: baseRent * mult };
  }

  if (tile.type === 'utility') {
    if (options?.overrideUtilityMultiplier) {
      return { amount: diceTotal * options.overrideUtilityMultiplier };
    }
    const owned = map.utilityIds.filter((id) => {
      const o = state.properties[map.byId[id].index];
      return o?.ownerId === own.ownerId && !o.mortgaged;
    }).length;
    const mult = tile.rent[Math.max(0, owned - 1)] ?? tile.rent[0];
    return { amount: diceTotal * mult };
  }

  return { amount: 0 };
}

/* ------------------------------------------------------------------ */
/* Movement and money                                                  */
/* ------------------------------------------------------------------ */

function pushTrail(player: Player, idx: number): void {
  player.trail.push(idx);
  if (player.trail.length > TRAIL_CAP) player.trail.splice(0, player.trail.length - TRAIL_CAP);
}

function sendPlayerToJail(state: RoomState, map: CompiledMap, player: Player, now: number): void {
  const jail = jailIndexOf(map);
  if (jail === null) {
    addLog(state, 'JAIL', `${player.name} 本应入狱，但地图上没有监狱，原地停留`, now);
    return;
  }
  player.position = jail;
  player.trail = [];
  player.inJail = true;
  player.jailTurns = 0;
  player.doublesCount = 0;
  player.rolledDoublesThisTurn = false;
}

function chargePlayer(
  state: RoomState,
  debtor: Player,
  creditorId: string | 'BANK',
  amount: number,
  reason: string,
  postDebtTransition: DebtContext['postDebtTransition'],
  now: number,
  resumeDice?: [number, number]
): boolean {
  if (amount <= 0) return true;
  if (debtor.cash >= amount) {
    debtor.cash -= amount;
    if (creditorId === 'BANK') {
      if (state.settings.freeParkingJackpot) state.freeParkingPot += amount;
      addLog(state, 'INFO', `${debtor.name} 向银行支付了 $${amount}（${reason}）`, now);
    } else {
      const creditor = getPlayerById(state, creditorId);
      if (creditor) {
        creditor.cash += amount;
        addLog(state, 'RENT', `${debtor.name} 向 ${creditor.name} 支付了 $${amount}（${reason}）`, now);
      }
    }
    return true;
  }

  state.phase = 'ACTION_PENDING';
  state.pendingAction = 'DEBT_SETTLEMENT';
  state.pendingTileIndex = null;
  state.debt = { debtorId: debtor.id, creditorId, amount, reason, postDebtTransition, resumeDice };
  const creditorLabel = creditorId === 'BANK' ? '银行' : getPlayerById(state, creditorId)?.name ?? '债权人';
  addLog(state, 'BANKRUPT', `${debtor.name} 现金不足，需向 ${creditorLabel} 筹集 $${amount}（${reason}）`, now);
  return false;
}

/**
 * Walks `path` (forward). Pays the start bonus when allowed, charges tolls on every toll
 * tile passed or landed on, records the animation, and leaves the phase in MOVING —
 * or in a RESOLVE_LANDING debt when a toll cannot be paid.
 */
function walkPath(
  state: RoomState,
  map: CompiledMap,
  player: Player,
  path: number[],
  collectStart: boolean,
  now: number
): void {
  const from = player.position;
  const start = startIndexOf(map);
  let passedStart = false;
  let tolls = 0;
  const tollNames: string[] = [];
  // Owners of the chokepoints passed on the way (not the tile stopped on), in the order met.
  const passTolls = new Map<string, { amount: number; names: string[] }>();
  path.forEach((idx, i) => {
    pushTrail(player, player.position);
    player.position = idx;
    if (idx === start && collectStart) passedStart = true;
    const t = map.tiles[idx];
    if (t?.type === 'toll' && (t.fee ?? 0) > 0) {
      tolls += t.fee ?? 0;
      tollNames.push(t.name);
    }
    const owed = i < path.length - 1 ? passTollOwed(state, map, idx, player.id) : null;
    if (owed && t) {
      const entry = passTolls.get(owed.ownerId) ?? { amount: 0, names: [] };
      entry.amount += owed.amount;
      entry.names.push(t.name);
      passTolls.set(owed.ownerId, entry);
    }
  });

  if (passedStart) {
    const startName = map.byId[map.startId]?.name ?? '起点';
    const exact = path.length > 0 && path[path.length - 1] === start && houseRulesOf(state, map).doubleStartOnLanding;
    const bonus = map.rules.passStartBonus * (exact ? 2 : 1);
    player.cash += bonus;
    addLog(
      state,
      'INFO',
      exact ? `${player.name} 正好停在${startName}，领取双倍奖励 $${bonus}` : `${player.name} 经过${startName}，领取 $${bonus}`,
      now
    );
  }

  state.moveSeq += 1;
  state.lastMove = {
    playerId: player.id,
    from,
    to: player.position,
    steps: [...path],
    passedGo: passedStart,
    seq: state.moveSeq,
  };
  state.phase = 'MOVING';

  if (tolls > 0) {
    const reason = `过路费：${tollNames.join('、')}`;
    chargePlayer(state, player, 'BANK', tolls, reason, 'RESOLVE_LANDING', now);
  }
  // One debt at a time: once a toll cannot be paid, the tolls still due on this walk are waived.
  const owners = [...passTolls.entries()];
  for (let k = 0; k < owners.length; k++) {
    if (state.debt) {
      const waived = owners.slice(k).map(([id]) => getPlayerById(state, id)?.name ?? '地主');
      addLog(state, 'INFO', `${player.name} 已无力支付，免付给 ${waived.join('、')} 的过路费`, now);
      break;
    }
    const [ownerId, { amount, names }] = owners[k];
    chargePlayer(state, player, ownerId, amount, `过路费：${names.join('、')}`, 'RESOLVE_LANDING', now);
  }
}

/** Walks back along the trail (then against the graph if the trail runs out). */
function walkBack(state: RoomState, map: CompiledMap, player: Player, steps: number, now: number): void {
  const from = player.position;
  const path: number[] = [];
  for (let s = 0; s < steps; s++) {
    const back = player.trail.pop();
    let target: number | undefined = back;
    if (target === undefined) {
      const prevs = prevIndices(map, player.position);
      target = prevs[0];
    }
    if (target === undefined) break;
    player.position = target;
    path.push(target);
  }
  state.moveSeq += 1;
  state.lastMove = { playerId: player.id, from, to: player.position, steps: path, passedGo: false, seq: state.moveSeq };
  state.phase = 'MOVING';
  if (path.length === 0) {
    addLog(state, 'INFO', `${player.name} 无路可退，原地不动`, now);
  }
}

/**
 * Starts a dice move: asks for a destination when the roll can end on more than one tile,
 * otherwise walks straight away.
 */
function beginDiceMove(state: RoomState, map: CompiledMap, player: Player, steps: number, now: number): void {
  const options = listMoveOptions(state, map, player.id, steps);
  if (options.length === 0) {
    state.phase = 'TURN_END';
    addLog(state, 'INFO', `${player.name} 无路可走，原地停留`, now);
    return;
  }
  if (options.length === 1) {
    state.pendingMove = null;
    walkPath(state, map, player, options[0].path, true, now);
    return;
  }
  state.pendingMove = { steps, options, collectStart: true };
  state.phase = 'CHOOSING_PATH';
  addLog(state, 'INFO', `${player.name} 走 ${steps} 步，有 ${options.length} 个落点可选`, now);
}

function advanceTurn(state: RoomState, map: CompiledMap, now: number): RoomState['phase'] {
  const active = getActivePlayers(state);
  if (active.length <= 1) {
    state.winnerId = active[0]?.id ?? null;
    state.endReason = 'LAST_STANDING';
    state.phase = 'GAME_OVER';
    state.turnEndsAt = null;
    if (active[0]) addLog(state, 'WIN', `${active[0].name} 成为最后赢家，赢得本局胜利！`, now);
    return 'GAME_OVER';
  }

  const curr = getCurrentPlayer(state);
  curr.doublesCount = 0;
  curr.rolledDoublesThisTurn = false;

  const goal = state.settings.goalNetWorth ?? 0;
  if (goal > 0 && !curr.bankrupt) {
    const worth = getPlayerNetWorth(state, map, curr.id);
    if (worth >= goal) {
      state.winnerId = curr.id;
      state.endReason = 'GOAL';
      state.phase = 'GAME_OVER';
      state.turnEndsAt = null;
      state.pendingMove = null;
      addLog(state, 'WIN', `${curr.name} 净资产达到 $${worth}（目标 $${goal}），赢得本局胜利！`, now);
      return 'GAME_OVER';
    }
  }

  const prevIdx = state.currentPlayerIndex;
  let nextIdx = prevIdx;
  for (let i = 0; i < state.players.length; i++) {
    nextIdx = (nextIdx + 1) % state.players.length;
    if (!state.players[nextIdx].bankrupt) break;
  }

  if (nextIdx <= prevIdx) {
    state.round += 1;
    if (state.settings.turnLimit > 0 && state.round > state.settings.turnLimit) {
      return finishByNetWorth(state, map, now);
    }
  }

  state.currentPlayerIndex = nextIdx;
  state.turnNumber += 1;
  state.tradeProposalsThisTurn = 0;
  state.phase = 'ROLLING';
  state.pendingAction = null;
  state.pendingTileIndex = null;
  state.pendingMove = null;
  state.lastCard = null;
  refreshTurnTimer(state, now);
  return 'ROLLING';
}

function finishByNetWorth(state: RoomState, map: CompiledMap, now: number): 'GAME_OVER' {
  const ranked = getActivePlayers(state)
    .map((p) => ({ p, worth: getPlayerNetWorth(state, map, p.id) }))
    .sort((a, b) => b.worth - a.worth || b.p.cash - a.p.cash);
  const winner = ranked[0];
  state.round = state.settings.turnLimit;
  state.winnerId = winner?.p.id ?? null;
  state.endReason = 'ROUND_LIMIT';
  state.phase = 'GAME_OVER';
  state.turnEndsAt = null;
  state.pendingMove = null;
  if (winner) {
    addLog(
      state,
      'WIN',
      `${state.settings.turnLimit} 轮结束！${winner.p.name} 以净资产 $${winner.worth} 夺得第一`,
      now
    );
  }
  return 'GAME_OVER';
}

export function refreshTurnTimer(state: RoomState, now: number): void {
  if (state.phase === 'WAITING' || state.phase === 'GAME_OVER') {
    state.turnEndsAt = null;
    return;
  }
  if (state.phase === 'AUCTION' && state.auction) {
    state.turnEndsAt = state.auction.endsAt;
    return;
  }
  state.turnEndsAt = now + state.settings.turnTimeoutSec * 1000;
}

/* ------------------------------------------------------------------ */
/* Cards and landing                                                   */
/* ------------------------------------------------------------------ */

function drawCard(state: RoomState, map: CompiledMap, deck: MapDeckType): MapCard | null {
  const ids = state.decks[deck];
  if (!ids || ids.length === 0) return null;
  const cardId = ids.shift()!;
  ids.push(cardId);
  return map.decks[deck].find((c) => c.id === cardId) ?? null;
}

function resolveCardEffect(
  state: RoomState,
  map: CompiledMap,
  player: Player,
  deck: MapDeckType,
  card: MapCard,
  now: number
): void {
  state.lastCard = { deck, id: card.id, title: card.title, text: card.text };
  addLog(state, 'CARD', `${player.name} 抽到【${card.title}】：${card.text}`, now);

  const eff = card.effect;
  switch (eff.kind) {
    case 'gain': {
      player.cash += eff.amount;
      state.phase = 'TURN_END';
      break;
    }
    case 'pay': {
      const paid = chargePlayer(state, player, 'BANK', eff.amount, card.title, 'END_TURN', now);
      if (paid) state.phase = 'TURN_END';
      break;
    }
    case 'jail_free': {
      player.getOutOfJailCards += 1;
      state.phase = 'TURN_END';
      break;
    }
    case 'go_to_jail': {
      sendPlayerToJail(state, map, player, now);
      addLog(state, 'JAIL', `${player.name} 被直接送进${map.jailId ? map.byId[map.jailId].name : '监狱'}`, now);
      state.phase = 'TURN_END';
      break;
    }
    case 'move_to': {
      const target = map.byId[eff.tile]?.index;
      if (target === undefined) {
        state.phase = 'TURN_END';
        break;
      }
      if (target === player.position) {
        resolveLandingTile(state, map, player, now);
        break;
      }
      const path = shortestPathTo(map, player.position, lastOf(player.trail), (i) => i === target);
      if (!path) {
        state.phase = 'TURN_END';
        break;
      }
      walkPath(state, map, player, path, eff.collectStartBonus ?? true, now);
      break;
    }
    case 'move_steps': {
      if (eff.steps >= 0) {
        const path = defaultPath(map, player.position, lastOf(player.trail), eff.steps);
        walkPath(state, map, player, path, true, now);
      } else {
        walkBack(state, map, player, -eff.steps, now);
      }
      break;
    }
    case 'move_nearest': {
      const matches = (idx: number) => {
        const t = map.tiles[idx];
        if (!t) return false;
        if (eff.tileType && t.type !== eff.tileType) return false;
        if (eff.tag && !t.tags.includes(eff.tag)) return false;
        return true;
      };
      const path = shortestPathTo(map, player.position, lastOf(player.trail), matches);
      if (!path) {
        state.phase = 'TURN_END';
        break;
      }
      const landing = map.tiles[path[path.length - 1]];
      const mult = eff.rentMultiplier;
      if (mult && mult !== 1) {
        state.pendingMoveModifiers =
          landing.type === 'utility'
            ? { overrideUtilityMultiplier: mult }
            : landing.type === 'transit'
              ? { stationMultiplier: mult }
              : { rentMultiplier: mult };
      }
      walkPath(state, map, player, path, true, now);
      break;
    }
    case 'repairs': {
      let houses = 0;
      let hotels = 0;
      for (const own of Object.values(state.properties)) {
        if (own.ownerId !== player.id) continue;
        if (own.houses === 5) hotels += 1;
        else houses += own.houses;
      }
      const cost = houses * eff.perHouse + hotels * eff.perHotel;
      if (cost > 0) {
        const paid = chargePlayer(state, player, 'BANK', cost, card.title, 'END_TURN', now);
        if (paid) state.phase = 'TURN_END';
      } else {
        state.phase = 'TURN_END';
      }
      break;
    }
    case 'collect_from_each': {
      let collected = 0;
      for (const other of getActivePlayers(state)) {
        if (other.id === player.id) continue;
        const pay = Math.min(other.cash, eff.amount);
        other.cash -= pay;
        collected += pay;
      }
      player.cash += collected;
      addLog(state, 'CARD', `${player.name} 从其他玩家共收到 $${collected}`, now);
      state.phase = 'TURN_END';
      break;
    }
    case 'pay_each': {
      const others = getActivePlayers(state).filter((p) => p.id !== player.id);
      const total = others.length * eff.amount;
      if (player.cash >= total) {
        player.cash -= total;
        for (const o of others) o.cash += eff.amount;
        addLog(state, 'CARD', `${player.name} 向每位玩家支付了 $${eff.amount}`, now);
        state.phase = 'TURN_END';
      } else {
        chargePlayer(state, player, 'BANK', total, card.title, 'END_TURN', now);
      }
      break;
    }
  }
}

function resolveLandingTile(
  state: RoomState,
  map: CompiledMap,
  player: Player,
  now: number,
  modifiers?: RoomState['pendingMoveModifiers']
): void {
  const tile = map.tiles[player.position];
  const diceTotal = state.lastDice ? state.lastDice[0] + state.lastDice[1] : 7;
  if (!tile) {
    state.phase = 'TURN_END';
    return;
  }

  switch (tile.type) {
    case 'start':
    case 'jail':
    case 'toll': {
      state.phase = 'TURN_END';
      break;
    }
    case 'rest': {
      if (state.settings.freeParkingJackpot && state.freeParkingPot > 0) {
        const bonus = state.freeParkingPot;
        player.cash += bonus;
        state.freeParkingPot = 0;
        addLog(state, 'INFO', `${player.name} 在【${tile.name}】领取了奖池 $${bonus}！`, now);
      }
      state.phase = 'TURN_END';
      break;
    }
    case 'go_to_jail': {
      sendPlayerToJail(state, map, player, now);
      addLog(state, 'JAIL', `${player.name} 踩到【${tile.name}】，被关进${map.jailId ? map.byId[map.jailId].name : '监狱'}！`, now);
      state.phase = 'TURN_END';
      break;
    }
    case 'tax': {
      const paid = chargePlayer(state, player, 'BANK', tile.amount ?? 100, tile.name, 'END_TURN', now);
      if (paid) state.phase = 'TURN_END';
      break;
    }
    case 'chance':
    case 'fate': {
      const card = drawCard(state, map, tile.type);
      if (!card) {
        state.phase = 'TURN_END';
        break;
      }
      resolveCardEffect(state, map, player, tile.type, card, now);
      break;
    }
    case 'property':
    case 'transit':
    case 'utility': {
      const own = state.properties[tile.index];
      if (!own) {
        state.phase = 'ACTION_PENDING';
        state.pendingAction = 'BUY_OR_AUCTION';
        state.pendingTileIndex = tile.index;
        addLog(state, 'INFO', `${player.name} 到达无主地产【${tile.name}】（售价 $${tile.price}）`, now);
      } else if (own.ownerId === player.id) {
        const cap = revisitCap(state, map);
        if (tile.type === 'property' && tile.houseCost && !own.mortgaged && own.houses < cap) {
          state.phase = 'ACTION_PENDING';
          state.pendingAction = 'UPGRADE_OR_SKIP';
          state.pendingTileIndex = tile.index;
          addLog(state, 'INFO', `${player.name} 回到自己的【${tile.name}】，可以加盖一级（$${tile.houseCost}）`, now);
        } else {
          state.phase = 'TURN_END';
        }
      } else {
        const rentInfo = calculateRent(state, map, tile.index, diceTotal, modifiers);
        if (rentInfo.amount <= 0) {
          addLog(state, 'INFO', `${player.name} 经过【${tile.name}】，${rentInfo.reason ?? '无需支付租金'}`, now);
          state.phase = 'TURN_END';
        } else {
          const paid = chargePlayer(state, player, own.ownerId, rentInfo.amount, `${tile.name} 租金`, 'END_TURN', now);
          if (paid) state.phase = 'TURN_END';
        }
      }
      break;
    }
  }
}

/* ------------------------------------------------------------------ */
/* Auctions and trades                                                 */
/* ------------------------------------------------------------------ */

function startAuction(state: RoomState, map: CompiledMap, tileIndex: number, starterId: string, now: number): void {
  const tile = map.tiles[tileIndex];
  state.phase = 'AUCTION';
  state.pendingAction = null;
  state.pendingTileIndex = null;
  state.auction = {
    tileIndex,
    mode: state.settings.auctionMode,
    highestBid: 0,
    highestBidderId: null,
    passedPlayerIds: [],
    sealedBids: {},
    sealedSubmittedIds: [],
    endsAt: now + state.settings.auctionTimeoutSec * 1000,
    startedByPlayerId: starterId,
  };
  state.turnEndsAt = state.auction.endsAt;
  addLog(
    state,
    'AUCTION',
    `【${tile?.name ?? '地产'}】开启全员${state.settings.auctionMode === 'SEALED' ? '暗拍' : '公开竞拍'}！`,
    now
  );
}

function finalizeAuction(state: RoomState, map: CompiledMap, now: number): void {
  const auction = state.auction;
  if (!auction) return;

  const tileName = map.tiles[auction.tileIndex]?.name ?? '地产';
  let winnerId: string | null = null;
  let winningBid = 0;

  if (auction.mode === 'SEALED') {
    for (const pid of auction.sealedSubmittedIds) {
      const bid = auction.sealedBids[pid] ?? 0;
      const p = getPlayerById(state, pid);
      if (p && !p.bankrupt && p.cash >= bid && bid > winningBid) {
        winningBid = bid;
        winnerId = pid;
      }
    }
  } else {
    winnerId = auction.highestBidderId;
    winningBid = auction.highestBid;
  }

  if (winnerId && winningBid > 0) {
    const winner = getPlayerById(state, winnerId);
    if (winner && !winner.bankrupt && winner.cash >= winningBid) {
      winner.cash -= winningBid;
      state.properties[auction.tileIndex] = { ownerId: winner.id, houses: 0, mortgaged: false };
      addLog(state, 'AUCTION', `拍卖成交！${winner.name} 以 $${winningBid} 拍得【${tileName}】`, now);
    } else {
      addLog(state, 'AUCTION', `【${tileName}】无人成功履约，流拍归还银行`, now);
    }
  } else {
    addLog(state, 'AUCTION', `【${tileName}】无人出价，流拍归还银行`, now);
  }

  state.auction = null;
  state.phase = 'TURN_END';
  refreshTurnTimer(state, now);
}

/** One side of a trade for the log: 「$200 + 【北京】 + 出狱卡×1」. */
function tradeSide(map: CompiledMap, cash: number, properties: number[], jailCards: number): string {
  const parts: string[] = [];
  if (cash > 0) parts.push(`$${cash}`);
  for (const idx of properties) parts.push(`【${map.tiles[idx]?.name ?? `#${idx}`}】`);
  if (jailCards > 0) parts.push(`出狱卡×${jailCards}`);
  return parts.join(' + ');
}

/** What a round of a trade offers, for the log: 「给 $200，要 【上海】」. */
export function describeTradeTerms(map: CompiledMap, t: Omit<TradeTerms, 'round' | 'proposerId'>): string {
  const give = tradeSide(map, t.offerCash, t.offerProperties, t.offerJailCards) || '不给东西';
  const want = tradeSide(map, t.requestCash, t.requestProperties, t.requestJailCards) || '不要东西';
  return `给 ${give}，要 ${want}`;
}

function termsOf(trade: TradeTerms): TradeTerms {
  return {
    round: trade.round,
    proposerId: trade.proposerId,
    offerCash: trade.offerCash,
    offerProperties: [...trade.offerProperties],
    offerJailCards: trade.offerJailCards,
    requestCash: trade.requestCash,
    requestProperties: [...trade.requestProperties],
    requestJailCards: trade.requestJailCards,
  };
}

function validateTradeDraft(state: RoomState, map: CompiledMap, proposer: Player, draft: TradeDraft): string | null {
  const responder = getPlayerById(state, draft.responderId);
  if (!responder || responder.bankrupt) return '交易对象无效或已破产';
  if (responder.id === proposer.id) return '不能与自己交易';

  if (
    draft.offerCash < 0 ||
    draft.requestCash < 0 ||
    !Number.isInteger(draft.offerCash) ||
    !Number.isInteger(draft.requestCash)
  ) {
    return '交易金额必须为非负整数';
  }
  if (proposer.cash < draft.offerCash) return '你的现金不足以完成报价';
  if (responder.cash < draft.requestCash) return '对方现金不足以支付请求金额';

  if (
    draft.offerJailCards < 0 ||
    draft.requestJailCards < 0 ||
    proposer.getOutOfJailCards < draft.offerJailCards ||
    responder.getOutOfJailCards < draft.requestJailCards
  ) {
    return '出狱卡数量不足';
  }

  const hasOffer = draft.offerCash > 0 || draft.offerProperties.length > 0 || draft.offerJailCards > 0;
  const hasRequest = draft.requestCash > 0 || draft.requestProperties.length > 0 || draft.requestJailCards > 0;
  if (!hasOffer && !hasRequest) return '交易内容不能为空';

  const checkSide = (indices: number[], ownerId: string, missing: string): string | null => {
    for (const idx of indices) {
      const own = state.properties[idx];
      if (!own || own.ownerId !== ownerId) return missing;
      const tile = map.tiles[idx];
      if (tile && lotHasBlockingBuildings(state, map, idx)) {
        return own.houses > 0
          ? `【${tile.name}】上还有建筑，需先拆除房屋后再交易`
          : `【${tile.name}】所在的区仍有建筑，需先拆除房屋后再交易`;
      }
    }
    return null;
  };
  return (
    checkSide(draft.offerProperties, proposer.id, '你未拥有所选交易地产') ??
    checkSide(draft.requestProperties, responder.id, '对方未拥有所请求的地产')
  );
}

/* ------------------------------------------------------------------ */
/* Intents                                                             */
/* ------------------------------------------------------------------ */

/**
 * Applies one intent and returns a new state. The fifth argument is either a timestamp
 * or the deps object; `deps.now` (if given) wins over a plain timestamp.
 */
export function applyIntent(
  inputState: RoomState,
  map: CompiledMap,
  actorId: string,
  intent: ClientIntent,
  nowOrDeps?: number | EngineDeps,
  maybeDeps?: EngineDeps
): EngineResult {
  const deps: EngineDeps = (typeof nowOrDeps === 'object' ? nowOrDeps : maybeDeps) ?? {};
  const now = deps.now ? deps.now() : typeof nowOrDeps === 'number' ? nowOrDeps : Date.now();
  const rollDice = deps.rollDice ?? defaultRollDice;
  const shuffle = deps.shuffle ?? defaultShuffle;

  const state = structuredClone(inputState);

  const actor = getPlayerById(state, actorId);
  if (!actor) return { ok: false, error: '玩家不在当前房间中' };

  const current = getCurrentPlayer(state);
  const fail = (error: string): EngineResult => ({ ok: false, error });
  const succeed = (): EngineResult => {
    state.lastActivityAt = now;
    return { ok: true, state };
  };
  const tileOf = (index: number) => tileAt(map, index);
  const { jailBail, maxJailTurns } = map.rules;

  if (state.phase === 'GAME_OVER' && intent.type !== 'PLAY_AGAIN') {
    return fail('游戏已结束');
  }

  const isOwnManagePhase = () =>
    actor.id === current.id &&
    (state.phase === 'ROLLING' ||
      state.phase === 'TURN_END' ||
      (state.phase === 'ACTION_PENDING' &&
        state.pendingAction === 'DEBT_SETTLEMENT' &&
        state.debt?.debtorId === actor.id));

  switch (intent.type) {
    case 'START_GAME': {
      if (state.phase !== 'WAITING') return fail('游戏已经开始');
      if (!actor.isHost) return fail('只有房主可以开始游戏');
      if (state.players.length < 2) return fail('至少需要 2 名玩家（可添加 AI 补位）');
      if (state.settings.mapId && state.settings.mapId !== map.id) return fail('房间地图与服务器不一致，请重新选择地图');

      for (const deck of MAP_DECK_TYPES) state.decks[deck] = shuffle(map.decks[deck].map((c) => c.id));
      for (const p of state.players) {
        p.cash = state.settings.startingCash;
        p.position = startIndexOf(map);
        p.trail = [];
        p.inJail = false;
        p.jailTurns = 0;
        p.getOutOfJailCards = 0;
        p.bankrupt = false;
        p.doublesCount = 0;
        p.rolledDoublesThisTurn = false;
      }
      state.properties = {};
      state.currentPlayerIndex = 0;
      state.phase = 'ROLLING';
      state.turnNumber = 1;
      state.round = 1;
      state.pendingMove = null;
      refreshTurnTimer(state, now);
      addLog(state, 'INFO', `游戏开始！地图【${map.name}】，由 ${state.players[0].name} 先手行动`, now);
      return succeed();
    }

    case 'PLAY_AGAIN': {
      if (state.phase !== 'GAME_OVER') return fail('当前对局尚未结束');
      if (!actor.isHost) return fail('只有房主可以发起再来一局');

      state.phase = 'WAITING';
      state.pendingAction = null;
      state.pendingTileIndex = null;
      state.pendingMove = null;
      state.pendingMoveModifiers = null;
      state.debt = null;
      state.auction = null;
      state.trade = null;
      state.properties = {};
      state.decks = deckIds(map);
      state.lastDice = null;
      state.lastCard = null;
      state.lastMove = null;
      state.winnerId = null;
      state.endReason = null;
      state.freeParkingPot = 0;
      state.turnNumber = 1;
      state.round = 1;
      state.currentPlayerIndex = 0;
      state.turnEndsAt = null;
      for (const p of state.players) {
        p.cash = state.settings.startingCash;
        p.position = startIndexOf(map);
        p.trail = [];
        p.inJail = false;
        p.jailTurns = 0;
        p.getOutOfJailCards = 0;
        p.bankrupt = false;
        p.doublesCount = 0;
        p.rolledDoublesThisTurn = false;
      }
      addLog(state, 'INFO', '房主重置了房间，准备开始新一局', now);
      return succeed();
    }

    case 'PAY_JAIL_BAIL': {
      if (state.phase !== 'ROLLING') return fail('当前阶段无法缴纳保释金');
      if (actor.id !== current.id) return fail('当前不是你的回合');
      if (!actor.inJail) return fail('你不在监狱中');
      if (actor.cash < jailBail) return fail(`现金不足 $${jailBail}`);

      actor.cash -= jailBail;
      if (state.settings.freeParkingJackpot) state.freeParkingPot += jailBail;
      actor.inJail = false;
      actor.jailTurns = 0;
      addLog(state, 'JAIL', `${actor.name} 支付 $${jailBail} 保释金出狱，请掷骰子`, now);
      refreshTurnTimer(state, now);
      return succeed();
    }

    case 'USE_JAIL_CARD': {
      if (state.phase !== 'ROLLING') return fail('当前阶段无法使用出狱卡');
      if (actor.id !== current.id) return fail('当前不是你的回合');
      if (!actor.inJail) return fail('你不在监狱中');
      if (actor.getOutOfJailCards <= 0) return fail('你没有免费出狱卡');

      actor.getOutOfJailCards -= 1;
      actor.inJail = false;
      actor.jailTurns = 0;
      addLog(state, 'JAIL', `${actor.name} 使用了免费出狱卡，恢复自由！`, now);
      refreshTurnTimer(state, now);
      return succeed();
    }

    case 'ROLL_DICE': {
      const canBonusRollFromTurnEnd =
        state.phase === 'TURN_END' &&
        actor.rolledDoublesThisTurn &&
        !actor.inJail &&
        !actor.bankrupt;
      if (state.phase !== 'ROLLING' && !canBonusRollFromTurnEnd) {
        return fail('当前阶段不能掷骰子');
      }
      if (actor.id !== current.id) return fail('当前不是你的回合');
      if (canBonusRollFromTurnEnd) {
        actor.rolledDoublesThisTurn = false;
      }

      const [d1, d2] = rollDice();
      const total = d1 + d2;
      const isDoubles = d1 === d2;
      state.lastDice = [d1, d2];
      state.pendingMoveModifiers = null;

      addLog(state, 'ROLL', `${actor.name} 掷出了 ${d1} + ${d2} = ${total}${isDoubles ? '（豹子！）' : ''}`, now);

      if (actor.inJail) {
        if (isDoubles) {
          actor.inJail = false;
          actor.jailTurns = 0;
          actor.doublesCount = 0;
          actor.rolledDoublesThisTurn = false;
          addLog(state, 'JAIL', `${actor.name} 在狱中掷出豹子，成功越狱！`, now);
          beginDiceMove(state, map, actor, total, now);
          refreshTurnTimer(state, now);
          return succeed();
        }

        actor.jailTurns += 1;
        if (actor.jailTurns >= maxJailTurns) {
          if (actor.cash >= jailBail) {
            actor.cash -= jailBail;
            if (state.settings.freeParkingJackpot) state.freeParkingPot += jailBail;
            actor.inJail = false;
            actor.jailTurns = 0;
            actor.doublesCount = 0;
            actor.rolledDoublesThisTurn = false;
            addLog(state, 'JAIL', `${actor.name} 狱中第 ${maxJailTurns} 次未掷出豹子，强制缴纳 $${jailBail} 保释金并移动`, now);
            beginDiceMove(state, map, actor, total, now);
          } else {
            chargePlayer(state, actor, 'BANK', jailBail, `第 ${maxJailTurns} 次狱中强制保释金`, 'RESUME_JAIL_MOVE', now, [d1, d2]);
          }
          refreshTurnTimer(state, now);
          return succeed();
        }

        actor.rolledDoublesThisTurn = false;
        state.phase = 'TURN_END';
        addLog(state, 'JAIL', `${actor.name} 未掷出豹子，继续服刑（${actor.jailTurns}/${maxJailTurns}）`, now);
        refreshTurnTimer(state, now);
        return succeed();
      }

      if (isDoubles) {
        actor.doublesCount += 1;
        if (actor.doublesCount >= MAX_CONSECUTIVE_DOUBLES) {
          sendPlayerToJail(state, map, actor, now);
          state.phase = 'TURN_END';
          addLog(state, 'JAIL', `${actor.name} 连续 ${MAX_CONSECUTIVE_DOUBLES} 次掷出豹子，直接入狱！`, now);
          refreshTurnTimer(state, now);
          return succeed();
        }
        actor.rolledDoublesThisTurn = true;
      } else {
        actor.doublesCount = 0;
        actor.rolledDoublesThisTurn = false;
      }

      beginDiceMove(state, map, actor, total, now);
      refreshTurnTimer(state, now);
      return succeed();
    }

    case 'CHOOSE_PATH': {
      if (state.phase !== 'CHOOSING_PATH' || !state.pendingMove) return fail('当前不需要选择路线');
      if (actor.id !== current.id) return fail('当前不是你的回合');
      const option = Number.isInteger(intent.optionIndex) ? state.pendingMove.options[intent.optionIndex] : undefined;
      if (!option) return fail('无效的路线选项');

      const collectStart = state.pendingMove.collectStart;
      state.pendingMove = null;
      walkPath(state, map, actor, option.path, collectStart, now);
      refreshTurnTimer(state, now);
      return succeed();
    }

    case 'FINISH_MOVING': {
      if (state.phase !== 'MOVING') return fail('当前不在移动阶段');
      if (actor.id !== current.id) return fail('只有当前行动玩家可完成移动结算');

      const modifiers = state.pendingMoveModifiers ?? undefined;
      state.pendingMoveModifiers = null;
      resolveLandingTile(state, map, actor, now, modifiers);
      refreshTurnTimer(state, now);
      return succeed();
    }

    case 'BUY_PROPERTY': {
      if (state.phase !== 'ACTION_PENDING' || state.pendingAction !== 'BUY_OR_AUCTION') {
        return fail('当前没有可购买的地产');
      }
      if (actor.id !== current.id) return fail('当前不是你的回合');
      if (state.pendingTileIndex === null) return fail('目标地产无效');

      const tile = tileOf(state.pendingTileIndex);
      if (!tile) return fail('目标地产无效');
      const price = tile.price ?? 0;
      if (state.properties[tile.index]) return fail('该地产已有归属');
      if (actor.cash < price) {
        return fail(houseRulesOf(state, map).auctionOnDecline ? '现金不足以直接购买，请选择拍卖' : '现金不足，只能放弃购买');
      }

      actor.cash -= price;
      state.properties[tile.index] = { ownerId: actor.id, houses: 0, mortgaged: false };
      state.pendingAction = null;
      state.pendingTileIndex = null;
      state.phase = 'TURN_END';
      addLog(state, 'BUY', `${actor.name} 花费 $${price} 购入了【${tile.name}】`, now);
      refreshTurnTimer(state, now);
      return succeed();
    }

    case 'DECLINE_PROPERTY': {
      if (state.phase !== 'ACTION_PENDING' || state.pendingAction !== 'BUY_OR_AUCTION') {
        return fail('当前不在购买决策阶段');
      }
      if (actor.id !== current.id) return fail('当前不是你的回合');
      if (state.pendingTileIndex === null) return fail('目标地产无效');

      if (!houseRulesOf(state, map).auctionOnDecline) {
        const tile = tileOf(state.pendingTileIndex);
        state.pendingAction = null;
        state.pendingTileIndex = null;
        state.phase = 'TURN_END';
        addLog(state, 'INFO', `${actor.name} 放弃购买【${tile?.name ?? '地产'}】，这块地继续无主`, now);
        refreshTurnTimer(state, now);
        return succeed();
      }
      startAuction(state, map, state.pendingTileIndex, actor.id, now);
      return succeed();
    }

    case 'UPGRADE_PROPERTY': {
      if (state.phase !== 'ACTION_PENDING' || state.pendingAction !== 'UPGRADE_OR_SKIP') return fail('当前没有可加盖的地产');
      if (actor.id !== current.id) return fail('当前不是你的回合');
      if (state.pendingTileIndex === null) return fail('目标地产无效');
      const tile = tileOf(state.pendingTileIndex);
      if (!tile || tile.type !== 'property' || !tile.houseCost) return fail('该格子不能加盖');
      const own = state.properties[tile.index];
      if (!own || own.ownerId !== actor.id) return fail('你不是该地产的拥有者');
      if (own.mortgaged) return fail('已抵押的地产不能加盖');
      const cap = revisitCap(state, map);
      if (own.houses >= cap) return fail(`停留加盖最多到第 ${cap} 级`);
      if (actor.cash < tile.houseCost) return fail(`现金不足，加盖需要 $${tile.houseCost}`);

      actor.cash -= tile.houseCost;
      own.houses += 1;
      state.pendingAction = null;
      state.pendingTileIndex = null;
      state.phase = 'TURN_END';
      const label = own.houses === MAX_BUILD_LEVEL ? '酒店' : `第 ${own.houses} 栋房屋`;
      addLog(state, 'BUILD', `${actor.name} 花费 $${tile.houseCost} 在【${tile.name}】加盖了${label}`, now);
      refreshTurnTimer(state, now);
      return succeed();
    }

    case 'SKIP_UPGRADE': {
      if (state.phase !== 'ACTION_PENDING' || state.pendingAction !== 'UPGRADE_OR_SKIP') return fail('当前没有可加盖的地产');
      if (actor.id !== current.id) return fail('当前不是你的回合');
      state.pendingAction = null;
      state.pendingTileIndex = null;
      state.phase = 'TURN_END';
      refreshTurnTimer(state, now);
      return succeed();
    }

    case 'PLACE_BID': {
      if (state.phase !== 'AUCTION' || !state.auction) return fail('当前没有进行中的拍卖');
      if (actor.bankrupt) return fail('已破产玩家不能参与竞拍');

      const auction = state.auction;
      if (auction.passedPlayerIds.includes(actor.id)) return fail('你已放弃本轮竞拍');
      if (!Number.isInteger(intent.amount) || intent.amount < 1) return fail('出价必须为大于 0 的整数');
      if (actor.cash < intent.amount) return fail('出价不能超过你持有的现金');

      const activeCount = getActivePlayers(state).length;

      if (auction.mode === 'SEALED') {
        if (auction.sealedSubmittedIds.includes(actor.id)) return fail('暗拍每人仅限出价一次');
        auction.sealedBids[actor.id] = intent.amount;
        auction.sealedSubmittedIds.push(actor.id);
        addLog(state, 'AUCTION', `${actor.name} 已提交暗拍出价`, now);
        if (auction.sealedSubmittedIds.length + auction.passedPlayerIds.length >= activeCount) {
          finalizeAuction(state, map, now);
        }
        return succeed();
      }

      if (auction.highestBidderId !== null && intent.amount <= auction.highestBid) {
        return fail(`出价必须高于当前最高价 $${auction.highestBid}`);
      }
      if (auction.highestBidderId === actor.id) return fail('你当前已是最高出价者');

      auction.highestBid = intent.amount;
      auction.highestBidderId = actor.id;
      const minExtend = now + Math.min(state.settings.auctionTimeoutSec, 10) * 1000;
      if (auction.endsAt < minExtend) {
        auction.endsAt = minExtend;
        state.turnEndsAt = minExtend;
      }
      addLog(state, 'AUCTION', `${actor.name} 出价 $${intent.amount}`, now);

      const nonPassedNonLeader = getActivePlayers(state).filter(
        (p) => p.id !== auction.highestBidderId && !auction.passedPlayerIds.includes(p.id)
      );
      if (nonPassedNonLeader.length === 0) finalizeAuction(state, map, now);
      return succeed();
    }

    case 'PASS_AUCTION': {
      if (state.phase !== 'AUCTION' || !state.auction) return fail('当前没有进行中的拍卖');
      if (actor.bankrupt) return fail('已破产玩家无需放弃');

      const auction = state.auction;
      if (auction.passedPlayerIds.includes(actor.id)) return fail('你已经放弃过竞拍');
      if (auction.mode === 'OPEN' && auction.highestBidderId === actor.id) return fail('当前最高出价者不能放弃');
      if (auction.mode === 'SEALED' && auction.sealedSubmittedIds.includes(actor.id)) return fail('你已提交暗拍报价');

      auction.passedPlayerIds.push(actor.id);
      addLog(state, 'AUCTION', `${actor.name} 放弃了竞拍`, now);

      const active = getActivePlayers(state);
      if (auction.mode === 'SEALED') {
        if (auction.sealedSubmittedIds.length + auction.passedPlayerIds.length >= active.length) {
          finalizeAuction(state, map, now);
        }
      } else {
        const remainingOtherBidders = active.filter(
          (p) => p.id !== auction.highestBidderId && !auction.passedPlayerIds.includes(p.id)
        );
        if (
          (auction.highestBidderId !== null && remainingOtherBidders.length === 0) ||
          (auction.highestBidderId === null && auction.passedPlayerIds.length >= active.length)
        ) {
          finalizeAuction(state, map, now);
        }
      }
      return succeed();
    }

    case 'FINALIZE_AUCTION': {
      if (state.phase !== 'AUCTION' || !state.auction) return fail('当前没有进行中的拍卖');
      finalizeAuction(state, map, now);
      return succeed();
    }

    case 'BUILD_HOUSE': {
      if (actor.id !== current.id) return fail('只能在自己回合建造房屋');
      if (state.phase !== 'ROLLING' && state.phase !== 'TURN_END') return fail('当前阶段不能建造房屋');
      const tile = tileOf(intent.tileIndex);
      if (!tile || tile.type !== 'property' || !tile.district || !tile.houseCost) return fail('该格子不能建造房屋');
      if (houseRulesOf(state, map).buildMode === 'revisit') return fail('本局村规：只能在停到自己的地产时加盖');
      const own = state.properties[tile.index];
      if (!own || own.ownerId !== actor.id) return fail('你不是该地产的拥有者');
      if (!hasDistrictMonopoly(state, map, tile.district, actor.id)) return fail('需集齐该区全部地产才能建房');
      if (hasAnyMortgagedInDistrict(state, map, tile.district)) return fail('该区存在已抵押地产，无法建房');
      if (own.houses >= 5) return fail('该地产已建成酒店，无法继续加盖');

      const groupHouses = districtTileIndices(map, tile.district).map((idx) => state.properties[idx]?.houses ?? 0);
      if (own.houses > Math.min(...groupHouses)) return fail('必须均匀建造房屋，请先升级该区房屋更少的地块');
      if (actor.cash < tile.houseCost) return fail(`现金不足 $${tile.houseCost}`);

      actor.cash -= tile.houseCost;
      own.houses += 1;
      const label = own.houses === 5 ? '酒店' : `第 ${own.houses} 栋房屋`;
      addLog(state, 'BUILD', `${actor.name} 花费 $${tile.houseCost} 在【${tile.name}】建成了${label}`, now);
      return succeed();
    }

    case 'SELL_HOUSE': {
      if (!isOwnManagePhase()) return fail('当前阶段无法变卖房屋');
      const tile = tileOf(intent.tileIndex);
      if (!tile || tile.type !== 'property' || !tile.district || !tile.houseCost) return fail('该格子没有可拆房屋');
      const own = state.properties[tile.index];
      if (!own || own.ownerId !== actor.id) return fail('你不是该地产的拥有者');
      if (own.houses <= 0) return fail('该地产当前没有房屋');

      // Even selling applies to a full set; a lot built up by revisits sells one level at a time.
      if (hasDistrictMonopoly(state, map, tile.district, actor.id)) {
        const groupHouses = districtTileIndices(map, tile.district).map((idx) => state.properties[idx]?.houses ?? 0);
        if (own.houses < Math.max(...groupHouses)) return fail('必须均匀拆除房屋，请先拆除该区房屋最多的地块');
      }

      const refund = Math.floor(tile.houseCost / 2);
      own.houses -= 1;
      actor.cash += refund;
      addLog(state, 'BUILD', `${actor.name} 拆除了【${tile.name}】的一栋建筑，收回 $${refund}`, now);
      return succeed();
    }

    case 'MORTGAGE_PROPERTY': {
      if (!isOwnManagePhase()) return fail('当前阶段无法抵押地产');
      const tile = tileOf(intent.tileIndex);
      if (!tile) return fail('目标地产无效');
      const own = state.properties[tile.index];
      if (!own || own.ownerId !== actor.id) return fail('你不是该地产的拥有者');
      if (own.mortgaged) return fail('该地产已处于抵押状态');
      if (own.houses > 0) return fail('抵押前必须先拆除这块地上的房屋');
      if (lotHasBlockingBuildings(state, map, tile.index)) return fail('抵押前必须先清空该区的所有房屋');

      const value = mortgageValueOf(tile);
      own.mortgaged = true;
      actor.cash += value;
      addLog(state, 'BUILD', `${actor.name} 抵押了【${tile.name}】，获得 $${value}`, now);
      return succeed();
    }

    case 'UNMORTGAGE_PROPERTY': {
      if (actor.id !== current.id) return fail('只能在自己回合赎回地产');
      if (state.phase !== 'ROLLING' && state.phase !== 'TURN_END') return fail('当前阶段无法赎回地产');
      const tile = tileOf(intent.tileIndex);
      if (!tile) return fail('目标地产无效');
      const own = state.properties[tile.index];
      if (!own || own.ownerId !== actor.id) return fail('你不是该地产的拥有者');
      if (!own.mortgaged) return fail('该地产未被抵押');

      const cost = redeemCostOf(tile);
      if (actor.cash < cost) return fail(`现金不足，赎回需 $${cost}`);
      actor.cash -= cost;
      own.mortgaged = false;
      addLog(state, 'BUILD', `${actor.name} 支付 $${cost} 赎回了【${tile.name}】`, now);
      return succeed();
    }

    case 'PROPOSE_TRADE': {
      if (!isOwnManagePhase()) return fail('当前阶段不可发起交易');
      const err = validateTradeDraft(state, map, actor, intent.draft);
      if (err) return fail(err);

      const responder = getPlayerById(state, intent.draft.responderId)!;
      state.trade = {
        id: uid('trade'),
        proposerId: actor.id,
        responderId: responder.id,
        offerCash: intent.draft.offerCash,
        offerProperties: [...intent.draft.offerProperties],
        offerJailCards: intent.draft.offerJailCards,
        requestCash: intent.draft.requestCash,
        requestProperties: [...intent.draft.requestProperties],
        requestJailCards: intent.draft.requestJailCards,
        round: 1,
        history: [],
        returnPhase: state.phase,
        returnPendingAction: state.pendingAction,
      };
      state.phase = 'TRADING';
      state.tradeProposalsThisTurn = (state.tradeProposalsThisTurn ?? 0) + 1;
      addLog(state, 'TRADE', `${actor.name} 向 ${responder.name} 提议交易：${describeTradeTerms(map, state.trade)}`, now);
      refreshTurnTimer(state, now);
      return succeed();
    }

    case 'ACCEPT_TRADE': {
      if (state.phase !== 'TRADING' || !state.trade) return fail('当前没有待处理的交易');
      const trade = state.trade;
      if (actor.id !== trade.responderId) return fail('只有交易接收方可以同意交易');

      const proposer = getPlayerById(state, trade.proposerId);
      const responder = getPlayerById(state, trade.responderId);
      if (!proposer || !responder) return fail('交易双方状态异常');

      const err = validateTradeDraft(state, map, proposer, {
        responderId: responder.id,
        offerCash: trade.offerCash,
        offerProperties: trade.offerProperties,
        offerJailCards: trade.offerJailCards,
        requestCash: trade.requestCash,
        requestProperties: trade.requestProperties,
        requestJailCards: trade.requestJailCards,
      });
      if (err) return fail(err);

      proposer.cash = proposer.cash - trade.offerCash + trade.requestCash;
      responder.cash = responder.cash - trade.requestCash + trade.offerCash;
      proposer.getOutOfJailCards = proposer.getOutOfJailCards - trade.offerJailCards + trade.requestJailCards;
      responder.getOutOfJailCards = responder.getOutOfJailCards - trade.requestJailCards + trade.offerJailCards;
      for (const idx of trade.offerProperties) state.properties[idx].ownerId = responder.id;
      for (const idx of trade.requestProperties) state.properties[idx].ownerId = proposer.id;

      const give = tradeSide(map, trade.offerCash, trade.offerProperties, trade.offerJailCards) || '什么也没给';
      const get = tradeSide(map, trade.requestCash, trade.requestProperties, trade.requestJailCards) || '什么也没要';
      addLog(state, 'TRADE', `${responder.name} 接受了 ${proposer.name} 的报价，成交：${proposer.name} 给出 ${give}，换来 ${get}`, now);
      state.phase = trade.returnPhase;
      state.pendingAction = trade.returnPendingAction;
      state.trade = null;
      refreshTurnTimer(state, now);
      return succeed();
    }

    case 'REJECT_TRADE': {
      if (state.phase !== 'TRADING' || !state.trade) return fail('当前没有待处理的交易');
      const trade = state.trade;
      if (actor.id !== trade.responderId && actor.id !== trade.proposerId) return fail('你无权取消或拒绝该交易');

      const verb = actor.id === trade.proposerId ? '撤回了' : '拒绝了';
      addLog(state, 'TRADE', `${actor.name} ${verb}交易提案`, now);
      state.phase = trade.returnPhase;
      state.pendingAction = trade.returnPendingAction;
      state.trade = null;
      refreshTurnTimer(state, now);
      return succeed();
    }

    case 'COUNTER_TRADE': {
      if (state.phase !== 'TRADING' || !state.trade) return fail('当前没有待处理的交易');
      const trade = state.trade;
      if (actor.id !== trade.responderId) return fail('只有交易接收方可以提出反报价');
      if (intent.draft.responderId !== trade.proposerId) return fail('反报价对象必须是原发起人');

      const err = validateTradeDraft(state, map, actor, intent.draft);
      if (err) return fail(err);

      const nextResponder = getPlayerById(state, trade.proposerId)!;
      state.trade = {
        ...trade,
        proposerId: actor.id,
        responderId: nextResponder.id,
        offerCash: intent.draft.offerCash,
        offerProperties: [...intent.draft.offerProperties],
        offerJailCards: intent.draft.offerJailCards,
        requestCash: intent.draft.requestCash,
        requestProperties: [...intent.draft.requestProperties],
        requestJailCards: intent.draft.requestJailCards,
        round: trade.round + 1,
        history: [...(trade.history ?? []), termsOf(trade)],
      };
      addLog(state, 'TRADE', `${actor.name} 还价（第 ${state.trade.round} 轮）：${describeTradeTerms(map, state.trade)}`, now);
      refreshTurnTimer(state, now);
      return succeed();
    }

    case 'SETTLE_DEBT': {
      if (state.phase !== 'ACTION_PENDING' || state.pendingAction !== 'DEBT_SETTLEMENT' || !state.debt) {
        return fail('当前没有待偿还的债务');
      }
      const debt = state.debt;
      if (actor.id !== debt.debtorId) return fail('只有债务人可以确认偿债');
      if (actor.cash < debt.amount) {
        return fail(`现金仍不足 $${debt.amount}，请继续变卖房屋、抵押地产或发起交易`);
      }

      actor.cash -= debt.amount;
      if (debt.creditorId === 'BANK') {
        if (state.settings.freeParkingJackpot) state.freeParkingPot += debt.amount;
        addLog(state, 'INFO', `${actor.name} 筹足资金并向银行偿清 $${debt.amount}`, now);
      } else {
        const creditor = getPlayerById(state, debt.creditorId);
        if (creditor) {
          creditor.cash += debt.amount;
          addLog(state, 'RENT', `${actor.name} 筹足资金并向 ${creditor.name} 偿清 $${debt.amount}`, now);
        }
      }

      state.debt = null;
      state.pendingAction = null;

      if (debt.postDebtTransition === 'RESUME_JAIL_MOVE' && debt.resumeDice) {
        actor.inJail = false;
        actor.jailTurns = 0;
        actor.doublesCount = 0;
        actor.rolledDoublesThisTurn = false;
        beginDiceMove(state, map, actor, debt.resumeDice[0] + debt.resumeDice[1], now);
      } else if (debt.postDebtTransition === 'RESOLVE_LANDING') {
        const modifiers = state.pendingMoveModifiers ?? undefined;
        state.pendingMoveModifiers = null;
        resolveLandingTile(state, map, actor, now, modifiers);
      } else if (debt.postDebtTransition === 'GO_TO_JAIL') {
        sendPlayerToJail(state, map, actor, now);
        state.phase = 'TURN_END';
      } else {
        state.phase = 'TURN_END';
      }

      refreshTurnTimer(state, now);
      return succeed();
    }

    case 'DECLARE_BANKRUPTCY': {
      if (state.phase !== 'ACTION_PENDING' || state.pendingAction !== 'DEBT_SETTLEMENT' || !state.debt) {
        return fail('当前不在偿债结算状态');
      }
      const debt = state.debt;
      if (actor.id !== debt.debtorId) return fail('只有债务人可以宣告破产');

      let liquidatedHouseCash = 0;
      for (const [idxStr, own] of Object.entries(state.properties)) {
        if (own.ownerId !== actor.id || own.houses <= 0) continue;
        const tile = map.tiles[Number(idxStr)];
        liquidatedHouseCash += own.houses * Math.floor((tile?.houseCost ?? 0) / 2);
        own.houses = 0;
      }
      actor.cash += liquidatedHouseCash;

      if (debt.creditorId === 'BANK') {
        for (const [idxStr, own] of Object.entries(state.properties)) {
          if (own.ownerId === actor.id) delete state.properties[Number(idxStr)];
        }
        addLog(state, 'BANKRUPT', `${actor.name} 对银行宣告破产，名下所有地产回归无主状态！`, now);
      } else {
        const creditor = getPlayerById(state, debt.creditorId);
        let transferredCount = 0;
        if (creditor && !creditor.bankrupt) {
          creditor.cash += actor.cash;
          creditor.getOutOfJailCards += actor.getOutOfJailCards;
          for (const own of Object.values(state.properties)) {
            if (own.ownerId === actor.id) {
              own.ownerId = creditor.id;
              transferredCount += 1;
            }
          }
          addLog(state, 'BANKRUPT', `${actor.name} 向 ${creditor.name} 宣告破产，移交 $${actor.cash} 及 ${transferredCount} 块地产！`, now);
        }
      }

      actor.cash = 0;
      actor.getOutOfJailCards = 0;
      actor.bankrupt = true;
      actor.doublesCount = 0;
      actor.rolledDoublesThisTurn = false;
      state.debt = null;
      state.pendingAction = null;
      state.pendingTileIndex = null;
      state.pendingMove = null;
      state.pendingMoveModifiers = null;

      advanceTurn(state, map, now);
      return succeed();
    }

    case 'END_TURN': {
      if (state.phase !== 'TURN_END') return fail('当前阶段不能结束回合');
      if (actor.id !== current.id) return fail('当前不是你的回合');

      if (actor.rolledDoublesThisTurn && !actor.inJail && !actor.bankrupt) {
        actor.rolledDoublesThisTurn = false;
        state.phase = 'ROLLING';
        addLog(state, 'INFO', `${actor.name} 因掷出豹子获得额外行动机会！`, now);
        refreshTurnTimer(state, now);
        return succeed();
      }

      const nextPhase = advanceTurn(state, map, now);
      if (nextPhase !== 'GAME_OVER') {
        addLog(state, 'INFO', `轮到 ${getCurrentPlayer(state).name} 行动`, now);
      }
      return succeed();
    }
  }
}
