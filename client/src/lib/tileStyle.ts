/** Tile look shared by the game board and the map editor. */
import type { MapTileType } from '@rento/shared/map';
import { BRAND, INK } from './theme';

export const TYPE_STYLE: Record<MapTileType, { bg: string; fg: string }> = {
  property: { bg: '#FFFFFF', fg: INK },
  transit: { bg: '#FFFFFF', fg: INK },
  utility: { bg: '#FFFFFF', fg: INK },
  chance: { bg: BRAND.yellow, fg: INK },
  fate: { bg: BRAND.pink, fg: INK },
  tax: { bg: '#FFFFFF', fg: INK },
  toll: { bg: '#FFFFFF', fg: INK },
  start: { bg: BRAND.lime, fg: INK },
  jail: { bg: INK, fg: '#FFFFFF' },
  go_to_jail: { bg: BRAND.red, fg: INK },
  rest: { bg: BRAND.teal, fg: INK },
};

export const TILE_TYPE_LABELS: Record<MapTileType, string> = {
  property: '地产',
  transit: '交通站',
  utility: '公用事业',
  chance: '机会',
  fate: '命运',
  tax: '税务',
  toll: '收费站',
  start: '起点',
  jail: '监狱',
  go_to_jail: '入狱',
  rest: '休息区',
};

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Font and decoration sizes for a tile drawn in a grid cell of `cell` px. */
export function tileSizes(cell: number) {
  return {
    /** Gap between a tile and its cell edge. */
    gap: Math.max(3, Math.round(cell * 0.055)),
    nameFs: clamp(Math.round(cell * 0.17), 10, 16),
    subFs: clamp(Math.round(cell * 0.135), 9, 13),
    bandH: clamp(Math.round(cell * 0.18), 8, 17),
    iconSize: clamp(Math.round(cell * 0.28), 14, 26),
    road: clamp(Math.round(cell * 0.22), 8, 22),
    arrow: clamp(Math.round(cell * 0.17), 9, 18),
  };
}

/** Name font size that fits a tile `card` px wide: long names shrink, never below 9px. */
export function tileNameFontSize(card: number, name: string, nameFs: number): number {
  return Math.max(9, Math.min(nameFs, Math.floor((card - 9) / Math.min(4, Array.from(name).length || 1))));
}
