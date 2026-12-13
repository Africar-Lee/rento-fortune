/**
 * Pure edits on a MapDef for the editor. Every function returns a new object and never
 * mutates its input: `produce` clones, then the edit mutates the clone.
 */
import {
  defaultDecks,
  MAP_FORMAT_VERSION,
  MAP_OWNABLE_TYPES,
  type MapArea,
  type MapDef,
  type MapDistrict,
  type MapRoute,
  type MapTile,
  type MapTileType,
} from '@rento/shared/map';

export type Cell = [number, number];

export function produce<T>(value: T, edit: (draft: T) => void): T {
  const draft = structuredClone(value);
  edit(draft);
  return draft;
}

/** Makes an arbitrary parsed value safe for the editor to render: arrays exist, tiles keep valid coordinates. */
export function coerceForEditor(raw: unknown): MapDef {
  const obj = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  return {
    ...(obj as Partial<MapDef>),
    id: typeof obj.id === 'string' ? obj.id : 'my-map',
    name: typeof obj.name === 'string' ? obj.name : '我的地图',
    districts: Array.isArray(obj.districts) ? (obj.districts as MapDistrict[]) : [],
    tiles: Array.isArray(obj.tiles) ? (obj.tiles as MapTile[]) : [],
    routes: Array.isArray(obj.routes) ? (obj.routes as MapRoute[]) : [],
    // Areas are optional: keep a list (even with broken entries, for the issues panel), drop anything else.
    areas: Array.isArray(obj.areas) ? (obj.areas as MapArea[]) : undefined,
  } as MapDef;
}

export function hasCoord(t: MapTile): boolean {
  return (
    Array.isArray(t?.at) &&
    t.at.length === 2 &&
    Number.isInteger(t.at[0]) &&
    Number.isInteger(t.at[1])
  );
}

export const cellKey = (x: number, y: number) => `${x},${y}`;

export function tileAtCell(def: MapDef, x: number, y: number): MapTile | undefined {
  return def.tiles.find((t) => hasCoord(t) && t.at[0] === x && t.at[1] === y);
}

export function boundsOf(def: MapDef): { minX: number; minY: number; maxX: number; maxY: number } | null {
  const placed = def.tiles.filter(hasCoord);
  if (placed.length === 0) return null;
  return {
    minX: Math.min(...placed.map((t) => t.at[0])),
    minY: Math.min(...placed.map((t) => t.at[1])),
    maxX: Math.max(...placed.map((t) => t.at[0])),
    maxY: Math.max(...placed.map((t) => t.at[1])),
  };
}

/** Shifts every tile so no coordinate is negative (the format needs x, y ≥ 0). Relative layout is kept. */
export function normalizeCoords(def: MapDef): MapDef {
  const b = boundsOf(def);
  if (!b || (b.minX >= 0 && b.minY >= 0)) return def;
  const dx = b.minX < 0 ? -b.minX : 0;
  const dy = b.minY < 0 ? -b.minY : 0;
  return produce(def, (d) => {
    for (const t of d.tiles) if (hasCoord(t)) t.at = [t.at[0] + dx, t.at[1] + dy];
    for (const a of d.areas ?? []) if (isAreaRect(a.rect)) a.rect = [a.rect[0] + dx, a.rect[1] + dy, a.rect[2], a.rect[3]];
  });
}

/* ------------------------------- areas ------------------------------- */

export const isAreaRect = (r: unknown): r is [number, number, number, number] =>
  Array.isArray(r) && r.length === 4 && r.every((n) => Number.isInteger(n)) && r[2] >= 1 && r[3] >= 1;

/**
 * The biggest empty rectangle inside the tiles' bounds (no tile, no other area), for a new area.
 * Prefers rectangles enclosed on all four sides, which is where a sea between roads goes.
 */
