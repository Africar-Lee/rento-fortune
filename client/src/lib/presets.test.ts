import { describe, expect, it } from 'vitest';
import { PLAYER_COLORS as HANDED_OUT_COLORS, TOKEN_SHAPES as HANDED_OUT_SHAPES } from '../../../shared/presets';
import { PLAYER_COLORS, TOKEN_SHAPES, inkOn } from './theme';

describe('player colours and shapes', () => {
  it('offers in the lobby exactly what the server hands out', () => {
    expect([...PLAYER_COLORS].sort()).toEqual([...HANDED_OUT_COLORS].sort());
    expect([...TOKEN_SHAPES].sort()).toEqual([...HANDED_OUT_SHAPES].sort());
  });

  it('keeps every player colour dark enough for white text', () => {
    for (const c of PLAYER_COLORS) expect(inkOn(c)).toBe('#FFFFFF');
  });
});
