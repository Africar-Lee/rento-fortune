import { BUILD_MODES } from './types.js';
import type { BuildMode, MapHouseRules } from './types.js';

/**
 * Default economy curve. A district's tier (1–8) sets the price,
 * house cost and rent table of its properties. Per-tile overrides in the map file win.
 *
 * The numbers sit in the same range as the current 40-tile game
 * (cheapest lot ~60, priciest ~400, hotel rent up to ~1,800),
 * so phase 2 plays at a similar pace.
 */

export const DEFAULT_RULES = {
  startCash: 1500,
  passStartBonus: 200,
  jailBail: 50,
  maxJailTurns: 3,
  rentScale: 1,
  goalNetWorth: 0,
} as const;

/** House-rule defaults: the classic game. */
export const DEFAULT_HOUSE_RULES = {
  buildMode: 'set',
  revisitMaxLevel: 3,
  rentInJail: true,
  doubleStartOnLanding: false,
  auctionOnDecline: true,
} as const satisfies Required<MapHouseRules>;

/** Highest building level: 1–4 houses, 5 = hotel. */
export const MAX_BUILD_LEVEL = 5;

/**
 * Applies a house-rules patch (from a map file or a lobby request) on top of `base`, keeping
 * only known keys with valid values; out-of-range levels are clamped.
 */
export function mergeHouseRules(base: Required<MapHouseRules>, patch: unknown): Required<MapHouseRules> {
  const out: Required<MapHouseRules> = { ...base };
  if (!patch || typeof patch !== 'object') return out;
  const p = patch as Record<string, unknown>;
  if (typeof p.buildMode === 'string' && (BUILD_MODES as readonly string[]).includes(p.buildMode)) {
    out.buildMode = p.buildMode as BuildMode;
  }
  if (typeof p.revisitMaxLevel === 'number' && Number.isFinite(p.revisitMaxLevel)) {
    out.revisitMaxLevel = Math.min(MAX_BUILD_LEVEL, Math.max(1, Math.round(p.revisitMaxLevel)));
  }
  if (typeof p.rentInJail === 'boolean') out.rentInJail = p.rentInJail;
  if (typeof p.doubleStartOnLanding === 'boolean') out.doubleStartOnLanding = p.doubleStartOnLanding;
  if (typeof p.auctionOnDecline === 'boolean') out.auctionOnDecline = p.auctionOnDecline;
  return out;
}

export const RENT_SCALE_MIN = 0.25;
export const RENT_SCALE_MAX = 4;

export const DEFAULT_TRANSIT_PRICE = 180;
export const DEFAULT_UTILITY_PRICE = 160;
export const DEFAULT_TAX_AMOUNT = 100;
export const DEFAULT_TOLL_FEE = 50;

/** Rent as a share of price: [empty lot, 1 house, 2, 3, 4, hotel]. */
const RENT_SHARE = [0.07, 0.35, 1.0, 2.6, 3.6, 4.6] as const;

const UTILITY_MULTIPLIERS = [5, 12, 20, 30];

function round5(x: number): number {
  return Math.round(x / 5) * 5;
}

function round10(x: number): number {
  return Math.round(x / 10) * 10;
}

/** Base lot price for a tier before the in-district step-up. */
export function tierBasePrice(tier: number): number {
  return round10(60 + 45 * (tier - 1));
}

export function tierHouseCost(tier: number): number {
  return round10(tierBasePrice(tier) * 0.55 + 15);
}

/**
 * Price of the k-th property (0-based) in a district of n lots.
 * The last lot in a district costs about 10% more than the first.
 */
export function propertyPrice(tier: number, k: number, n: number): number {
  const step = n > 1 ? (0.1 * k) / (n - 1) : 0;
  return round5(tierBasePrice(tier) * (1 + step));
}

export function propertyRent(price: number, scale = 1): number[] {
  return RENT_SHARE.map((share, i) =>
    i === 0 ? Math.max(2, Math.round(price * share * scale)) : round5(price * share * scale)
  );
}

/** Rent by number of transit tiles owned: index 0 = owns one. */
export function transitRent(price: number, count: number, scale = 1): number[] {
  const n = Math.max(1, count);
  return Array.from({ length: n }, (_, k) => round5(price * 0.11 * 2 ** k * scale));
}

/** Dice multipliers by number of utilities owned: index 0 = owns one. */
export function utilityMultipliers(count: number): number[] {
  const n = Math.max(1, count);
  return Array.from({ length: n }, (_, k) =>
    k < UTILITY_MULTIPLIERS.length
      ? UTILITY_MULTIPLIERS[k]
      : UTILITY_MULTIPLIERS[UTILITY_MULTIPLIERS.length - 1] + 10 * (k - UTILITY_MULTIPLIERS.length + 1)
  );
}