export function suggestAreaRect(def: MapDef): [number, number, number, number] {
  const b = boundsOf(def);
  if (!b) return [0, 0, 3, 3];
  const cols = b.maxX - b.minX + 1;
  const rows = b.maxY - b.minY + 1;
  const used = new Set<string>();
  for (const t of def.tiles) if (hasCoord(t)) used.add(`${t.at[0]},${t.at[1]}`);
  for (const a of def.areas ?? []) {
    if (!isAreaRect(a.rect)) continue;
    for (let y = a.rect[1]; y < a.rect[1] + a.rect[3]; y++) for (let x = a.rect[0]; x < a.rect[0] + a.rect[2]; x++) used.add(`${x},${y}`);
  }
  const free = (x: number, y: number) => !used.has(`${x},${y}`);
  let best: [number, number, number, number] | null = null;
  let bestScore = 0;
  for (let y0 = 0; y0 < rows; y0++)
    for (let x0 = 0; x0 < cols; x0++) {
      if (!free(b.minX + x0, b.minY + y0)) continue;
      let maxW = cols - x0;
      for (let h = 1; y0 + h <= rows; h++) {
        let w = 0;
        while (w < maxW && free(b.minX + x0 + w, b.minY + y0 + h - 1)) w++;
        maxW = w;
        if (w === 0) break;
        const x = b.minX + x0;
        const y = b.minY + y0;
        const enclosed = x > b.minX && y > b.minY && x + w - 1 < b.maxX && y + h - 1 < b.maxY;
        const score = w * h * (enclosed ? 2 : 1) * (0.6 + (0.4 * Math.min(w, h)) / Math.max(w, h));
        if (score > bestScore) {
          bestScore = score;
          best = [x, y, w, h];
        }
      }
    }
  return best ?? [b.maxX + 2, b.minY, 3, 3];
}

export function addArea(def: MapDef): { def: MapDef; id: string } {
  const taken = new Set((def.areas ?? []).map((a) => a.id));
  let n = taken.size + 1;
  while (taken.has(`sea-${n}`)) n++;
  const id = `sea-${n}`;
  const rect = suggestAreaRect(def);
  return {
    id,
    def: produce(def, (d) => {
      (d.areas ??= []).push({ id, name: '海域', rect });
    }),
  };
}

export function patchArea(def: MapDef, id: string, patch: Partial<MapArea>): MapDef {
  return produce(def, (d) => {
    const a = d.areas?.find((x) => x.id === id);
    if (!a) return;
    Object.assign(a, patch);
    if (a.kind === 'sea') delete a.kind;
  });
}

export function deleteArea(def: MapDef, id: string): MapDef {
  return produce(def, (d) => {
    d.areas = (d.areas ?? []).filter((a) => a.id !== id);
    if (d.areas.length === 0) delete d.areas;
  });
}

/* ------------------------------------------------------------------ */
/* Ids and names                                                       */
/* ------------------------------------------------------------------ */

export const ID_PREFIX: Record<MapTileType, string> = {
  start: 'start',
  property: 'lot',
  transit: 'station',
  utility: 'utility',
  chance: 'chance',
  fate: 'fate',
  tax: 'tax',
  toll: 'toll',
  jail: 'jail',
  go_to_jail: 'go-to-jail',
  rest: 'rest',
};

/** Types a map has at most one of. */
export const SINGLETON_TYPES: readonly MapTileType[] = ['start', 'jail'];

const AUTO_NAME = /^(地块|车站|公用事业) ?\d+$/;

export function nextFreeId(taken: Iterable<string>, prefix: string, bare = false): string {
  const set = new Set(taken);
  if (bare && !set.has(prefix)) return prefix;
  for (let n = 1; ; n++) {
    const id = `${prefix}-${n}`;
    if (!set.has(id)) return id;
  }
}

function autoName(type: MapTileType, id: string): string | undefined {
  const n = /-(\d+)$/.exec(id)?.[1] ?? '';
  if (type === 'property') return `地块 ${n}`.trim();
  if (type === 'transit') return `车站 ${n}`.trim();
  if (type === 'utility') return `公用事业 ${n}`.trim();
  return undefined;
}

