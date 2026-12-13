import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import AjvModule from 'ajv';
import { describe, expect, it } from 'vitest';
import { compileMap } from './compile.js';
import { propertyPrice, propertyRent, transitRent } from './economy.js';
import { MAP_AREA_KINDS, MAP_CARD_EFFECT_KINDS, MAP_TILE_TYPES } from './types.js';
import type { MapDef, MapValidationResult } from './types.js';
import { validateMap } from './validate.js';
import { structuralChange } from './tuning.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const mapsDir = path.resolve(here, '../../maps');
// ajv is CommonJS; depending on module resolution its default export may arrive wrapped.
type AjvCtor = new (opts?: object) => {
  compile: (schema: object) => ((data: unknown) => boolean) & { errors?: unknown };
};
const Ajv = ((AjvModule as unknown as { default?: AjvCtor }).default ?? AjvModule) as unknown as AjvCtor;
const readJson = (file: string) => JSON.parse(fs.readFileSync(path.join(mapsDir, file), 'utf8'));

const codes = (r: MapValidationResult, severity?: 'error' | 'warning') =>
  r.issues.filter((i) => !severity || i.severity === severity).map((i) => i.code);

/**
 * A tiny valid map: a 3x3 ring.
 *   start(0,0) a(1,0) b(2,0)
 *   g(0,1)            c(2,1)
 *   f(0,2)  e(1,2)    jail(2,2)
 */
function baseMap(): MapDef {
  return {
    id: 'mini',
    name: '迷你',
    districts: [
      { id: 'd1', name: '一区', color: '#FF0000', tier: 1 },
      { id: 'd2', name: '二区', color: '#00FF00', tier: 2 },
    ],
    tiles: [
      { id: 'start', type: 'start', at: [0, 0] },
      { id: 'a', type: 'property', district: 'd1', name: '甲', at: [1, 0] },
      { id: 'b', type: 'property', district: 'd1', name: '乙', at: [2, 0] },
      { id: 'c', type: 'chance', at: [2, 1] },
      { id: 'jail', type: 'jail', at: [2, 2] },
      { id: 'e', type: 'property', district: 'd2', name: '丙', at: [1, 2] },
      { id: 'f', type: 'property', district: 'd2', name: '丁', at: [0, 2] },
      { id: 'g', type: 'go_to_jail', at: [0, 1] },
    ],
    routes: [{ id: 'ring', loop: true, tiles: ['start', 'a', 'b', 'c', 'jail', 'e', 'f', 'g'] }],
    decks: {
      chance: [{ id: 'bonus', title: '奖金', text: '领 $50。', effect: { kind: 'gain', amount: 50 } }],
    },
  };
}

function withMap(mutate: (m: MapDef) => void): MapValidationResult {
  const m = baseMap();
  mutate(m);
  return validateMap(m);
}

