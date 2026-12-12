/**
 * Player token presets. `icon` is what the server stores in Player.avatarIcon: a token shape
 * the client draws (B′ style, no emoji). Keep in sync with TOKEN_SHAPES in client/src/lib/theme.ts.
 */
export const AVATAR_PRESETS = [
  { key: 'square', color: '#FF3B30', icon: 'square', label: '方块' },
  { key: 'circle', color: '#3A86FF', icon: 'circle', label: '圆片' },
  { key: 'diamond', color: '#9BE15D', icon: 'diamond', label: '菱形' },
  { key: 'hexagon', color: '#8B5CF6', icon: 'hexagon', label: '六角' },
  { key: 'octagon', color: '#FFD60A', icon: 'octagon', label: '八角' },
  { key: 'pentagon', color: '#FF5DA2', icon: 'pentagon', label: '五角' },
  { key: 'shield', color: '#00C2A8', icon: 'shield', label: '盾牌' },
] as const;

export type AvatarKey = (typeof AVATAR_PRESETS)[number]['key'];

/** Maps a stored avatarIcon back to its preset key; unknown icons fall back to the first preset. */
export function avatarKeyOf(icon: string): AvatarKey {
  return (AVATAR_PRESETS.find((a) => a.icon === icon) ?? AVATAR_PRESETS[0]).key;
}
