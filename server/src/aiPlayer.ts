import {
  COLOR_GROUP_TILES,
  JAIL_BAIL_AMOUNT,
  getTile,
  hasAnyHousesInGroup,
  hasAnyMortgagedInGroup,
  hasColorMonopoly,
} from '@rento/shared';
import type { ClientIntent, Player, RoomState } from '@rento/shared';

function estimateTileValue(state: RoomState, playerId: string, tileIndex: number): number {
  const tile = getTile(tileIndex);
  const price = tile.price ?? 100;
  if (!tile.colorGroup) return price;

  const group = COLOR_GROUP_TILES[tile.colorGroup];
  const ownedByMe = group.filter((idx) => state.properties[idx]?.ownerId === playerId).length;
  const ownedByOthers = group.filter(
    (idx) => state.properties[idx] && state.properties[idx].ownerId !== playerId
  ).length;

  if (ownedByMe === group.length - 1 && ownedByOthers === 0) {
    return Math.round(price * 1.6); // Completing monopoly
  }
  if (ownedByMe > 0) {
    return Math.round(price * 1.2);
  }
  return price;
}

function findBestHouseToBuild(state: RoomState, player: Player): number | null {
  let bestTile: number | null = null;
  let bestScore = -1;

  for (const [idxStr, own] of Object.entries(state.properties)) {
    if (own.ownerId !== player.id) continue;
    const tileIndex = Number(idxStr);
    const tile = getTile(tileIndex);
    if (tile.type !== 'PROPERTY' || !tile.colorGroup || !tile.houseCost) continue;
    if (!hasColorMonopoly(state, player.id, tile.colorGroup)) continue;
    if (hasAnyMortgagedInGroup(state, tile.colorGroup)) continue;
    if (own.houses >= 5) continue;

    const minHouses = Math.min(
      ...COLOR_GROUP_TILES[tile.colorGroup].map((i) => state.properties[i]?.houses ?? 0)
    );
    if (own.houses > minHouses) continue;

    // Keep at least $200 cash reserve when building
    if (player.cash < tile.houseCost + 200) continue;

    const score = (tile.price ?? 100) + (5 - own.houses) * 20;
    if (score > bestScore) {
      bestScore = score;
      bestTile = tileIndex;
    }
  }
  return bestTile;
}

function findPropertyToUnmortgage(state: RoomState, player: Player): number | null {
  for (const [idxStr, own] of Object.entries(state.properties)) {
    if (own.ownerId !== player.id || !own.mortgaged) continue;
    const tileIndex = Number(idxStr);
    const tile = getTile(tileIndex);
    const redeemCost = Math.ceil(((tile.price ?? 0) / 2) * 1.1);
    if (player.cash >= redeemCost + 300) {
      return tileIndex;
    }
  }
  return null;
}

function findHouseToSell(state: RoomState, player: Player): number | null {
  for (const [idxStr, own] of Object.entries(state.properties)) {
    if (own.ownerId !== player.id || own.houses <= 0) continue;
    const tileIndex = Number(idxStr);
    const tile = getTile(tileIndex);
    if (!tile.colorGroup) continue;
    const maxHouses = Math.max(
      ...COLOR_GROUP_TILES[tile.colorGroup].map((i) => state.properties[i]?.houses ?? 0)
    );
    if (own.houses >= maxHouses) {
      return tileIndex;
    }
  }
  return null;
}

function findPropertyToMortgage(state: RoomState, player: Player): number | null {
  for (const [idxStr, own] of Object.entries(state.properties)) {
    if (own.ownerId !== player.id || own.mortgaged) continue;
    const tileIndex = Number(idxStr);
    const tile = getTile(tileIndex);
    if (tile.colorGroup && hasAnyHousesInGroup(state, tile.colorGroup)) continue;
    return tileIndex;
  }
  return null;
}

