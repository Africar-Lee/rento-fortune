import { DEFAULT_RULES, RENT_SCALE_MAX, RENT_SCALE_MIN } from './economy.js';
import { compileMap, routeEdges } from './compile.js';
import {
  BUILD_MODES,
  MAP_AREA_KINDS,
  MAP_CARD_EFFECT_KINDS,
  MAP_DECK_TYPES,
  MAP_FORMAT_VERSION,
  MAP_ID_PATTERN,
  MAP_OWNABLE_TYPES,
  MAP_TIER_MAX,
  MAP_TIER_MIN,
  MAP_TILE_TYPES,
} from './types.js';
import type {
  MapArea,
  MapCard,
  MapDef,
  MapDistrict,
  MapIssue,
  MapRoute,
  MapTile,
  MapTileType,
  MapValidationResult,
} from './types.js';

type Obj = Record<string, unknown>;

const TOP_KEYS = ['$schema', 'formatVersion', 'id', 'name', 'description', 'rules', 'districts', 'tiles', 'routes', 'decks', 'areas'];
const RULE_KEYS = ['startCash', 'passStartBonus', 'jailBail', 'maxJailTurns', 'rentScale', 'goalNetWorth', 'houseRules'];
const HOUSE_RULE_KEYS = ['buildMode', 'revisitMaxLevel', 'rentInJail', 'doubleStartOnLanding', 'auctionOnDecline'];
const BUILD_MODE_LABEL: Record<string, string> = { set: '集齐全区才能盖', revisit: '停到自己地产上加盖', both: '两种都行' };
const DISTRICT_KEYS = ['id', 'name', 'color', 'tier', 'description'];
const TILE_KEYS = ['id', 'type', 'name', 'at', 'district', 'tags', 'price', 'houseCost', 'rent', 'fee', 'amount', 'passToll', 'description'];
const AREA_KEYS = ['id', 'name', 'kind', 'rect'];
/** Areas are decoration: anything larger than this is almost certainly a typo. */
const AREA_MAX_SIDE = 60;
const ROUTE_KEYS = ['id', 'name', 'loop', 'twoWay', 'tiles'];
const CARD_KEYS = ['id', 'title', 'text', 'effect'];
const EFFECT_KEYS: Record<string, string[]> = {
  gain: ['amount'],
  pay: ['amount'],
  move_to: ['tile', 'collectStartBonus'],
  move_steps: ['steps'],
  move_nearest: ['tileType', 'tag', 'rentMultiplier'],
  go_to_jail: [],
  jail_free: [],
  repairs: ['perHouse', 'perHotel'],
  collect_from_each: ['amount'],
  pay_each: ['amount'],
};

const COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;
const MAX_JUNCTION_EXITS = 3;

const TYPE_LABEL: Record<MapTileType, string> = {
  start: '起点',
  property: '地产',
  transit: '车站',
  utility: '公用事业',
  chance: '机会',
  fate: '命运',
  tax: '税务',
  toll: '收费站',
  jail: '监狱',
  go_to_jail: '直接入狱',
  rest: '休息区',
};

function join(path: string, key: string): string {
  return path === '$' ? key : `${path}.${key}`;
}

function isObj(v: unknown): v is Obj {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v);
}

function levenshtein(a: string, b: string): number {
  const dp = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[b.length];
}

function closest(word: string, candidates: Iterable<string>, maxDist = 3): string | null {
  let best: string | null = null;
  let bestDist = Infinity;
  for (const c of candidates) {
    const d = levenshtein(word.toLowerCase(), c.toLowerCase());
    if (d < bestDist) {
      bestDist = d;
      best = c;
    }
  }
  return best !== null && bestDist <= Math.max(1, Math.min(maxDist, Math.floor(word.length / 2))) ? best : null;
}

function listHint(items: string[], max = 12): string {
  const shown = items.slice(0, max).map((s) => `"${s}"`).join('、');
  return items.length > max ? `${shown} 等 ${items.length} 个` : shown;
}

class Collector {
  issues: MapIssue[] = [];

  error(code: string, path: string, message: string, hint: string, tileIds?: string[]): void {
    this.issues.push({ severity: 'error', code, path, message, hint, ...(tileIds ? { tileIds } : {}) });
  }

  warn(code: string, path: string, message: string, hint: string, tileIds?: string[]): void {
    this.issues.push({ severity: 'warning', code, path, message, hint, ...(tileIds ? { tileIds } : {}) });
  }

  unknownKeys(obj: Obj, allowed: string[], path: string): void {
    for (const key of Object.keys(obj)) {
      if (allowed.includes(key)) continue;
      const guess = closest(key, allowed);
      this.warn(
        'UNKNOWN_FIELD',
        join(path, key),
        `未知字段 "${key}"，会被忽略。`,
        guess ? `是不是想写 "${guess}"？` : `这里允许的字段：${listHint(allowed)}。`
      );
    }
  }

  requiredString(obj: Obj, key: string, path: string, what: string): string | undefined {
    const v = obj[key];
    if (v === undefined) {
      this.error('MISSING_FIELD', join(path, key), `${what}缺少必填字段 "${key}"。`, `补上 "${key}": "…"（字符串）。`);
      return undefined;
    }
    if (typeof v !== 'string' || v.trim() === '') {
      this.error('WRONG_TYPE', join(path, key), `"${key}" 必须是非空字符串。`, `改成 "${key}": "…"。`);
      return undefined;
    }
    return v;
  }

  optionalString(obj: Obj, key: string, path: string): string | undefined {
    const v = obj[key];
    if (v === undefined) return undefined;
    if (typeof v !== 'string') {
      this.error('WRONG_TYPE', join(path, key), `"${key}" 必须是字符串。`, `改成 "${key}": "…"，或删掉这个字段。`);
      return undefined;
    }
    return v;
  }