/** A fresh tile of `type` at `cell`, with an id unique in `def`. */
export function makeTile(def: MapDef, type: MapTileType, cell: Cell, district?: string): MapTile {
  const id = nextFreeId(
    def.tiles.map((t) => t.id),
    ID_PREFIX[type],
    SINGLETON_TYPES.includes(type)
  );
  const tile: MapTile = { id, type, at: [cell[0], cell[1]] };
  const name = autoName(type, id);
  if (name) tile.name = name;
  if (type === 'property' && district) tile.district = district;
  return tile;
}

/** Changes a tile's type in place on a draft, dropping fields the new type would ignore. */
function retype(def: MapDef, tile: MapTile, type: MapTileType, district?: string): void {
  tile.type = type;
  const ownable = MAP_OWNABLE_TYPES.includes(type);
  if (type !== 'property') delete tile.district;
  else if (district) tile.district = district;
  if (!ownable) {
    delete tile.price;
    delete tile.rent;
  }
  if (type !== 'property') {
    delete tile.houseCost;
    delete tile.passToll;
  }
  if (type !== 'toll') delete tile.fee;
  if (type !== 'tax') delete tile.amount;
  if (tile.name && AUTO_NAME.test(tile.name)) delete tile.name;
  if (ownable && !tile.name) tile.name = autoName(type, tile.id) ?? '地块';
  void def;
}

/* ------------------------------------------------------------------ */
/* Tile edits                                                          */
/* ------------------------------------------------------------------ */

export function setTileType(def: MapDef, ids: string[], type: MapTileType, district?: string): MapDef {
  return produce(def, (d) => {
    for (const t of d.tiles) if (ids.includes(t.id)) retype(d, t, type, district);
  });
}

export function addTileAt(def: MapDef, type: MapTileType, cell: Cell, district?: string): { def: MapDef; id: string } {
  if (tileAtCell(def, cell[0], cell[1])) return { def, id: tileAtCell(def, cell[0], cell[1])!.id };
  const tile = makeTile(def, type, cell, district);
  return { def: normalizeCoords({ ...def, tiles: [...def.tiles, tile] }), id: tile.id };
}

export function moveTile(def: MapDef, id: string, to: Cell): MapDef {
  if (tileAtCell(def, to[0], to[1])) return def;
  return normalizeCoords(
    produce(def, (d) => {
      const t = d.tiles.find((x) => x.id === id);
      if (t) t.at = [to[0], to[1]];
    })
  );
}

export function patchTile(def: MapDef, id: string, patch: Partial<MapTile>): MapDef {
  return produce(def, (d) => {
    const t = d.tiles.find((x) => x.id === id);
    if (!t) return;
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined || v === '' || (Array.isArray(v) && v.length === 0)) delete (t as unknown as Record<string, unknown>)[k];
      else (t as unknown as Record<string, unknown>)[k] = v;
    }
  });
}

/** Renames a tile id everywhere: routes and move_to cards follow. Returns null when the new id is taken or malformed. */
export function renameTileId(def: MapDef, from: string, to: string): MapDef | null {
  if (from === to) return def;
  if (!/^[a-z0-9][a-z0-9-]*$/.test(to)) return null;
  if (def.tiles.some((t) => t.id === to)) return null;
  return produce(def, (d) => {
    for (const t of d.tiles) if (t.id === from) t.id = to;
    for (const r of d.routes) r.tiles = r.tiles.map((x) => (x === from ? to : x));
    for (const deck of [d.decks?.chance, d.decks?.fate]) {
      for (const c of deck ?? []) if (c.effect?.kind === 'move_to' && c.effect.tile === from) c.effect.tile = to;
    }
  });
}

/**
 * Splits a route at a removed tile or a cut edge. A loop opens there; an open route breaks in two.
 * Pieces shorter than two tiles are dropped.
 */
