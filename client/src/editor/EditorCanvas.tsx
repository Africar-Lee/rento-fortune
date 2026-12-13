import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { Minus, Plus, Scan } from 'lucide-react';
import { DEFAULT_TILE_NAMES, type MapDef, type MapTile, type MapTileType } from '@rento/shared/map';
import { BRAND, INK, districtTint, formatMoney } from '../lib/theme';
import { TYPE_STYLE, tileNameFontSize, tileSizes } from '../lib/tileStyle';
import { TileIcon } from '../components/ui';
import type { Derived } from './derive';
import { cellKey, type Cell } from './model';

export type Tool = 'select' | 'road' | 'brush' | 'erase';
export type Selection = { kind: 'tile'; id: string } | { kind: 'route'; id: string } | null;

export interface CanvasActions {
  select: (sel: Selection) => void;
  commitRoad: (cells: Cell[], loop: boolean) => void;
  moveTile: (id: string, to: Cell) => void;
  /** Brush on a tile, or on an empty cell (creates a tile). */
  paint: (target: { tileId?: string; cell: Cell }, group: string) => void;
  erase: (tileId: string, group: string) => void;
  cutEdge: (a: string, b: string) => void;
}

interface Props {
  def: MapDef;
  derived: Derived;
  issueByTile: Map<string, 'error' | 'warning'>;
  tool: Tool;
  brushType: MapTileType;
  selection: Selection;
  highlightRouteId: string | null;
  /** Area to outline (the one open in the area panel). */
  selectedAreaId: string | null;
  heat: Record<string, number> | null;
  /** Changes when the canvas should refit (template or import). */
  fitKey: number;
  /** Scroll this tile into view when `n` changes. */
  focus: { tileId: string; n: number } | null;
  actions: CanvasActions;
}

const BASE_CELL = 56;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const adjacent = (a: Cell, b: Cell) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) === 1;
const same = (a: Cell | null | undefined, b: Cell | null | undefined) => !!a && !!b && a[0] === b[0] && a[1] === b[1];

let groupSeq = 0;

type View = Derived['view'];

/**
 * The view window stays put while editing, so tiles never jump under the pointer: it only grows
 * when the map outgrows it, follows the map when every tile shifts together (drawing into
 * negative space renumbers coordinates), and resets on a new template or import.
 */
function useStableView(derived: Derived, fitKey: number): View {
  const viewRef = useRef<View>(derived.view);
  const fitRef = useRef(fitKey);
  const posRef = useRef<Map<string, [number, number]>>(new Map());

  let view = viewRef.current;
  if (fitRef.current !== fitKey) {
    view = derived.view;
    fitRef.current = fitKey;
  } else {
    // Whole-map shift: every tile that existed before moved by the same offset.
    let shift: [number, number] | null = null;
    let consistent = true;
    let common = 0;
    for (const t of derived.tiles) {
      const before = posRef.current.get(t.id);
      if (!before) continue;
      common++;
      const d: [number, number] = [t.at[0] - before[0], t.at[1] - before[1]];
      if (!shift) shift = d;
      else if (shift[0] !== d[0] || shift[1] !== d[1]) consistent = false;
    }
    if (consistent && shift && common > 1 && (shift[0] !== 0 || shift[1] !== 0)) {
      view = { ...view, ox: view.ox + shift[0], oy: view.oy + shift[1] };
    }
    if (derived.tiles.length > 0) {
      const xs = derived.tiles.map((t) => t.at[0]);
      const ys = derived.tiles.map((t) => t.at[1]);
      const need = { x0: Math.min(...xs) - 1, y0: Math.min(...ys) - 1, x1: Math.max(...xs) + 1, y1: Math.max(...ys) + 1 };
      const inside = need.x0 >= view.ox && need.y0 >= view.oy && need.x1 < view.ox + view.cols && need.y1 < view.oy + view.rows;
      if (!inside) {
        const d = derived.view;
        const x0 = Math.min(view.ox, d.ox);
        const y0 = Math.min(view.oy, d.oy);
        const x1 = Math.max(view.ox + view.cols, d.ox + d.cols);
        const y1 = Math.max(view.oy + view.rows, d.oy + d.rows);
        view = { ox: x0, oy: y0, cols: x1 - x0, rows: y1 - y0 };
      }
    }
  }
  viewRef.current = view;
  posRef.current = new Map(derived.tiles.map((t) => [t.id, [t.at[0], t.at[1]]]));
  return view;
}

