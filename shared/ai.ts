/**
 * Computer players' policy. Pure and browser-safe: the server drives bots with it and the
 * map simulator (shared/sim.ts) runs whole games with it, in Node or in a browser worker.
 */
import {
  calculateRent,
  hasAnyHousesInDistrict,
  hasAnyMortgagedInDistrict,
  hasDistrictMonopoly,
  houseRulesOf,
  lotHasBlockingBuildings,
  redeemCostOf,
} from './engine.js';
import type { CompiledMap, CompiledTile } from './map/types.js';
import type { ClientIntent, MoveOption, Player, RoomState, TradeDraft } from './types.js';

/*
 * Tuning knobs. Money amounts scale with the map's starting cash so the AI plays the same way
 * on a rich or a poor map.
 */
/** Cash kept back after buying a lot, as a share of starting cash. */
const BUY_RESERVE_RATIO = 0.05;
/** Cash kept back after building, as a share of starting cash. */
const BUILD_RESERVE_RATIO = 0.08;
/** Cash kept back after a revisit upgrade, as a share of starting cash. */
const UPGRADE_RESERVE_RATIO = 0.1;
/** Cash kept back after redeeming a mortgage, as a share of starting cash. */
const REDEEM_RESERVE_RATIO = 0.2;
/** Value bonus for a lot that completes a district. */
const COMPLETES_DISTRICT_BONUS = 0.6;
/** Value bonus for a lot in a district the AI already has a foot in. */
const SAME_DISTRICT_BONUS = 0.2;
/** Sealed bids go in at this share of the estimated value. */
const SEALED_BID_RATIO = 0.85;
/** First open bid as a share of the list price. */
const OPENING_BID_RATIO = 0.4;
/** Open bids rise by this share of the list price. */
const BID_STEP_RATIO = 0.1;
/** Accept a trade when what comes in is worth at least this share of what goes out. */
const TRADE_ACCEPT_RATIO = 0.95;
/** Stay in jail (safe from rent) once fewer than this share of lots is still for sale. */
const JAIL_STAY_UNOWNED_RATIO = 0.2;
/** Path scoring: weight of a lot's value when the AI could buy it on landing. */
const PATH_BUY_WEIGHT = 0.5;
/** Path scoring: penalty for landing on go-to-jail, as a share of starting cash. */
const PATH_JAIL_PENALTY_RATIO = 0.15;
/** Path scoring: rent that would bankrupt the AI counts this many times over. */
const PATH_RUIN_MULTIPLIER = 3;
/** Extra value a responder puts on lots that would hand the proposer a complete district. */
const KINGMAKER_PREMIUM = 0.5;
/** The AI only chases districts it is at most this many lots short of. */
const TRADE_MAX_MISSING = 2;
/** A swap must leave the AI's new district worth at least this share of the one it gives away. */
const SWAP_MIN_VALUE_RATIO = 0.8;

function reserve(map: CompiledMap, ratio: number): number {
  return Math.round(map.rules.startCash * ratio);
}

function districtTiles(map: CompiledMap, districtId: string): CompiledTile[] {
  const d = map.districts.find((x) => x.id === districtId);
  return d ? d.tileIds.map((id) => map.byId[id]) : [];
}

function estimateTileValue(state: RoomState, map: CompiledMap, playerId: string, tileIndex: number): number {
  const tile = map.tiles[tileIndex];
  const price = tile?.price ?? 0;
  if (!tile?.district) return price;

  const group = districtTiles(map, tile.district);
  const ownedByMe = group.filter((t) => state.properties[t.index]?.ownerId === playerId).length;
  const ownedByOthers = group.filter((t) => state.properties[t.index] && state.properties[t.index].ownerId !== playerId).length;

  if (ownedByMe === group.length - 1 && ownedByOthers === 0) return Math.round(price * (1 + COMPLETES_DISTRICT_BONUS));
  if (ownedByMe > 0) return Math.round(price * (1 + SAME_DISTRICT_BONUS));
  return price;
}

function ownerOf(state: RoomState, tile: CompiledTile): string | undefined {
  return state.properties[tile.index]?.ownerId;
}

/** Hotel rent across a district: a rough measure of what owning all of it is worth. */
function districtPotential(map: CompiledMap, districtId: string): number {
  return districtTiles(map, districtId).reduce((sum, t) => sum + (t.rent?.[5] ?? 0), 0);
}