export function chooseAIIntent(state: RoomState, playerId: string): ClientIntent | null {
  const player = state.players.find((p) => p.id === playerId);
  if (!player || player.bankrupt) return null;

  if (state.phase === 'AUCTION' && state.auction) {
    const auction = state.auction;
    if (auction.passedPlayerIds.includes(playerId)) return null;

    const tile = getTile(auction.tileIndex);
    const estValue = estimateTileValue(state, playerId, tile.index);
    const maxBudget = Math.min(player.cash, Math.max(10, Math.min(estValue, player.cash - 50)));

    if (auction.mode === 'SEALED') {
      if (auction.sealedSubmittedIds.includes(playerId)) return null;
      const bid = Math.min(player.cash, Math.round(estValue * 0.85));
      if (bid >= 10 && player.cash - bid >= 50) {
        return { type: 'PLACE_BID', amount: bid };
      }
      return { type: 'PASS_AUCTION' };
    }

    if (auction.highestBidderId === playerId) return null;
    const nextBid =
      auction.highestBidderId === null
        ? Math.min(player.cash, Math.max(10, Math.floor((tile.price ?? 100) * 0.4)))
        : auction.highestBid + 15;

    if (nextBid <= maxBudget && nextBid <= player.cash) {
      return { type: 'PLACE_BID', amount: nextBid };
    }
    return { type: 'PASS_AUCTION' };
  }

  if (state.phase === 'TRADING' && state.trade) {
    const trade = state.trade;
    if (trade.responderId !== playerId) return null;

    const valueProperties = (indices: number[], receiverId: string) =>
      indices.reduce((sum, idx) => {
        const own = state.properties[idx];
        const base = estimateTileValue(state, receiverId, idx);
        return sum + (own?.mortgaged ? Math.floor(base * 0.5) : base);
      }, 0);

    const incoming =
      trade.offerCash +
      trade.offerJailCards * 45 +
      valueProperties(trade.offerProperties, playerId);
    const outgoing =
      trade.requestCash +
      trade.requestJailCards * 45 +
      valueProperties(trade.requestProperties, playerId);

    if (incoming >= outgoing * 0.95) {
      return { type: 'ACCEPT_TRADE' };
    }
    return { type: 'REJECT_TRADE' };
  }

  const current = state.players[state.currentPlayerIndex];
  if (current?.id !== playerId) return null;

  if (state.phase === 'ROLLING') {
    if (player.inJail) {
      if (player.getOutOfJailCards > 0) {
        return { type: 'USE_JAIL_CARD' };
      }
      const unownedCount = 28 - Object.keys(state.properties).length;
      if (unownedCount >= 5 && player.cash >= JAIL_BAIL_AMOUNT + 200) {
        return { type: 'PAY_JAIL_BAIL' };
      }
    }
    return { type: 'ROLL_DICE' };
  }

  if (state.phase === 'MOVING') {
    return { type: 'FINISH_MOVING' };
  }

  if (state.phase === 'ACTION_PENDING') {
    if (state.pendingAction === 'BUY_OR_AUCTION' && state.pendingTileIndex !== null) {
      const tile = getTile(state.pendingTileIndex);
      const price = tile.price ?? 0;
      const val = estimateTileValue(state, playerId, tile.index);
      const completesMonopoly = val > price;
      if (player.cash >= price && (completesMonopoly || player.cash - price >= 80)) {
        return { type: 'BUY_PROPERTY' };
      }
      return { type: 'DECLINE_PROPERTY' };
    }

    if (state.pendingAction === 'DEBT_SETTLEMENT' && state.debt?.debtorId === playerId) {
      if (player.cash >= state.debt.amount) {
        return { type: 'SETTLE_DEBT' };
      }
      const houseTile = findHouseToSell(state, player);
      if (houseTile !== null) {
        return { type: 'SELL_HOUSE', tileIndex: houseTile };
      }
      const mortgageTile = findPropertyToMortgage(state, player);
      if (mortgageTile !== null) {
        return { type: 'MORTGAGE_PROPERTY', tileIndex: mortgageTile };
      }
      return { type: 'DECLARE_BANKRUPTCY' };
    }
  }

  if (state.phase === 'TURN_END') {
    const buildTile = findBestHouseToBuild(state, player);
    if (buildTile !== null) {
      return { type: 'BUILD_HOUSE', tileIndex: buildTile };
    }
    const redeemTile = findPropertyToUnmortgage(state, player);
    if (redeemTile !== null) {
      return { type: 'UNMORTGAGE_PROPERTY', tileIndex: redeemTile };
    }
    return { type: 'END_TURN' };
  }

  return null;
}