export function EditorCanvas({
  def,
  derived,
  issueByTile,
  tool,
  brushType,
  selection,
  highlightRouteId,
  selectedAreaId,
  heat,
  fitKey,
  focus,
  actions,
}: Props) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const [zoom, setZoom] = useState(1);
  const [vp, setVp] = useState({ w: 900, h: 700 });

  const { ox, oy, cols, rows } = useStableView(derived, fitKey);
  const cell = Math.round(BASE_CELL * zoom);
  const sizes = tileSizes(cell);
  const g = sizes.gap;
  const card = cell - g * 2;

  useLayoutEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const update = () => setVp({ w: el.clientWidth, h: el.clientHeight });
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Fit frames the tiles plus one cell, not the empty margin around them, then centres them.
  const pendingCentre = useRef<{ x: number; y: number } | null>(null);
  const fit = useCallback(() => {
    const ts = derived.tiles;
    if (ts.length === 0) {
      const z = Math.min((vp.w - 48) / (cols * BASE_CELL), (vp.h - 48) / (rows * BASE_CELL));
      pendingCentre.current = null;
      setZoom(clamp(Math.floor(z * 20) / 20, 0.5, 1.6));
      return;
    }
    const xs = ts.map((t) => t.at[0]);
    const ys = ts.map((t) => t.at[1]);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const z = Math.min((vp.w - 56) / ((x1 - x0 + 3) * BASE_CELL), (vp.h - 56) / ((y1 - y0 + 3) * BASE_CELL));
    pendingCentre.current = { x: (x0 + x1 + 1) / 2, y: (y0 + y1 + 1) / 2 };
    setZoom(clamp(Math.floor(z * 20) / 20, 0.5, 1.6));
  }, [vp.w, vp.h, cols, rows, derived.tiles]);

  useLayoutEffect(() => {
    const c = pendingCentre.current;
    const vpEl = viewportRef.current;
    const content = contentRef.current;
    if (!c || !vpEl || !content) return;
    pendingCentre.current = null;
    const vr = vpEl.getBoundingClientRect();
    const cr = content.getBoundingClientRect();
    vpEl.scrollLeft += cr.left + (c.x - ox) * cell - (vr.left + vpEl.clientWidth / 2);
    vpEl.scrollTop += cr.top + (c.y - oy) * cell - (vr.top + vpEl.clientHeight / 2);
  }, [zoom, cell, ox, oy]);

  // Refit on template/import, and once the viewport size is known.
  const fittedRef = useRef<number | null>(null);
  useEffect(() => {
    if (vp.w < 50) return;
    if (fittedRef.current === fitKey) return;
    fittedRef.current = fitKey;
    fit();
  }, [fitKey, fit, vp.w]);

  useEffect(() => {
    if (!focus) return;
    const el = contentRef.current?.querySelector<HTMLElement>(`[data-tile-id="${CSS.escape(focus.tileId)}"]`);
    el?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
  }, [focus]);

  const onWheel = (e: React.WheelEvent) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    setZoom((z) => clamp(+(z * (e.deltaY < 0 ? 1.1 : 1 / 1.1)).toFixed(2), 0.5, 2));
  };

  const tileByCell = useMemo(() => {
    const m = new Map<string, MapTile>();
    for (const t of derived.tiles) m.set(cellKey(t.at[0], t.at[1]), t);
    return m;
  }, [derived.tiles]);

  // Drawn as light tints, as in the game.
  const districtColor = useMemo(() => new Map(def.districts.map((d) => [d.id, districtTint(d.color)])), [def.districts]);

  /* ---------------- Interaction ---------------- */
  const [hover, setHover] = useState<Cell | null>(null);
  const [drawing, setDrawing] = useState<{ cells: Cell[]; closed: boolean } | null>(null);
  const [dragMove, setDragMove] = useState<{ id: string; from: Cell; to: Cell | null } | null>(null);
  const groupRef = useRef('');
  const paintedRef = useRef<Set<string>>(new Set());
  const downRef = useRef(false);

  const cellFromEvent = (e: { clientX: number; clientY: number }): Cell | null => {
    const el = contentRef.current;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const x = Math.floor((e.clientX - r.left) / cell);
    const y = Math.floor((e.clientY - r.top) / cell);
    if (x < 0 || y < 0 || x >= cols || y >= rows) return null;
    return [x + ox, y + oy];
  };

  const extendRoad = (cur: { cells: Cell[]; closed: boolean }, c: Cell): { cells: Cell[]; closed: boolean } => {
    const cells = cur.cells;
    const last = cells[cells.length - 1];
    if (same(last, c)) return cur;
    if (cur.closed) {
      if (same(cells[0], c)) return cur;
      cur = { cells, closed: false };
    }
    if (cells.length >= 2 && same(cells[cells.length - 2], c)) return { cells: cells.slice(0, -1), closed: false };
    if (cells.length >= 3 && same(cells[0], c) && adjacent(last, c)) return { cells, closed: true };
    if (cells.some((x) => same(x, c))) return cur;
    if (adjacent(last, c)) return { cells: [...cells, c], closed: false };
    // The pointer skipped cells: walk there along x, then y.
    const out = [...cells];
    let [x, y] = last;
    while (x !== c[0] || y !== c[1]) {
      if (x !== c[0]) x += Math.sign(c[0] - x);
      else y += Math.sign(c[1] - y);
      const step: Cell = [x, y];
      if (out.some((p) => same(p, step))) break;
      out.push(step);
    }
    return { cells: out, closed: false };
  };

  const onPointerDown = (e: RPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const c = cellFromEvent(e);
    if (!c) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    downRef.current = true;
    groupRef.current = `drag:${++groupSeq}`;
    paintedRef.current = new Set();
    const t = tileByCell.get(cellKey(c[0], c[1]));
    if (tool === 'road') {
      setDrawing({ cells: [c], closed: false });
    } else if (tool === 'select') {
      if (t) {
        actions.select({ kind: 'tile', id: t.id });
        setDragMove({ id: t.id, from: c, to: null });
      } else actions.select(null);
    } else if (tool === 'brush') {
      if (t) paintedRef.current.add(t.id);
      actions.paint({ tileId: t?.id, cell: c }, groupRef.current);
    } else if (tool === 'erase') {
      if (t) {
        paintedRef.current.add(t.id);
        actions.erase(t.id, groupRef.current);
      }
    }
  };

  const onPointerMove = (e: RPointerEvent<HTMLDivElement>) => {
    const c = cellFromEvent(e);
    if (!same(c, hover)) setHover(c);
    if (!downRef.current || !c) return;
    const t = tileByCell.get(cellKey(c[0], c[1]));
    if (tool === 'road') setDrawing((d) => (d ? extendRoad(d, c) : d));
    else if (tool === 'select' && dragMove) {
      const occupied = t && t.id !== dragMove.id;
      setDragMove({ ...dragMove, to: same(c, dragMove.from) || occupied ? null : c });
    } else if (tool === 'brush' && t && !paintedRef.current.has(t.id)) {
      paintedRef.current.add(t.id);
      actions.paint({ tileId: t.id, cell: c }, groupRef.current);
    } else if (tool === 'erase' && t && !paintedRef.current.has(t.id)) {
      paintedRef.current.add(t.id);
      actions.erase(t.id, groupRef.current);
    }
  };

  const finish = () => {
    downRef.current = false;
    if (tool === 'road' && drawing) {
      if (drawing.cells.length >= 2) actions.commitRoad(drawing.cells, drawing.closed);
      else {
        const t = tileByCell.get(cellKey(drawing.cells[0][0], drawing.cells[0][1]));
        actions.select(t ? { kind: 'tile', id: t.id } : null);
      }
    }
    if (dragMove?.to) actions.moveTile(dragMove.id, dragMove.to);
    setDrawing(null);
    setDragMove(null);
  };

  useEffect(() => {
    // Leaving the road tool mid-draw drops the draft.
    setDrawing(null);
    setDragMove(null);
  }, [tool]);

  /* ---------------- Geometry helpers ---------------- */
  const px = (x: number, y: number) => ({ left: (x - ox) * cell, top: (y - oy) * cell });
  const centre = (x: number, y: number) => ({ cx: (x - ox) * cell + cell / 2, cy: (y - oy) * cell + cell / 2 });

  const selectedRouteId = selection?.kind === 'route' ? selection.id : null;
  const litRoutes = useMemo(() => new Set([selectedRouteId, highlightRouteId].filter(Boolean) as string[]), [selectedRouteId, highlightRouteId]);
  const litTiles = useMemo(() => {
    const s = new Set<string>();
    for (const r of def.routes) if (litRoutes.has(r.id)) for (const id of r.tiles ?? []) s.add(id);
    return s;
  }, [def.routes, litRoutes]);

  /* ---------------- Static layers (memoised) ---------------- */
  const roadLayer = useMemo(() => {
    const { road, arrow } = sizes;
    const out: JSX.Element[] = [];
    const lit: JSX.Element[] = [];
    const bad: JSX.Element[] = [];
    const arrows: JSX.Element[] = [];
    for (const e of derived.edges) {
      const ta = derived.byId.get(e.a)!;
      const tb = derived.byId.get(e.b)!;
      const ca = centre(ta.at[0], ta.at[1]);
      const cb = centre(tb.at[0], tb.at[1]);
      const key = `${e.a}~${e.b}`;
      const isLit = e.routeIds.some((r) => litRoutes.has(r));
      if (!e.adjacent) {
        bad.push(
          <line key={key} x1={ca.cx} y1={ca.cy} x2={cb.cx} y2={cb.cy} stroke={BRAND.red} strokeWidth={4} strokeDasharray="8 6" />
        );
        continue;
      }
      const horizontal = ta.at[1] === tb.at[1];
      const x1 = Math.min(ca.cx, cb.cx);
      const y1 = Math.min(ca.cy, cb.cy);
      const style = horizontal
        ? { left: x1, top: y1 - road / 2, width: cell, height: road }
        : { left: x1 - road / 2, top: y1, width: road, height: cell };
      out.push(<div key={key} className="absolute bg-ink" style={style} />);
      if (isLit) {
        const t = Math.max(4, Math.round(road * 0.5));
        lit.push(
          <div
            key={`lit-${key}`}
            className="absolute bg-brand-pink"
            style={horizontal ? { left: x1, top: y1 - t / 2, width: cell, height: t } : { left: x1 - t / 2, top: y1, width: t, height: cell }}
          />
        );
      }
      if (e.forward !== e.backward) {
        const [from, to] = e.forward ? [ta, tb] : [tb, ta];
        const dx = to.at[0] - from.at[0];
        const dy = to.at[1] - from.at[1];
        const cf = centre(from.at[0], from.at[1]);
        const mx = cf.cx + (dx * cell) / 2;
        const my = cf.cy + (dy * cell) / 2;
        const rot = dx === 1 ? 0 : dx === -1 ? 180 : dy === 1 ? 90 : -90;
        arrows.push(
          <svg
            key={`a-${key}`}
            aria-hidden="true"
            className="pointer-events-none absolute"
            width={arrow}
            height={arrow}
            viewBox="0 0 10 10"
            style={{ left: mx - arrow / 2, top: my - arrow / 2, transform: `rotate(${rot}deg)`, zIndex: 4 }}
          >
            <polygon points="1.5,1 9,5 1.5,9" fill={BRAND.yellow} stroke={INK} strokeWidth="1.6" strokeLinejoin="round" />
          </svg>
        );
      }
    }
    return { out, lit, bad, arrows };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [derived, cell, ox, oy, litRoutes]);

  const tileLayer = useMemo(() => {
    const { nameFs, subFs, bandH, iconSize } = sizes;
    const rings: JSX.Element[] = [];
    const tiles: JSX.Element[] = [];
    const badges: JSX.Element[] = [];
    for (const t of derived.tiles) {
      const pos = px(t.at[0], t.at[1]);
      const style = TYPE_STYLE[t.type] ?? TYPE_STYLE.property;
      const band = t.type === 'property' && t.district ? districtColor.get(t.district) ?? '#DDDDDD' : null;
      const name = t.name ?? DEFAULT_TILE_NAMES[t.type] ?? t.id;
      const ct = derived.compiled?.byId[t.id];
      let sub = '';
      if (ct?.price != null) sub = formatMoney(ct.price);
      else if (t.type === 'tax') sub = `-${formatMoney(ct?.amount ?? t.amount ?? 0)}`;
      else if (t.type === 'toll') sub = `过路${formatMoney(ct?.fee ?? t.fee ?? 0)}`;
      else if (t.type === 'start' && derived.compiled) sub = `+${formatMoney(derived.compiled.rules.passStartBonus)}`;

      const sev = issueByTile.get(t.id);
      if (sev) {
        rings.push(
          <div
            key={`ring-${t.id}`}
            className={`pointer-events-none absolute ${sev === 'error' ? 'hazard-red' : 'hazard'}`}
            style={{ left: pos.left + g - 6, top: pos.top + g - 6, width: card + 12, height: card + 12, zIndex: 2 }}
          />
        );
      }
      const selected = selection?.kind === 'tile' && selection.id === t.id;
      const lit = litTiles.has(t.id);
      tiles.push(
        <div
          key={t.id}
          data-tile-id={t.id}
          className="absolute flex select-none flex-col overflow-hidden border-3 border-ink text-center"
          style={{
            left: pos.left + g,
            top: pos.top + g,
            width: card,
            height: card,
            background: style.bg,
            color: style.fg,
            zIndex: selected ? 6 : 3,
            boxShadow: selected
              ? `0 0 0 4px ${BRAND.pink}, 0 0 0 7px ${INK}`
              : lit
              ? `0 0 0 3px ${BRAND.pink}`
              : undefined,
          }}
        >
          {band && (
            <div className="flex shrink-0 border-b-3 border-ink" style={{ height: bandH, background: band }}>
              {t.type === 'property' && t.passToll ? <div className="hazard h-full border-r-3 border-ink" style={{ width: '38%' }} /> : null}
            </div>
          )}
          {t.type === 'toll' && <div className="hazard shrink-0 border-b-3 border-ink" style={{ height: bandH }} />}
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-[2px] px-[2px]">
            {t.type !== 'toll' && t.type !== 'property' && card >= 50 ? <TileIcon type={t.type} size={iconSize} tags={t.tags ?? []} /> : null}
            <span className="line-clamp-2 font-black leading-[1.05]" style={{ fontSize: tileNameFontSize(card, name, nameFs) }}>
              {name}
            </span>
            {sub && (
              <span className="max-w-full truncate font-mono font-bold leading-none" style={{ fontSize: subFs }}>
                {sub}
              </span>
            )}
          </div>
        </div>
      );
      if (derived.junctions.has(t.id)) {
        const s = Math.max(14, Math.round(cell * 0.28));
        badges.push(
          <span
            key={`j-${t.id}`}
            title="岔路口"
            className="pointer-events-none absolute grid place-items-center border-2 border-ink bg-brand-yellow font-black leading-none text-ink"
            style={{ left: pos.left + g - s * 0.35, top: pos.top + g - s * 0.35, width: s, height: s, fontSize: s * 0.62, zIndex: 7 }}
          >
            岔
          </span>
        );
      }
    }
    return { rings, tiles, badges };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [derived, cell, ox, oy, issueByTile, selection, litTiles, districtColor]);

  const heatLayer = useMemo(() => {
    if (!heat) return null;
    const max = Math.max(0.0001, ...derived.tiles.map((t) => heat[t.id] ?? 0));
    return derived.tiles.map((t) => {
      const v = heat[t.id] ?? 0;
      const pos = px(t.at[0], t.at[1]);
      return (
        <div
          key={`h-${t.id}`}
          className="pointer-events-none absolute flex items-end justify-center"
          style={{
            left: pos.left + g,
            top: pos.top + g,
            width: card,
            height: card,
            background: `rgba(255, 59, 48, ${(0.08 + 0.72 * (v / max)).toFixed(3)})`,
            zIndex: 5,
          }}
        >
          <span className="mb-[2px] bg-ink px-[3px] font-mono font-bold leading-tight text-white" style={{ fontSize: sizes.subFs }}>
            {v.toFixed(1)}
          </span>
        </div>
      );
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [heat, derived, cell, ox, oy]);

  /* ---------------- Road-segment hit areas (select route / cut) ---------------- */
  const segmentHits =
    tool === 'select' || tool === 'erase'
      ? derived.edges
          .filter((e) => e.adjacent)
          .map((e) => {
            const ta = derived.byId.get(e.a)!;
            const tb = derived.byId.get(e.b)!;
            const ca = centre(ta.at[0], ta.at[1]);
            const cb = centre(tb.at[0], tb.at[1]);
            const mx = (ca.cx + cb.cx) / 2;
            const my = (ca.cy + cb.cy) / 2;
            const horizontal = ta.at[1] === tb.at[1];
            const long = sizes.road + 10;
            const short = g * 2 + 10;
            const w = horizontal ? short : long;
            const h = horizontal ? long : short;
            return (
              <div
                key={`hit-${e.a}~${e.b}`}
                title={tool === 'erase' ? '剪断这段路' : '选中这条路线'}
                className={`absolute ${tool === 'erase' ? 'cursor-crosshair hover:bg-brand-red/70' : 'cursor-pointer hover:bg-brand-pink/70'}`}
                style={{ left: mx - w / 2, top: my - h / 2, width: w, height: h, zIndex: 8 }}
                onPointerDown={(ev) => {
                  ev.stopPropagation();
                  if (tool === 'erase') actions.cutEdge(e.a, e.b);
                  else if (e.routeIds[0]) actions.select({ kind: 'route', id: e.routeIds[0] });
                }}
              />
            );
          })
      : null;

  /* ---------------- Draft overlays ---------------- */
  const draftLayer = (() => {
    if (!drawing) return null;
    const pts = drawing.cells.map((c) => centre(c[0], c[1]));
    if (drawing.closed) pts.push(pts[0]);
    const tone = TYPE_STYLE[brushType];
    return (
      <>
        {drawing.cells.map((c, i) => {
          const pos = px(c[0], c[1]);
          const existing = tileByCell.get(cellKey(c[0], c[1]));
          return (
            <div
              key={`d-${i}`}
              className={`pointer-events-none absolute ${existing ? '' : 'border-3 border-dashed border-ink'}`}
              style={{
                left: pos.left + g,
                top: pos.top + g,
                width: card,
                height: card,
                background: existing ? 'transparent' : tone.bg,
                opacity: existing ? 1 : 0.75,
                boxShadow: existing ? `0 0 0 4px ${BRAND.pink}` : undefined,
                zIndex: 9,
              }}
            >
              <span className="absolute left-0 top-0 bg-ink px-[3px] font-mono text-[11px] font-bold leading-tight text-white">{i + 1}</span>
            </div>
          );
        })}
        <svg className="pointer-events-none absolute left-0 top-0" width={cols * cell} height={rows * cell} style={{ zIndex: 10 }}>
          <polyline points={pts.map((p) => `${p.cx},${p.cy}`).join(' ')} fill="none" stroke={INK} strokeWidth={9} strokeLinejoin="round" strokeLinecap="round" />
          <polyline
            points={pts.map((p) => `${p.cx},${p.cy}`).join(' ')}
            fill="none"
            stroke={BRAND.pink}
            strokeWidth={5}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        </svg>
        {drawing.closed && (
          <div
            className="pointer-events-none absolute bg-ink px-1.5 py-0.5 text-xs font-black text-brand-yellow"
            style={{ ...(() => { const p = px(drawing.cells[0][0], drawing.cells[0][1]); return { left: p.left, top: p.top - 20 }; })(), zIndex: 11 }}
          >
            成环
          </div>
        )}
      </>
    );
  })();

  const hoverLayer = (() => {
    if (dragMove?.to) {
      const p = px(dragMove.to[0], dragMove.to[1]);
      return (
        <div
          className="pointer-events-none absolute border-3 border-dashed border-ink bg-brand-pink/40"
          style={{ left: p.left + g, top: p.top + g, width: card, height: card, zIndex: 9 }}
        />
      );
    }
    if (!hover || drawing || downRef.current) return null;
    const t = tileByCell.get(cellKey(hover[0], hover[1]));
    const p = px(hover[0], hover[1]);
    if (tool === 'erase' && t) {
      return (
        <div
          className="pointer-events-none absolute grid place-items-center bg-brand-red/55 font-latin text-white"
          style={{ left: p.left + g, top: p.top + g, width: card, height: card, zIndex: 9, fontSize: card * 0.6 }}
        >
          ×
        </div>
      );
    }
    if ((tool === 'road' || tool === 'brush') && !t) {
      return (
        <div
          className="pointer-events-none absolute border-3 border-dashed border-ink/60"
          style={{ left: p.left + g, top: p.top + g, width: card, height: card, zIndex: 9 }}
        />
      );
    }
    return null;
  })();

  const cursor = tool === 'select' ? (dragMove ? 'grabbing' : 'default') : tool === 'erase' ? 'crosshair' : 'cell';

  return (
    <div className="relative h-full w-full">
      <div ref={viewportRef} className="thin-scrollbar h-full w-full overflow-auto" onWheel={onWheel}>
        <div className="flex min-h-full min-w-full items-center justify-center p-6">
          <div className="shrink-0 border-4 border-ink bg-board shadow-hard-xl" style={{ padding: 0 }}>
            <div
              ref={contentRef}
              data-ox={ox}
              data-oy={oy}
              data-cell={cell}
              className="relative touch-none"
              style={{
                width: cols * cell,
                height: rows * cell,
                cursor,
                backgroundImage:
                  'linear-gradient(to right, rgba(17,17,17,0.10) 1px, transparent 1px), linear-gradient(to bottom, rgba(17,17,17,0.10) 1px, transparent 1px)',
                backgroundSize: `${cell}px ${cell}px`,
              }}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={finish}
              onPointerCancel={finish}
              onPointerLeave={() => !downRef.current && setHover(null)}
            >
              {derived.areas.map((a) => {
                const [ax, ay, aw, ah] = a.rect;
                const pos = px(ax, ay);
                const w = aw * cell - g * 2;
                const h = ah * cell - g * 2;
                const fs = clamp(Math.round(Math.min(w / (a.name.length + 0.8), h / 2.6)), 11, 40);
                const sel = selectedAreaId === a.id;
                return (
                  <div
                    key={`area-${a.id}`}
                    className={`pointer-events-none absolute grid place-items-center border-3 border-ink ${a.kind === 'land' ? 'land-dots' : 'sea-waves'}`}
                    style={{
                      left: pos.left + g,
                      top: pos.top + g,
                      width: w,
                      height: h,
                      zIndex: 0,
                      boxShadow: sel ? `0 0 0 3px ${BRAND.yellow}, 0 0 0 6px ${INK}` : undefined,
                    }}
                  >
                    <span className="-rotate-3 whitespace-nowrap border-3 border-ink bg-white px-1.5 font-display leading-tight" style={{ fontSize: fs }}>
                      {a.name || '海域'}
                    </span>
                  </div>
                );
              })}
              {roadLayer.out}
              {roadLayer.lit}
              {roadLayer.bad.length > 0 && (
                <svg className="pointer-events-none absolute left-0 top-0" width={cols * cell} height={rows * cell} style={{ zIndex: 1 }}>
                  {roadLayer.bad}
                </svg>
              )}
              {tileLayer.rings}
              {tileLayer.tiles}
              {roadLayer.arrows}
              {heatLayer}
              {tileLayer.badges}
              {segmentHits}
              {draftLayer}
              {hoverLayer}
            </div>
          </div>
        </div>
      </div>

      <div className="absolute bottom-3 left-3 flex items-center">
        {[
          { label: '缩小', icon: Minus, fn: () => setZoom((z) => clamp(+(z - 0.1).toFixed(2), 0.5, 2)) },
          { label: '适应窗口', icon: Scan, fn: fit },
          { label: '放大', icon: Plus, fn: () => setZoom((z) => clamp(+(z + 0.1).toFixed(2), 0.5, 2)) },
        ].map(({ label, icon: Icon, fn }, i) => (
          <button
            key={label}
            type="button"
            aria-label={label}
            title={label}
            onClick={fn}
            className={`grid h-10 w-10 place-items-center border-3 border-ink bg-white ${i > 0 ? '-ml-[3px]' : ''}`}
          >
            <Icon className="h-5 w-5" strokeWidth={2.8} />
          </button>
        ))}
        <span className="ml-2 bg-ink px-2 py-1 font-mono text-xs font-bold text-white">{Math.round(zoom * 100)}%</span>
        {hover && (
          <span className="ml-2 bg-white px-2 py-1 font-mono text-xs font-bold text-ink">
            [{hover[0]}, {hover[1]}]
          </span>
        )}
      </div>
    </div>
  );
}
