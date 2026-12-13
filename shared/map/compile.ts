import {
  DEFAULT_HOUSE_RULES,
  DEFAULT_RULES,
  mergeHouseRules,
  DEFAULT_TAX_AMOUNT,
  DEFAULT_TOLL_FEE,
  DEFAULT_TRANSIT_PRICE,
  DEFAULT_UTILITY_PRICE,
  propertyPrice,
  propertyRent,
  tierHouseCost,
  transitRent,
  utilityMultipliers,
} from './economy.js';
import { MAP_FORMAT_VERSION } from './types.js';
import type {
  CompiledArea,
  CompiledDistrict,
  CompiledMap,
  CompiledRules,
  CompiledTile,
  MapDef,
  MapTileType,
} from './types.js';

export const DEFAULT_TILE_NAMES: Record<MapTileType, string> = {
  start: '起点',
  property: '地块',
  transit: '车站',
  utility: '公用事业',
  chance: '机会',
  fate: '命运',
  tax: '税务局',
  toll: '收费站',
  jail: '监狱',
  go_to_jail: '直接入狱',
  rest: '休息区',
};

/** Directed edges implied by the routes, deduplicated, in route order. */
export function routeEdges(map: Pick<MapDef, 'routes'>): Array<[string, string]> {
  const seen = new Set<string>();
  const edges: Array<[string, string]> = [];
  for (const route of map.routes) {
    const ids = route.tiles;
    const pairs: Array<[string, string]> = [];
    for (let i = 0; i + 1 < ids.length; i++) pairs.push([ids[i], ids[i + 1]]);
    if (route.loop && ids.length > 1) pairs.push([ids[ids.length - 1], ids[0]]);
    if (route.twoWay) {
      // Reverse edges come after the forward ones, so next[0] keeps the route's main direction.
      const forward = pairs.slice();
      for (const [a, b] of forward) pairs.push([b, a]);
    }
    for (const [a, b] of pairs) {
      const key = `${a}\u0000${b}`;
      if (seen.has(key)) continue;
      seen.add(key);
      edges.push([a, b]);
    }
  }
  return edges;
}

/**
 * Turns a map that passed validateMap() into the graph the engine
 * and renderer use. It does not re-validate; call validateMap() first.
 */
/**
 * Junctions and merges as a mover sees them under the no-U-turn rule: a tile is a junction
 * when some way of arriving leaves two or more exits (stepping straight back does not count),
 * and a merge when two or more ways in lead to the same way out. A plain two-way street tile
 * is neither.
 */
export function decisionPoints(edges: Array<[string, string]>): { junctions: Set<string>; merges: Set<string> } {
  const outs = new Map<string, string[]>();
  const ins = new Map<string, string[]>();
  for (const [a, b] of edges) {
    if (!outs.has(a)) outs.set(a, []);
    if (!ins.has(b)) ins.set(b, []);
    outs.get(a)!.push(b);
    ins.get(b)!.push(a);
  }
  const ids = new Set([...outs.keys(), ...ins.keys()]);
  const junctions = new Set<string>();
  const merges = new Set<string>();
  for (const id of ids) {
    const o = [...new Set(outs.get(id) ?? [])];
    const i = [...new Set(ins.get(id) ?? [])];
    const isJunction = i.length === 0 ? o.length > 1 : i.some((p) => o.filter((n) => n !== p).length > 1);
    const isMerge = o.length === 0 ? i.length > 1 : o.some((n) => i.filter((p) => p !== n).length > 1);
    if (isJunction) junctions.add(id);
    if (isMerge) merges.add(id);
  }
  return { junctions, merges };
}

