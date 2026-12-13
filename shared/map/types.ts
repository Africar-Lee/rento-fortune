/**
 * Rento Fortune 地图格式（formatVersion 1）。
 *
 * 设计要点（对 AI 和人都友好）：
 * - 所有引用都用语义 id（如 "tea-lane"），不用数组下标。
 * - 路线写成格子 id 序列；同一个格子出现在多条路线里，它就自动成为岔路口或汇合点。
 * - 地价、房价、租金默认按区的档位（tier）自动计算，需要时可逐格覆盖。
 * - 坐标是整数网格 [x, y]，x 向右、y 向下；同一路线里相邻两格必须上下左右相邻。
 */

export const MAP_FORMAT_VERSION = 1;

export const MAP_TILE_TYPES = [
  'start',
  'property',
  'transit',
  'utility',
  'chance',
  'fate',
  'tax',
  'toll',
  'jail',
  'go_to_jail',
  'rest',
] as const;

export type MapTileType = (typeof MAP_TILE_TYPES)[number];

/** 需要填写 name 的格子类型（可购买的地块）。 */
export const MAP_OWNABLE_TYPES: readonly MapTileType[] = ['property', 'transit', 'utility'];

export const MAP_DECK_TYPES = ['chance', 'fate'] as const;
export type MapDeckType = (typeof MAP_DECK_TYPES)[number];

export const MAP_TIER_MIN = 1;
export const MAP_TIER_MAX = 8;

/** 语义 id：小写字母、数字和连字符，以字母或数字开头。 */
export const MAP_ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/;

/**
 * 盖房方式：
 * - set：集齐一个区的全部地产才能盖房（经典规则）
 * - revisit：停到自己的地产上就能加盖一级
 * - both：两种都可以
 */
export const BUILD_MODES = ['set', 'revisit', 'both'] as const;
export type BuildMode = (typeof BUILD_MODES)[number];

/** 村规：常见的玩法变体，房主可以在大厅里改。 */
export interface MapHouseRules {
  /** set = 集齐全区才能盖房（经典，默认）；revisit = 停到自己的地产上可加盖一级；both = 两种都行。 */
  buildMode?: BuildMode;
  /** 停到自己地产上加盖时最高能盖到第几级：1–4 栋房子，5 = 酒店。默认 3。只限制这种加盖方式。 */
  revisitMaxLevel?: number;
  /** 房主在监狱里照样收租。默认 true。 */
  rentInJail?: boolean;
  /** 正好停在起点上领双倍起点奖励。默认 false。 */
  doubleStartOnLanding?: boolean;
  /** 不买地时进入拍卖。默认 true；false = 这块地继续无主。 */
  auctionOnDecline?: boolean;
}

export interface MapRules {
  /** 每位玩家的初始现金，默认 1500。 */
  startCash?: number;
  /** 经过起点的奖励，默认 200。 */
  passStartBonus?: number;
  /** 保释金，默认 50。 */
  jailBail?: number;
  /** 最多服刑回合数，默认 3。 */
  maxJailTurns?: number;
  /**
   * 默认租金表的倍数（地产和车站），默认 1，范围 0.25–4。
   * 岔路多的大地图上玩家容易绕开别人的地，可以调高它让每次踩中都有分量。
   * 格子上直接写了 rent 的不受影响。
   */
  rentScale?: number;
  /**
   * 胜利目标：某位玩家在自己回合结束时净资产（现金 + 地产和房屋的变现价值）达到这个数就立即获胜，
   * 不必等到轮数上限或其他人全部破产。不写或写 0 表示不设目标；设了就必须大于 startCash。
   * 岔路多的地图上破产来得慢，设一个目标能让对局在冲刺中结束。房主可以在大厅里改。
   */
  goalNetWorth?: number;
  /** 村规，省略的字段用默认值。 */
  houseRules?: MapHouseRules;
}

/** Rules with every default filled in, as the engine reads them. */
export type CompiledRules = Required<Omit<MapRules, 'houseRules'>> & { houseRules: Required<MapHouseRules> };

export interface MapDistrict {
  id: string;
  name: string;
  /** 区的主色，#RRGGBB。 */
  color: string;
  /** 档位 1–8，决定该区地价和租金的默认值。 */
  tier: number;
  description?: string;
}

export interface MapTile {
  id: string;
  type: MapTileType;
  /** 显示名。property / transit / utility 必填，其余类型有默认名。 */
  name?: string;
  /** 网格坐标 [x, y]，非负整数。 */
  at: [number, number];
  /** 所属区 id，仅 property 使用且必填。 */
  district?: string;
  /** 自由标签，供卡牌的 move_nearest 等效果按标签查找格子。 */
  tags?: string[];
  /** 覆盖默认地价（property / transit / utility）。 */
  price?: number;
  /** 覆盖默认每栋房屋造价（property）。 */
  houseCost?: number;
  /**
   * 覆盖默认租金表：
   * - property：6 个数 [空地, 1 栋, 2 栋, 3 栋, 4 栋, 酒店]
   * - transit：按拥有车站数量 [1 座, 2 座, ...]
   * - utility：按拥有数量的骰子倍数 [1 座, 2 座, ...]
   */
  rent?: number[];
  /** 收费站过路费（toll），默认 50。 */
  fee?: number;
  /**
   * 咽喉过路费（property，可选）：有人买下这块地后，其他玩家从这格经过（不停下）要付给地主这么多钱，
   * 地主集齐整个区时翻倍。停在这格上照常收租，不另收过路费。已抵押、或地主服刑且村规不许服刑收租时不收。
   * 适合海峡、运河、关隘这类"卡在路上"的地块。
   */
  passToll?: number;
  /** 税额（tax），默认 100。 */
  amount?: number;
  description?: string;
}