/** Whether `receiverId` would own every lot of the tile's district after receiving `incoming`. */
function completesFor(state: RoomState, map: CompiledMap, receiverId: string, tile: CompiledTile, incoming: number[]): boolean {
  if (!tile.district) return false;
  return districtTiles(map, tile.district).every(
    (t) => incoming.includes(t.index) || ownerOf(state, t) === receiverId
  );
}

/** What the responder thinks a lot it would give away is worth. */
function outgoingValue(state: RoomState, map: CompiledMap, giverId: string, receiverId: string, tileIndex: number, incoming: number[]): number {
  const tile = map.tiles[tileIndex];
  const own = estimateTileValue(state, map, giverId, tileIndex);
  const price = tile?.price ?? 0;
  const kingmaker = tile && completesFor(state, map, receiverId, tile, incoming) ? Math.round(price * (1 + KINGMAKER_PREMIUM)) : 0;
  const value = Math.max(own, kingmaker);
  return state.properties[tileIndex]?.mortgaged ? Math.floor(value / 2) : value;
}

/** What the receiver thinks a lot it would get is worth. */
function incomingValue(state: RoomState, map: CompiledMap, receiverId: string, tileIndex: number, incoming: number[]): number {
  const tile = map.tiles[tileIndex];
  const price = tile?.price ?? 0;
  const value = tile && completesFor(state, map, receiverId, tile, incoming)
    ? Math.round(price * (1 + COMPLETES_DISTRICT_BONUS))
    : estimateTileValue(state, map, receiverId, tileIndex);
  return state.properties[tileIndex]?.mortgaged ? Math.floor(value / 2) : value;
}

/** Whether the AI responder accepts `draft`-shaped terms coming from `proposerId`. */
export function evaluateTrade(state: RoomState, map: CompiledMap, responderId: string, proposerId: string, terms: Omit<TradeDraft, 'responderId'>): boolean {
  const jailCard = map.rules.jailBail;
  const incoming =
    terms.offerCash +
    terms.offerJailCards * jailCard +
    terms.offerProperties.reduce((sum, idx) => sum + incomingValue(state, map, responderId, idx, terms.offerProperties), 0);
  const outgoing =
    terms.requestCash +
    terms.requestJailCards * jailCard +
    terms.requestProperties.reduce((sum, idx) => sum + outgoingValue(state, map, responderId, proposerId, idx, terms.requestProperties), 0);
  return incoming >= outgoing * TRADE_ACCEPT_RATIO;
}

/**
 * A trade that completes one of the AI's districts: the missing lots must all belong to one
 * rival. Offers a swap that completes a rival district in return when that is a fair deal,
 * topped up with cash so an AI responder would accept.
 */
function findTradeProposal(state: RoomState, map: CompiledMap, me: Player): TradeDraft | null {
  if ((state.tradeProposalsThisTurn ?? 0) > 0) return null;
  const keep = reserve(map, BUILD_RESERVE_RATIO);
  let best: { draft: TradeDraft; potential: number } | null = null;

  for (const d of map.districts) {
    const tiles = districtTiles(map, d.id);
    const missing = tiles.filter((t) => ownerOf(state, t) !== me.id);
    if (missing.length === 0 || missing.length === tiles.length || missing.length > TRADE_MAX_MISSING) continue;
    const owners = new Set(missing.map((t) => ownerOf(state, t)));
    if (owners.size !== 1 || owners.has(undefined)) continue;
    const otherId = [...owners][0]!;
    const other = state.players.find((p) => p.id === otherId);
    if (!other || other.bankrupt) continue;
    if (hasAnyHousesInDistrict(state, map, d.id)) continue;
    const want = missing.map((t) => t.index);
    const potential = districtPotential(map, d.id);

    let give: number[] = [];
    for (const e of map.districts) {
      if (e.id === d.id || hasAnyHousesInDistrict(state, map, e.id)) continue;
      const et = districtTiles(map, e.id);
      const mineInE = et.filter((t) => ownerOf(state, t) === me.id);
      if (mineInE.length === 0 || mineInE.length > TRADE_MAX_MISSING) continue;
      const rivalHasRest = et.every((t) => ownerOf(state, t) === me.id || ownerOf(state, t) === otherId);
      if (!rivalHasRest || mineInE.length === et.length) continue;
      if (potential < districtPotential(map, e.id) * SWAP_MIN_VALUE_RATIO) continue;
      give = mineInE.map((t) => t.index);
      break;
    }

    const terms = { offerCash: 0, offerProperties: give, offerJailCards: 0, requestCash: 0, requestProperties: want, requestJailCards: 0 };
    const outgoing = want.reduce((sum, idx) => sum + outgoingValue(state, map, otherId, me.id, idx, want), 0);
    const incoming = give.reduce((sum, idx) => sum + incomingValue(state, map, otherId, idx, give), 0);
    terms.offerCash = Math.max(0, Math.ceil(outgoing * TRADE_ACCEPT_RATIO - incoming) + 1);
    if (give.length === 0 && terms.offerCash === 0) continue;
    const houseCost = tiles[0]?.houseCost ?? 0;
    if (me.cash - terms.offerCash < keep + houseCost) continue;

    if (!best || potential > best.potential) best = { draft: { responderId: otherId, ...terms }, potential };
  }
  return best?.draft ?? null;
}

