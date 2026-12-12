import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateMap } from '@rento/shared';
import type { CompiledMap, MapDef, MapSummary } from '@rento/shared';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** The flagship map; rooms use it unless the host picks another. Override with RENTO_DEFAULT_MAP. */
export const DEFAULT_MAP_ID = process.env.RENTO_DEFAULT_MAP ?? 'lantern-city';

export interface LoadedMap {
  def: MapDef;
  compiled: CompiledMap;
  summary: MapSummary;
  file: string;
}

export function summarizeMap(compiled: CompiledMap): MapSummary {
  return {
    id: compiled.id,
    name: compiled.name,
    description: compiled.description,
    tileCount: compiled.tiles.length,
    districtCount: compiled.districts.length,
    junctionCount: compiled.junctionIds.length,
  };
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

export class MapRegistry {
  private byId = new Map<string, LoadedMap>();
  readonly defaultId: string;

  constructor(maps: LoadedMap[], preferredDefault = DEFAULT_MAP_ID) {
    for (const m of maps) this.byId.set(m.compiled.id, m);
    if (this.byId.size === 0) throw new Error('No valid maps loaded');
    this.defaultId = this.byId.has(preferredDefault) ? preferredDefault : [...this.byId.keys()][0];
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
        loaded.push({ def: result.map, compiled: result.compiled, summary: summarizeMap(result.compiled), file });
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

  /** Summaries with the default map first. */
  summaries(): MapSummary[] {
    const all = [...this.byId.values()].map((m) => m.summary);
    return [...all.filter((s) => s.id === this.defaultId), ...all.filter((s) => s.id !== this.defaultId)];
  }
}