function splitRoute(route: MapRoute, cutAfter: number, removeAt: number | null, takenIds: Set<string>): MapRoute[] {
  const ids = route.tiles;
  if (route.loop) {
    // Rotate so the cut sits at the end, then open the loop.
    let rotated: string[];
    if (removeAt !== null) rotated = [...ids.slice(removeAt + 1), ...ids.slice(0, removeAt)];
    else rotated = [...ids.slice(cutAfter + 1), ...ids.slice(0, cutAfter + 1)];
    if (rotated.length < 2) return [];
    return [{ ...route, loop: false, tiles: rotated }];
  }
  const a = removeAt !== null ? ids.slice(0, removeAt) : ids.slice(0, cutAfter + 1);
  const b = removeAt !== null ? ids.slice(removeAt + 1) : ids.slice(cutAfter + 1);
  const out: MapRoute[] = [];
  if (a.length >= 2) out.push({ ...route, tiles: a });
  if (b.length >= 2) {
    const id = out.length ? nextFreeId(takenIds, route.id) : route.id;
    takenIds.add(id);
    out.push({ ...route, id, ...(route.name && out.length ? { name: `${route.name}（续）` } : {}), tiles: b });
  }
  return out;
}

export function deleteTiles(def: MapDef, ids: string[]): MapDef {
  if (ids.length === 0) return def;
  let routes = def.routes;
  for (const id of ids) {
    const taken = new Set(routes.map((r) => r.id));
    routes = routes.flatMap((r) => {
      const i = r.tiles.indexOf(id);
      return i < 0 ? [r] : splitRoute(r, -1, i, taken);
    });
  }
  return { ...def, tiles: def.tiles.filter((t) => !ids.includes(t.id)), routes };
}

/** Removes the road between two tiles in every route that has it (either direction). */
export function cutEdge(def: MapDef, a: string, b: string): MapDef {
  const taken = new Set(def.routes.map((r) => r.id));
  const routes = def.routes.flatMap((r) => {
    const n = r.tiles.length;
    for (let i = 0; i < n; i++) {
      const j = i + 1 < n ? i + 1 : r.loop ? 0 : -1;
      if (j < 0) break;
      const x = r.tiles[i];
      const y = r.tiles[j];
      if ((x === a && y === b) || (x === b && y === a)) return splitRoute(r, i, null, taken);
    }
    return [r];
  });
  return { ...def, routes };
}

/* ------------------------------------------------------------------ */
/* Routes                                                              */
/* ------------------------------------------------------------------ */

/**
 * Commits a drawn road: every cell becomes (or reuses) a tile, and one route goes through them.
 * `loop` closes the road back to its first cell.
 */
export function commitRoad(
  def: MapDef,
  cells: Cell[],
  opts: { type: MapTileType; district?: string; twoWay: boolean; loop: boolean }
): { def: MapDef; routeId: string | null } {
  if (cells.length < 2) return { def, routeId: null };
  let next = def;
  const ids: string[] = [];
  for (const c of cells) {
    const existing = tileAtCell(next, c[0], c[1]);
    if (existing) {
      ids.push(existing.id);
      continue;
    }
    // Singleton types (start, jail) would clash when painted along a road: fall back to property.
    const hasSingleton = SINGLETON_TYPES.includes(opts.type) && next.tiles.some((t) => t.type === opts.type);
    const type: MapTileType = hasSingleton ? 'property' : opts.type;
    const tile = makeTile(next, type, c, opts.district);
    next = { ...next, tiles: [...next.tiles, tile] };
    ids.push(tile.id);
  }
  const loop = opts.loop && ids.length >= 3;
  const routeId = nextFreeId(
    next.routes.map((r) => r.id),
    'route'
  );
  const route: MapRoute = { id: routeId, tiles: ids };
  if (loop) route.loop = true;
  if (opts.twoWay) route.twoWay = true;
  next = { ...next, routes: [...next.routes, route] };
  return { def: normalizeCoords(next), routeId };
}

export function patchRoute(def: MapDef, id: string, patch: Partial<MapRoute>): MapDef {
  return produce(def, (d) => {
    const r = d.routes.find((x) => x.id === id);
    if (!r) return;
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined || v === '' || v === false) delete (r as unknown as Record<string, unknown>)[k];
      else (r as unknown as Record<string, unknown>)[k] = v;
    }
  });
}

export function reverseRoute(def: MapDef, id: string): MapDef {
  return produce(def, (d) => {
    const r = d.routes.find((x) => x.id === id);
    if (r) r.tiles = [...r.tiles].reverse();
  });
}

