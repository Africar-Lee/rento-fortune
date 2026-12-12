import { describe, expect, it } from 'vitest';
import { validateMap } from '@rento/shared/map';
import {
  addTileAt,
  commitRoad,
  cutEdge,
  deleteTiles,
  moveTile,
  renameTileId,
  ringShortcutTemplate,
  ringTemplate,
  setTileType,
  type Cell,
} from './model';

const errors = (def: unknown) => validateMap(def).issues.filter((i) => i.severity === 'error');

describe('templates', () => {
  it.each([
    [4, 4],
    [6, 5],
    [9, 7],
    [11, 8],
    [16, 14],
  ])('ring %ix%i validates with no errors', (w, h) => {
    const def = ringTemplate(w, h);
    expect(errors(def)).toEqual([]);
    expect(def.tiles).toHaveLength(2 * (w + h) - 4);
  });

  it.each([
    [6, 5],
    [9, 7],
    [11, 8],
    [16, 14],
  ])('ring + shortcut %ix%i validates and has a junction', (w, h) => {
    const def = ringShortcutTemplate(w, h);
    expect(errors(def)).toEqual([]);
    expect(validateMap(def).compiled!.junctionIds.length).toBe(1);
  });

  it('beginner ring has no warnings at the default size', () => {
    expect(validateMap(ringTemplate(9, 7)).issues).toEqual([]);
  });
});

describe('edits', () => {
  it('deleting a ring tile opens the loop after it', () => {
    const def = ringTemplate(4, 4);
    const ids = def.routes[0].tiles;
    const next = deleteTiles(def, [ids[3]]);
    expect(next.routes[0].loop).toBe(false);
    expect(next.routes[0].tiles).toEqual([...ids.slice(4), ...ids.slice(0, 3)]);
  });

  it('deleting a middle tile of an open route splits it in two', () => {
    const def = ringShortcutTemplate(9, 7);
    const sc = def.routes.find((r) => r.id === 'shortcut')!;
    const next = deleteTiles(def, [sc.tiles[3]]);
    const pieces = next.routes.filter((r) => r.id.startsWith('shortcut'));
    expect(pieces.map((r) => r.tiles)).toEqual([sc.tiles.slice(0, 3), sc.tiles.slice(4)]);
    expect(new Set(next.routes.map((r) => r.id)).size).toBe(next.routes.length);
  });

  it('cutting an edge of a loop opens it there', () => {
    const def = ringTemplate(4, 4);
    const ids = def.routes[0].tiles;
    const next = cutEdge(def, ids[ids.length - 1], ids[0]);
    expect(next.routes[0]).toMatchObject({ loop: false, tiles: ids });
  });

  it('drawing a closed road makes a loop and reuses existing tiles', () => {
    const square: Cell[] = [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ];
    const a = commitRoad({ ...ringTemplate(4, 4), tiles: [], routes: [] }, square, {
      type: 'property',
      district: 'district-1',
      twoWay: false,
      loop: true,
    });
    expect(a.def.routes).toHaveLength(1);
    expect(a.def.routes[0].loop).toBe(true);
    const b = commitRoad(a.def, [[1, 0], [2, 0], [2, 1], [1, 1]], { type: 'chance', twoWay: false, loop: false });
    expect(b.def.tiles).toHaveLength(6);
    expect(b.def.routes[1].tiles[0]).toBe(a.def.routes[0].tiles[1]);
  });

  it('drawing into negative space shifts the whole map', () => {
    const def = ringTemplate(4, 4);
    const next = commitRoad(def, [[0, 0], [-1, 0]], { type: 'property', twoWay: false, loop: false }).def;
    expect(Math.min(...next.tiles.map((t) => t.at[0]))).toBe(0);
    expect(next.tiles.find((t) => t.id === 'start')!.at).toEqual([1, 0]);
  });

  it('renaming a tile id updates routes and cards', () => {
    const def = ringTemplate(9, 7);
    const next = renameTileId(def, 'start', 'home')!;
    expect(next.routes[0].tiles[0]).toBe('home');
    const moveTo = [...(next.decks?.chance ?? []), ...(next.decks?.fate ?? [])].filter((c) => c.effect.kind === 'move_to');
    expect(moveTo.length).toBeGreaterThan(0);
    for (const c of moveTo) expect(c.effect).toMatchObject({ tile: 'home' });
    expect(errors(next)).toEqual([]);
    expect(renameTileId(def, 'start', 'jail')).toBeNull();
    expect(renameTileId(def, 'start', 'Bad Id')).toBeNull();
  });

  it('retyping drops fields the new type ignores', () => {
    const def = ringTemplate(9, 7);
    const lot = def.tiles.find((t) => t.type === 'property')!;
    const next = setTileType(def, [lot.id], 'chance');
    const t = next.tiles.find((x) => x.id === lot.id)!;
    expect(t.district).toBeUndefined();
    expect(t.type).toBe('chance');
  });

  it('moving onto an occupied cell does nothing; edits never mutate input', () => {
    const def = ringTemplate(4, 4);
    const snapshot = JSON.stringify(def);
    expect(moveTile(def, 'start', [1, 0])).toBe(def);
    addTileAt(def, 'property', [5, 5]);
    deleteTiles(def, ['start']);
    expect(JSON.stringify(def)).toBe(snapshot);
  });
});
