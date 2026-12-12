/**
 * Renders a map file to an SVG preview (neo-brutalist look: flat fills, thick
 * black outlines, hard shadows). Works on maps that still have errors, so
 * problem tiles can be outlined in red.
 */
import { DEFAULT_TILE_NAMES, compileMap, decisionPoints, routeEdges } from '../shared/map/index.js';
import type { MapDef, MapTile, MapTileType, MapValidationResult } from '../shared/map/index.js';

const CELL = 112;
const TILE = 92;
const PAD = 48;
const HEADER = 128;
const SHADOW = 5;

const INK = '#111111';
const PAGE = '#F4E7C5';
const BOARD = '#FFFDF5';
const ERROR = '#FF1F1F';
const WARNING = '#FF9500';

const FONT = "'Hiragino Sans GB', 'Heiti SC', 'PingFang SC', 'Microsoft YaHei', sans-serif";
const MONO = "Menlo, 'SF Mono', Consolas, monospace";

const TYPE_STYLE: Record<MapTileType, { fill: string; label: string; band?: string; bandText?: string }> = {
  start: { fill: '#B8F35A', label: '起点' },
  property: { fill: BOARD, label: '' },
  transit: { fill: BOARD, label: '车站', band: INK, bandText: '#FFFFFF' },
  utility: { fill: BOARD, label: '公用事业', band: '#9AA5B1', bandText: INK },
  chance: { fill: '#FFD23F', label: '机会' },
  fate: { fill: '#FF9EC4', label: '命运' },
  tax: { fill: '#DADADA', label: '税务' },
  toll: { fill: '#C3A6FF', label: '收费站' },
  jail: { fill: '#8D99AE', label: '监狱' },
  go_to_jail: { fill: '#FF5C5C', label: '入狱' },
  rest: { fill: '#5CE1E6', label: '休息' },
};

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function text(
  x: number,
  y: number,
  content: string,
  opts: { size: number; weight?: number; fill?: string; anchor?: string; family?: string }
): string {
  return `<text x="${x}" y="${y}" font-family="${opts.family ?? FONT}" font-size="${opts.size}" font-weight="${
    opts.weight ?? 400
  }" fill="${opts.fill ?? INK}" text-anchor="${opts.anchor ?? 'middle'}">${esc(content)}</text>`;
}

/** Pick black or white text for a background color. */
function inkOn(hex: string): string {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) return INK;
  const [r, g, b] = [m[1], m[2], m[3]].map((h) => parseInt(h, 16) / 255);
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return lum > 0.55 ? INK : '#FFFFFF';
}

function isCoord(at: unknown): at is [number, number] {
  return Array.isArray(at) && at.length === 2 && at.every((n) => Number.isInteger(n) && n >= 0);
}

