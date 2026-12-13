import type { CompiledMap } from '@rento/shared/map';

export interface BoardEdge {
  from: number;
  to: number;
  /** Both directions exist: drawn as a plain road with no arrow. */
  twoWay: boolean;
}

export interface CellRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface BoardGeometry {
  cols: number;
  rows: number;
  minX: number;
  minY: number;
  edges: BoardEdge[];
  /** Up to three largest non-overlapping rectangles of grid cells with no tile (0-based from min), biggest first. */
  emptyRects: CellRect[];
}

export function computeGeometry(map: CompiledMap): BoardGeometry {
  const { minX, minY, maxX, maxY } = map.bounds;
  const cols = maxX - minX + 1;
  const rows = maxY - minY + 1;

  const edges: BoardEdge[] = [];
  const seen = new Set<string>();
  for (const t of map.tiles) {
    for (const nId of t.next) {
      const n = map.byId[nId];
      if (!n) continue;
      const twoWay = n.next.includes(t.id);
      const key = twoWay
        ? [Math.min(t.index, n.index), Math.max(t.index, n.index)].join('~')
        : `${t.index}>${n.index}`;
      if (seen.has(key)) continue;
      seen.add(key);
      edges.push({ from: t.index, to: n.index, twoWay });
    }
  }

  const occupied: boolean[][] = Array.from({ length: rows }, () => Array<boolean>(cols).fill(false));
  for (const t of map.tiles) occupied[t.at[1] - minY][t.at[0] - minX] = true;
  // Seas and other drawn areas are not free space for the stage either.
  for (const a of map.areas) {
    const [ax, ay, aw, ah] = a.rect;
    for (let y = ay; y < ay + ah; y++) for (let x = ax; x < ax + aw; x++) occupied[y - minY][x - minX] = true;
  }

  const emptyRects: CellRect[] = [];
  for (let k = 0; k < 3; k++) {
    const r = largestEmptyRect(occupied, rows, cols);
    if (!r) break;
    emptyRects.push(r);
    for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) occupied[y][x] = true;
  }

  return { cols, rows, minX, minY, edges, emptyRects };
}

/** Maximal all-empty rectangle (histogram method), preferring larger area then squarer shapes. */
function largestEmptyRect(occ: boolean[][], rows: number, cols: number): CellRect | null {
  const heights = Array<number>(cols).fill(0);
  let best: CellRect | null = null;
  let bestScore = 0;
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) heights[x] = occ[y][x] ? 0 : heights[x] + 1;
    for (let x0 = 0; x0 < cols; x0++) {
      let minH = Infinity;
      for (let x1 = x0; x1 < cols; x1++) {
        minH = Math.min(minH, heights[x1]);
        if (minH === 0) break;
        const w = x1 - x0 + 1;
        const h = minH;
        const area = w * h;
        const aspect = Math.min(w, h) / Math.max(w, h);
        const score = area * (0.6 + 0.4 * aspect);
        if (score > bestScore) {
          bestScore = score;
          best = { x: x0, y: y - h + 1, w, h };
        }
      }
    }
  }
  return best;
}