export function compileMap(map: MapDef): CompiledMap {
  const rules: CompiledRules = {
    ...DEFAULT_RULES,
    ...(map.rules ?? {}),
    houseRules: mergeHouseRules(DEFAULT_HOUSE_RULES, map.rules?.houseRules),
  };

  const districts: CompiledDistrict[] = map.districts.map((d) => ({
    id: d.id,
    name: d.name,
    color: d.color,
    tier: d.tier,
    tileIds: map.tiles.filter((t) => t.type === 'property' && t.district === d.id).map((t) => t.id),
  }));
  const districtById = new Map(districts.map((d) => [d.id, d]));

  const transitCount = map.tiles.filter((t) => t.type === 'transit').length;
  const utilityCount = map.tiles.filter((t) => t.type === 'utility').length;

  const tiles: CompiledTile[] = map.tiles.map((t, index) => {
    let price: number | null = null;
    let houseCost: number | null = null;
    let rent: number[] | null = null;
    let fee: number | null = null;
    let amount: number | null = null;

    if (t.type === 'property') {
      const d = t.district ? districtById.get(t.district) : undefined;
      const tier = d?.tier ?? 1;
      const k = d ? d.tileIds.indexOf(t.id) : 0;
      const n = d ? d.tileIds.length : 1;
      price = t.price ?? propertyPrice(tier, Math.max(0, k), n);
      houseCost = t.houseCost ?? tierHouseCost(tier);
      rent = t.rent ? [...t.rent] : propertyRent(price, rules.rentScale);
    } else if (t.type === 'transit') {
      price = t.price ?? DEFAULT_TRANSIT_PRICE;
      rent = t.rent ? [...t.rent] : transitRent(price, transitCount, rules.rentScale);
    } else if (t.type === 'utility') {
      price = t.price ?? DEFAULT_UTILITY_PRICE;
      rent = t.rent ? [...t.rent] : utilityMultipliers(utilityCount);
    } else if (t.type === 'toll') {
      fee = t.fee ?? DEFAULT_TOLL_FEE;
    } else if (t.type === 'tax') {
      amount = t.amount ?? DEFAULT_TAX_AMOUNT;
    }

    return {
      id: t.id,
      index,
      type: t.type,
      name: t.name ?? DEFAULT_TILE_NAMES[t.type],
      at: [t.at[0], t.at[1]],
      district: t.type === 'property' ? t.district ?? null : null,
      tags: t.tags ? [...t.tags] : [],
      next: [],
      prev: [],
      isJunction: false,
      isMerge: false,
      price,
      houseCost,
      rent,
      fee,
      amount,
      passToll: t.type === 'property' && t.passToll ? t.passToll : null,
      description: t.description?.trim() || null,
    };
  });

  const byId: Record<string, CompiledTile> = {};
  for (const t of tiles) byId[t.id] = t;

  for (const [a, b] of routeEdges(map)) {
    byId[a]?.next.push(b);
    byId[b]?.prev.push(a);
  }
  const flags = decisionPoints(routeEdges(map));
  for (const t of tiles) {
    t.isJunction = flags.junctions.has(t.id);
    t.isMerge = flags.merges.has(t.id);
  }

  const areas: CompiledArea[] = (map.areas ?? []).map((a) => ({
    id: a.id,
    name: a.name,
    kind: a.kind ?? 'sea',
    rect: [a.rect[0], a.rect[1], a.rect[2], a.rect[3]],
  }));
  // Areas sit inside the board, but count them in the bounds in case one reaches past the tiles.
  const xs = [...tiles.map((t) => t.at[0]), ...areas.flatMap((a) => [a.rect[0], a.rect[0] + a.rect[2] - 1])];
  const ys = [...tiles.map((t) => t.at[1]), ...areas.flatMap((a) => [a.rect[1], a.rect[1] + a.rect[3] - 1])];

  return {
    formatVersion: map.formatVersion ?? MAP_FORMAT_VERSION,
    id: map.id,
    name: map.name,
    description: map.description ?? '',
    rules,
    districts,
    tiles,
    byId,
    startId: tiles.find((t) => t.type === 'start')?.id ?? tiles[0]?.id ?? '',
    jailId: tiles.find((t) => t.type === 'jail')?.id ?? null,
    junctionIds: tiles.filter((t) => t.isJunction).map((t) => t.id),
    mergeIds: tiles.filter((t) => t.isMerge).map((t) => t.id),
    transitIds: tiles.filter((t) => t.type === 'transit').map((t) => t.id),
    utilityIds: tiles.filter((t) => t.type === 'utility').map((t) => t.id),
    decks: {
      chance: [...(map.decks?.chance ?? [])],
      fate: [...(map.decks?.fate ?? [])],
    },
    areas,
    bounds: {
      minX: xs.length ? Math.min(...xs) : 0,
      minY: ys.length ? Math.min(...ys) : 0,
      maxX: xs.length ? Math.max(...xs) : 0,
      maxY: ys.length ? Math.max(...ys) : 0,
    },
  };
}
