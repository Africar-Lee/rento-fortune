import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateMap } from '@rento/shared';
import type { CompiledMap, MapDef, MapOrigin, MapSummary } from '@rento/shared';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** The beginner map; rooms use it unless the host picks another. Override with RENTO_DEFAULT_MAP. */
export const DEFAULT_MAP_ID = process.env.RENTO_DEFAULT_MAP ?? 'china-tour';

/** Limits for maps sent by players (from the editor's test play). */
export const MAX_CUSTOM_MAP_CHARS = 300_000;
export const MAX_CUSTOM_MAP_TILES = 400;

export interface LoadedMap {
  def: MapDef;
  compiled: CompiledMap;
  summary: MapSummary;
  file: string;
  /** Content hash: a save names the version it started from, so two editors never overwrite each other unawares. */
  version: string;
  origin: MapOrigin;
  savedAt?: number;
  savedBy?: string;
}

/** JSON with object keys sorted, so equal maps hash equally whatever order their keys came in. */
function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

export function mapVersion(def: MapDef): string {
  return crypto.createHash('sha256').update(stableJson(def)).digest('hex').slice(0, 12);
}

export function summarizeMap(compiled: CompiledMap, origin?: MapOrigin): MapSummary {
  return {
    id: compiled.id,
    name: compiled.name,
    description: compiled.description,
    tileCount: compiled.tiles.length,
    districtCount: compiled.districts.length,
    junctionCount: compiled.junctionIds.length,
    ...(origin ? { origin } : {}),
  };
}

/** A LoadedMap from a validated definition. */
export function makeLoadedMap(
  def: MapDef,
  compiled: CompiledMap,
  file: string,
  origin: MapOrigin,
  saved?: { savedAt: number; savedBy: string }
): LoadedMap {
  return { def, compiled, summary: summarizeMap(compiled, origin), file, version: mapVersion(def), origin, ...saved };
}

/** Where map files live: MAPS_DIR, the repo root (from src or dist), the working directory, or /app/maps in Docker. */
export function resolveMapsDir(): string | null {
  const candidates = [
    process.env.MAPS_DIR,
    path.resolve(__dirname, '../../maps'),
    path.resolve(__dirname, '../../../../maps'),
    path.resolve(process.cwd(), 'maps'),
    '/app/maps',
  ].filter((d): d is string => Boolean(d));
  for (const dir of candidates) {
    if (fs.existsSync(dir) && fs.readdirSync(dir).some((f) => f.endsWith('.map.json'))) return dir;
  }
  return null;
}

/**
 * Validates a map a player sent (the editor's test play, or a save to the server). The result is
 * not added to the registry here.
 */
export function loadCustomMap(input: unknown): { ok: true; map: LoadedMap } | { ok: false; error: string } {
  let size: number;
  try {
    size = JSON.stringify(input)?.length ?? 0;
  } catch {
    return { ok: false, error: '地图不是有效的 JSON 对象' };
  }
  if (size > MAX_CUSTOM_MAP_CHARS) {
    return { ok: false, error: `地图文件太大（${size} 字符，上限 ${MAX_CUSTOM_MAP_CHARS}）` };
  }
  const tiles = (input as { tiles?: unknown } | null)?.tiles;
  if (Array.isArray(tiles) && tiles.length > MAX_CUSTOM_MAP_TILES) {
    return { ok: false, error: `地图格子太多（${tiles.length} 格，上限 ${MAX_CUSTOM_MAP_TILES}）` };
  }
  const result = validateMap(input);
  if (!result.compiled || !result.map) {
    const first = result.issues.find((i) => i.severity === 'error');
    return { ok: false, error: `地图有 ${result.errorCount} 个错误，第一个：${first?.message ?? '未知错误'}` };
  }
  return { ok: true, map: makeLoadedMap(result.map, result.compiled, '(custom)', 'new') };
}

/**
 * The maps rooms can pick. Starts with the repo's map files (built-ins); maps saved on the server
 * replace a built-in with the same id or add a new one. A room keeps the LoadedMap object it took,
 * so a save never changes a game in progress.
 */
export class MapRegistry {
  private byId = new Map<string, LoadedMap>();
  private builtins = new Map<string, LoadedMap>();
  readonly defaultId: string;

  constructor(maps: LoadedMap[], preferredDefault = DEFAULT_MAP_ID) {
    for (const m of maps) {
      const builtin = { ...m, origin: 'builtin' as const, summary: summarizeMap(m.compiled, 'builtin') };
      this.byId.set(m.compiled.id, builtin);
      this.builtins.set(m.compiled.id, builtin);
    }
    if (this.byId.size === 0) throw new Error('No valid maps loaded');
    this.defaultId = this.byId.has(preferredDefault) ? preferredDefault : [...this.byId.keys()][0];
  }

  /** The repo's version of a map, whether or not a saved one replaces it. */
  builtin(id: string): LoadedMap | undefined {
    return this.builtins.get(id);
  }

  /** Puts a saved map in place (its origin says whether it replaces a built-in). */
  set(map: LoadedMap): void {
    this.byId.set(map.compiled.id, map);
  }

  /** Drops a saved map: a built-in comes back, a server-made map is gone. Returns what is there now. */
  unset(id: string): LoadedMap | undefined {
    const builtin = this.builtins.get(id);
    if (builtin) this.byId.set(id, builtin);
    else this.byId.delete(id);
    return builtin;
  }

  /** Loads and validates every *.map.json in `dir`; invalid files are logged and skipped. */
  static load(dir: string, log: (msg: string) => void = console.log): MapRegistry {
    const loaded: LoadedMap[] = [];
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.map.json')).sort();
    for (const name of files) {
      const file = path.join(dir, name);
      try {
        const result = validateMap(JSON.parse(fs.readFileSync(file, 'utf8')));
        if (!result.compiled || !result.map) {
          const first = result.issues.find((i) => i.severity === 'error');
          log(`[maps] skip ${name}: ${result.errorCount} error(s)${first ? `, first: ${first.code} at ${first.path}` : ''}`);
          continue;
        }
        if (loaded.some((m) => m.compiled.id === result.compiled!.id)) {
          log(`[maps] skip ${name}: duplicate map id "${result.compiled.id}"`);
          continue;
        }
        loaded.push(makeLoadedMap(result.map, result.compiled, file, 'builtin'));
      } catch (err) {
        log(`[maps] skip ${name}: ${(err as Error).message}`);
      }
    }
    const registry = new MapRegistry(loaded);
    log(`[maps] loaded ${loaded.map((m) => m.compiled.id).join(', ')} from ${dir} (default: ${registry.defaultId})`);
    return registry;
  }

  get size(): number {
    return this.byId.size;
  }

  get(id: string | undefined): LoadedMap | undefined {
    return id ? this.byId.get(id) : undefined;
  }

  getDefault(): LoadedMap {
    return this.byId.get(this.defaultId)!;
  }

  /** Summaries from smallest to largest map, so the beginner map comes first; ties keep the default first. */
  summaries(): MapSummary[] {
    return [...this.byId.values()]
      .map((m) => m.summary)
      .sort((a, b) => a.tileCount - b.tileCount || Number(b.id === this.defaultId) - Number(a.id === this.defaultId));
  }
}