export function deleteRoute(def: MapDef, id: string): MapDef {
  return { ...def, routes: def.routes.filter((r) => r.id !== id) };
}

/* ------------------------------------------------------------------ */
/* Districts                                                           */
/* ------------------------------------------------------------------ */

/** District colours offered in the editor: the brand palette plus a few more that read well under ink. */
export const DISTRICT_PALETTE = [
  '#FF3B30',
  '#FF7A1A',
  '#FFD60A',
  '#9BE15D',
  '#00C2A8',
  '#3A86FF',
  '#8B5CF6',
  '#FF5DA2',
  '#A0522D',
  '#5BC0EB',
  '#2E8B57',
  '#C2185B',
  '#7A7A7A',
  '#1E3A8A',
] as const;

export const DISTRICT_NAME_POOL = [
  '柳巷', '枫街', '桃坊', '竹里', '梅园', '松坡', '荷塘', '杏林', '橘岸', '栗湾',
  '榆村', '桂坊', '兰亭', '菊坡', '樱町', '槐里', '茶山', '桑田', '芦洲', '藕塘',
];

export const LOT_NAME_POOL = [
  '茶铺', '面馆', '书摊', '花店', '布庄', '果园', '鱼铺', '酒坊', '米行', '药房',
  '灯铺', '糕点铺', '豆腐坊', '香料行', '纸伞店', '陶器铺', '绣坊', '琴行', '画廊', '茶楼',
  '客栈', '钟表行', '裁缝铺', '杂货铺', '糖果屋', '面包房', '木匠铺', '铁匠铺', '扇子铺', '剪纸社',
  '风筝铺', '凉茶摊', '花灯坊', '墨砚斋', '棋社', '戏楼', '渔具店', '竹编铺', '粮仓', '马车行',
];

export function addDistrict(def: MapDef): { def: MapDef; id: string } {
  const id = nextFreeId(
    def.districts.map((d) => d.id),
    'district'
  );
  const usedNames = new Set(def.districts.map((d) => d.name));
  const usedColors = new Set(def.districts.map((d) => d.color.toUpperCase()));
  const name = DISTRICT_NAME_POOL.find((n) => !usedNames.has(n)) ?? `街区 ${def.districts.length + 1}`;
  const color = DISTRICT_PALETTE.find((c) => !usedColors.has(c)) ?? DISTRICT_PALETTE[def.districts.length % DISTRICT_PALETTE.length];
  const tier = Math.min(8, 1 + def.districts.length);
  return { def: { ...def, districts: [...def.districts, { id, name, color, tier }] }, id };
}

export function patchDistrict(def: MapDef, id: string, patch: Partial<MapDistrict>): MapDef {
  return produce(def, (d) => {
    const x = d.districts.find((v) => v.id === id);
    if (!x) return;
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined || v === '') delete (x as unknown as Record<string, unknown>)[k];
      else (x as unknown as Record<string, unknown>)[k] = v;
    }
  });
}

export function renameDistrictId(def: MapDef, from: string, to: string): MapDef | null {
  if (from === to) return def;
  if (!/^[a-z0-9][a-z0-9-]*$/.test(to) || def.districts.some((d) => d.id === to)) return null;
  return produce(def, (d) => {
    for (const x of d.districts) if (x.id === from) x.id = to;
    for (const t of d.tiles) if (t.district === from) t.district = to;
  });
}

/** Deletes a district; its lots move to the first remaining district (or lose theirs). */
export function deleteDistrict(def: MapDef, id: string): MapDef {
  const rest = def.districts.filter((d) => d.id !== id);
  return produce({ ...def, districts: rest }, (d) => {
    for (const t of d.tiles) {
      if (t.district !== id) continue;
      if (rest[0]) t.district = rest[0].id;
      else delete t.district;
    }
  });
}

/* ------------------------------------------------------------------ */
/* Templates                                                           */
/* ------------------------------------------------------------------ */

