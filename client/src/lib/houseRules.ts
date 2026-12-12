/**
 * House rules (村规): one place where the client reads them and puts them into words.
 *
 * The room's settings are authoritative in a game; the map's rules.houseRules seed them and are
 * what the editor writes. Values are normalized defensively, so an older server that omits
 * houseRules still reads as the classic rules.
 */
import type { ClientIntent, PublicRoomState, RoomSettingsPatch } from '@rento/shared';
import { DEFAULT_HOUSE_RULES as SHARED_DEFAULTS, type BuildMode, type CompiledMap, type MapDef, type MapHouseRules } from '@rento/shared/map';
import { formatMoney } from './theme';

export type { BuildMode };
export type HouseRules = Required<MapHouseRules>;
export const DEFAULT_HOUSE_RULES: HouseRules = { ...SHARED_DEFAULTS };

export const BUILD_MODE_LABEL: Record<BuildMode, string> = {
  set: '集齐同区',
  revisit: '踩地升级',
  both: '都行',
};

export function normalizeHouseRules(raw: unknown, base: HouseRules = DEFAULT_HOUSE_RULES): HouseRules {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof HouseRules, unknown>>;
  const mode = r.buildMode === 'set' || r.buildMode === 'revisit' || r.buildMode === 'both' ? r.buildMode : base.buildMode;
  const lvl = typeof r.revisitMaxLevel === 'number' && Number.isFinite(r.revisitMaxLevel) ? Math.round(r.revisitMaxLevel) : base.revisitMaxLevel;
  const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
  return {
    buildMode: mode,
    revisitMaxLevel: Math.min(5, Math.max(1, lvl)),
    rentInJail: bool(r.rentInJail, base.rentInJail),
    doubleStartOnLanding: bool(r.doubleStartOnLanding, base.doubleStartOnLanding),
    auctionOnDecline: bool(r.auctionOnDecline, base.auctionOnDecline),
  };
}

/** The house rules a map asks for (compiled or as authored). */
export function mapHouseRules(map: CompiledMap | MapDef | null | undefined): HouseRules {
  const rules = (map as { rules?: { houseRules?: unknown } } | null | undefined)?.rules;
  return normalizeHouseRules(rules?.houseRules);
}

/** What the map file itself sets, without defaults filled in (for the editor). */
export function rawMapHouseRules(def: MapDef): MapHouseRules {
  const raw = def.rules?.houseRules;
  return raw && typeof raw === 'object' ? raw : {};
}

/** The rules in force in a room: its settings, else the map's, else the defaults. */
export function roomHouseRules(state: Pick<PublicRoomState, 'settings'>, map?: CompiledMap | null): HouseRules {
  const fromMap = mapHouseRules(map);
  return normalizeHouseRules(state.settings.houseRules as unknown, fromMap);
}

/** The settings patch that sets some house rules; sends the whole object so merge or replace both work. */
export function houseRulesPatch(current: HouseRules, patch: Partial<HouseRules>): RoomSettingsPatch {
  return { houseRules: { ...current, ...patch } };
}

export const isUpgradePending = (state: Pick<PublicRoomState, 'phase' | 'pendingAction'>): boolean =>
  state.phase === 'ACTION_PENDING' && state.pendingAction === 'UPGRADE_OR_SKIP';

export const UPGRADE_INTENT: ClientIntent = { type: 'UPGRADE_PROPERTY' };
export const SKIP_UPGRADE_INTENT: ClientIntent = { type: 'SKIP_UPGRADE' };

export function levelLabel(level: number): string {
  if (level <= 0) return '空地';
  if (level >= 5) return '酒店';
  return `${level} 栋`;
}

/** Whether a lot you own can be upgraded by landing on it under these rules (ignores cash). */
export function revisitCanUpgrade(hr: HouseRules, houses: number): boolean {
  return hr.buildMode !== 'set' && houses < hr.revisitMaxLevel;
}

export function buildRuleText(hr: HouseRules): string {
  const cap = levelLabel(hr.revisitMaxLevel);
  switch (hr.buildMode) {
    case 'revisit':
      return `停在自己的地上，可以花一栋房钱加盖一级，最多到 ${cap}；不用集齐街区`;
    case 'both':
      return `集齐一个街区后随时能盖，最多 4 栋加 1 座酒店；没集齐时停在自己的地上也能加盖一级，最多到 ${cap}`;
    default:
      return '集齐一个街区的全部地产后才能盖，最多 4 栋加 1 座酒店';
  }
}

/** Plain-Chinese lines for the rules sheet: [label, text]. */
export function describeHouseRules(
  hr: HouseRules,
  opts: { passStartBonus: number; jackpot?: boolean }
): [string, string][] {
  const rows: [string, string][] = [
    ['盖房', buildRuleText(hr)],
    ['地主坐牢', hr.rentInJail ? '照样收租' : '坐牢期间他的地不收租'],
    [
      '起点',
      hr.doubleStartOnLanding
        ? `经过领 ${formatMoney(opts.passStartBonus)}；正好停在起点领双倍 ${formatMoney(opts.passStartBonus * 2)}`
        : `经过或停下都领 ${formatMoney(opts.passStartBonus)}`,
    ],
    ['不买的地', hr.auctionOnDecline ? '马上拍卖，价高者得' : '留着，下一位停上来的人还能买'],
  ];
  if (opts.jackpot !== undefined) {
    rows.push(['税金奖池', opts.jackpot ? '交的税和罚款进奖池，停在休息区的人全部拿走' : '不开，税直接交给银行']);
  }
  return rows;
}
