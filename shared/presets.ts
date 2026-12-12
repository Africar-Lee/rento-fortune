/**
 * Player colours and token shapes, in the order the server hands them out. A game has at most
 * six players, so the first six colours sit about 60° apart in hue and the first six shapes have
 * clearly different outlines. Keep in sync with PLAYER_COLORS / TOKEN_SHAPES in
 * client/src/lib/theme.ts (same sets, there in display order; a test checks this).
 *
 * The colours are deep (OKLCH lightness 0.53, white text at 4.9:1 or better), while the board
 * draws districts as light tints, so an owner never looks like a district.
 */
export const PLAYER_COLORS = [
  '#C2272D', // red
  '#2763D7', // blue
  '#028321', // green
  '#916100', // amber
  '#973CB1', // purple
  '#017B80', // teal
  '#AB4B01', // orange
  '#6652D3', // indigo
  '#6E7204', // olive
  '#B62877', // rose
  '#067F60', // jade
  '#00769F', // azure
] as const;

/** `icon` is what the server stores in Player.avatarIcon; the client draws the shape. */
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

export type TokenShapeKey = (typeof TOKEN_SHAPES)[number];

export const TOKEN_SHAPE_LABELS: Record<TokenShapeKey, string> = {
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

/** Shape and colour pairs, kept for older callers. */
export const AVATAR_PRESETS = TOKEN_SHAPES.map((icon, i) => ({
  key: icon,
  icon,
  color: PLAYER_COLORS[i % PLAYER_COLORS.length],
  label: TOKEN_SHAPE_LABELS[icon],
}));

export type AvatarKey = TokenShapeKey;

/** Maps a stored avatarIcon back to its shape key; unknown icons fall back to the first shape. */
export function avatarKeyOf(icon: string): AvatarKey {
  return (TOKEN_SHAPES as readonly string[]).includes(icon) ? (icon as AvatarKey) : TOKEN_SHAPES[0];
}
