import { describe, expect, it } from 'vitest';
import { lineForPath, locateJsonPaths } from './json-locate.js';

describe('locateJsonPaths', () => {
  const text = `{
  "id": "x",
  "tiles": [
    { "id": "a", "at": [0, 0] },
    {
      "id": "b",
      "at": [1, 0]
    }
  ],
  "decks": { "chance": [ { "effect": { "tile": "zz" } } ] }
}`;
  const lines = locateJsonPaths(text);

  it('finds lines for nested paths', () => {
    expect(lines.get('id')).toBe(2);
    expect(lines.get('tiles[0].at')).toBe(4);
    expect(lines.get('tiles[1].at')).toBe(7);
    expect(lines.get('decks.chance[0].effect.tile')).toBe(10);
  });

  it('falls back to the nearest existing parent', () => {
    expect(lineForPath(lines, 'tiles[1].name')).toBe(5);
    expect(lineForPath(lines, 'routes')).toBe(1);
  });
});