export interface MapRoute {
  id: string;
  name?: string;
  /** true 表示首尾相连成环（最后一格通向第一格）。 */
  loop?: boolean;
  /**
   * true 表示双向通行（像城市街道）：除了按 tiles 顺序的方向，也能反着走。
   * 引擎禁止掉头（不能立刻走回刚来的格子），所以双向路线不会让玩家原地来回。
   */
  twoWay?: boolean;
  /** 按行进方向排列的格子 id，至少 2 个（环至少 3 个）。 */
  tiles: string[];
}

/** 区域的画法：sea = 海洋湖泊（蓝色波纹），land = 陆地（浅色）。 */
export const MAP_AREA_KINDS = ['sea', 'land'] as const;
export type MapAreaKind = (typeof MAP_AREA_KINDS)[number];

/**
 * 装饰区域：棋盘上一块没有格子的矩形空地，画成海洋或陆地并写上名字，比如被几条路围起来的"地中海"。
 * 只影响画面，不影响玩法；骰子和卡牌不会放在区域上。
 */
export interface MapArea {
  id: string;
  name: string;
  /** 默认 sea。 */
  kind?: MapAreaKind;
  /** [x, y, 宽, 高]，网格单位；区域里不能有格子。 */
  rect: [number, number, number, number];
}

export type MapCardEffect =
  | { kind: 'gain'; amount: number }
  | { kind: 'pay'; amount: number }
  /** collectStartBonus 默认 true：途中经过起点照常领奖励。 */
  | { kind: 'move_to'; tile: string; collectStartBonus?: boolean }
  /** 正数前进；负数后退，后退时沿玩家来时的路径原路返回。 */
  | { kind: 'move_steps'; steps: number }
  | {
      kind: 'move_nearest';
      tileType?: MapTileType;
      tag?: string;
      /** 有主时的租金倍数；对 utility 表示骰子点数乘以该数。 */
      rentMultiplier?: number;
    }
  | { kind: 'go_to_jail' }
  | { kind: 'jail_free' }
  | { kind: 'repairs'; perHouse: number; perHotel: number }
  | { kind: 'collect_from_each'; amount: number }
  | { kind: 'pay_each'; amount: number };

export type MapCardEffectKind = MapCardEffect['kind'];

export const MAP_CARD_EFFECT_KINDS: readonly MapCardEffectKind[] = [
  'gain',
  'pay',
  'move_to',
  'move_steps',
  'move_nearest',
  'go_to_jail',
  'jail_free',
  'repairs',
  'collect_from_each',
  'pay_each',
];

export interface MapCard {
  id: string;
  title: string;
  text: string;
  effect: MapCardEffect;
}

export interface MapDecks {
  chance?: MapCard[];
  fate?: MapCard[];
}

export interface MapDef {
  $schema?: string;
  formatVersion?: number;
  id: string;
  name: string;
  description?: string;
  rules?: MapRules;
  districts: MapDistrict[];
  tiles: MapTile[];
  routes: MapRoute[];
  decks?: MapDecks;
  /** 装饰区域（海洋、湖泊等），可选。 */
  areas?: MapArea[];
}

/* ---------------------------------------------------------------- */
/* Compiled form: what the engine and renderer consume.              */
/* ---------------------------------------------------------------- */

export interface CompiledTile {
  id: string;
  /** Position in MapDef.tiles; stable for a given map file. */
  index: number;
  type: MapTileType;
  name: string;
  at: [number, number];
  district: string | null;
  tags: string[];
  /** Outgoing edges in route order; next[0] is the default choice. */
  next: string[];
  prev: string[];
  /** The mover can pick between two or more exits here (U-turns excluded). */
  isJunction: boolean;
  /** Two or more ways in lead to the same way out (U-turns excluded). */
  isMerge: boolean;
  price: number | null;
  houseCost: number | null;
  rent: number[] | null;
  fee: number | null;
  amount: number | null;
  /** Paid to the owner by others passing through (property only); null when the tile has none. */
  passToll: number | null;
  /** The map author's note on this tile, shown when a player inspects it. */
  description: string | null;
}

export interface CompiledArea {
  id: string;
  name: string;
  kind: MapAreaKind;
  rect: [number, number, number, number];
}

export interface CompiledDistrict {
  id: string;
  name: string;
  color: string;
  tier: number;
  tileIds: string[];
}

export interface CompiledMap {
  formatVersion: number;
  id: string;
  name: string;
  description: string;
  rules: CompiledRules;
  districts: CompiledDistrict[];
  tiles: CompiledTile[];
  byId: Record<string, CompiledTile>;
  startId: string;
  jailId: string | null;
  junctionIds: string[];
  mergeIds: string[];
  transitIds: string[];
  utilityIds: string[];
  decks: { chance: MapCard[]; fate: MapCard[] };
  areas: CompiledArea[];
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
}

export type MapIssueSeverity = 'error' | 'warning';

export interface MapIssue {
  severity: MapIssueSeverity;
  /** Stable machine-readable code, e.g. NOT_ADJACENT. */
  code: string;
  /** JSON path into the map file, e.g. tiles[3].district. */
  path: string;
  /** 问题描述（中文）。 */
  message: string;
  /** 具体修复建议（中文）。 */
  hint: string;
  /** Tile ids the issue is about, for highlighting. */
  tileIds?: string[];
}

export interface MapValidationResult {
  ok: boolean;
  errorCount: number;
  warningCount: number;
  issues: MapIssue[];
  /** The input typed as MapDef when its shape is usable, else null. */
  map: MapDef | null;
  /** Present only when there are no errors. */
  compiled: CompiledMap | null;
}