export function blankMap(): MapDef {
  return {
    formatVersion: MAP_FORMAT_VERSION,
    id: 'my-map',
    name: '我的地图',
    description: '',
    rules: {},
    districts: [],
    tiles: [],
    routes: [],
  };
}

/** Cells of a W×H ring, clockwise from the top-left corner. */
function ringCells(w: number, h: number, ox = 0, oy = 0): Cell[] {
  const cells: Cell[] = [];
  for (let x = 0; x < w; x++) cells.push([ox + x, oy]);
  for (let y = 1; y < h; y++) cells.push([ox + w - 1, oy + y]);
  for (let x = w - 2; x >= 0; x--) cells.push([ox + x, oy + h - 1]);
  for (let y = h - 2; y >= 1; y--) cells.push([ox, oy + y]);
  return cells;
}

/** Splits n lots into district groups of 2–3 (a lone lot joins its neighbour group). */
function groupSizes(n: number): number[] {
  if (n <= 0) return [];
  if (n <= 3) return [n];
  if (n === 4) return [2, 2];
  const sizes: number[] = [];
  let left = n;
  while (left > 0) {
    if (left === 4) {
      sizes.push(2, 2);
      break;
    }
    const take = left >= 3 ? 3 : left;
    sizes.push(take);
    left -= take;
  }
  return sizes;
}

/**
 * Beginner ring: start, jail, rest and go-to-jail on the corners; each side gets a chance or fate
 * near its start, a station in the middle, and tax / utility near its end when long enough.
 * The rest are lots, grouped side by side into districts of 2–3 with rising tiers.
 */
export function ringTemplate(w: number, h: number, opts: { name?: string; id?: string } = {}): MapDef {
  w = Math.max(4, Math.min(16, Math.round(w)));
  h = Math.max(4, Math.min(14, Math.round(h)));
  const cells = ringCells(w, h);
  const corners = [0, w - 1, w - 1 + h - 1, 2 * (w - 1) + h - 1];
  const cornerTypes: MapTileType[] = ['start', 'jail', 'rest', 'go_to_jail'];

  const types: MapTileType[] = cells.map(() => 'property');
  corners.forEach((c, i) => (types[c] = cornerTypes[i]));
  const sideSpecials: Array<{ first: MapTileType; last?: MapTileType }> = [
    { first: 'chance', last: 'tax' },
    { first: 'fate', last: 'utility' },
    { first: 'chance' },
    { first: 'fate', last: 'utility' },
  ];
  for (let s = 0; s < 4; s++) {
    const from = corners[s] + 1;
    const to = s < 3 ? corners[s + 1] : cells.length; // exclusive
    const len = to - from;
    const mid = Math.floor(len / 2);
    if (len >= 4) types[from + 1] = sideSpecials[s].first;
    if (len >= 5) types[from + mid] = 'transit';
    const last = sideSpecials[s].last;
    if (last && len >= 6 && len - 2 !== mid && len - 2 !== 1) types[from + len - 2] = last;
  }

  // Districts: lots per side, split into groups of 2–3.
  const groups: number[][] = [];
  for (let s = 0; s < 4; s++) {
    const from = corners[s] + 1;
    const to = s < 3 ? corners[s + 1] : cells.length;
    const lots: number[] = [];
    for (let i = from; i < to; i++) if (types[i] === 'property') lots.push(i);
    let k = 0;
    for (const size of groupSizes(lots.length)) {
      groups.push(lots.slice(k, k + size));
      k += size;
    }
  }
  const districts: MapDistrict[] = groups.map((_, i) => ({
    id: `district-${i + 1}`,
    name: DISTRICT_NAME_POOL[i % DISTRICT_NAME_POOL.length],
    color: DISTRICT_PALETTE[i % DISTRICT_PALETTE.length],
    tier: groups.length > 1 ? 1 + Math.round((i * 7) / (groups.length - 1)) : 1,
  }));
  const districtOf = new Map<number, string>();
  groups.forEach((g, i) => g.forEach((idx) => districtOf.set(idx, districts[i].id)));

  const counters: Partial<Record<MapTileType, number>> = {};
  let lotName = 0;
  const tiles: MapTile[] = cells.map((c, i) => {
    const type = types[i];
    const n = (counters[type] = (counters[type] ?? 0) + 1);
    const id = SINGLETON_TYPES.includes(type) || type === 'rest' || type === 'go_to_jail' ? ID_PREFIX[type] : `${ID_PREFIX[type]}-${n}`;
    const tile: MapTile = { id, type, at: c };
    if (type === 'property') {
      tile.name = LOT_NAME_POOL[lotName++ % LOT_NAME_POOL.length];
      tile.district = districtOf.get(i);
    } else if (type === 'transit') tile.name = ['东站', '南站', '西站', '北站'][(n - 1) % 4];
    else if (type === 'utility') tile.name = n === 1 ? '水厂' : '电厂';
    if (type === 'utility') tile.tags = [n === 1 ? 'water' : 'power'];
    return tile;
  });

  const def: MapDef = {
    formatVersion: MAP_FORMAT_VERSION,
    id: opts.id ?? 'my-ring',
    name: opts.name ?? '新手环线',
    description: `${cells.length} 格单环，没有岔路，适合新手和测试。`,
    rules: { startCash: 1500, goalNetWorth: 3000 },
    districts,
    tiles,
    routes: [{ id: 'ring', name: '环线', loop: true, tiles: tiles.map((t) => t.id) }],
    decks: defaultDecks('start', types),
  };
  return def;
}