function wantsToBuy(state: RoomState, map: CompiledMap, player: Player, tileIndex: number, cashAfterMove: number): boolean {
  const price = map.tiles[tileIndex]?.price ?? 0;
  if (cashAfterMove < price) return false;
  const completes = estimateTileValue(state, map, player.id, tileIndex) > price;
  return completes || cashAfterMove - price >= reserve(map, BUY_RESERVE_RATIO);
}

/** How good it is to end a move on `option` (higher is better). */
export function scoreMoveOption(state: RoomState, map: CompiledMap, player: Player, option: MoveOption, collectStart: boolean): number {
  const tile = map.tiles[option.to];
  if (!tile) return Number.NEGATIVE_INFINITY;
  let score = 0;
  let cash = player.cash - option.tollTotal;
  score -= option.tollTotal;
  if (option.passesStart && collectStart) {
    score += map.rules.passStartBonus;
    cash += map.rules.passStartBonus;
  }

  switch (tile.type) {
    case 'property':
    case 'transit':
    case 'utility': {
      const own = state.properties[tile.index];
      if (!own) {
        if (wantsToBuy(state, map, player, tile.index, cash)) {
          score += estimateTileValue(state, map, player.id, tile.index) * PATH_BUY_WEIGHT;
        }
      } else if (own.ownerId !== player.id) {
        const diceGuess = state.pendingMove?.steps ?? 7;
        const rent = calculateRent(state, map, tile.index, diceGuess).amount;
        score -= rent > cash ? rent * PATH_RUIN_MULTIPLIER : rent;
      }
      break;
    }
    case 'go_to_jail':
      score -= reserve(map, PATH_JAIL_PENALTY_RATIO);
      break;
    case 'tax':
      score -= tile.amount ?? 0;
      break;
    case 'rest':
      if (state.settings.freeParkingJackpot) score += state.freeParkingPot;
      break;
    default:
      break;
  }
  return score;
}

function chooseMoveOption(state: RoomState, map: CompiledMap, player: Player): number {
  const pending = state.pendingMove;
  if (!pending || pending.options.length === 0) return 0;
  let best = 0;
  let bestScore = Number.NEGATIVE_INFINITY;
  pending.options.forEach((option, i) => {
    const s = scoreMoveOption(state, map, player, option, pending.collectStart);
    if (s > bestScore) {
      bestScore = s;
      best = i;
    }
  });
  return best;
}

/**
 * The lot where one more house pays best, ignoring cash when `budget` is Infinity.
 * Returns the tile and its house cost.
 */
function bestBuildTarget(
  state: RoomState,
  map: CompiledMap,
  player: Player,
  budget: number
): { tile: number; cost: number } | null {
  let best: { tile: number; cost: number } | null = null;
  let bestScore = -1;

  for (const [idxStr, own] of Object.entries(state.properties)) {
    if (own.ownerId !== player.id) continue;
    const tile = map.tiles[Number(idxStr)];
    if (!tile || tile.type !== 'property' || !tile.district || !tile.houseCost) continue;
    if (houseRulesOf(state, map).buildMode === 'revisit') return null;
    if (!hasDistrictMonopoly(state, map, tile.district, player.id)) continue;
    if (hasAnyMortgagedInDistrict(state, map, tile.district)) continue;
    if (own.houses >= 5) continue;
    const minHouses = Math.min(...districtTiles(map, tile.district).map((t) => state.properties[t.index]?.houses ?? 0));
    if (own.houses > minHouses) continue;
    if (tile.houseCost > budget) continue;

    // Rent gained by this house; the jump to 3 houses usually pays best.
    const rent = tile.rent ?? [];
    const score = (rent[own.houses + 1] ?? 0) - (rent[own.houses] ?? 0);
    if (score > bestScore) {
      bestScore = score;
      best = { tile: tile.index, cost: tile.houseCost };
    }
  }
  return best;
}

