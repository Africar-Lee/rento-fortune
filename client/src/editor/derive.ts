/** What the editor canvas draws, derived from a MapDef that may be mid-edit and invalid. */
import {
  compileMap,
  decisionPoints,
  routeEdges,
  type CompiledMap,
  type MapDef,
  type MapArea,
  type MapIssue,
  type MapTile,
} from '@rento/shared/map';
import { boundsOf, hasCoord, isAreaRect } from './model';

export interface EditorEdge {
  a: string;
  b: string;
  /** a→b exists. */
  forward: boolean;
  /** b→a exists. */
  backward: boolean;
  adjacent: boolean;
  routeIds: string[];
}

export interface Derived {
  tiles: MapTile[];
  byId: Map<string, MapTile>;
  edges: EditorEdge[];
  junctions: Set<string>;
  merges: Set<string>;
  /** Areas whose rect is usable, for drawing (others show up as issues). */
  areas: MapArea[];
  /** Compiled economy, when the map compiles (prices shown on tiles). */
  compiled: CompiledMap | null;
  /** View window in grid cells. */
  view: { ox: number; oy: number; cols: number; rows: number };
}

const MARGIN = 3;
const MIN_COLS = 16;
const MIN_ROWS = 12;

export function deriveView(def: MapDef): Derived {
  const tiles = def.tiles.filter((t) => t && typeof t.id === 'string' && hasCoord(t));
  const byId = new Map(tiles.map((t) => [t.id, t]));
  const routes = def.routes
    .filter((r) => r && Array.isArray(r.tiles))
    .map((r) => ({ ...r, tiles: r.tiles.filter((id) => byId.has(id)) }));

  const directed = routeEdges({ routes });
  const pairKey = (a: string, b: string) => (a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`);
  const edgeMap = new Map<string, EditorEdge>();
  for (const [a, b] of directed) {
    const key = pairKey(a, b);
    let e = edgeMap.get(key);
    if (!e) {
      const ta = byId.get(a)!;
      const tb = byId.get(b)!;
      e = {
        a,
        b,
        forward: false,
        backward: false,
        adjacent: Math.abs(ta.at[0] - tb.at[0]) + Math.abs(ta.at[1] - tb.at[1]) === 1,
        routeIds: [],
      };
      edgeMap.set(key, e);
    }
    if (e.a === a) e.forward = true;
    else e.backward = true;
  }
  for (const r of routes) {
    const n = r.tiles.length;
    for (let i = 0; i < n; i++) {
      const j = i + 1 < n ? i + 1 : r.loop && n > 2 ? 0 : -1;
      if (j < 0) break;
      const e = edgeMap.get(pairKey(r.tiles[i], r.tiles[j]));
      if (e && !e.routeIds.includes(r.id)) e.routeIds.push(r.id);
    }
  }
  const { junctions, merges } = decisionPoints(directed);
  const areas = (def.areas ?? []).filter((a) => a && typeof a.id === 'string' && isAreaRect(a.rect));

  let compiled: CompiledMap | null = null;
  try {
    compiled = compileMap({ ...def, tiles, routes, areas, districts: def.districts.filter((d) => d && typeof d.id === 'string') });
  } catch {
    compiled = null;
  }

  const b = boundsOf(def);
  let view: Derived['view'];
  if (!b) view = { ox: 0, oy: 0, cols: MIN_COLS, rows: MIN_ROWS };
  else {
    const w = b.maxX - b.minX + 1 + MARGIN * 2;
    const h = b.maxY - b.minY + 1 + MARGIN * 2;
    const cols = Math.max(MIN_COLS, w);
    const rows = Math.max(MIN_ROWS, h);
    view = {
      ox: b.minX - MARGIN - Math.floor((cols - w) / 2),
      oy: b.minY - MARGIN - Math.floor((rows - h) / 2),
      cols,
      rows,
    };
  }

  return { tiles, byId, edges: [...edgeMap.values()], junctions, merges, areas, compiled, view };
}

/** Worst severity per tile id. */
export function issueSeverityByTile(issues: MapIssue[]): Map<string, 'error' | 'warning'> {
  const m = new Map<string, 'error' | 'warning'>();
  for (const i of issues) {
    for (const id of i.tileIds ?? []) {
      if (i.severity === 'error' || !m.has(id)) m.set(id, i.severity);
    }
  }
  return m;
}

/** Route index an issue path points into, e.g. "routes[2].tiles[5]" → 2. */
export function issueRouteIndex(path: string): number | null {
  const m = /^routes\[(\d+)\]/.exec(path);
  return m ? Number(m[1]) : null;
}

export function issueTileIndex(path: string): number | null {
  const m = /^tiles\[(\d+)\]/.exec(path);
  return m ? Number(m[1]) : null;
}