export function renderMapSvg(raw: unknown, result: MapValidationResult): string {
  const map = (result.map ?? raw) as Partial<MapDef>;
  const allTiles = (Array.isArray(map.tiles) ? map.tiles : []).filter(
    (t): t is MapTile => typeof t === 'object' && t !== null && typeof (t as MapTile).id === 'string'
  );
  const tiles = allTiles.filter((t) => isCoord(t.at));
  const routes = (Array.isArray(map.routes) ? map.routes : []).filter(
    (r) => typeof r === 'object' && r !== null && Array.isArray(r.tiles)
  );
  const districts = (Array.isArray(map.districts) ? map.districts : []).filter(
    (d) => typeof d === 'object' && d !== null && typeof d.id === 'string'
  );
  const districtById = new Map(districts.map((d) => [d.id, d]));

  // Economy numbers: from the compiled map; for maps with errors, compile best-effort.
  let compiled = result.compiled;
  if (!compiled && result.map) {
    try {
      compiled = compileMap(result.map);
    } catch {
      compiled = null;
    }
  }

  const byId = new Map<string, MapTile>();
  for (const t of tiles) if (!byId.has(t.id)) byId.set(t.id, t);

  const edges = routeEdges({
    routes: routes.map((r) => ({ ...r, tiles: r.tiles.filter((id) => typeof id === 'string' && byId.has(id)) })),
  });
  const { junctions: junctionSet, merges: mergeSet } = decisionPoints(edges);
  const edgeKeys = new Set(edges.map(([a, b]) => `${a}>${b}`));
  const isTwoWay = (a: string, b: string) => edgeKeys.has(`${b}>${a}`);

  const issueByTile = new Map<string, { errors: number; warnings: number }>();
  for (const issue of result.issues) {
    for (const id of issue.tileIds ?? []) {
      const entry = issueByTile.get(id) ?? { errors: 0, warnings: 0 };
      if (issue.severity === 'error') entry.errors++;
      else entry.warnings++;
      issueByTile.set(id, entry);
    }
  }

  const xs = tiles.map((t) => t.at[0]);
  const ys = tiles.map((t) => t.at[1]);
  const minX = xs.length ? Math.min(...xs) : 0;
  const minY = ys.length ? Math.min(...ys) : 0;
  const cols = xs.length ? Math.max(...xs) - minX + 1 : 1;
  const rows = ys.length ? Math.max(...ys) - minY + 1 : 1;

  const boardW = cols * CELL - (CELL - TILE);
  const boardH = rows * CELL - (CELL - TILE);
  const ox = PAD + 20;
  const oy = HEADER + 20;
  const pos = (t: MapTile) => ({ x: ox + (t.at[0] - minX) * CELL, y: oy + (t.at[1] - minY) * CELL });
  const center = (t: MapTile) => {
    const p = pos(t);
    return { x: p.x + TILE / 2, y: p.y + TILE / 2 };
  };

  const parts: string[] = [];

  /* ---------------- legend layout (computed first for height) ---------------- */
  const legendTop = oy + boardH + 20 + 44;
  const width = Math.max(ox + boardW + 20 + PAD, 980);
  const chipW = 172;
  const perRow = Math.max(1, Math.floor((width - 2 * PAD) / chipW));
  const districtRows = Math.ceil(districts.length / perRow);
  const typeList = (Object.keys(TYPE_STYLE) as MapTileType[]).filter((k) => k !== 'property');
  const typeRows = Math.ceil((typeList.length + 2) / perRow);
  const height = legendTop + 34 + districtRows * 34 + 30 + typeRows * 34 + PAD;

  /* ---------------- page + header ---------------- */
  parts.push(`<rect x="0" y="0" width="${width}" height="${height}" fill="${PAGE}"/>`);
  const title = `${typeof map.name === 'string' ? map.name : '(未命名地图)'}`;
  parts.push(text(PAD, 66, title, { size: 40, weight: 800, anchor: 'start' }));
  parts.push(
    text(PAD + 16 + title.length * 40, 66, typeof map.id === 'string' ? map.id : '', {
      size: 18,
      family: MONO,
      anchor: 'start',
      fill: '#555555',
    })
  );

  const junctions = junctionSet.size;
  const merges = mergeSet.size;
  const statusColor = result.errorCount > 0 ? ERROR : '#2BB673';
  const statusText = result.errorCount > 0 ? `${result.errorCount} 个错误` : '校验通过';
  parts.push(
    text(
      PAD,
      102,
      `${allTiles.length} 格 · ${districts.length} 个区 · ${routes.length} 条路线 · ${junctions} 个岔路口 · ${merges} 个汇合点 · ${result.warningCount} 个警告`,
      { size: 17, anchor: 'start', fill: '#333333' }
    )
  );
  const badgeW = 150;
  parts.push(`<rect x="${width - PAD - badgeW + 4}" y="${40 + 4}" width="${badgeW}" height="40" fill="${INK}"/>`);
  parts.push(
    `<rect x="${width - PAD - badgeW}" y="40" width="${badgeW}" height="40" fill="${statusColor}" stroke="${INK}" stroke-width="3"/>`
  );
  parts.push(text(width - PAD - badgeW / 2, 67, statusText, { size: 18, weight: 800, fill: inkOn(statusColor) }));

  /* ---------------- board panel ---------------- */
  parts.push(`<rect x="${ox - 20 + 8}" y="${oy - 20 + 8}" width="${boardW + 40}" height="${boardH + 40}" fill="${INK}"/>`);
  parts.push(
    `<rect x="${ox - 20}" y="${oy - 20}" width="${boardW + 40}" height="${boardH + 40}" fill="#FFF6DD" stroke="${INK}" stroke-width="4"/>`
  );

  /* ---------------- edges ---------------- */
  const drawnTwoWay = new Set<string>();
  for (const [a, b] of edges) {
    const twoWay = isTwoWay(a, b);
    if (twoWay) {
      const key = [a, b].sort().join('|');
      if (drawnTwoWay.has(key)) continue;
      drawnTwoWay.add(key);
    }
    const ta = byId.get(a)!;
    const tb = byId.get(b)!;
    const ca = center(ta);
    const cb = center(tb);
    const dx = cb.x - ca.x;
    const dy = cb.y - ca.y;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len;
    const uy = dy / len;
    const adjacent = Math.abs(ta.at[0] - tb.at[0]) + Math.abs(ta.at[1] - tb.at[1]) === 1;
    if (adjacent && twoWay) {
      // Two-way street: a plain bar between the tiles, no arrow.
      const mx = (ca.x + cb.x) / 2;
      const my = (ca.y + cb.y) / 2;
      parts.push(
        `<line x1="${mx - ux * 10}" y1="${my - uy * 10}" x2="${mx + ux * 10}" y2="${my + uy * 10}" stroke="${INK}" stroke-width="7"/>`
      );
    } else if (adjacent) {
      const mx = (ca.x + cb.x) / 2;
      const my = (ca.y + cb.y) / 2;
      const tip = { x: mx + ux * 8, y: my + uy * 8 };
      const l = { x: mx - ux * 6 - uy * 8, y: my - uy * 6 + ux * 8 };
      const r = { x: mx - ux * 6 + uy * 8, y: my - uy * 6 - ux * 8 };
      parts.push(`<polygon points="${tip.x},${tip.y} ${l.x},${l.y} ${r.x},${r.y}" fill="${INK}"/>`);
    } else {
      const sx = ca.x + ux * (TILE / 2);
      const sy = ca.y + uy * (TILE / 2);
      const ex = cb.x - ux * (TILE / 2 + 4);
      const ey = cb.y - uy * (TILE / 2 + 4);
      parts.push(
        `<line x1="${sx}" y1="${sy}" x2="${ex}" y2="${ey}" stroke="${ERROR}" stroke-width="4" stroke-dasharray="10 7"/>`
      );
      const l = { x: ex - ux * 14 - uy * 9, y: ey - uy * 14 + ux * 9 };
      const r = { x: ex - ux * 14 + uy * 9, y: ey - uy * 14 - ux * 9 };
      parts.push(`<polygon points="${ex},${ey} ${l.x},${l.y} ${r.x},${r.y}" fill="${ERROR}"/>`);
    }
  }

  /* ---------------- tiles ---------------- */
  for (const t of tiles) {
    const { x, y } = pos(t);
    const style = TYPE_STYLE[t.type] ?? { fill: '#FFFFFF', label: String(t.type) };
    const d = t.type === 'property' && t.district ? districtById.get(t.district) : undefined;
    const ct = compiled?.byId[t.id];

    parts.push(`<rect x="${x + SHADOW}" y="${y + SHADOW}" width="${TILE}" height="${TILE}" fill="${INK}"/>`);
    parts.push(`<rect x="${x}" y="${y}" width="${TILE}" height="${TILE}" fill="${style.fill}" stroke="${INK}" stroke-width="3"/>`);

    const name = typeof t.name === 'string' && t.name ? t.name : DEFAULT_TILE_NAMES[t.type] ?? t.id;
    const bandColor = t.type === 'property' ? d?.color ?? '#FFFFFF' : style.band;
    // A tile still using its type's default name shows it once, large, instead of label + same name.
    const showTypeLabel = name !== DEFAULT_TILE_NAMES[t.type] && name !== style.label;
    let bodyTop = y + 6;
    if (bandColor) {
      parts.push(`<rect x="${x}" y="${y}" width="${TILE}" height="24" fill="${bandColor}" stroke="${INK}" stroke-width="3"/>`);
      const bandLabel = t.type === 'property' ? (d ? `${d.name} T${d.tier}` : '无区') : style.label;
      parts.push(text(x + TILE / 2, y + 17, bandLabel, { size: 12, weight: 700, fill: style.bandText ?? inkOn(bandColor) }));
      bodyTop = y + 24;
    } else if (style.label && showTypeLabel) {
      parts.push(text(x + TILE / 2, y + 19, style.label, { size: 12, weight: 700, fill: inkOn(style.fill) }));
      bodyTop = y + 22;
    } else if (style.label) {
      bodyTop = y + 18;
    }

    const nameSize = !bandColor && !showTypeLabel ? 20 : name.length > 5 ? 12 : name.length > 4 ? 14 : 16;
    parts.push(text(x + TILE / 2, bodyTop + 26, name, { size: nameSize, weight: 800, fill: inkOn(style.fill) }));
    parts.push(
      text(x + TILE / 2, bodyTop + 43, t.id.length > 16 ? `${t.id.slice(0, 15)}…` : t.id, {
        size: 9,
        family: MONO,
        fill: inkOn(style.fill) === INK ? '#555555' : '#DDDDDD',
      })
    );

    let value = '';
    if (ct?.price) value = `$${ct.price}`;
    else if (ct?.fee !== null && ct?.fee !== undefined) value = `过路 $${ct.fee}`;
    else if (ct?.amount !== null && ct?.amount !== undefined) value = `-$${ct.amount}`;
    else if (!ct && typeof t.price === 'number') value = `$${t.price}`;
    if (value) {
      parts.push(text(x + TILE / 2, y + TILE - 8, value, { size: 13, weight: 800, family: MONO, fill: inkOn(style.fill) }));
    }

    if (junctionSet.has(t.id)) {
      parts.push(`<circle cx="${x + TILE - 2}" cy="${y + 2}" r="14" fill="${INK}" stroke="${INK}" stroke-width="2"/>`);
      parts.push(text(x + TILE - 2, y + 7, '岔', { size: 14, weight: 800, fill: '#FFD23F' }));
    }
    if (mergeSet.has(t.id)) {
      parts.push(`<circle cx="${x + 2}" cy="${y + 2}" r="13" fill="#FFFFFF" stroke="${INK}" stroke-width="3"/>`);
      parts.push(text(x + 2, y + 7, '汇', { size: 13, weight: 800 }));
    }

    const iss = issueByTile.get(t.id);
    if (iss) {
      const color = iss.errors > 0 ? ERROR : WARNING;
      parts.push(
        `<rect x="${x - 7}" y="${y - 7}" width="${TILE + 14 + SHADOW}" height="${TILE + 14 + SHADOW}" fill="none" stroke="${color}" stroke-width="5" stroke-dasharray="12 6"/>`
      );
      const n = iss.errors || iss.warnings;
      parts.push(`<circle cx="${x + TILE}" cy="${y + TILE}" r="13" fill="${color}" stroke="${INK}" stroke-width="3"/>`);
      parts.push(text(x + TILE, y + TILE + 5, String(n), { size: 14, weight: 800, fill: '#FFFFFF' }));
    }
  }

  /* ---------------- legend ---------------- */
  parts.push(text(PAD, legendTop, '区（档位 · 地产数）', { size: 16, weight: 800, anchor: 'start' }));
  districts.forEach((d, i) => {
    const cx = PAD + (i % perRow) * chipW;
    const cy = legendTop + 14 + Math.floor(i / perRow) * 34;
    const count = tiles.filter((t) => t.type === 'property' && t.district === d.id).length;
    const color = typeof d.color === 'string' ? d.color : '#FFFFFF';
    parts.push(`<rect x="${cx + 3}" y="${cy + 3}" width="22" height="22" fill="${INK}"/>`);
    parts.push(`<rect x="${cx}" y="${cy}" width="22" height="22" fill="${color}" stroke="${INK}" stroke-width="3"/>`);
    parts.push(text(cx + 32, cy + 17, `${d.name ?? d.id} · T${d.tier ?? '?'} · ${count}`, { size: 14, anchor: 'start' }));
  });

  const typeTop = legendTop + 14 + districtRows * 34 + 30;
  parts.push(text(PAD, typeTop, '格子类型与标记', { size: 16, weight: 800, anchor: 'start' }));
  const typeChips: Array<{ fill: string; label: string; mark?: string; markFill?: string }> = [
    ...typeList.map((k) => ({ fill: TYPE_STYLE[k].band ?? TYPE_STYLE[k].fill, label: TYPE_STYLE[k].label })),
    { fill: INK, label: '岔路口（可选方向）', mark: '岔', markFill: '#FFD23F' },
    { fill: '#FFFFFF', label: '汇合点', mark: '汇', markFill: INK },
  ];
  typeChips.forEach((chip, i) => {
    const cx = PAD + (i % perRow) * chipW;
    const cy = typeTop + 14 + Math.floor(i / perRow) * 34;
    parts.push(`<rect x="${cx + 3}" y="${cy + 3}" width="22" height="22" fill="${INK}"/>`);
    parts.push(`<rect x="${cx}" y="${cy}" width="22" height="22" fill="${chip.fill}" stroke="${INK}" stroke-width="3"/>`);
    if (chip.mark) parts.push(text(cx + 11, cy + 17, chip.mark, { size: 13, weight: 800, fill: chip.markFill }));
    parts.push(text(cx + 32, cy + 17, chip.label, { size: 14, anchor: 'start' }));
  });

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">\n${parts.join(
    '\n'
  )}\n</svg>\n`;
}