function findBestHouseToBuild(state: RoomState, map: CompiledMap, player: Player): number | null {
  return bestBuildTarget(state, map, player, player.cash - reserve(map, BUILD_RESERVE_RATIO))?.tile ?? null;
}

/**
 * When a house is affordable only after mortgaging a stray lot (one outside any complete
 * district), returns that lot. Strong players fund houses this way.
 */
function findMortgageToFundHouse(state: RoomState, map: CompiledMap, player: Player): number | null {
  const target = bestBuildTarget(state, map, player, Number.POSITIVE_INFINITY);
  if (!target) return null;
  const keep = reserve(map, BUILD_RESERVE_RATIO);
  if (player.cash >= target.cost + keep) return null;
  const targetDistrict = map.tiles[target.tile]?.district;
  let pick: { index: number; value: number } | null = null;
  for (const [idxStr, own] of Object.entries(state.properties)) {
    if (own.ownerId !== player.id || own.mortgaged) continue;
    const tile = map.tiles[Number(idxStr)];
    if (!tile?.price) continue;
    if (tile.district && (tile.district === targetDistrict || hasDistrictMonopoly(state, map, tile.district, player.id))) continue;
    if (lotHasBlockingBuildings(state, map, tile.index)) continue;
    const value = Math.floor(tile.price / 2);
    if (player.cash + value < target.cost + keep) continue;
    if (!pick || value < pick.value) pick = { index: tile.index, value };
  }
  return pick?.index ?? null;
}

function findPropertyToUnmortgage(state: RoomState, map: CompiledMap, player: Player): number | null {
  const keep = reserve(map, REDEEM_RESERVE_RATIO);
  for (const [idxStr, own] of Object.entries(state.properties)) {
    if (own.ownerId !== player.id || !own.mortgaged) continue;
    const tile = map.tiles[Number(idxStr)];
    if (tile && player.cash >= redeemCostOf(tile) + keep) return tile.index;
  }
  return null;
}

function findHouseToSell(state: RoomState, map: CompiledMap, player: Player): number | null {
  for (const [idxStr, own] of Object.entries(state.properties)) {
    if (own.ownerId !== player.id || own.houses <= 0) continue;
    const tile = map.tiles[Number(idxStr)];
    if (!tile?.district) continue;
    // A lot built up by revisits (district not a full set) sells freely; a full set sells evenly.
    if (!hasDistrictMonopoly(state, map, tile.district, player.id)) return tile.index;
    const maxHouses = Math.max(...districtTiles(map, tile.district).map((t) => state.properties[t.index]?.houses ?? 0));
    if (own.houses >= maxHouses) return tile.index;
  }
  return null;
}

/** Mortgages lots outside complete districts first, cheapest first. */
function findPropertyToMortgage(state: RoomState, map: CompiledMap, player: Player): number | null {
  const candidates: Array<{ index: number; rank: number }> = [];
  for (const [idxStr, own] of Object.entries(state.properties)) {
    if (own.ownerId !== player.id || own.mortgaged) continue;
    const tile = map.tiles[Number(idxStr)];
    if (!tile) continue;
    if (lotHasBlockingBuildings(state, map, tile.index)) continue;
    const inMonopoly = tile.district ? hasDistrictMonopoly(state, map, tile.district, player.id) : false;
    candidates.push({ index: tile.index, rank: (inMonopoly ? 1e6 : 0) + (tile.price ?? 0) });
  }
  candidates.sort((a, b) => a.rank - b.rank);
  return candidates[0]?.index ?? null;
}

function ownableCount(map: CompiledMap): number {
  return map.tiles.filter((t) => t.type === 'property' || t.type === 'transit' || t.type === 'utility').length;
}

