/**
 * Maps saved on the server, under DATA_DIR/maps:
 *
 *   maps/<id>.json                    the live saved version (replaces the repo file of that id, if any)
 *   maps/history/<id>/<time>-<v>.json every version ever saved, newest kept (HISTORY_LIMIT)
 *
 * Each file is { meta, def }. Writes are atomic: a temp file, then rename. The repo's map files
 * are never touched, so a code update brings new built-in maps without losing what was saved.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { MapDef, MapVersionInfo } from '@rento/shared';
import { MAP_ID_PATTERN } from '@rento/shared';
import { loadCustomMap, makeLoadedMap, mapVersion, type LoadedMap, type MapRegistry } from './maps.js';

export const HISTORY_LIMIT = 30;

interface SavedFile {
  meta: MapVersionInfo;
  def: MapDef;
}

function writeAtomic(file: string, data: unknown): void {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file);
}

export class MapStore {
  readonly dir: string;
  private readonly historyDir: string;

  constructor(dataDir: string, private now: () => number = Date.now) {
    this.dir = path.join(dataDir, 'maps');
    this.historyDir = path.join(this.dir, 'history');
    fs.mkdirSync(this.historyDir, { recursive: true });
  }

  private liveFile(id: string): string {
    if (!MAP_ID_PATTERN.test(id)) throw new Error(`bad map id ${id}`);
    return path.join(this.dir, `${id}.json`);
  }

  private historyFolder(id: string): string {
    if (!MAP_ID_PATTERN.test(id)) throw new Error(`bad map id ${id}`);
    return path.join(this.historyDir, id);
  }

  /** Puts every valid saved map into the registry; broken files are logged and skipped. */
  loadInto(registry: MapRegistry, log: (msg: string) => void = console.log): void {
    const files = fs.readdirSync(this.dir).filter((f) => f.endsWith('.json')).sort();
    for (const name of files) {
      try {
        const saved = JSON.parse(fs.readFileSync(path.join(this.dir, name), 'utf8')) as SavedFile;
        const loaded = this.toLoaded(saved, registry, path.join(this.dir, name));
        if (!loaded) {
          log(`[maps] skip saved ${name}: it no longer validates`);
          continue;
        }
        registry.set(loaded);
        log(`[maps] saved version of ${loaded.compiled.id} (${loaded.origin}) from ${name}`);
      } catch (err) {
        log(`[maps] skip saved ${name}: ${(err as Error).message}`);
      }
    }
  }

  private toLoaded(saved: SavedFile, registry: MapRegistry, file: string): LoadedMap | null {
    const res = loadCustomMap(saved.def);
    if (!res.ok) return null;
    const id = res.map.compiled.id;
    return makeLoadedMap(res.map.def, res.map.compiled, file, registry.builtin(id) ? 'edited' : 'new', {
      savedAt: saved.meta?.savedAt ?? 0,
      savedBy: saved.meta?.savedBy ?? '',
    });
  }

  /** Writes a new live version and records it in the history. */
  save(map: LoadedMap, savedBy: string, note: string, registry: MapRegistry): LoadedMap {
    const id = map.compiled.id;
    const meta: MapVersionInfo = { version: mapVersion(map.def), savedAt: this.now(), savedBy, note };
    const file = this.liveFile(id);
    writeAtomic(file, { meta, def: map.def } satisfies SavedFile);
    this.record(id, { meta, def: map.def });
    const loaded = makeLoadedMap(map.def, map.compiled, file, registry.builtin(id) ? 'edited' : 'new', {
      savedAt: meta.savedAt,
      savedBy,
    });
    registry.set(loaded);
    return loaded;
  }

  /** Removes the live saved version: a built-in map goes back to the repo's file, a server-made map disappears. */
  remove(id: string, savedBy: string, note: string, registry: MapRegistry): LoadedMap | undefined {
    const file = this.liveFile(id);
    if (fs.existsSync(file)) fs.rmSync(file);
    const builtin = registry.unset(id);
    if (builtin) {
      this.record(id, { meta: { version: builtin.version, savedAt: this.now(), savedBy, note }, def: builtin.def });
    }
    return builtin;
  }

  private record(id: string, entry: SavedFile): void {
    const folder = this.historyFolder(id);
    fs.mkdirSync(folder, { recursive: true });
    writeAtomic(path.join(folder, `${entry.meta.savedAt}-${entry.meta.version}.json`), entry);
    const files = fs.readdirSync(folder).filter((f) => f.endsWith('.json')).sort();
    for (const old of files.slice(0, Math.max(0, files.length - HISTORY_LIMIT))) fs.rmSync(path.join(folder, old));
  }

  /** Saved versions of a map, newest first. */
  history(id: string): MapVersionInfo[] {
    const folder = this.historyFolder(id);
    if (!fs.existsSync(folder)) return [];
    return fs
      .readdirSync(folder)
      .filter((f) => f.endsWith('.json'))
      .sort()
      .reverse()
      .map((f) => {
        try {
          return (JSON.parse(fs.readFileSync(path.join(folder, f), 'utf8')) as SavedFile).meta;
        } catch {
          return null;
        }
      })
      .filter((m): m is MapVersionInfo => m !== null);
  }

  /** One saved version's map, or null. */
  historyEntry(id: string, version: string): MapDef | null {
    const folder = this.historyFolder(id);
    if (!fs.existsSync(folder)) return null;
    const file = fs
      .readdirSync(folder)
      .filter((f) => f.endsWith(`-${version}.json`))
      .sort()
      .pop();
    if (!file) return null;
    return (JSON.parse(fs.readFileSync(path.join(folder, file), 'utf8')) as SavedFile).def;
  }
}
