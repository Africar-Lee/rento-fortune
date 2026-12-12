import { describe, expect, it } from 'vitest';
import { defaultDecks } from './defaultDecks.js';
import type { MapDef, MapTile, MapTileType } from './types.js';
import { validateMap } from './validate.js';

/** A ring of the given tile types around a rectangle, starting at the top-left corner. */
function ringMap(types: MapTileType[], startId = 'home'): MapDef {
  const n = types.length;
  const w = Math.ceil(n / 4) + 1;
  const h = Math.ceil((n - 2 * w) / 2) + 2;
  const coords: Array<[number, number]> = [];
  for (let x = 0; x < w; x++) coords.push([x, 0]);
  for (let y = 1; y < h; y++) coords.push([w - 1, y]);
  for (let x = w - 2; x >= 0; x--) coords.push([x, h - 1]);
  for (let y = h - 2; y >= 1; y--) coords.push([0, y]);
  expect(coords.length).toBeGreaterThanOrEqual(n);
  const ring = coords.slice(0, coords.length);
  const tiles: MapTile[] = ring.map((at, i) => {
    const type = types[i] ?? 'property';
    const id = i === 0 ? startId : `t${i}`;
    const tile: MapTile = { id, type, at };
    if (type === 'property') Object.assign(tile, { name: `地${i}`, district: i % 2 ? 'east' : 'west' });
    if (type === 'transit' || type === 'utility') tile.name = `站${i}`;
    return tile;
  });
  return {
    id: 'deck-test',
    name: '卡组测试',
    districts: [
      { id: 'east', name: '东区', color: '#FF3B30', tier: 2 },
      { id: 'west', name: '西区', color: '#3A86FF', tier: 3 },
    ],
    tiles,
    routes: [{ id: 'ring', loop: true, tiles: tiles.map((t) => t.id) }],
  };
}

const deckIssues = (m: MapDef) =>
  validateMap(m).issues.filter((i) => i.severity === 'error' || i.path.startsWith('decks'));

describe('defaultDecks', () => {
  it('validates with only a start tile known', () => {
    const types: MapTileType[] = ['start', 'property', 'chance', 'property', 'property', 'fate', 'property', 'property', 'tax', 'property', 'chance', 'property', 'property', 'fate'];
    const m = ringMap(types);
    m.decks = defaultDecks('home');
    expect(deckIssues(m)).toEqual([]);
    expect(m.decks.chance!.length).toBeGreaterThanOrEqual(10);
    expect(m.decks.fate!.length).toBeGreaterThanOrEqual(10);
  });

  it('adds jail, station and utility cards when those tiles exist', () => {
    const types: MapTileType[] = ['start', 'property', 'chance', 'transit', 'property', 'fate', 'jail', 'property', 'utility', 'property', 'go_to_jail', 'chance', 'property', 'fate', 'property', 'rest'];
    const m = ringMap(types);
    const decks = defaultDecks('home', types);
    m.decks = decks;
    expect(deckIssues(m)).toEqual([]);
    const kinds = [...decks.chance!, ...decks.fate!].map((c) => c.effect.kind);
    expect(kinds).toContain('go_to_jail');
    expect(kinds).toContain('jail_free');
    expect(kinds).toContain('move_nearest');
  });

  it('leaves a deck empty when the map has no tiles that draw from it', () => {
    const types: MapTileType[] = ['start', 'property', 'chance', 'property', 'property', 'property', 'chance', 'property', 'property', 'tax', 'property', 'property'];
    const m = ringMap(types);
    m.decks = defaultDecks('home', types);
    expect(m.decks.fate).toEqual([]);
    expect(deckIssues(m)).toEqual([]);
  });

  it('uses unique card ids across both decks', () => {
    const d = defaultDecks('home', ['start', 'chance', 'fate', 'jail', 'transit', 'utility']);
    const ids = [...d.chance, ...d.fate].map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
