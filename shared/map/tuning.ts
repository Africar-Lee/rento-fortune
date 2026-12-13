/**
 * "Tuning" a map = changing its numbers without touching its structure. Players with the
 * map-tuner permission may save tuned versions of a server map; anything else needs an admin.
 *
 * Tunable: the rules, district tiers, tile prices / house costs / rents / fees / tax amounts /
 * pass tolls, and card amounts (plus card text, so the wording can follow a new number).
 * Everything else (tiles, coordinates, names, routes, districts, colours, card titles and kinds,
 * areas, the map's name and id) is structure.
 */
import { MAP_FORMAT_VERSION } from './types.js';
import type { MapDef } from './types.js';

export const TUNABLE_TILE_KEYS = ['price', 'houseCost', 'rent', 'fee', 'amount', 'passToll'] as const;
export const TUNABLE_EFFECT_KEYS = ['amount', 'steps', 'rentMultiplier', 'perHouse', 'perHotel', 'collectStartBonus'] as const;

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

/** The map with every tunable value removed: two maps with equal structure give equal results. */
export function mapStructure(def: MapDef): Json {
  const clone = JSON.parse(JSON.stringify(def ?? {})) as Record<string, any>;
  delete clone.$schema;
  delete clone.rules;
  clone.formatVersion = clone.formatVersion ?? MAP_FORMAT_VERSION;
  for (const d of Array.isArray(clone.districts) ? clone.districts : []) if (d && typeof d === 'object') delete d.tier;
  for (const t of Array.isArray(clone.tiles) ? clone.tiles : []) {
    if (t && typeof t === 'object') for (const k of TUNABLE_TILE_KEYS) delete t[k];
  }
  const decks = clone.decks && typeof clone.decks === 'object' ? Object.values(clone.decks) : [];
  for (const deck of decks) {
    for (const c of Array.isArray(deck) ? deck : []) {
      if (!c || typeof c !== 'object') continue;
      delete c.text;
      if (c.effect && typeof c.effect === 'object') for (const k of TUNABLE_EFFECT_KEYS) delete c.effect[k];
    }
  }
  return clone as Json;
}

/** Path of the first difference between two JSON values ("" when the roots differ), or null when equal. */
function firstDifference(a: Json | undefined, b: Json | undefined, path: string): string | null {
  if (a === b) return null;
  if (Array.isArray(a) && Array.isArray(b)) {
    const n = Math.max(a.length, b.length);
    for (let i = 0; i < n; i++) {
      const d = firstDifference(a[i], b[i], `${path}[${i}]`);
      if (d !== null) return d;
    }
    return null;
  }
  const isObj = (v: unknown): v is Record<string, Json> => !!v && typeof v === 'object' && !Array.isArray(v);
  if (isObj(a) && isObj(b)) {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const k of [...keys].sort()) {
      const d = firstDifference(a[k], b[k], path ? `${path}.${k}` : k);
      if (d !== null) return d;
    }
    return null;
  }
  return path;
}

const FIELD_LABEL: Record<string, string> = {
  id: 'id',
  name: '名称',
  type: '类型',
  at: '坐标',
  district: '街区',
  tags: '标签',
  description: '简介',
  color: '颜色',
  tiles: '经过的格子',
  loop: '是否成环',
  twoWay: '是否双向',
  title: '标题',
  effect: '效果',
  kind: '类型',
  rect: '范围',
};

/** "name" → 名称, "at[0]" → 坐标, "effect.kind" → 效果. */
function fieldLabel(rest: string): string {
  const key = /^[^.[]+/.exec(rest)?.[0] ?? rest;
  return FIELD_LABEL[key] ?? key;
}

/** Plain words for where a structural change is, e.g. 格子「埃及」的名称. */
function describePath(path: string, def: MapDef): string {
  const m = /^(tiles|districts|routes|areas)\[(\d+)\](?:\.(.+))?$/.exec(path);
  if (m) {
    const [, list, idx, rest] = m;
    const item = (def as unknown as Record<string, Array<{ id?: string; name?: string }> | undefined>)[list]?.[Number(idx)];
    const what = { tiles: '格子', districts: '街区', routes: '路线', areas: '海域' }[list];
    const label = item ? `${what}「${item.name || item.id}」` : `第 ${Number(idx) + 1} 个${what}（增删了${what}）`;
    return rest ? `${label}的${fieldLabel(rest)}` : label;
  }
  const deck = /^decks\.(chance|fate)\[(\d+)\](?:\.(.+))?$/.exec(path);
  if (deck) {
    const card = def.decks?.[deck[1] as 'chance' | 'fate']?.[Number(deck[2])];
    const label = card ? `卡牌「${card.title}」` : `${deck[1] === 'chance' ? '机会' : '命运'}卡组（增删了卡牌）`;
    return deck[3] ? `${label}的${fieldLabel(deck[3])}` : label;
  }
  return FIELD_LABEL[path] ? `地图的${FIELD_LABEL[path]}` : path || '整张地图';
}

/**
 * Null when `after` only changes tunable values of `before`; otherwise where the first structural
 * change is, in words for the player.
 */
export function structuralChange(before: MapDef, after: MapDef): string | null {
  const path = firstDifference(mapStructure(before), mapStructure(after), '');
  return path === null ? null : describePath(path, after);
}
