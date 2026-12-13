import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Server, Socket } from 'socket.io';
import type { MapDef } from '@rento/shared';
import { MapRegistry, loadCustomMap, type LoadedMap } from './maps.js';
import { IDLE_ROUND_LIMIT, RoomManager } from './roomManager.js';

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
    emit: (event: string, data: unknown) => sent.push({ to: '*', event, data }),
    sockets: { sockets: new Map() },
  } as unknown as Server;
  return { io, sent };
}

/** A socket logged in as `account` (defaults to an account named after the socket). */
function fakeSocket(id: string, account: { id: string; displayName: string } = { id: `acc-${id}`, displayName: `玩家${id}` }): Socket {
  return { id, join() {}, leave() {}, emit() {}, data: { account: { ...account, role: 'user' } } } as unknown as Socket;
}

type RoomPeek = {
  map: LoadedMap;
  customMap?: LoadedMap;
  state: { settings: { mapId: string }; phase: string; round: number; logs: Array<{ message: string }>; players: Array<{ cash: number }> };
};
const peek = (mgr: RoomManager, code: string) =>
  (mgr as unknown as { rooms: Map<string, RoomPeek> }).rooms.get(code)!;
/** The idle tests are about who acts, not who wins: a bankruptcy would end the game before the idle limit. */
const keepSolvent = (room: RoomPeek) => room.state.players.forEach((p) => (p.cash = Math.max(p.cash, 20_000)));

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

describe('accounts in rooms', () => {
  it('refuses sockets without an account', () => {
    const { mgr } = setup();
    const anon = { id: 'x', join() {}, leave() {}, emit() {}, data: {} } as unknown as Socket;
    const res = mgr.createRoom(anon, {});
    expect(res).toEqual({ ok: false, error: '请先登录' });
  });

  it('names players after their account and gives a seat back to the same account', () => {
    const { mgr, sent } = setup();
    const host = fakeSocket('s1', { id: 'u1', displayName: '小林' });
    const created = mgr.createRoom(host, { name: 'ignored' });
    if (!created.ok) throw new Error(created.error);
    const guest = fakeSocket('s2', { id: 'u2', displayName: '阿南' });
    const joined = mgr.joinRoom(guest, { roomCode: created.roomCode });
    if (!joined.ok) throw new Error(joined.error);
    const room = peek(mgr, created.roomCode) as unknown as { state: { players: Array<{ id: string; name: string }> } };
    expect(room.state.players.map((p) => p.name)).toEqual(['小林', '阿南']);

    // Same account from another device: same seat, the old socket is told.
    const again = mgr.joinRoom(fakeSocket('s3', { id: 'u2', displayName: '阿南' }), { roomCode: created.roomCode });
    expect(again.ok && again.playerId).toBe(joined.playerId);
    expect(room.state.players).toHaveLength(2);
    expect(sent.some((m) => m.to === 's2' && m.event === 'room:kicked')).toBe(true);

    // A token is only good for the account that owns the seat.
    const stolen = mgr.reconnect(fakeSocket('s4', { id: 'u9', displayName: '路人' }), {
      roomCode: created.roomCode,
      playerToken: joined.playerToken,
    });
    expect(stolen.ok).toBe(false);
  });
});

