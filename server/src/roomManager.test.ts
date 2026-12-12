import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import type { Server, Socket } from 'socket.io';
import type { MapDef } from '@rento/shared';
import { MapRegistry, loadCustomMap, type LoadedMap } from './maps.js';
import { RoomManager } from './roomManager.js';

const mapsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../maps');
const readDef = (file: string): MapDef => JSON.parse(fs.readFileSync(path.join(mapsDir, file), 'utf8'));
const load = (def: MapDef): LoadedMap => {
  const r = loadCustomMap(def);
  if (!r.ok) throw new Error(r.error);
  return r.map;
};

/** Records what the manager sends; enough of socket.io's surface for RoomManager. */
function fakeIo() {
  const sent: Array<{ to: string; event: string; data: unknown }> = [];
  const io = {
    to: (to: string) => ({ emit: (event: string, data: unknown) => sent.push({ to, event, data }) }),
    sockets: { sockets: new Map() },
  } as unknown as Server;
  return { io, sent };
}

function fakeSocket(id: string): Socket {
  return { id, join() {}, leave() {}, emit() {} } as unknown as Socket;
}

type RoomPeek = { map: LoadedMap; customMap?: LoadedMap; state: { settings: { mapId: string } } };
const peek = (mgr: RoomManager, code: string) =>
  (mgr as unknown as { rooms: Map<string, RoomPeek> }).rooms.get(code)!;

let managers: RoomManager[] = [];
afterEach(() => {
  managers.forEach((m) => m.destroy());
  managers = [];
});

function setup() {
  const registry = new MapRegistry([load(readDef('cloud-harbor.map.json')), load(readDef('lantern-city.map.json'))], 'cloud-harbor');
  const { io, sent } = fakeIo();
  const mgr = new RoomManager(io, registry);
  managers.push(mgr);
  return { mgr, sent };
}

describe('custom map rooms', () => {
  it('plays on a valid custom map and sends it to the host', () => {
    const { mgr, sent } = setup();
    const def = { ...readDef('cloud-harbor.map.json'), id: 'my-harbor', name: '我的港口' };
    const host = fakeSocket('s1');
    const res = mgr.createRoom(host, { name: '房主', customMap: def });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const room = peek(mgr, res.roomCode);
    expect(room.map.compiled.id).toBe('my-harbor');
    expect(room.state.settings.mapId).toBe('my-harbor');
    const mapMsg = sent.find((m) => m.event === 'room:map');
    expect((mapMsg?.data as { map: MapDef }).map.name).toBe('我的港口');
  });

  it('rejects an invalid custom map with the error count and the first message', () => {
    const { mgr } = setup();
    const def = readDef('cloud-harbor.map.json');
    def.routes = [];
    const res = mgr.createRoom(fakeSocket('s1'), { name: '房主', customMap: def });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error).toMatch(/^地图有 \d+ 个错误，第一个：/);
  });

  it('rejects maps over the size limits', () => {
    const { mgr } = setup();
    const def = readDef('cloud-harbor.map.json');
    def.description = 'x'.repeat(300_001);
    const res = mgr.createRoom(fakeSocket('s1'), { name: '房主', customMap: def });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toContain('太大');
  });

  it("prefers the room's custom map over a built-in map with the same id", () => {
    const { mgr } = setup();
    const custom = { ...readDef('cloud-harbor.map.json'), name: '自定义港口' };
    const host = fakeSocket('s1');
    const res = mgr.createRoom(host, { name: '房主', customMap: custom });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(peek(mgr, res.roomCode).map.compiled.name).toBe('自定义港口');

    expect(mgr.updateSettings(host, { mapId: 'lantern-city' }).ok).toBe(true);
    expect(peek(mgr, res.roomCode).map.compiled.id).toBe('lantern-city');

    expect(mgr.updateSettings(host, { mapId: 'cloud-harbor' }).ok).toBe(true);
    expect(peek(mgr, res.roomCode).map.compiled.name).toBe('自定义港口');
  });

  it('patches house rules from the lobby and resets them on a map switch', () => {
    const { mgr } = setup();
    const host = fakeSocket('s1');
    const res = mgr.createRoom(host, { name: '房主', settings: { houseRules: { buildMode: 'both' } } });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const rules = () => (peek(mgr, res.roomCode).state.settings as unknown as { houseRules: Record<string, unknown> }).houseRules;
    expect(rules().buildMode).toBe('both');

    expect(mgr.updateSettings(host, { houseRules: { revisitMaxLevel: 9, rentInJail: false } }).ok).toBe(true);
    expect(rules()).toMatchObject({ buildMode: 'both', revisitMaxLevel: 5, rentInJail: false });

    expect(mgr.updateSettings(host, { mapId: 'lantern-city' }).ok).toBe(true);
    expect(rules()).toMatchObject({ buildMode: 'set', rentInJail: true });
  });

  it('lists built-in maps from smallest to largest', () => {
    const registry = new MapRegistry([load(readDef('lantern-city.map.json')), load(readDef('cloud-harbor.map.json'))], 'lantern-city');
    expect(registry.summaries().map((s) => s.id)).toEqual(['cloud-harbor', 'lantern-city']);
  });
});
