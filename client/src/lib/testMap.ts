/** Hand-off from the map editor to the lobby for "试玩": the map waits in sessionStorage. */
import type { MapDef } from '@rento/shared/map';

const KEY = 'rento_test_map_v1';

export function saveTestMap(def: MapDef): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(def));
  } catch {
    /* storage unavailable */
  }
}

export function loadTestMap(): MapDef | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return null;
    const def = JSON.parse(raw) as MapDef;
    return def && typeof def === 'object' && Array.isArray(def.tiles) ? def : null;
  } catch {
    return null;
  }
}

export function clearTestMap(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    /* storage unavailable */
  }
}
