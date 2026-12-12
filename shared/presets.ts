/**
 * Player token presets. `icon` is what the server stores in Player.avatarIcon: a token shape
 * the client draws (B′ style, no emoji). Keep in sync with TOKEN_SHAPES in client/src/lib/theme.ts.
 */
export const AVATAR_PRESETS = [
  // Deep colours, matching PLAYER_COLORS in client/src/lib/theme.ts: the board draws districts
  // as light tints, so owners and districts differ by lightness.
  { key: 'square', color: '#D62839', icon: 'square', label: '方块' },
  { key: 'circle', color: '#1F4FD1', icon: 'circle', label: '圆片' },
  { key: 'diamond', color: '#0F7A45', icon: 'diamond', label: '菱形' },
  { key: 'hexagon', color: '#6D28D9', icon: 'hexagon', label: '六角' },
  { key: 'octagon', color: '#C2410C', icon: 'octagon', label: '八角' },
  { key: 'pentagon', color: '#BE185D', icon: 'pentagon', label: '五角' },
  { key: 'shield', color: '#0E7490', icon: 'shield', label: '盾牌' },
] as const;

export type AvatarKey = (typeof AVATAR_PRESETS)[number]['key'];

/** Maps a stored avatarIcon back to its preset key; unknown icons fall back to the first preset. */
export function avatarKeyOf(icon: string): AvatarKey {
  return (AVATAR_PRESETS.find((a) => a.icon === icon) ?? AVATAR_PRESETS[0]).key;
}
