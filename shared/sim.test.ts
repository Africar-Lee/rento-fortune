import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { validateMap } from './map/validate.js';
import { runSimulation, simulateMap } from './sim.js';

const mapsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../maps');
const load = (file: string) => validateMap(JSON.parse(fs.readFileSync(path.join(mapsDir, file), 'utf8'))).compiled!;

describe('map simulation', () => {
  it('plays every shipped map to the end with the computer players', () => {
    for (const file of fs.readdirSync(mapsDir).filter((f) => f.endsWith('.map.json'))) {
      const report = runSimulation(load(file), { games: 4, players: 4, turnLimit: 30, seed: 7 });
      expect(report.stuck, `${file}: ${report.errors.join('; ')}`).toBe(0);
      expect(report.avgRounds).toBeGreaterThan(1);
    }
  });

  it('keeps the flagship map choice-heavy', () => {
    const report = runSimulation(load('lantern-city.map.json'), { games: 12, players: 4, turnLimit: 30, seed: 3 });
    expect(report.decisionRate).toBeGreaterThanOrEqual(0.6);
    expect(report.map.junctions).toBeGreaterThanOrEqual(8);
  });

  it('summarises for the editor, deterministic for a seed, with progress', () => {
    const map = load('cloud-harbor.map.json');
    const progress: number[] = [];
    const a = simulateMap(map, { games: 6, players: 3, turnLimit: 20, seed: 11 }, (done, total) => {
      expect(total).toBe(6);
      progress.push(done);
    });
    const b = simulateMap(map, { games: 6, players: 3, turnLimit: 20, seed: 11 });
    expect(a).toEqual(b);
    expect(progress).toEqual([1, 2, 3, 4, 5, 6]);
    expect(a.games).toBe(6);
    expect(a.ends.bankruptcy + a.ends.goal + a.ends.turn_limit + a.ends.stuck).toBe(6);
    expect(a.seatWins).toHaveLength(3);
    expect(Object.keys(a.landings)).toHaveLength(map.tiles.length);
    expect(Object.keys(a.districtRent).sort()).toEqual(map.districts.map((d) => d.id).sort());
    expect(a.notes.length).toBeGreaterThan(0);
  });
});