describe('room list', () => {
  it('shows public rooms and hides private ones', async () => {
    const { mgr } = setup();
    const a = fakeSocket('s1', { id: 'u1', displayName: '小林' });
    const b = fakeSocket('s2', { id: 'u2', displayName: '阿南' });
    const pub = mgr.createRoom(a, {});
    const priv = mgr.createRoom(b, { settings: { visibility: 'private' } });
    if (!pub.ok || !priv.ok) throw new Error('create failed');
    expect(mgr.listRooms().map((r) => r.roomCode)).toEqual([pub.roomCode]);
    expect(mgr.listRooms()[0]).toMatchObject({ name: '小林 的房间', hostName: '小林', humans: 1, ai: 0, phase: 'WAITING' });
    expect(mgr.listRooms({ includePrivate: true })).toHaveLength(2);

    expect(mgr.updateSettings(a, { visibility: 'private' }).ok).toBe(true);
    expect(mgr.listRooms()).toHaveLength(0);
  });

  it('pushes the list to everyone, at most about once a second', () => {
    vi.useFakeTimers();
    try {
      const { mgr, sent } = setup();
      const host = fakeSocket('s1');
      mgr.createRoom(host, {});
      mgr.addAI(host);
      mgr.addAI(host);
      vi.advanceTimersByTime(1100);
      expect(sent.filter((m) => m.event === 'rooms:list')).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('room lifecycle', () => {
  it('closes a waiting room when its last human leaves, even with bots seated', () => {
    const { mgr } = setup();
    const host = fakeSocket('s1');
    const res = mgr.createRoom(host, {});
    if (!res.ok) throw new Error(res.error);
    mgr.addAI(host);
    mgr.leaveRoom(host);
    expect(mgr.getRoomCount()).toBe(0);
  });

  it('closes a game once every human has left, and tells whoever is still connected', () => {
    const { mgr, sent } = setup();
    const host = fakeSocket('s1');
    const guest = fakeSocket('s2');
    const res = mgr.createRoom(host, {});
    if (!res.ok) throw new Error(res.error);
    mgr.joinRoom(guest, { roomCode: res.roomCode });
    expect(mgr.handleIntent(host, { type: 'START_GAME' }).ok).toBe(true);
    mgr.leaveRoom(host);
    expect(mgr.getRoomCount()).toBe(1);
    mgr.leaveRoom(guest);
    expect(mgr.getRoomCount()).toBe(0);
    expect(sent.some((m) => m.event === 'room:closed')).toBe(false); // nobody left to tell
  });

  it(`closes a game after ${IDLE_ROUND_LIMIT} rounds in which no human did anything`, () => {
    vi.useFakeTimers();
    try {
      const { mgr, sent } = setup();
      const host = fakeSocket('s1');
      const res = mgr.createRoom(host, { settings: { startingCash: 5000, turnLimit: 0, goalNetWorth: 0 } });
      if (!res.ok) throw new Error(res.error);
      mgr.addAI(host);
      expect(mgr.handleIntent(host, { type: 'START_GAME' }).ok).toBe(true);
      const room = peek(mgr, res.roomCode);
      // The human never touches anything again: turn timeouts put them on autopilot.
      for (let i = 0; i < 4000 && mgr.getRoomCount() === 1; i++) {
        keepSolvent(room);
        vi.advanceTimersByTime(1000);
      }
      expect(mgr.getRoomCount()).toBe(0);
      expect(room.state.round).toBeGreaterThanOrEqual(IDLE_ROUND_LIMIT);
      expect(room.state.logs.some((l) => l.message.includes('再有 2 回合没人操作'))).toBe(true);
      const closed = sent.find((m) => m.event === 'room:closed');
      expect(closed?.to).toBe('s1');
      expect((closed?.data as { reason: string }).reason).toContain(`连续 ${IDLE_ROUND_LIMIT} 回合`);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps a game open while a human keeps playing', () => {
    vi.useFakeTimers();
    try {
      const { mgr } = setup();
      const host = fakeSocket('s1');
      const res = mgr.createRoom(host, { settings: { startingCash: 5000, turnLimit: 0, goalNetWorth: 0 } });
      if (!res.ok) throw new Error(res.error);
      mgr.addAI(host);
      mgr.handleIntent(host, { type: 'START_GAME' });
      const room = peek(mgr, res.roomCode);
      for (let i = 0; i < 4000 && room.state.round < IDLE_ROUND_LIMIT + 4; i++) {
        keepSolvent(room);
        mgr.sendChat(host, '我还在');
        vi.advanceTimersByTime(1000);
      }
      expect(room.state.round).toBeGreaterThanOrEqual(IDLE_ROUND_LIMIT + 4);
      expect(mgr.getRoomCount()).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('gives a disconnected player the rest of their turn before the autopilot takes over', () => {
    vi.useFakeTimers();
    try {
      const { mgr } = setup();
      const host = fakeSocket('s1');
      const res = mgr.createRoom(host, {});
      if (!res.ok) throw new Error(res.error);
      mgr.addAI(host);
      mgr.handleIntent(host, { type: 'START_GAME' });
      type Seat = { id: string; token: string; autoPilot: boolean; connected: boolean };
      const state = () =>
        (peek(mgr, res.roomCode).state as unknown as { players: Seat[]; currentPlayerIndex: number; settings: { turnTimeoutSec: number } });
      const me = () => state().players.find((p) => p.id === res.playerId)!;
      expect(state().players[state().currentPlayerIndex].id).toBe(res.playerId);

      mgr.handleDisconnect(host);
      vi.advanceTimersByTime(5000);
      expect(me()).toMatchObject({ connected: false, autoPilot: false });
      expect(state().players[state().currentPlayerIndex].id).toBe(res.playerId);

      vi.advanceTimersByTime(state().settings.turnTimeoutSec * 1000);
      expect(me().autoPilot).toBe(true);

      const back = fakeSocket('s2', { id: 'acc-s1', displayName: '玩家s1' });
      expect(mgr.reconnect(back, { roomCode: res.roomCode, playerToken: me().token }).ok).toBe(true);
      expect(me()).toMatchObject({ connected: true, autoPilot: false });
    } finally {
      vi.useRealTimers();
    }
  });

  it('puts a reconnecting account back in its empty seat, but not in one it left or one in use', () => {
    const { mgr } = setup();
    const host = fakeSocket('s1');
    const res = mgr.createRoom(host, {});
    if (!res.ok) throw new Error(res.error);
    const sameAccount = (id: string) => fakeSocket(id, { id: 'acc-s1', displayName: '玩家s1' });

    expect(mgr.resumeSeat(sameAccount('s2'))).toBeNull(); // the seat is in use by s1
    mgr.handleDisconnect(host);
    expect(mgr.resumeSeat(fakeSocket('s3'))).toBeNull(); // another account
    const s4 = sameAccount('s4');
    const s4Events: string[] = [];
    (s4 as unknown as { emit: (e: string) => void }).emit = (e) => s4Events.push(e);
    expect(mgr.resumeSeat(s4)).toEqual({ roomCode: res.roomCode, playerToken: res.playerToken });
    // The client's own reconnect request that follows does not resend everything.
    expect(mgr.reconnect(s4, { roomCode: res.roomCode, playerToken: res.playerToken }).ok).toBe(true);
    expect(s4Events.filter((e) => e === 'chat:history')).toHaveLength(1);

    // A friend keeps the game going after the host leaves it on purpose.
    expect(mgr.joinRoom(fakeSocket('f1'), { roomCode: res.roomCode }).ok).toBe(true);
    mgr.handleIntent(sameAccount('s4'), { type: 'START_GAME' });
    mgr.leaveRoom(sameAccount('s4'));
    expect(mgr.getRoomCount()).toBe(1);
    expect(mgr.resumeSeat(sameAccount('s5'))).toBeNull(); // left on purpose
  });

  it('lets the account take its seat over from a connection that still holds it, and lists it as held', () => {
    const { mgr, sent } = setup();
    const host = fakeSocket('s1');
    const res = mgr.createRoom(host, {});
    if (!res.ok) throw new Error(res.error);
    // A friend stays in the game, so the room lives on when the host leaves it.
    expect(mgr.joinRoom(fakeSocket('f1'), { roomCode: res.roomCode }).ok).toBe(true);
    mgr.handleIntent(host, { type: 'START_GAME' });
    const sameAccount = (id: string) => fakeSocket(id, { id: 'acc-s1', displayName: '玩家s1' });

    // Another device while s1 still holds the seat (or its dead line is not noticed yet).
    const phone = sameAccount('s2');
    expect(mgr.resumeSeat(phone)).toBeNull();
    expect(mgr.heldSeats(phone)).toEqual([
      expect.objectContaining({ roomCode: res.roomCode, phase: 'PLAYING', elsewhere: true, left: false }),
    ]);
    expect(mgr.heldSeats(fakeSocket('s9'))).toEqual([]); // another account holds nothing here

    // Going back to the room takes the seat over and drops the old connection.
    expect(mgr.joinRoom(phone, { roomCode: res.roomCode }).ok).toBe(true);
    expect(sent.some((m) => m.to === 's1' && m.event === 'room:kicked')).toBe(true);
    expect(mgr.heldSeats(phone)).toEqual([]); // it is in that room now

    // Leaving on purpose keeps the seat on autopilot, and the lobby still offers to go back.
    mgr.leaveRoom(phone);
    const lobby = sameAccount('s3');
    expect(mgr.heldSeats(lobby)).toEqual([expect.objectContaining({ roomCode: res.roomCode, autoPilot: true, left: true, elsewhere: false })]);
    expect(mgr.joinRoom(lobby, { roomCode: res.roomCode }).ok).toBe(true);
    type Seat = { id: string; autoPilot: boolean; connected: boolean };
    const me = (peek(mgr, res.roomCode).state as unknown as { players: Seat[] }).players.find((p) => p.id === res.playerId)!;
    expect(me).toMatchObject({ connected: true, autoPilot: false });
  });

  it('stops the autopilot at once when the player comes back on their turn, with a fresh turn clock', () => {
    vi.useFakeTimers();
    try {
      const { mgr } = setup();
      const host = fakeSocket('s1');
      const res = mgr.createRoom(host, {});
      if (!res.ok) throw new Error(res.error);
      mgr.addAI(host);
      mgr.handleIntent(host, { type: 'START_GAME' });
      type Seat = { id: string; token: string; autoPilot: boolean };
      type Peek = { players: Seat[]; currentPlayerIndex: number; phase: string; turnEndsAt: number | null; turnNumber: number; settings: { turnTimeoutSec: number }; logs: Array<{ message: string }> };
      const state = () => peek(mgr, res.roomCode).state as unknown as Peek;
      const me = () => state().players.find((p) => p.id === res.playerId)!;
      const myTurn = () => state().players[state().currentPlayerIndex].id === res.playerId;

      mgr.handleDisconnect(host);
      vi.advanceTimersByTime(state().settings.turnTimeoutSec * 1000 + 100);
      expect(me().autoPilot).toBe(true);
      // Let the autopilot's roll play out, so its next move for this seat is queued.
      for (let i = 0; i < 60 && state().phase === 'MOVING'; i++) vi.advanceTimersByTime(50);
      expect(myTurn()).toBe(true);
      const before = { phase: state().phase, turnNumber: state().turnNumber, logs: state().logs.length };

      const back = fakeSocket('s2', { id: 'acc-s1', displayName: '玩家s1' });
      expect(mgr.reconnect(back, { roomCode: res.roomCode, playerToken: me().token }).ok).toBe(true);
      expect(me().autoPilot).toBe(false);
      expect(state().turnEndsAt).toBe(Date.now() + state().settings.turnTimeoutSec * 1000);
      expect(state().logs.at(-1)?.message).toContain('接回了托管');

      vi.advanceTimersByTime(5000);
      // Nothing was played for them after they came back.
      expect(myTurn()).toBe(true);
      expect(state()).toMatchObject({ phase: before.phase, turnNumber: before.turnNumber });
      expect(state().logs.length).toBe(before.logs + 1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('closes a waiting room after 5 minutes without a connected human', () => {
    const { mgr, sent } = setup();
    const host = fakeSocket('s1');
    const res = mgr.createRoom(host, {});
    if (!res.ok) throw new Error(res.error);
    mgr.handleDisconnect(host);
    const t0 = Date.now();
    mgr.sweepIdleRooms(t0);
    mgr.sweepIdleRooms(t0 + 4 * 60_000);
    expect(mgr.getRoomCount()).toBe(1);
    mgr.sweepIdleRooms(t0 + 5 * 60_000);
    expect(mgr.getRoomCount()).toBe(0);
    expect(sent.some((m) => m.event === 'room:closed')).toBe(false);
  });

  it('lets an admin close any room and tells the players why', () => {
    const { mgr, sent } = setup();
    const host = fakeSocket('s1');
    const res = mgr.createRoom(host, { settings: { visibility: 'private' } });
    if (!res.ok) throw new Error(res.error);
    expect(mgr.closeRoom(res.roomCode, '管理员关闭')).toBe(true);
    expect(mgr.getRoomCount()).toBe(0);
    expect(sent.find((m) => m.event === 'room:closed')).toMatchObject({ to: 's1', data: { reason: '管理员关闭' } });
    expect(mgr.closeRoom(res.roomCode, 'again')).toBe(false);
  });
});