describe('sample map: cloud-harbor', () => {
  const sample = readJson('cloud-harbor.map.json');
  const result = validateMap(sample);

  it('validates with no errors and no warnings', () => {
    expect(result.issues).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it('compiles to the expected graph', () => {
    const c = result.compiled!;
    expect(c.tiles).toHaveLength(54);
    expect(c.districts).toHaveLength(10);
    expect(c.startId).toBe('start');
    expect(c.jailId).toBe('coast-guard');
    expect(c.junctionIds).toEqual(['north-ferry', 'east-station']);
    expect([...c.mergeIds].sort()).toEqual(['chance-3', 'sea-heart']);
    // The main ring is listed first, so staying on it is the default choice.
    expect(c.byId['north-ferry'].next).toEqual(['clock-street', 'bridge-toll']);
    expect(c.byId['east-station'].next).toEqual(['academy-road', 'tunnel-toll']);
  });

  it('matches the JSON Schema', () => {
    const schema = readJson('map.schema.json');
    const ajv = new Ajv({ allErrors: true, strict: false });
    const validate = ajv.compile(schema);
    expect(validate(sample), JSON.stringify(validate.errors, null, 2)).toBe(true);
  });

  it('keeps the schema enums in sync with the TypeScript types', () => {
    const schema = readJson('map.schema.json');
    expect(schema.definitions.tileType.enum).toEqual([...MAP_TILE_TYPES]);
    expect(schema.definitions.area.properties.kind.enum).toEqual([...MAP_AREA_KINDS]);
    const kinds = schema.definitions.effect.oneOf.map((o: { properties: { kind: { const: string } } }) => o.properties.kind.const);
    expect(kinds).toEqual([...MAP_CARD_EFFECT_KINDS]);
  });
});

describe('bundled maps', () => {
  const files = fs.readdirSync(mapsDir).filter((f) => f.endsWith('.map.json'));
  const schema = readJson('map.schema.json');
  const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);

  it.each(files)('%s validates with no errors and matches the JSON Schema', (file) => {
    const raw = readJson(file);
    const r = validateMap(raw);
    expect(r.issues.filter((i) => i.severity === 'error')).toEqual([]);
    expect(validate(raw), JSON.stringify(validate.errors, null, 2)).toBe(true);
  });

  it('world-tour has its four seas and chokepoint tolls', () => {
    const r = validateMap(readJson('world-tour.map.json'));
    expect(r.compiled?.areas.map((a) => a.name)).toEqual(['大西洋', '地中海', '印度洋', '太平洋']);
    expect(r.compiled?.tiles.filter((t) => t.passToll).map((t) => t.name).sort()).toEqual(
      ['埃及', '巴拿马', '摩洛哥', '土耳其', '新加坡', '阿曼'].sort()
    );
  });
});

describe('structuralChange', () => {
  it('allows numbers, rules and card wording, and names the first structural change', () => {
    const before = baseMap();
    const tuned = structuredClone(before);
    tuned.rules = { startCash: 999, houseRules: { buildMode: 'both' } };
    tuned.tiles[1].price = 77;
    tuned.tiles[1].passToll = 20;
    tuned.districts[1].tier = 7;
    tuned.decks!.chance![0] = { ...tuned.decks!.chance![0], text: '领 $80。', effect: { kind: 'gain', amount: 80 } };
    expect(structuralChange(before, tuned)).toBeNull();

    const moved = structuredClone(before);
    moved.tiles[2].at = [5, 5];
    expect(structuralChange(before, moved)).toBe('格子「乙」的坐标');

    const added = structuredClone(before);
    added.tiles.push({ id: 'new', type: 'rest', at: [3, 3] });
    expect(structuralChange(before, added)).toContain('格子');

    const rerouted = structuredClone(before);
    rerouted.routes[0].loop = false;
    expect(structuralChange(before, rerouted)).toContain('路线');

    const retitled = structuredClone(before);
    retitled.decks!.chance![0].title = '新标题';
    expect(structuralChange(before, retitled)).toBe('卡牌「新标题」的标题');
  });
});

describe('validateMap', () => {
  it('accepts the mini base map', () => {
    const r = validateMap(baseMap());
    expect(codes(r, 'error')).toEqual([]);
    expect(r.ok).toBe(true);
  });

  it('rejects a non-object', () => {
    expect(codes(validateMap(null))).toEqual(['NOT_AN_OBJECT']);
  });

  it('flags unknown fields and suggests the right spelling', () => {
    const r = withMap((m) => {
      (m.tiles[1] as unknown as Record<string, unknown>).distrct = 'd1';
    });
    const issue = r.issues.find((i) => i.code === 'UNKNOWN_FIELD')!;
    expect(issue.path).toBe('tiles[1].distrct');
    expect(issue.hint).toContain('"district"');
  });

  it('flags malformed ids', () => {
    const r = withMap((m) => {
      m.tiles[1].id = 'Tea Lane';
    });
    expect(codes(r, 'error')).toContain('INVALID_ID');
  });

  it('flags duplicate tile ids', () => {
    const r = withMap((m) => {
      m.tiles[2].id = 'a';
    });
    expect(codes(r, 'error')).toContain('DUPLICATE_ID');
  });

  it('flags route references to missing tiles, with a suggestion', () => {
    const r = withMap((m) => {
      m.routes[0].tiles[3] = 'cc';
    });
    const issue = r.issues.find((i) => i.code === 'UNKNOWN_TILE_REF')!;
    expect(issue.path).toBe('routes[0].tiles[3]');
    expect(issue.hint).toContain('"c"');
  });

  it('requires exactly one start', () => {
    expect(codes(withMap((m) => (m.tiles[0].type = 'rest')), 'error')).toContain('MISSING_START');
    expect(codes(withMap((m) => (m.tiles[3].type = 'start')), 'error')).toContain('MULTIPLE_STARTS');
  });

  it('requires a jail when go_to_jail exists', () => {
    expect(codes(withMap((m) => (m.tiles[4].type = 'rest')), 'error')).toContain('MISSING_JAIL');
  });

  it('flags tiles on no route', () => {
    const r = withMap((m) => {
      m.tiles.push({ id: 'lonely', type: 'rest', at: [1, 1] });
    });
    expect(codes(r, 'error')).toEqual(['ORPHAN_TILE']);
  });

  describe('areas', () => {
    const withAreas = (areas: unknown) => ({ ...baseMap(), areas }) as unknown as MapDef;

    it('compiles a sea in an empty spot, counting it in the bounds', () => {
      const r = validateMap(withAreas([{ id: 'pond', name: '小池', rect: [1, 1, 1, 1] }, { id: 'far', name: '远方', kind: 'land', rect: [4, 0, 2, 1] }]));
      expect(r.issues.filter((i) => i.severity === 'error')).toEqual([]);
      expect(r.compiled?.areas).toEqual([
        { id: 'pond', name: '小池', kind: 'sea', rect: [1, 1, 1, 1] },
        { id: 'far', name: '远方', kind: 'land', rect: [4, 0, 2, 1] },
      ]);
      expect(r.compiled?.bounds.maxX).toBe(5);
    });

    it('refuses an area on top of tiles, and a malformed rect', () => {
      const covering = validateMap(withAreas([{ id: 'sea', name: '海', rect: [0, 0, 2, 2] }]));
      const issue = covering.issues.find((i) => i.code === 'AREA_OVERLAPS_TILE');
      expect(issue?.tileIds?.sort()).toEqual(['a', 'g', 'start'].sort());
      expect(codes(validateMap(withAreas([{ id: 'sea', name: '海', rect: [1, 1, 0, 1] }])), 'error')).toContain('INVALID_AREA_RECT');
      expect(codes(validateMap(withAreas([{ id: 'sea', rect: [1, 1, 1, 1] }])), 'error')).toContain('MISSING_FIELD');
    });

    it('warns about overlapping areas and duplicate ids', () => {
      const r = validateMap(withAreas([
        { id: 'a1', name: '甲海', rect: [1, 1, 1, 1] },
        { id: 'a1', name: '乙海', rect: [1, 1, 1, 1] },
      ]));
      expect(codes(r, 'warning')).toContain('AREA_OVERLAP');
      expect(codes(r, 'error')).toContain('DUPLICATE_ID');
    });
  });

  it('flags overlapping coordinates', () => {
    const r = withMap((m) => {
      m.tiles[3].at = [2, 0];
    });
    expect(codes(r, 'error')).toContain('COORD_OVERLAP');
  });

  it('flags route neighbours that are not grid-adjacent', () => {
    const r = withMap((m) => {
      m.routes[0].tiles = ['start', 'b', 'a', 'c', 'jail', 'e', 'f', 'g'];
    });
    const issues = r.issues.filter((i) => i.code === 'NOT_ADJACENT');
    expect(issues.length).toBeGreaterThan(0);
    expect(issues[0].tileIds).toEqual(['start', 'b']);
  });

  it('flags dead ends', () => {
    const r = withMap((m) => {
      m.tiles.push({ id: 'spur', type: 'rest', at: [1, 1] });
      m.routes.push({ id: 'spur-route', tiles: ['a', 'spur'] });
    });
    expect(codes(r, 'error')).toEqual(['DEAD_END']);
  });

  it('flags tiles unreachable from the start', () => {
    const r = withMap((m) => {
      m.tiles.push({ id: 'island', type: 'rest', at: [1, 1] });
      m.routes.push({ id: 'island-route', tiles: ['island', 'e'] });
    });
    expect(codes(r, 'error')).toEqual(['UNREACHABLE']);
  });

  it('flags tiles that can never get back to the start', () => {
    // c -> pit-1, and the pit is a loop with no way back to the ring.
    const r2 = withMap((m) => {
      m.tiles.push({ id: 'pit-1', type: 'rest', at: [3, 1] });
      m.tiles.push({ id: 'pit-2', type: 'rest', at: [3, 2] });
      m.tiles.push({ id: 'pit-3', type: 'rest', at: [4, 2] });
      m.tiles.push({ id: 'pit-4', type: 'rest', at: [4, 1] });
      m.routes.push({ id: 'enter', tiles: ['c', 'pit-1'] });
      m.routes.push({ id: 'pit', loop: true, tiles: ['pit-1', 'pit-2', 'pit-3', 'pit-4'] });
    });
    expect(new Set(codes(r2, 'error'))).toEqual(new Set(['NO_RETURN']));
    expect(r2.issues.filter((i) => i.code === 'NO_RETURN')).toHaveLength(4);
  });

  it('checks districts', () => {
    expect(codes(withMap((m) => delete m.tiles[1].district), 'error')).toContain('PROPERTY_WITHOUT_DISTRICT');
    const unknown = withMap((m) => (m.tiles[1].district = 'd3'));
    expect(codes(unknown, 'error')).toContain('UNKNOWN_DISTRICT');
    expect(codes(withMap((m) => (m.tiles[2].district = 'd2')), 'warning')).toContain('DISTRICT_TOO_SMALL');
  });

  it('requires names on ownable tiles', () => {
    expect(codes(withMap((m) => delete m.tiles[1].name), 'error')).toContain('MISSING_NAME');
  });

  it('checks card references', () => {
    const missingTile = withMap((m) => {
      m.decks!.chance![0].effect = { kind: 'move_to', tile: 'nowhere' };
    });
    const issue = missingTile.issues.find((i) => i.code === 'UNKNOWN_TILE_REF')!;
    expect(issue.path).toBe('decks.chance[0].effect.tile');

    const noMatch = withMap((m) => {
      m.decks!.chance![0].effect = { kind: 'move_nearest', tileType: 'transit' };
    });
    expect(codes(noMatch, 'error')).toContain('NO_MATCHING_TILE');

    expect(codes(withMap((m) => delete m.decks), 'error')).toContain('MISSING_DECK');
  });

  it('checks property rent overrides', () => {
    expect(codes(withMap((m) => (m.tiles[1].rent = [1, 2, 3])), 'error')).toContain('RENT_LENGTH');
    expect(codes(withMap((m) => (m.tiles[1].rent = [9, 8, 7, 6, 5, 4])), 'warning')).toContain('RENT_NOT_INCREASING');
  });

  it('checks the net-worth goal against the starting cash', () => {
    expect(withMap((m) => (m.rules = { startCash: 1500, goalNetWorth: 4000 })).ok).toBe(true);
    expect(withMap((m) => (m.rules = { goalNetWorth: 0 })).ok).toBe(true);
    expect(codes(withMap((m) => (m.rules = { startCash: 1500, goalNetWorth: 1500 })), 'error')).toContain('OUT_OF_RANGE');
    // Without startCash the default (1500) is the bar.
    expect(codes(withMap((m) => (m.rules = { goalNetWorth: 1000 })), 'error')).toContain('OUT_OF_RANGE');
    expect(codes(withMap((m) => (m.rules = { goalNetWorth: 2.5 as number })), 'error')).toContain('WRONG_TYPE');
    const compiled = validateMap({ ...baseMap(), rules: { goalNetWorth: 4000 } }).compiled!;
    expect(compiled.rules.goalNetWorth).toBe(4000);
  });
});

describe('two-way routes', () => {
  it('adds reverse edges after the forward ones', () => {
    const m = baseMap();
    // a cross street: b <-> c is already on the ring; add a two-way spur a-(1,1)-e through the middle
    m.tiles.push({ id: 'mid', type: 'property', district: 'd2', name: '中', at: [1, 1] });
    m.routes.push({ id: 'cross', twoWay: true, tiles: ['a', 'mid', 'e'] });
    const r = validateMap(m);
    expect(r.errorCount).toBe(0);
    const cm = compileMap(m);
    expect(cm.byId.a.next).toEqual(['b', 'mid']);
    expect(cm.byId.mid.next).toEqual(['e', 'a']);
    expect(cm.byId.e.next).toEqual(['f', 'mid']);
    expect(cm.byId.a.isJunction).toBe(true);
  });

  it('flags a two-way dead end that only leads back', () => {
    const r = withMap((m) => {
      m.tiles.push({ id: 'stub', type: 'property', district: 'd2', name: '尾', at: [1, 1] });
      m.routes.push({ id: 'spur', twoWay: true, tiles: ['a', 'stub'] });
    });
    expect(codes(r, 'error')).toContain('U_TURN_DEAD_END');
    const issue = r.issues.find((i) => i.code === 'U_TURN_DEAD_END')!;
    expect(issue.tileIds).toContain('stub');
  });

  it('rejects a non-boolean twoWay', () => {
    const r = withMap((m) => {
      (m.routes[0] as unknown as Record<string, unknown>).twoWay = 'yes';
    });
    expect(codes(r, 'error')).toContain('WRONG_TYPE');
  });
});

describe('economy and compile', () => {
  it('raises prices within a district and keeps rents increasing', () => {
    expect(propertyPrice(1, 0, 2)).toBeLessThan(propertyPrice(1, 1, 2));
    const rent = propertyRent(200);
    expect(rent).toHaveLength(6);
    expect(rent.every((v, i) => i === 0 || v > rent[i - 1])).toBe(true);
    expect(transitRent(180, 3)).toHaveLength(3);
  });

  it('lets per-tile overrides win over the tier curve', () => {
    const m = baseMap();
    m.tiles[1].price = 999;
    m.tiles[2].rent = [1, 2, 3, 4, 5, 6];
    const c = compileMap(m);
    expect(c.byId.a.price).toBe(999);
    expect(c.byId.a.rent).toEqual(propertyRent(999));
    expect(c.byId.b.rent).toEqual([1, 2, 3, 4, 5, 6]);
    expect(c.byId.c.name).toBe('机会');
  });
});
