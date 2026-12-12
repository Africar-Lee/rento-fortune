import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { validateMap } from '../shared/map/validate.js';
import { simulate } from './map-sim.js';

const mapsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../maps');
const load = (file: string) => validateMap(JSON.parse(fs.readFileSync(path.join(mapsDir, file), 'utf8'))).compiled!;

describe('map:sim', () => {
  it('plays every shipped map to the end with the server AI', () => {
    for (const file of fs.readdirSync(mapsDir).filter((f) => f.endsWith('.map.json'))) {
      const report = simulate(load(file), { games: 4, players: 4, turnLimit: 30, seed: 7 });
      expect(report.stuck, `${file}: ${report.errors.join('; ')}`).toBe(0);
      expect(report.avgRounds).toBeGreaterThan(1);
    }
  });

  it('keeps the flagship map choice-heavy', () => {
    const report = simulate(load('lantern-city.map.json'), { games: 12, players: 4, turnLimit: 30, seed: 3 });
    expect(report.decisionRate).toBeGreaterThanOrEqual(0.6);
    expect(report.map.junctions).toBeGreaterThanOrEqual(8);
  });
});