  id(obj: Obj, key: string, path: string, what: string): string | undefined {
    const v = this.requiredString(obj, key, path, what);
    if (v === undefined) return undefined;
    if (!MAP_ID_PATTERN.test(v)) {
      const fixed = v
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, '-')
        .replace(/^-+|-+$/g, '');
      this.error(
        'INVALID_ID',
        join(path, key),
        `id "${v}" 不合法：只能用小写字母、数字和连字符，并以字母或数字开头。`,
        fixed ? `改成 "${fixed}" 这样的写法，并同步修改所有引用它的地方。` : '换一个英文 id，如 "tea-lane"。'
      );
      return undefined;
    }
    return v;
  }

  int(
    obj: Obj,
    key: string,
    path: string,
    opts: { required?: boolean; min?: number; max?: number }
  ): number | undefined {
    const v = obj[key];
    if (v === undefined) {
      if (opts.required) {
        this.error('MISSING_FIELD', join(path, key), `缺少必填字段 "${key}"。`, `补上 "${key}"（整数）。`);
      }
      return undefined;
    }
    if (!isInt(v)) {
      this.error('WRONG_TYPE', join(path, key), `"${key}" 必须是整数，现在是 ${JSON.stringify(v)}。`, '改成不带引号、不带小数的整数。');
      return undefined;
    }
    if ((opts.min !== undefined && v < opts.min) || (opts.max !== undefined && v > opts.max)) {
      const range =
        opts.max !== undefined ? `${opts.min ?? '-∞'} 到 ${opts.max}` : `不小于 ${opts.min}`;
      this.error('OUT_OF_RANGE', join(path, key), `"${key}" 的值 ${v} 超出范围（应为 ${range}）。`, `改成 ${range} 之间的整数。`);
      return undefined;
    }
    return v;
  }
}

interface TileEntry {
  tile: MapTile;
  index: number;
  path: string;
  coordOk: boolean;
}

interface CardEntry {
  card: MapCard;
  deck: string;
  path: string;
}

function tilePath(i: number): string {
  return `tiles[${i}]`;
}

function validateHouseRules(c: Collector, raw: unknown): void {
  if (raw === undefined) return;
  const path = 'rules.houseRules';
  if (!isObj(raw)) {
    c.error('WRONG_TYPE', path, '"houseRules" 必须是对象。', '写成 "houseRules": { "buildMode": "both", "revisitMaxLevel": 3 }，或删掉它使用经典规则。');
    return;
  }
  c.unknownKeys(raw, HOUSE_RULE_KEYS, path);
  const mode = raw.buildMode;
  if (mode !== undefined && (typeof mode !== 'string' || !(BUILD_MODES as readonly string[]).includes(mode))) {
    c.error(
      'UNKNOWN_BUILD_MODE',
      `${path}.buildMode`,
      `盖房方式 ${JSON.stringify(mode)} 不存在。`,
      `可选：${BUILD_MODES.map((m) => `"${m}"（${BUILD_MODE_LABEL[m]}）`).join('、')}。`
    );
  }
  c.int(raw, 'revisitMaxLevel', path, { min: 1, max: 5 });
  for (const key of ['rentInJail', 'doubleStartOnLanding', 'auctionOnDecline']) {
    if (raw[key] !== undefined && typeof raw[key] !== 'boolean') {
      c.error('WRONG_TYPE', `${path}.${key}`, `"${key}" 必须是 true 或 false，现在是 ${JSON.stringify(raw[key])}。`, '写成 true 或 false（不带引号）。');
    }
  }
  if (mode === 'set' && raw.revisitMaxLevel !== undefined) {
    c.warn(
      'UNUSED_HOUSE_RULE',
      `${path}.revisitMaxLevel`,
      '"buildMode" 是 "set"，停到自己地产上不能加盖，"revisitMaxLevel" 不起作用。',
      '把 "buildMode" 改成 "revisit" 或 "both"，或删掉 "revisitMaxLevel"。'
    );
  }
}

