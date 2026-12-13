import { useMemo } from 'react';
import type { CompiledMap } from '@rento/shared/map';
import { BRAND, INK } from '../lib/theme';
import { districtColor } from '../lib/rules';

const TYPE_FILL: Record<string, string> = {
  chance: BRAND.yellow,
  fate: BRAND.pink,
  start: BRAND.lime,
  jail: INK,
  go_to_jail: BRAND.red,
  rest: BRAND.teal,
};

/** Small overview of a map's layout, for the lobby. */
export function MiniMap({ map, cell = 14 }: { map: CompiledMap; cell?: number }) {
  const { minX, minY, maxX, maxY } = map.bounds;
  const cols = maxX - minX + 1;
  const rows = maxY - minY + 1;
  const tiles = useMemo(
    () =>
      map.tiles.map((t) => ({
        key: t.id,
        x: (t.at[0] - minX) * cell,
        y: (t.at[1] - minY) * cell,
        fill: districtColor(map, t) ?? TYPE_FILL[t.type] ?? '#FFFFFF',
      })),
    [map, cell, minX, minY]
  );
  return (
    <svg
      width={cols * cell}
      height={rows * cell}
      viewBox={`-2 -2 ${cols * cell + 4} ${rows * cell + 4}`}
      role="img"
      aria-label={`${map.name} 地图预览，${map.tiles.length} 格`}
      className="max-w-full"
    >
      {map.areas.map((a) => (
        <rect
          key={`area-${a.id}`}
          x={(a.rect[0] - minX) * cell + 1}
          y={(a.rect[1] - minY) * cell + 1}
          width={a.rect[2] * cell - 2}
          height={a.rect[3] * cell - 2}
          fill={a.kind === 'land' ? '#E9DCB4' : '#7CC6FE'}
          stroke={INK}
          strokeWidth={2}
        />
      ))}
      {tiles.map((t) => (
        <rect key={t.key} x={t.x + 1} y={t.y + 1} width={cell - 2} height={cell - 2} fill={t.fill} stroke={INK} strokeWidth={2} />
      ))}
    </svg>
  );
}