/**
 * Ring plus one one-way shortcut across the middle, from the left side to the right side.
 * The shortcut skips the start (no bonus) and has a toll in the middle.
 */
export function ringShortcutTemplate(w: number, h: number): MapDef {
  w = Math.max(6, Math.min(16, Math.round(w)));
  h = Math.max(5, Math.min(14, Math.round(h)));
  const base = ringTemplate(w, h, { id: 'my-shortcut', name: '环线加捷径' });
  const ym = Math.floor(h / 2);
  const left = base.tiles.find((t) => t.at[0] === 0 && t.at[1] === ym)!;
  const right = base.tiles.find((t) => t.at[0] === w - 1 && t.at[1] === ym)!;
  const inner: MapTile[] = [];
  const shortcutDistrict: MapDistrict = {
    id: 'district-shortcut',
    name: '捷径街',
    color: '#1E3A8A',
    tier: 6,
  };
  const len = w - 2;
  const mid = Math.floor(len / 2);
  let lot = 0;
  for (let i = 0; i < len; i++) {
    const at: Cell = [1 + i, ym];
    if (i === mid) inner.push({ id: 'toll-shortcut', type: 'toll', name: '捷径关卡', at, fee: 40 });
    else {
      lot += 1;
      inner.push({
        id: `shortcut-lot-${lot}`,
        type: 'property',
        name: ['夜市', '戏院', '钟楼', '画舫', '茶馆', '码头', '酒楼', '花市'][(lot - 1) % 8],
        district: shortcutDistrict.id,
        at,
      });
    }
  }
  // Two-lot districts read best on a short street; a long one gets a second district.
  const lots = inner.filter((t) => t.type === 'property');
  const districts = [...base.districts, shortcutDistrict];
  if (lots.length >= 5) {
    const second: MapDistrict = { id: 'district-shortcut-2', name: '桥市', color: '#C2185B', tier: 7 };
    districts.push(second);
    lots.slice(Math.ceil(lots.length / 2)).forEach((t) => (t.district = second.id));
  }
  // Left side runs bottom→top in the ring, so the shortcut starts at the left tile and joins the right tile.
  return {
    ...base,
    decks: defaultDecks('start', [...base.tiles, ...inner].map((t) => t.type)),
    description: `${base.tiles.length + inner.length} 格：一个环加一条单行捷径，捷径跳过起点，中间有收费站。`,
    districts,
    tiles: [...base.tiles, ...inner],
    routes: [
      ...base.routes,
      { id: 'shortcut', name: '捷径', tiles: [left.id, ...inner.map((t) => t.id), right.id] },
    ],
  };
}
