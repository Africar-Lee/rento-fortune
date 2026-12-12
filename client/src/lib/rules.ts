/**
 * Read-only rule helpers for display. The server engine is the authority; these
 * mirror its formulas so the UI can show previews without importing the engine.
 */
import type { CompiledMap, CompiledTile } from '@rento/shared/map';
import type { PropertyOwnership, PublicPlayer, PublicRoomState } from '@rento/shared';
import { formatMoney } from './theme';

export function tileAt(map: CompiledMap, index: number): CompiledTile | undefined {
  return map.tiles[index];
}

export function ownedTileIndices(state: PublicRoomState, playerId: string): number[] {
  return Object.entries(state.properties)
    .filter(([, own]) => own.ownerId === playerId)
    .map(([idx]) => Number(idx))
    .sort((a, b) => a - b);
}

function districtIndices(map: CompiledMap, districtId: string): number[] {
  const d = map.districts.find((x) => x.id === districtId);
  if (!d) return [];
  return d.tileIds.map((id) => map.byId[id]?.index).filter((i): i is number => i !== undefined);
}

export function hasDistrictMonopoly(
  state: PublicRoomState,
  map: CompiledMap,
  districtId: string,
  playerId: string
): boolean {
  const idxs = districtIndices(map, districtId);
  return idxs.length > 0 && idxs.every((i) => state.properties[i]?.ownerId === playerId);
}

export function districtHasHouses(state: PublicRoomState, map: CompiledMap, districtId: string): boolean {
  return districtIndices(map, districtId).some((i) => (state.properties[i]?.houses ?? 0) > 0);
}

export function districtHasMortgage(state: PublicRoomState, map: CompiledMap, districtId: string): boolean {
  return districtIndices(map, districtId).some((i) => state.properties[i]?.mortgaged);
}

export function mortgageValue(tile: CompiledTile): number {
  return Math.floor((tile.price ?? 0) / 2);
}

export function redeemCost(tile: CompiledTile): number {
  return Math.ceil(mortgageValue(tile) * 1.1);
}

export function netWorth(state: PublicRoomState, map: CompiledMap, playerId: string): number {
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

/** Rent the owner would charge right now; null when the tile charges no rent. */
export function currentRent(
  state: PublicRoomState,
  map: CompiledMap,
  tileIndex: number,
  diceTotal: number
): number | null {
  const own: PropertyOwnership | undefined = state.properties[tileIndex];
  const tile = map.tiles[tileIndex];
  if (!own || !tile || !tile.rent) return null;
  if (own.mortgaged) return 0;
  const owner = state.players.find((p) => p.id === own.ownerId);
  if (!owner || owner.bankrupt || owner.inJail) return 0;

  if (tile.type === 'property') {
    if (own.houses > 0) return tile.rent[own.houses] ?? tile.rent[tile.rent.length - 1];
    const mono = tile.district ? hasDistrictMonopoly(state, map, tile.district, own.ownerId) : false;
    return mono ? tile.rent[0] * 2 : tile.rent[0];
  }
  const sameTypeOwned = (ids: string[]) =>
    ids.filter((id) => {
      const o = state.properties[map.byId[id]?.index ?? -1];
      return o?.ownerId === own.ownerId && !o.mortgaged;
    }).length;
  if (tile.type === 'transit') {
    const n = sameTypeOwned(map.transitIds);
    return tile.rent[Math.max(0, n - 1)] ?? tile.rent[0];
  }
  if (tile.type === 'utility') {
    const n = sameTypeOwned(map.utilityIds);
    const mult = tile.rent[Math.max(0, n - 1)] ?? tile.rent[0];
    return diceTotal * mult;
  }
  return null;
}

export type LandingTone = 'good' | 'bad' | 'neutral';

export interface LandingPreview {
  label: string;
  tone: LandingTone;
}

/** What landing on a tile would mean for the viewer, in a few words. */
export function describeLanding(
  state: PublicRoomState,
  map: CompiledMap,
  tileIndex: number,
  viewer: PublicPlayer | undefined,
  diceTotal: number
): LandingPreview {
  const tile = map.tiles[tileIndex];
  if (!tile) return { label: '', tone: 'neutral' };
  switch (tile.type) {
    case 'property':
    case 'transit':
    case 'utility': {
      const own = state.properties[tileIndex];
      if (!own) {
        const affordable = (viewer?.cash ?? 0) >= (tile.price ?? 0);
        return { label: `无主 ${formatMoney(tile.price ?? 0)}`, tone: affordable ? 'good' : 'neutral' };
      }
      if (own.ownerId === viewer?.id) return { label: '自己的地', tone: 'good' };
      if (own.mortgaged) return { label: '已抵押 免租', tone: 'neutral' };
      const rent = currentRent(state, map, tileIndex, diceTotal) ?? 0;
      const owner = state.players.find((p) => p.id === own.ownerId);
      if (rent <= 0) return { label: `${owner?.name ?? '地主'} 免租`, tone: 'neutral' };
      return { label: `付租 ${formatMoney(rent)}`, tone: 'bad' };
    }
    case 'chance':
      return { label: '抽机会卡', tone: 'neutral' };
    case 'fate':
      return { label: '抽命运卡', tone: 'neutral' };
    case 'tax':
      return { label: `交税 ${formatMoney(tile.amount ?? 0)}`, tone: 'bad' };
    case 'toll':
      return { label: `过路费 ${formatMoney(tile.fee ?? 0)}`, tone: 'bad' };
    case 'start':
      return { label: `领 ${formatMoney(map.rules.passStartBonus)}`, tone: 'good' };
    case 'jail':
      return { label: '探监', tone: 'neutral' };
    case 'go_to_jail':
      return { label: '直接入狱', tone: 'bad' };
    case 'rest':
      return { label: '休息', tone: 'neutral' };
    default:
      return { label: '', tone: 'neutral' };
  }
}

export function districtColor(map: CompiledMap, tile: CompiledTile | undefined): string | null {
  if (!tile?.district) return null;
  return map.districts.find((d) => d.id === tile.district)?.color ?? null;
}

export function districtName(map: CompiledMap, districtId: string | null): string {
  if (!districtId) return '';
  return map.districts.find((d) => d.id === districtId)?.name ?? '';
}

/** What the viewer may do with their own buildings and mortgages right now (mirrors the engine's phase gates). */
export interface ManagePerms {
  /** Build houses, redeem mortgages: own turn, before rolling or at turn end. */
  build: boolean;
  /** Sell houses, mortgage: as above, or while settling own debt. */
  liquidate: boolean;
}

export function managePerms(state: PublicRoomState, meId: string | undefined): ManagePerms {
  const current = state.players[state.currentPlayerIndex];
  const myTurn = Boolean(meId && current?.id === meId);
  const build = myTurn && (state.phase === 'ROLLING' || state.phase === 'TURN_END');
  const inDebt =
    state.phase === 'ACTION_PENDING' && state.pendingAction === 'DEBT_SETTLEMENT' && state.debt?.debtorId === meId;
  return { build, liquidate: build || inDebt };
}
