/** B′ ("Calm") neo-brutalist tokens shared by the components. */

export const INK = '#111111';
export const PAPER = '#FFF3D6';
export const BOARD_BG = '#FFF8E7';

export const BRAND = {
  yellow: '#FFD60A',
  pink: '#FF5DA2',
  red: '#FF3B30',
  lime: '#9BE15D',
  teal: '#00C2A8',
  violet: '#8B5CF6',
  orange: '#FF7A1A',
  blue: '#3A86FF',
} as const;

/**
 * Player colours offered in the lobby, around the hue wheel (about 30° apart). They are deep
 * (OKLCH lightness 0.53, white text ≥ 4.9:1) so a lot's owner never looks like its district,
 * whose colour the board draws as a light tint. Same set as PLAYER_COLORS in shared/presets.ts,
 * which lists them in the order the server hands them out.
 */
export const PLAYER_COLORS = [
  '#C2272D', // red
  '#AB4B01', // orange
  '#916100', // amber
  '#6E7204', // olive
  '#028321', // green
  '#067F60', // jade
  '#017B80', // teal
  '#00769F', // azure
  '#2763D7', // blue
  '#6652D3', // indigo
  '#973CB1', // purple
  '#B62877', // rose
] as const;

/**
 * How the game draws a district colour: mixed 55% toward white, so district bands stay light
 * and the deep player colours (owner bars, tokens) stand apart from them by lightness.
 */
export function districtTint(hex: string, amount = 0.55): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  const mix = (c: number) => Math.round(c + (255 - c) * amount);
  const r = mix((n >> 16) & 255);
  const g = mix((n >> 8) & 255);
  const b = mix(n & 255);
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0').toUpperCase()}`;
}

/**
 * Token shapes, sent to the server as `avatarIcon`. Unknown values (old emoji presets) map to a
 * stable shape. Same set as TOKEN_SHAPES in shared/presets.ts.
 */
export const TOKEN_SHAPES = [
  'square',
  'circle',
  'triangle',
  'star',
  'diamond',
  'heart',
  'hexagon',
  'cross',
  'shield',
  'clover',
  'pentagon',
  'octagon',
] as const;
export type TokenShape = (typeof TOKEN_SHAPES)[number];

export const TOKEN_SHAPE_LABELS: Record<TokenShape, string> = {
  square: '方块',
  circle: '圆片',
  triangle: '三角',
  star: '星星',
  diamond: '菱形',
  heart: '爱心',
  hexagon: '六角',
  cross: '十字',
  shield: '盾牌',
  clover: '四叶草',
  pentagon: '五边',
  octagon: '八角',
};

export function tokenShapeOf(avatarIcon: string | undefined): TokenShape {
  const v = avatarIcon ?? '';
  if ((TOKEN_SHAPES as readonly string[]).includes(v)) return v as TokenShape;
  let h = 0;
  for (const ch of v) h = (h * 31 + (ch.codePointAt(0) ?? 0)) >>> 0;
  return TOKEN_SHAPES[h % TOKEN_SHAPES.length];
}

/**
 * One character drawn on a player's token. Names that end in a digit ("AI 富豪 2")
 * use that digit so bots stay distinguishable; others use their first character.
 */
export function playerGlyph(name: string): string {
  const trimmed = name.trim();
  const chars = Array.from(trimmed);
  const last = chars[chars.length - 1];
  if (last && /[0-9]/.test(last)) return last;
  return chars[0] ?? '?';
}

/** Readable text colour on a filled background. */
export function inkOn(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return INK;
  const n = parseInt(m[1], 16);
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const L = 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  // Contrast against ink vs. against white; prefer ink whenever it reaches 4.5:1.
  return (L + 0.05) / 0.05 >= 4.5 ? INK : '#FFFFFF';
}

export function formatMoney(n: number): string {
  const sign = n < 0 ? '-' : '';
  return `${sign}$${Math.abs(Math.round(n)).toLocaleString('en-US')}`;
}

/** Strips emoji pictographs from server-written text (logs, card text). */
export function stripEmoji(text: string): string {
  return text
    .replace(/[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}]/gu, '')
    .replace(/[\u{FE0F}\u{200D}\u{20E3}]/gu, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}