export function chooseAIIntent(state: RoomState, map: CompiledMap, playerId: string): ClientIntent | null {
  const player = state.players.find((p) => p.id === playerId);
  if (!player || player.bankrupt) return null;

  if (state.phase === 'AUCTION' && state.auction) {
    const auction = state.auction;
    if (auction.passedPlayerIds.includes(playerId)) return null;

    const tile = map.tiles[auction.tileIndex];
    const price = tile?.price ?? 0;
    const estValue = estimateTileValue(state, map, playerId, auction.tileIndex);
    const keep = reserve(map, BUY_RESERVE_RATIO);
    const maxBudget = Math.max(0, Math.min(estValue, player.cash - keep));

    if (auction.mode === 'SEALED') {
      if (auction.sealedSubmittedIds.includes(playerId)) return null;
      const bid = Math.round(estValue * SEALED_BID_RATIO);
      if (bid >= 1 && bid <= maxBudget) return { type: 'PLACE_BID', amount: bid };
      return { type: 'PASS_AUCTION' };
    }

    if (auction.highestBidderId === playerId) return null;
    const step = Math.max(1, Math.round(price * BID_STEP_RATIO));
    const nextBid =
      auction.highestBidderId === null ? Math.max(1, Math.floor(price * OPENING_BID_RATIO)) : auction.highestBid + step;
    if (nextBid <= maxBudget) return { type: 'PLACE_BID', amount: nextBid };
    return { type: 'PASS_AUCTION' };
  }

  if (state.phase === 'TRADING' && state.trade) {
    const trade = state.trade;
    if (trade.responderId !== playerId) return null;

    return evaluateTrade(state, map, playerId, trade.proposerId, trade) ? { type: 'ACCEPT_TRADE' } : { type: 'REJECT_TRADE' };
  }

  const current = state.players[state.currentPlayerIndex];
  if (current?.id !== playerId) return null;

  if (state.phase === 'ROLLING') {
    if (player.inJail) {
      if (player.getOutOfJailCards > 0) return { type: 'USE_JAIL_CARD' };
      const total = ownableCount(map);
      const unowned = total - Object.keys(state.properties).length;
      const worthLeaving = unowned >= total * JAIL_STAY_UNOWNED_RATIO;
      if (worthLeaving && player.cash >= map.rules.jailBail + reserve(map, BUILD_RESERVE_RATIO)) {
        return { type: 'PAY_JAIL_BAIL' };
      }
    }
    return { type: 'ROLL_DICE' };
  }

  if (state.phase === 'CHOOSING_PATH') {
    return { type: 'CHOOSE_PATH', optionIndex: chooseMoveOption(state, map, player) };
  }

  if (state.phase === 'MOVING') return { type: 'FINISH_MOVING' };

  if (state.phase === 'ACTION_PENDING') {
    if (state.pendingAction === 'BUY_OR_AUCTION' && state.pendingTileIndex !== null) {
      return wantsToBuy(state, map, player, state.pendingTileIndex, player.cash)
        ? { type: 'BUY_PROPERTY' }
        : { type: 'DECLINE_PROPERTY' };
    }

    if (state.pendingAction === 'UPGRADE_OR_SKIP' && state.pendingTileIndex !== null) {
      const cost = map.tiles[state.pendingTileIndex]?.houseCost ?? Number.POSITIVE_INFINITY;
      return player.cash - cost >= reserve(map, UPGRADE_RESERVE_RATIO) ? { type: 'UPGRADE_PROPERTY' } : { type: 'SKIP_UPGRADE' };
    }

    if (state.pendingAction === 'DEBT_SETTLEMENT' && state.debt?.debtorId === playerId) {
      if (player.cash >= state.debt.amount) return { type: 'SETTLE_DEBT' };
      const houseTile = findHouseToSell(state, map, player);
      if (houseTile !== null) return { type: 'SELL_HOUSE', tileIndex: houseTile };
      const mortgageTile = findPropertyToMortgage(state, map, player);
      if (mortgageTile !== null) return { type: 'MORTGAGE_PROPERTY', tileIndex: mortgageTile };
      return { type: 'DECLARE_BANKRUPTCY' };
    }
  }

  if (state.phase === 'TURN_END') {
    const draft = findTradeProposal(state, map, player);
    if (draft) return { type: 'PROPOSE_TRADE', draft };
    const buildTile = findBestHouseToBuild(state, map, player);
    if (buildTile !== null) return { type: 'BUILD_HOUSE', tileIndex: buildTile };
    const fundTile = findMortgageToFundHouse(state, map, player);
    if (fundTile !== null) return { type: 'MORTGAGE_PROPERTY', tileIndex: fundTile };
    const redeemTile = findPropertyToUnmortgage(state, map, player);
    if (redeemTile !== null) return { type: 'UNMORTGAGE_PROPERTY', tileIndex: redeemTile };
    return { type: 'END_TURN' };
  }

  return null;
}