export function validateMap(input: unknown): MapValidationResult {
  const c = new Collector();

  const finish = (map: MapDef | null): MapValidationResult => {
    const errorCount = c.issues.filter((i) => i.severity === 'error').length;
    const warningCount = c.issues.length - errorCount;
    const ok = errorCount === 0 && map !== null;
    return {
      ok,
      errorCount,
      warningCount,
      issues: c.issues,
      map,
      compiled: ok && map ? compileMap(map) : null,
    };
  };

  if (!isObj(input)) {
    c.error('NOT_AN_OBJECT', '$', '地图文件的顶层必须是一个 JSON 对象。', '用 { "id": …, "name": …, "districts": [], "tiles": [], "routes": [] } 作为骨架。');
    return finish(null);
  }

  /* ----------------------------- top level ----------------------------- */
  c.unknownKeys(input, TOP_KEYS, '$');
  if (input.formatVersion !== undefined && input.formatVersion !== MAP_FORMAT_VERSION) {
    c.error(
      'UNSUPPORTED_VERSION',
      'formatVersion',
      `formatVersion ${JSON.stringify(input.formatVersion)} 不受支持。`,
      `目前只支持 "formatVersion": ${MAP_FORMAT_VERSION}。`
    );
  }
  c.id(input, 'id', '$', '地图');
  c.requiredString(input, 'name', '$', '地图');
  c.optionalString(input, 'description', '$');

  if (input.rules !== undefined) {
    if (!isObj(input.rules)) {
      c.error('WRONG_TYPE', 'rules', '"rules" 必须是对象。', '写成 "rules": { "startCash": 1500 }，或删掉它使用默认规则。');
    } else {
      c.unknownKeys(input.rules, RULE_KEYS, 'rules');
      c.int(input.rules, 'startCash', 'rules', { min: 0 });
      c.int(input.rules, 'passStartBonus', 'rules', { min: 0 });
      c.int(input.rules, 'jailBail', 'rules', { min: 0 });
      c.int(input.rules, 'maxJailTurns', 'rules', { min: 1, max: 10 });
      const scale = input.rules.rentScale;
      if (scale !== undefined && (typeof scale !== 'number' || !Number.isFinite(scale))) {
        c.error('WRONG_TYPE', 'rules.rentScale', `"rentScale" 必须是数字，现在是 ${JSON.stringify(scale)}。`, '写成 1.5 这样的数字（不加引号）。');
      } else if (typeof scale === 'number' && (scale < RENT_SCALE_MIN || scale > RENT_SCALE_MAX)) {
        c.error(
          'OUT_OF_RANGE',
          'rules.rentScale',
          `"rentScale" 的值 ${scale} 超出范围（应为 ${RENT_SCALE_MIN} 到 ${RENT_SCALE_MAX}）。`,
          `改成 ${RENT_SCALE_MIN} 到 ${RENT_SCALE_MAX} 之间的数字，1 表示标准租金。`
        );
      }
      validateHouseRules(c, input.rules.houseRules);
      c.int(input.rules, 'goalNetWorth', 'rules', { min: 0 });
      const goal = input.rules.goalNetWorth;
      const startCash = typeof input.rules.startCash === 'number' ? input.rules.startCash : DEFAULT_RULES.startCash;
      if (typeof goal === 'number' && Number.isInteger(goal) && goal > 0 && goal <= startCash) {
        c.error(
          'OUT_OF_RANGE',
          'rules.goalNetWorth',
          `"goalNetWorth" 是 ${goal}，不大于起始资金 ${startCash}，开局就达标了。`,
          `改成大于 ${startCash} 的数（常见是起始资金的 2–3 倍），或写 0 关掉胜利目标。`
        );
      }
    }
  }

  let structureBroken = false;
  for (const key of ['districts', 'tiles', 'routes'] as const) {
    if (!Array.isArray(input[key])) {
      structureBroken = true;
      c.error(
        input[key] === undefined ? 'MISSING_FIELD' : 'WRONG_TYPE',
        key,
        `"${key}" 必须是数组。`,
        `补上 "${key}": [ … ]。`
      );
    }
  }
  if (structureBroken) return finish(null);

  const rawDistricts = input.districts as unknown[];
  const rawTiles = input.tiles as unknown[];
  const rawRoutes = input.routes as unknown[];

  /* ----------------------------- districts ----------------------------- */
  const districts: MapDistrict[] = [];
  rawDistricts.forEach((raw, i) => {
    const path = `districts[${i}]`;
    if (!isObj(raw)) {
      c.error('WRONG_TYPE', path, '每个区必须是对象。', '写成 { "id": "old-town", "name": "老城", "color": "#FF8C42", "tier": 2 }。');
      return;
    }
    c.unknownKeys(raw, DISTRICT_KEYS, path);
    const id = c.id(raw, 'id', path, '区');
    c.requiredString(raw, 'name', path, '区');
    const color = c.requiredString(raw, 'color', path, '区');
    if (color !== undefined && !COLOR_PATTERN.test(color)) {
      c.error('INVALID_COLOR', `${path}.color`, `颜色 "${color}" 不是 #RRGGBB 格式。`, '用 6 位十六进制颜色，如 "#FF8C42"。');
    }
    c.int(raw, 'tier', path, { required: true, min: MAP_TIER_MIN, max: MAP_TIER_MAX });
    c.optionalString(raw, 'description', path);
    if (id !== undefined) districts.push(raw as unknown as MapDistrict);
  });

  /* ------------------------------- tiles ------------------------------- */
  const tiles: TileEntry[] = [];
  rawTiles.forEach((raw, i) => {
    const path = tilePath(i);
    if (!isObj(raw)) {
      c.error('WRONG_TYPE', path, '每个格子必须是对象。', '写成 { "id": "tea-lane", "type": "property", "district": "old-town", "name": "茶巷", "at": [1, 0] }。');
      return;
    }
    c.unknownKeys(raw, TILE_KEYS, path);
    const id = c.id(raw, 'id', path, '格子');

    let typeOk = false;
    const type = c.requiredString(raw, 'type', path, '格子');
    if (type !== undefined) {
      if ((MAP_TILE_TYPES as readonly string[]).includes(type)) {
        typeOk = true;
      } else {
        const guess = closest(type, MAP_TILE_TYPES);
        c.error(
          'UNKNOWN_TILE_TYPE',
          `${path}.type`,
          `格子类型 "${type}" 不存在。`,
          guess ? `是不是想写 "${guess}"？可选类型：${listHint([...MAP_TILE_TYPES])}。` : `可选类型：${listHint([...MAP_TILE_TYPES])}。`,
          id ? [id] : undefined
        );
      }
    }

    c.optionalString(raw, 'name', path);
    c.optionalString(raw, 'district', path);
    c.optionalString(raw, 'description', path);

    let coordOk = false;
    const at = raw.at;
    if (at === undefined) {
      c.error('MISSING_FIELD', `${path}.at`, '格子缺少坐标 "at"。', '补上 "at": [x, y]，x 向右、y 向下，都是非负整数。', id ? [id] : undefined);
    } else if (!Array.isArray(at) || at.length !== 2 || !at.every((n) => isInt(n) && n >= 0)) {
      c.error('INVALID_COORD', `${path}.at`, `坐标 ${JSON.stringify(at)} 不合法。`, '写成 [x, y]，两个非负整数，如 [3, 0]。', id ? [id] : undefined);
    } else {
      coordOk = true;
    }

    if (raw.tags !== undefined && (!Array.isArray(raw.tags) || !raw.tags.every((t) => typeof t === 'string'))) {
      c.error('WRONG_TYPE', `${path}.tags`, '"tags" 必须是字符串数组。', '写成 "tags": ["seaside"]，或删掉。');
    }
    c.int(raw, 'price', path, { min: 1 });
    c.int(raw, 'houseCost', path, { min: 1 });
    c.int(raw, 'fee', path, { min: 0 });
    c.int(raw, 'amount', path, { min: 0 });
    c.int(raw, 'passToll', path, { min: 0 });
    if (raw.rent !== undefined && (!Array.isArray(raw.rent) || !raw.rent.every((n) => isInt(n) && n >= 0))) {
      c.error('WRONG_TYPE', `${path}.rent`, '"rent" 必须是非负整数数组。', '写成 "rent": [4, 20, 60, 155, 215, 275]，或删掉它使用默认租金。');
    }

    if (id !== undefined && typeOk) {
      tiles.push({ tile: raw as unknown as MapTile, index: i, path, coordOk });
    }
  });

  /* ------------------------------- routes ------------------------------ */
  const routes: Array<{ route: MapRoute; path: string }> = [];
  rawRoutes.forEach((raw, i) => {
    const path = `routes[${i}]`;
    if (!isObj(raw)) {
      c.error('WRONG_TYPE', path, '每条路线必须是对象。', '写成 { "id": "ring", "loop": true, "tiles": ["start", "…"] }。');
      return;
    }
    c.unknownKeys(raw, ROUTE_KEYS, path);
    const id = c.id(raw, 'id', path, '路线');
    c.optionalString(raw, 'name', path);
    if (raw.loop !== undefined && typeof raw.loop !== 'boolean') {
      c.error('WRONG_TYPE', `${path}.loop`, '"loop" 必须是 true 或 false。', '写成 "loop": true（不带引号）。');
    }
    if (raw.twoWay !== undefined && typeof raw.twoWay !== 'boolean') {
      c.error('WRONG_TYPE', `${path}.twoWay`, '"twoWay" 必须是 true 或 false。', '写成 "twoWay": true（不带引号）。');
    }
    const list = raw.tiles;
    if (!Array.isArray(list) || !list.every((t) => typeof t === 'string')) {
      c.error('WRONG_TYPE', `${path}.tiles`, '路线的 "tiles" 必须是格子 id 字符串数组。', '写成 "tiles": ["start", "tea-lane", …]。');
      return;
    }
    if (id !== undefined) routes.push({ route: raw as unknown as MapRoute, path });
  });

  /* ------------------------------- decks ------------------------------- */
  const cards: CardEntry[] = [];
  const deckCardCount: Record<string, number> = { chance: 0, fate: 0 };
  if (input.decks !== undefined) {
    if (!isObj(input.decks)) {
      c.error('WRONG_TYPE', 'decks', '"decks" 必须是对象。', '写成 "decks": { "chance": [ … ], "fate": [ … ] }。');
    } else {
      c.unknownKeys(input.decks, [...MAP_DECK_TYPES], 'decks');
      for (const deck of MAP_DECK_TYPES) {
        const list = input.decks[deck];
        if (list === undefined) continue;
        if (!Array.isArray(list)) {
          c.error('WRONG_TYPE', `decks.${deck}`, `"${deck}" 必须是卡牌数组。`, `写成 "${deck}": [ { "id": …, "title": …, "text": …, "effect": { … } } ]。`);
          continue;
        }
        deckCardCount[deck] = list.length;
        list.forEach((raw, i) => {
          const path = `decks.${deck}[${i}]`;
          if (!isObj(raw)) {
            c.error('WRONG_TYPE', path, '每张卡必须是对象。', '写成 { "id": "fish-harvest", "title": "…", "text": "…", "effect": { "kind": "gain", "amount": 100 } }。');
            return;
          }
          c.unknownKeys(raw, CARD_KEYS, path);
          const id = c.id(raw, 'id', path, '卡牌');
          c.requiredString(raw, 'title', path, '卡牌');
          c.requiredString(raw, 'text', path, '卡牌');
          const eff = raw.effect;
          if (!isObj(eff)) {
            c.error('MISSING_FIELD', `${path}.effect`, '卡牌缺少 "effect" 对象。', '补上 "effect": { "kind": "gain", "amount": 100 }。');
            return;
          }
          const ePath = `${path}.effect`;
          const kind = c.requiredString(eff, 'kind', ePath, '卡牌效果');
          if (kind === undefined) return;
          if (!(MAP_CARD_EFFECT_KINDS as readonly string[]).includes(kind)) {
            const guess = closest(kind, MAP_CARD_EFFECT_KINDS);
            c.error(
              'UNKNOWN_EFFECT',
              `${ePath}.kind`,
              `卡牌效果 "${kind}" 不存在。`,
              `${guess ? `是不是想写 "${guess}"？` : ''}可选效果：${listHint([...MAP_CARD_EFFECT_KINDS])}。`
            );
            return;
          }
          c.unknownKeys(eff, ['kind', ...EFFECT_KEYS[kind]], ePath);
          let shapeOk = true;
          const need = (key: string, min?: number) => {
            if (c.int(eff, key, ePath, { required: true, min }) === undefined) shapeOk = false;
          };
          switch (kind) {
            case 'gain':
            case 'pay':
            case 'collect_from_each':
            case 'pay_each':
              need('amount', 1);
              break;
            case 'repairs':
              need('perHouse', 0);
              need('perHotel', 0);
              break;
            case 'move_steps':
              need('steps');
              if (eff.steps === 0) c.warn('NO_OP_CARD', `${ePath}.steps`, '移动 0 步的卡没有效果。', '改成非零整数；负数表示沿来路后退。');
              break;
            case 'move_to':
              if (c.requiredString(eff, 'tile', ePath, '卡牌效果') === undefined) shapeOk = false;
              if (eff.collectStartBonus !== undefined && typeof eff.collectStartBonus !== 'boolean') {
                c.error('WRONG_TYPE', `${ePath}.collectStartBonus`, '"collectStartBonus" 必须是 true 或 false。', '写成 true 或 false（不带引号）。');
              }
              break;
            case 'move_nearest':
              if (eff.tileType === undefined && eff.tag === undefined) {
                shapeOk = false;
                c.error('MISSING_FIELD', ePath, 'move_nearest 需要 "tileType" 或 "tag" 至少一个。', '加上 "tileType": "transit"，或 "tag": "seaside"。');
              }
              if (eff.tileType !== undefined && !(MAP_TILE_TYPES as readonly string[]).includes(String(eff.tileType))) {
                shapeOk = false;
                c.error('UNKNOWN_TILE_TYPE', `${ePath}.tileType`, `格子类型 ${JSON.stringify(eff.tileType)} 不存在。`, `可选类型：${listHint([...MAP_TILE_TYPES])}。`);
              }
              if (eff.tag !== undefined && typeof eff.tag !== 'string') {
                shapeOk = false;
                c.error('WRONG_TYPE', `${ePath}.tag`, '"tag" 必须是字符串。', '写成 "tag": "seaside"。');
              }
              c.int(eff, 'rentMultiplier', ePath, { min: 1 });
              break;
          }
          if (id !== undefined && shapeOk) cards.push({ card: raw as unknown as MapCard, deck, path });
        });
      }
    }
  }

  const map = input as unknown as MapDef;

  /* ======================= semantic checks ======================= */

  // Duplicate ids
  const dupCheck = <T>(items: T[], getId: (x: T) => string, getPath: (x: T) => string, what: string, isTile = false) => {
    const seen = new Map<string, string>();
    for (const item of items) {
      const id = getId(item);
      const prevPath = seen.get(id);
      if (prevPath !== undefined) {
        c.error(
          'DUPLICATE_ID',
          `${getPath(item)}.id`,
          `${what} id "${id}" 重复（第一次出现在 ${prevPath}）。`,
          `给其中一个换个唯一的 id，如 "${id}-2"，并同步修改引用它的地方。`,
          isTile ? [id] : undefined
        );
      } else {
        seen.set(id, getPath(item));
      }
    }
  };
  dupCheck(districts, (d) => d.id, (d) => `districts[${rawDistricts.indexOf(d)}]`, '区');
  dupCheck(tiles, (t) => t.tile.id, (t) => t.path, '格子', true);
  dupCheck(routes, (r) => r.route.id, (r) => r.path, '路线');
  dupCheck(cards, (x) => x.card.id, (x) => x.path, '卡牌');

  const tileById = new Map<string, TileEntry>();
  for (const t of tiles) if (!tileById.has(t.tile.id)) tileById.set(t.tile.id, t);
  const districtIds = new Set(districts.map((d) => d.id));
  const ofType = (type: MapTileType) => tiles.filter((t) => t.tile.type === type);

  // Start
  const starts = ofType('start');
  if (starts.length === 0) {
    c.error('MISSING_START', 'tiles', '地图没有起点。', '把一个格子的 "type" 设为 "start"，并把它放进一条 "loop": true 的路线。');
  } else if (starts.length > 1) {
    for (const s of starts.slice(1)) {
      c.error(
        'MULTIPLE_STARTS',
        `${s.path}.type`,
        `地图只能有一个起点，"${s.tile.id}" 是多出来的（第一个起点是 "${starts[0].tile.id}"）。`,
        '把多余起点的 "type" 改成别的类型，如 "rest"。',
        [s.tile.id]
      );
    }
  }

  // Jail
  const jails = ofType('jail');
  if (jails.length > 1) {
    for (const j of jails.slice(1)) {
      c.error('MULTIPLE_JAILS', `${j.path}.type`, `地图只能有一个监狱，"${j.tile.id}" 是多出来的。`, '把多余监狱的 "type" 改成别的类型。', [j.tile.id]);
    }
  }
  if (jails.length === 0) {
    const gotoTiles = ofType('go_to_jail');
    const gotoCards = cards.filter((x) => x.card.effect.kind === 'go_to_jail');
    const firstPath = gotoTiles[0]?.path ?? gotoCards[0]?.path;
    if (firstPath) {
      c.error(
        'MISSING_JAIL',
        firstPath,
        '地图里有"直接入狱"的格子或卡牌，但没有监狱。',
        '加一个 "type": "jail" 的格子并放进路线；或者去掉所有 go_to_jail 格子和卡牌。',
        gotoTiles.map((t) => t.tile.id)
      );
    }
    const freeCards = cards.filter((x) => x.card.effect.kind === 'jail_free');
    for (const x of freeCards) {
      c.warn('JAIL_CARD_WITHOUT_JAIL', `${x.path}.effect`, '地图没有监狱，出狱卡没有用。', '删掉这张卡，或给地图加一个监狱。');
    }
  }

  // Names, districts, overrides
  for (const { tile, path } of tiles) {
    const ownable = MAP_OWNABLE_TYPES.includes(tile.type);
    if (ownable && (typeof tile.name !== 'string' || tile.name.trim() === '')) {
      c.error('MISSING_NAME', `${path}.name`, `${TYPE_LABEL[tile.type]}格 "${tile.id}" 缺少名称。`, '补上 "name": "…"，2–5 个字最好排版。', [tile.id]);
    }
    if (tile.type === 'property') {
      if (typeof tile.district !== 'string') {
        c.error(
          'PROPERTY_WITHOUT_DISTRICT',
          `${path}.district`,
          `地产 "${tile.id}" 没有所属区。`,
          districts.length ? `补上 "district"，可选：${listHint([...districtIds])}。` : '先在 "districts" 里定义区，再给地产填 "district"。',
          [tile.id]
        );
      } else if (!districtIds.has(tile.district)) {
        const guess = closest(tile.district, districtIds);
        c.error(
          'UNKNOWN_DISTRICT',
          `${path}.district`,
          `区 "${tile.district}" 不存在。`,
          guess ? `是不是想写 "${guess}"？` : `可选：${listHint([...districtIds])}；或在 "districts" 里新增这个区。`,
          [tile.id]
        );
      }
      if (tile.rent !== undefined && Array.isArray(tile.rent) && tile.rent.length !== 6) {
        c.error('RENT_LENGTH', `${path}.rent`, `地产的租金表必须正好 6 个数，现在是 ${tile.rent.length} 个。`, '按 [空地, 1 栋, 2 栋, 3 栋, 4 栋, 酒店] 写 6 个数，或删掉使用默认值。', [tile.id]);
      }
    } else if (tile.district !== undefined) {
      c.warn('DISTRICT_IGNORED', `${path}.district`, `只有地产格会用到 "district"，${TYPE_LABEL[tile.type]}格上的这个字段会被忽略。`, '删掉这个字段。', [tile.id]);
    }
    if (Array.isArray(tile.rent) && tile.rent.some((v, i) => i > 0 && v < tile.rent![i - 1])) {
      c.warn('RENT_NOT_INCREASING', `${path}.rent`, '租金表没有逐级递增，玩家盖房反而少收租。', '把数字改成从小到大排列。', [tile.id]);
    }
    if (!ownable) {
      for (const key of ['price', 'houseCost', 'rent'] as const) {
        if (tile[key] !== undefined) {
          c.warn('OVERRIDE_IGNORED', join(path, key), `${TYPE_LABEL[tile.type]}格不能买卖，"${key}" 会被忽略。`, '删掉这个字段。', [tile.id]);
        }
      }
    } else if (tile.type !== 'property' && tile.houseCost !== undefined) {
      c.warn('OVERRIDE_IGNORED', `${path}.houseCost`, `${TYPE_LABEL[tile.type]}不能盖房，"houseCost" 会被忽略。`, '删掉这个字段。', [tile.id]);
    }
    if (tile.fee !== undefined && tile.type !== 'toll') {
      c.warn('OVERRIDE_IGNORED', `${path}.fee`, '"fee" 只对收费站（toll）生效。', '删掉这个字段，或把格子类型改成 "toll"。', [tile.id]);
    }
    if (tile.amount !== undefined && tile.type !== 'tax') {
      c.warn('OVERRIDE_IGNORED', `${path}.amount`, '"amount" 只对税务格（tax）生效。', '删掉这个字段，或把格子类型改成 "tax"。', [tile.id]);
    }
    if (tile.passToll !== undefined && tile.type !== 'property') {
      c.warn('OVERRIDE_IGNORED', `${path}.passToll`, '"passToll"（咽喉过路费）只对地产（property）生效。', '删掉这个字段，或把格子类型改成 "property"。', [tile.id]);
    }
  }

  // District sizes
  districts.forEach((d) => {
    const path = `districts[${rawDistricts.indexOf(d)}]`;
    const count = tiles.filter((t) => t.tile.type === 'property' && t.tile.district === d.id).length;
    if (count === 0) {
      c.warn('DISTRICT_UNUSED', path, `区 "${d.id}" 没有任何地产。`, '给几块地产填上这个区，或删掉这个区。');
    } else if (count === 1) {
      c.warn('DISTRICT_TOO_SMALL', path, `区 "${d.id}" 只有 1 块地产，一买下就垄断，没有争夺。`, '每个区放 2–4 块地产。');
    }
  });

  // Coordinates
  const occupied = new Map<string, TileEntry>();
  for (const t of tiles) {
    if (!t.coordOk) continue;
    const key = `${t.tile.at[0]},${t.tile.at[1]}`;
    const other = occupied.get(key);
    if (other) {
      const [x, y] = t.tile.at;
      const free = [
        [x + 1, y],
        [x, y + 1],
        [x - 1, y],
        [x, y - 1],
      ].find(([fx, fy]) => fx >= 0 && fy >= 0 && !occupied.has(`${fx},${fy}`));
      c.error(
        'COORD_OVERLAP',
        `${t.path}.at`,
        `"${t.tile.id}" 和 "${other.tile.id}" 都放在 [${x}, ${y}]，重叠了。`,
        free ? `把其中一个挪开，比如 [${free[0]}, ${free[1]}] 是空的；注意路线上前后格仍要相邻。` : '把其中一个挪到空位，并保持路线相邻。',
        [t.tile.id, other.tile.id]
      );
    } else {
      occupied.set(key, t);
    }
  }

  // Areas (decoration): well formed, unique, and never on top of a tile.
  const rawAreas = input.areas;
  if (rawAreas !== undefined && !Array.isArray(rawAreas)) {
    c.error('WRONG_TYPE', 'areas', '"areas" 必须是数组。', '写成 "areas": [{ "id": "med-sea", "name": "地中海", "rect": [13, 1, 3, 3] }]，或删掉。');
  }
  const areas: Array<{ area: MapArea; path: string }> = [];
  (Array.isArray(rawAreas) ? rawAreas : []).forEach((raw, i) => {
    const path = `areas[${i}]`;
    if (!isObj(raw)) {
      c.error('WRONG_TYPE', path, '每个区域必须是对象。', '写成 { "id": "med-sea", "name": "地中海", "rect": [13, 1, 3, 3] }。');
      return;
    }
    c.unknownKeys(raw, AREA_KEYS, path);
    const id = c.id(raw, 'id', path, '区域');
    const name = c.requiredString(raw, 'name', path, '区域');
    if (raw.kind !== undefined && !(MAP_AREA_KINDS as readonly unknown[]).includes(raw.kind)) {
      c.error('WRONG_TYPE', `${path}.kind`, `区域类型 ${JSON.stringify(raw.kind)} 不存在。`, `可选：${listHint([...MAP_AREA_KINDS])}，不写就是 "sea"。`);
    }
    const rect = raw.rect;
    const rectOk =
      Array.isArray(rect) &&
      rect.length === 4 &&
      rect.every((n) => isInt(n)) &&
      (rect[0] as number) >= 0 &&
      (rect[1] as number) >= 0 &&
      (rect[2] as number) >= 1 &&
      (rect[3] as number) >= 1 &&
      (rect[2] as number) <= AREA_MAX_SIDE &&
      (rect[3] as number) <= AREA_MAX_SIDE;
    if (!rectOk) {
      c.error(
        'INVALID_AREA_RECT',
        `${path}.rect`,
        `区域范围 ${JSON.stringify(rect)} 不合法。`,
        `写成 [x, y, 宽, 高]：x、y 是非负整数，宽和高是 1–${AREA_MAX_SIDE} 的整数，如 [13, 1, 3, 3]。`
      );
    }
    if (id !== undefined && name !== undefined && rectOk) areas.push({ area: raw as unknown as MapArea, path });
  });
  dupCheck(areas, (a) => a.area.id, (a) => a.path, '区域');
  const cellsOf = (r: [number, number, number, number]) => {
    const out: string[] = [];
    for (let y = r[1]; y < r[1] + r[3]; y++) for (let x = r[0]; x < r[0] + r[2]; x++) out.push(`${x},${y}`);
    return out;
  };
  const areaAt = new Map<string, string>();
  for (const { area, path } of areas) {
    const covered = cellsOf(area.rect)
      .map((k) => occupied.get(k)?.tile.id)
      .filter((tid): tid is string => tid !== undefined);
    if (covered.length) {
      c.error(
        'AREA_OVERLAPS_TILE',
        `${path}.rect`,
        `区域 "${area.id}" 盖住了格子 ${listHint(covered, 6)}。`,
        '区域只能画在没有格子的空地上：缩小或挪动它的 rect。',
        covered
      );
    }
    const clash = cellsOf(area.rect).map((k) => areaAt.get(k)).find((other) => other !== undefined);
    if (clash) {
      c.warn('AREA_OVERLAP', `${path}.rect`, `区域 "${area.id}" 和 "${clash}" 重叠，会画在一起。`, '挪开其中一个，或把它们合成一个区域。');
    }
    for (const k of cellsOf(area.rect)) if (!areaAt.has(k)) areaAt.set(k, area.id);
  }

  // Routes
  const onRoute = new Set<string>();
  for (const { route, path } of routes) {
    const ids = route.tiles;
    const min = route.loop ? 3 : 2;
    if (ids.length < min) {
      c.error(
        'ROUTE_TOO_SHORT',
        `${path}.tiles`,
        `路线 "${route.id}" 只有 ${ids.length} 格，${route.loop ? '环形路线至少 3 格' : '路线至少 2 格'}。`,
        '补足格子，或删掉这条路线。'
      );
    }
    const seenInRoute = new Map<string, number>();
    ids.forEach((id, j) => {
      onRoute.add(id);
      if (!tileById.has(id)) {
        const guess = closest(id, tileById.keys());
        c.error(
          'UNKNOWN_TILE_REF',
          `${path}.tiles[${j}]`,
          `路线 "${route.id}" 引用了不存在的格子 "${id}"。`,
          guess ? `是不是想写 "${guess}"？` : '先在 "tiles" 里定义这个格子，或从路线里删掉。'
        );
      }
      const first = seenInRoute.get(id);
      if (first !== undefined) {
        c.error(
          'ROUTE_REPEATS_TILE',
          `${path}.tiles[${j}]`,
          `格子 "${id}" 在路线 "${route.id}" 里出现了两次（第 ${first} 和第 ${j} 个）。`,
          '一条路线里每格只能出现一次；需要回头就拆成两条路线，在交汇格上相接。',
          tileById.has(id) ? [id] : undefined
        );
      } else {
        seenInRoute.set(id, j);
      }
    });

    const pairs: Array<[number, number]> = [];
    for (let j = 0; j + 1 < ids.length; j++) pairs.push([j, j + 1]);
    if (route.loop && ids.length >= 3) pairs.push([ids.length - 1, 0]);
    for (const [ja, jb] of pairs) {
      const a = tileById.get(ids[ja]);
      const b = tileById.get(ids[jb]);
      if (!a || !b || !a.coordOk || !b.coordOk) continue;
      const [ax, ay] = a.tile.at;
      const [bx, by] = b.tile.at;
      const dist = Math.abs(ax - bx) + Math.abs(ay - by);
      if (dist === 1) continue;
      const closing = jb === 0;
      c.error(
        'NOT_ADJACENT',
        `${path}.tiles[${jb}]`,
        closing
          ? `环形路线 "${route.id}" 首尾不相邻："${a.tile.id}" [${ax}, ${ay}] → "${b.tile.id}" [${bx}, ${by}]，距离 ${dist}。`
          : `路线 "${route.id}" 中 "${a.tile.id}" [${ax}, ${ay}] → "${b.tile.id}" [${bx}, ${by}] 不相邻，距离 ${dist}。`,
        dist === 0
          ? '两格坐标相同，先解决重叠。'
          : `相邻两格必须上下左右挨着（距离 1）。把 "${b.tile.id}" 挪到 "${a.tile.id}" 旁边，或在两格之间补 ${dist - 1} 个格子。`,
        [a.tile.id, b.tile.id]
      );
    }
  }

  for (const t of tiles) {
    if (!onRoute.has(t.tile.id)) {
      c.error(
        'ORPHAN_TILE',
        t.path,
        `格子 "${t.tile.id}" 不在任何路线上，玩家永远走不到。`,
        '把它的 id 加进某条路线的 "tiles"，或删掉这个格子。',
        [t.tile.id]
      );
    }
  }

  // Graph: dead ends, reachability, return to start
  const validRouteDefs = routes.map((r) => ({ ...r.route, tiles: r.route.tiles.filter((id) => tileById.has(id)) }));
  const next = new Map<string, string[]>();
  const prev = new Map<string, string[]>();
  for (const id of tileById.keys()) {
    next.set(id, []);
    prev.set(id, []);
  }
  for (const [a, b] of routeEdges({ routes: validRouteDefs })) {
    next.get(a)!.push(b);
    prev.get(b)!.push(a);
  }

  const routed = tiles.filter((t) => onRoute.has(t.tile.id) && tileById.get(t.tile.id) === t);
  const deadEnds = new Set<string>();
  for (const t of routed) {
    if (next.get(t.tile.id)!.length === 0) {
      deadEnds.add(t.tile.id);
      c.error(
        'DEAD_END',
        t.path,
        `格子 "${t.tile.id}" 是死路：走到这里就没有下一格了。`,
        '把它所在的路线设为 "loop": true，或让路线最后一格接回另一条路线上的格子（在那条路线的格子旁边结束）。',
        [t.tile.id]
      );
    }
    // Exits a mover actually sees: no U-turns, so the tile it came from does not count.
    const outs = next.get(t.tile.id)!;
    const ins = prev.get(t.tile.id)!;
    const exits = ins.length === 0 ? outs.length : Math.max(...ins.map((p) => outs.filter((n) => n !== p).length));
    for (const p of ins) {
      if (outs.length > 0 && outs.every((n) => n === p)) {
        c.error(
          'U_TURN_DEAD_END',
          t.path,
          `从 "${p}" 走到 "${t.tile.id}" 后，唯一的出口是原路返回；引擎禁止掉头，这里会变成死胡同。`,
          `让 "${t.tile.id}" 再连到别的格子（比如把路线接回主路），或者删掉这段双向的尽头。`,
          [t.tile.id, p]
        );
      }
    }
    if (exits > MAX_JUNCTION_EXITS) {
      c.warn('TOO_MANY_EXITS', t.path, `岔路口 "${t.tile.id}" 有 ${exits} 个方向，选择太多会拖慢节奏。`, `每个岔路口最多 ${MAX_JUNCTION_EXITS} 个方向。`, [t.tile.id]);
    }
  }

  if (starts.length === 1 && onRoute.has(starts[0].tile.id)) {
    const startId = starts[0].tile.id;
    const bfs = (from: string, edges: Map<string, string[]>) => {
      const seen = new Set<string>([from]);
      const queue = [from];
      while (queue.length) {
        const cur = queue.shift()!;
        for (const n of edges.get(cur) ?? []) {
          if (!seen.has(n)) {
            seen.add(n);
            queue.push(n);
          }
        }
      }
      return seen;
    };
    const forward = bfs(startId, next);
    const backward = bfs(startId, prev);
    for (const t of routed) {
      const id = t.tile.id;
      if (!forward.has(id)) {
        c.error(
          'UNREACHABLE',
          t.path,
          `从起点出发走不到格子 "${id}"。`,
          '它所在的路线要从某个能走到的格子出发：让该路线的第一格是主路线上的一个格子（这样它就成为岔路口）。',
          [id]
        );
      } else if (!backward.has(id) && !deadEnds.has(id)) {
        c.error(
          'NO_RETURN',
          t.path,
          `走到格子 "${id}" 之后再也回不到起点。`,
          '检查它后面的路线：最后一格要接回主路线上的格子，或者把路线设为环形。',
          [id]
        );
      }
    }
  } else if (starts.length === 1) {
    // Start exists but is on no route: ORPHAN_TILE already reported it.
  }

  // Decks
  for (const deck of MAP_DECK_TYPES) {
    const deckTiles = ofType(deck);
    if (deckTiles.length > 0 && deckCardCount[deck] === 0) {
      c.error(
        'MISSING_DECK',
        `decks.${deck}`,
        `地图有 ${deckTiles.length} 个${TYPE_LABEL[deck]}格，但 "${deck}" 卡组是空的。`,
        `在 "decks": { "${deck}": [ … ] } 里至少写 8 张原创卡牌。`,
        deckTiles.map((t) => t.tile.id)
      );
    } else if (deckTiles.length === 0 && deckCardCount[deck] > 0) {
      c.warn('DECK_UNUSED', `decks.${deck}`, `"${deck}" 卡组有卡，但地图上没有${TYPE_LABEL[deck]}格，抽不到。`, `加几个 "type": "${deck}" 的格子，或删掉这个卡组。`);
    }
  }

  for (const { card, path } of cards) {
    const eff = card.effect;
    if (eff.kind === 'move_to' && !tileById.has(eff.tile)) {
      const guess = closest(eff.tile, tileById.keys());
      c.error(
        'UNKNOWN_TILE_REF',
        `${path}.effect.tile`,
        `卡牌 "${card.id}" 要移动到不存在的格子 "${eff.tile}"。`,
        guess ? `是不是想写 "${guess}"？` : '改成一个已存在的格子 id。'
      );
    }
    if (eff.kind === 'move_nearest') {
      const matches = tiles.filter(
        (t) =>
          (eff.tileType === undefined || t.tile.type === eff.tileType) &&
          (eff.tag === undefined || (t.tile.tags ?? []).includes(eff.tag))
      );
      if (matches.length === 0) {
        const what = [eff.tileType && `类型 "${eff.tileType}"`, eff.tag && `标签 "${eff.tag}"`].filter(Boolean).join(' 且 ');
        c.error('NO_MATCHING_TILE', `${path}.effect`, `卡牌 "${card.id}" 找不到${what}的格子。`, '改成地图上存在的类型或标签，或给相应格子加上 "tags"。');
      }
    }
  }

  if (tiles.length > 0 && tiles.length < 12) {
    c.warn('MAP_TOO_SMALL', 'tiles', `地图只有 ${tiles.length} 格，太小了。`, '一般 30–60 格比较合适。');
  }

  return finish(map);
}
