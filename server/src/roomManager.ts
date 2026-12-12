import crypto from 'node:crypto';
import type { Server, Socket } from 'socket.io';
import {
  AVATAR_PRESETS,
  applyIntent,
  chooseAIIntent,
  createInitialRoomState,
  createPlayer,
  mergeHouseRules,
  refreshTurnTimer,
  sanitizeRoomState,
  switchRoomMap,
} from '@rento/shared';
import type {
  ChatMessage,
  ClientIntent,
  Player,
  RoomSettingsPatch,
  RoomState,
} from '@rento/shared';
import { loadCustomMap } from './maps.js';
import type { LoadedMap, MapRegistry } from './maps.js';

const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const IDLE_TTL_MS = 30 * 60 * 1000; // 30 minutes
const MAX_PLAYERS = 6;
/** Highest allowed round limit; 0 means no limit. */
const MAX_TURN_LIMIT = 200;

interface ManagedRoom {
  state: RoomState;
  map: LoadedMap;
  /** A map the host sent when creating the room (editor test play); only this room can use it. */
  customMap?: LoadedMap;
  chats: ChatMessage[];
  /** playerId -> active socketId */
  sockets: Map<string, string>;
  turnTimer?: NodeJS.Timeout;
  moveTimer?: NodeJS.Timeout;
  aiTimer?: NodeJS.Timeout;
  auctionTimer?: NodeJS.Timeout;
}

function clampTurnLimit(value: number): number {
  return Math.min(MAX_TURN_LIMIT, Math.max(0, Math.round(value)));
}

const MAX_GOAL_NET_WORTH = 1_000_000;

/** 0 turns the goal off; a positive goal must sit above the starting cash or turn one would win. */
function clampGoal(value: number, startingCash: number): number {
  const v = Math.min(MAX_GOAL_NET_WORTH, Math.max(0, Math.round(value)));
  return v === 0 ? 0 : Math.max(v, startingCash + 1);
}

function genToken(): string {
  return crypto.randomBytes(16).toString('hex');
}

function genId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(5).toString('hex')}`;
}

export class RoomManager {
  private rooms = new Map<string, ManagedRoom>();
  private socketIndex = new Map<string, { roomCode: string; playerId: string }>();
  private gcInterval: NodeJS.Timeout;

  constructor(
    private io: Server,
    private maps: MapRegistry
  ) {
    this.gcInterval = setInterval(() => this.sweepIdleRooms(), 60_000);
  }

  destroy(): void {
    clearInterval(this.gcInterval);
    for (const room of this.rooms.values()) {
      this.clearRoomTimers(room);
    }
    this.rooms.clear();
    this.socketIndex.clear();
  }

  getRoomCount(): number {
    return this.rooms.size;
  }

  private generateRoomCode(): string {
    for (let attempt = 0; attempt < 20; attempt++) {
      let code = '';
      for (let i = 0; i < 5; i++) {
        code += ROOM_CODE_ALPHABET[Math.floor(Math.random() * ROOM_CODE_ALPHABET.length)];
      }
      if (!this.rooms.has(code)) return code;
    }
    return genId('R').slice(0, 6).toUpperCase();
  }

  private clearRoomTimers(room: ManagedRoom): void {
    if (room.turnTimer) clearTimeout(room.turnTimer);
    if (room.moveTimer) clearTimeout(room.moveTimer);
    if (room.aiTimer) clearTimeout(room.aiTimer);
    if (room.auctionTimer) clearTimeout(room.auctionTimer);
    room.turnTimer = undefined;
    room.moveTimer = undefined;
    room.aiTimer = undefined;
    room.auctionTimer = undefined;
  }

  private sweepIdleRooms(): void {
    const now = Date.now();
    for (const [code, room] of this.rooms.entries()) {
      if (now - room.state.lastActivityAt > IDLE_TTL_MS) {
        this.clearRoomTimers(room);
        for (const sid of room.sockets.values()) {
          this.socketIndex.delete(sid);
        }
        this.rooms.delete(code);
      }
    }
  }

  private broadcastState(room: ManagedRoom): void {
    for (const [playerId, socketId] of room.sockets.entries()) {
      this.io.to(socketId).emit('room:state', sanitizeRoomState(room.state, playerId));
    }
  }

  /** Sends the room's map definition (clients compile it themselves). */
  private emitMap(room: ManagedRoom, socketId?: string): void {
    const target = socketId ? this.io.to(socketId) : this.io.to(room.state.roomCode);
    target.emit('room:map', { map: room.map.def });
  }

  private pickAvailableAvatar(
    room: ManagedRoom,
    preferredColor?: string,
    preferredIcon?: string
  ): { color: string; icon: string } {
    // Shape and colour are both unique per room: land ownership is shown by the owner's colour.
    const usedIcons = new Set(room.state.players.map((p) => p.avatarIcon));
    const usedColors = new Set(room.state.players.map((p) => p.avatarColor.toLowerCase()));
    const freeIcon = AVATAR_PRESETS.find((a) => !usedIcons.has(a.icon)) ?? AVATAR_PRESETS[0];
    const freeColor = AVATAR_PRESETS.find((a) => !usedColors.has(a.color.toLowerCase())) ?? freeIcon;
    return {
      color: preferredColor && !usedColors.has(preferredColor.toLowerCase()) ? preferredColor : freeColor.color,
      icon: preferredIcon && !usedIcons.has(preferredIcon) ? preferredIcon : freeIcon.icon,
    };
  }

  createRoom(
    socket: Socket,
    payload: {
      name: string;
      avatarColor?: string;
      avatarIcon?: string;
      settings?: RoomSettingsPatch;
      /** A full map definition, validated here; the room plays on it. */
      customMap?: unknown;
    }
  ): { ok: true; roomCode: string; playerId: string; playerToken: string } | { ok: false; error: string } {
    const name = String(payload.name ?? '').trim().slice(0, 16);
    if (!name) return { ok: false, error: '请输入昵称' };

    let customMap: LoadedMap | undefined;
    if (payload.customMap !== undefined && payload.customMap !== null) {
      const loaded = loadCustomMap(payload.customMap);
      if (!loaded.ok) return { ok: false, error: loaded.error };
      customMap = loaded.map;
    }

    const roomCode = this.generateRoomCode();
    const playerId = genId('p');
    const playerToken = genToken();
    const avatar = AVATAR_PRESETS.find((a) => a.icon === payload.avatarIcon) ?? AVATAR_PRESETS[0];
    const map = customMap ?? this.maps.get(payload.settings?.mapId) ?? this.maps.getDefault();
    const settings = { ...payload.settings };
    delete settings.mapId;
    if (typeof settings.turnLimit === 'number') settings.turnLimit = clampTurnLimit(settings.turnLimit);
    if (typeof settings.goalNetWorth === 'number') {
      settings.goalNetWorth = clampGoal(settings.goalNetWorth, settings.startingCash ?? map.compiled.rules.startCash);
    }

    const state = createInitialRoomState(
      roomCode,
      {
        id: playerId,
        token: playerToken,
        name,
        avatarColor: payload.avatarColor || avatar.color,
        avatarIcon: payload.avatarIcon || avatar.icon,
        isAI: false,
        isHost: true,
        connected: true,
      },
      map.compiled,
      settings
    );

    const room: ManagedRoom = {
      state,
      map,
      customMap,
      chats: [],
      sockets: new Map([[playerId, socket.id]]),
    };
    this.rooms.set(roomCode, room);
    this.detachSocket(socket);
    this.socketIndex.set(socket.id, { roomCode, playerId });
    socket.join(roomCode);

    this.emitMap(room, socket.id);
    this.broadcastState(room);
    socket.emit('chat:history', room.chats);
    return { ok: true, roomCode, playerId, playerToken };
  }

  joinRoom(
    socket: Socket,
    payload: {
      roomCode: string;
      name: string;
      avatarColor?: string;
      avatarIcon?: string;
    }
  ): { ok: true; roomCode: string; playerId: string; playerToken: string } | { ok: false; error: string } {
    const code = payload.roomCode.trim().toUpperCase();
    const room = this.rooms.get(code);
    if (!room) return { ok: false, error: '房间不存在或已过期销毁' };
    if (room.state.phase !== 'WAITING') return { ok: false, error: '对局已开始，无法中途加入' };
    if (room.state.players.length >= MAX_PLAYERS) return { ok: false, error: '房间人数已满（最多 6 人）' };

    const name = payload.name.trim().slice(0, 16);
    if (!name) return { ok: false, error: '请输入昵称' };

    const playerId = genId('p');
    const playerToken = genToken();
    const avatar = this.pickAvailableAvatar(room, payload.avatarColor, payload.avatarIcon);

    const newPlayer: Player = createPlayer(
      room.map.compiled,
      {
        id: playerId,
        token: playerToken,
        name,
        avatarColor: avatar.color,
        avatarIcon: avatar.icon,
        isAI: false,
        isHost: false,
        connected: true,
      },
      room.state.settings.startingCash
    );

    room.state.players.push(newPlayer);
    room.state.lastActivityAt = Date.now();
    room.state.logs.push({
      id: genId('log'),
      timestamp: Date.now(),
      type: 'INFO',
      message: `${name} 加入了房间`,
    });

    this.detachSocket(socket);
    room.sockets.set(playerId, socket.id);
    this.socketIndex.set(socket.id, { roomCode: code, playerId });
    socket.join(code);

    this.emitMap(room, socket.id);
    this.broadcastState(room);
    socket.emit('chat:history', room.chats);
    return { ok: true, roomCode: code, playerId, playerToken };
  }

  reconnect(
    socket: Socket,
    payload: { roomCode: string; playerToken: string }
  ): { ok: true; roomCode: string; playerId: string } | { ok: false; error: string } {
    const code = payload.roomCode.trim().toUpperCase();
    const room = this.rooms.get(code);
    if (!room) return { ok: false, error: '房间不存在或已超时清理' };

    const player = room.state.players.find((p) => p.token === payload.playerToken && !p.isAI);
    if (!player) return { ok: false, error: '重连凭证无效或已被移出房间' };

    // Replace old socket mapping if still present
    const prevSocketId = room.sockets.get(player.id);
    if (prevSocketId && prevSocketId !== socket.id) {
      this.socketIndex.delete(prevSocketId);
    }

    this.detachSocket(socket);
    player.connected = true;
    player.autoPilot = false;
    room.state.lastActivityAt = Date.now();
    room.sockets.set(player.id, socket.id);
    this.socketIndex.set(socket.id, { roomCode: code, playerId: player.id });
    socket.join(code);

    this.emitMap(room, socket.id);
    this.broadcastState(room);
    socket.emit('chat:history', room.chats);
    return { ok: true, roomCode: code, playerId: player.id };
  }

  addAI(socket: Socket): { ok: boolean; error?: string } {
    const ctx = this.getContext(socket);
    if (!ctx) return { ok: false, error: '未加入任何房间' };
    const { room, player } = ctx;

    if (!player.isHost) return { ok: false, error: '只有房主可以添加 AI' };
    if (room.state.phase !== 'WAITING') return { ok: false, error: '游戏开始后无法添加 AI' };
    if (room.state.players.length >= MAX_PLAYERS) return { ok: false, error: '房间已满 6 人' };

    const aiNum = room.state.players.filter((p) => p.isAI).length + 1;
    const avatar = this.pickAvailableAvatar(room);
    const aiPlayer: Player = createPlayer(
      room.map.compiled,
      {
        id: genId('ai'),
        token: genToken(),
        name: `AI 富豪 ${aiNum}`,
        avatarColor: avatar.color,
        avatarIcon: avatar.icon,
        isAI: true,
        isHost: false,
        connected: true,
      },
      room.state.settings.startingCash
    );

    room.state.players.push(aiPlayer);
    room.state.lastActivityAt = Date.now();
    room.state.logs.push({
      id: genId('log'),
      timestamp: Date.now(),
      type: 'INFO',
      message: `添加了 ${aiPlayer.name}`,
    });
    this.broadcastState(room);
    return { ok: true };
  }

  removePlayer(socket: Socket, targetPlayerId: string): { ok: boolean; error?: string } {
    const ctx = this.getContext(socket);
    if (!ctx) return { ok: false, error: '未加入任何房间' };
    const { room, player } = ctx;

    if (!player.isHost) return { ok: false, error: '只有房主可以移除玩家' };
    if (room.state.phase !== 'WAITING') return { ok: false, error: '游戏开始后无法踢人' };
    if (targetPlayerId === player.id) return { ok: false, error: '房主不能踢出自己' };

    const idx = room.state.players.findIndex((p) => p.id === targetPlayerId);
    if (idx === -1) return { ok: false, error: '目标玩家不存在' };

    const [removed] = room.state.players.splice(idx, 1);
    const sid = room.sockets.get(removed.id);
    if (sid) {
      room.sockets.delete(removed.id);
      this.socketIndex.delete(sid);
      this.io.to(sid).emit('room:kicked', { reason: '你已被房主移出房间' });
      this.io.sockets.sockets.get(sid)?.leave(room.state.roomCode);
    }

    room.state.lastActivityAt = Date.now();
    room.state.logs.push({
      id: genId('log'),
      timestamp: Date.now(),
      type: 'INFO',
      message: `${removed.name} 离开了房间`,
    });
    this.broadcastState(room);
    return { ok: true };
  }

  updateSettings(socket: Socket, settings: RoomSettingsPatch): { ok: boolean; error?: string } {
    const ctx = this.getContext(socket);
    if (!ctx) return { ok: false, error: '未加入任何房间' };
    const { room, player } = ctx;

    if (!player.isHost) return { ok: false, error: '只有房主可以修改房间设置' };
    if (room.state.phase !== 'WAITING') return { ok: false, error: '游戏开始后无法修改设置' };

    let mapChanged = false;
    if (typeof settings.mapId === 'string' && settings.mapId !== room.map.compiled.id) {
      // The room's own custom map wins over a built-in map with the same id.
      const next = room.customMap?.compiled.id === settings.mapId ? room.customMap : this.maps.get(settings.mapId);
      if (!next) return { ok: false, error: '地图不存在' };
      switchRoomMap(room.state, next.compiled, room.map.compiled);
      room.map = next;
      mapChanged = true;
      room.state.logs.push({
        id: genId('log'),
        timestamp: Date.now(),
        type: 'INFO',
        message: `房主将地图切换为【${next.compiled.name}】`,
      });
    }

    const nextCash =
      typeof settings.startingCash === 'number'
        ? Math.min(5000, Math.max(500, Math.round(settings.startingCash)))
        : room.state.settings.startingCash;
    const nextTimeout =
      typeof settings.turnTimeoutSec === 'number'
        ? Math.min(120, Math.max(15, Math.round(settings.turnTimeoutSec)))
        : room.state.settings.turnTimeoutSec;
    const nextAuctionMode =
      settings.auctionMode === 'OPEN' || settings.auctionMode === 'SEALED'
        ? settings.auctionMode
        : room.state.settings.auctionMode;
    const nextJackpot =
      typeof settings.freeParkingJackpot === 'boolean'
        ? settings.freeParkingJackpot
        : room.state.settings.freeParkingJackpot;
    const nextTurnLimit =
      typeof settings.turnLimit === 'number' ? clampTurnLimit(settings.turnLimit) : room.state.settings.turnLimit;
    // Re-clamped even when unchanged, so raising the starting cash past the goal moves the goal up.
    const nextGoal = clampGoal(
      typeof settings.goalNetWorth === 'number' ? settings.goalNetWorth : room.state.settings.goalNetWorth ?? 0,
      nextCash
    );

    room.state.settings = {
      ...room.state.settings,
      startingCash: nextCash,
      turnTimeoutSec: nextTimeout,
      auctionMode: nextAuctionMode,
      freeParkingJackpot: nextJackpot,
      turnLimit: nextTurnLimit,
      goalNetWorth: nextGoal,
      // A map switch above already reset these to the new map's house rules.
      houseRules:
        settings.houseRules !== undefined
          ? mergeHouseRules(room.state.settings.houseRules, settings.houseRules)
          : room.state.settings.houseRules,
    };

    for (const p of room.state.players) {
      p.cash = nextCash;
    }
    room.state.lastActivityAt = Date.now();
    if (mapChanged) this.emitMap(room);
    this.broadcastState(room);
    return { ok: true };
  }

  leaveRoom(socket: Socket): void {
    const info = this.socketIndex.get(socket.id);
    if (!info) return;
    const room = this.rooms.get(info.roomCode);
    this.socketIndex.delete(socket.id);
    socket.leave(info.roomCode);
    if (!room) return;

    room.sockets.delete(info.playerId);
    const pIdx = room.state.players.findIndex((p) => p.id === info.playerId);
    if (pIdx === -1) return;

    if (room.state.phase === 'WAITING') {
      const [removed] = room.state.players.splice(pIdx, 1);
      if (removed.isHost) {
        const nextHuman = room.state.players.find((p) => !p.isAI);
        if (nextHuman) {
          nextHuman.isHost = true;
        } else {
          // Only AI left -> destroy room
          this.clearRoomTimers(room);
          this.rooms.delete(info.roomCode);
          return;
        }
      }
      room.state.logs.push({
        id: genId('log'),
        timestamp: Date.now(),
        type: 'INFO',
        message: `${removed.name} 退出了房间`,
      });
      this.broadcastState(room);
      return;
    }

    // Active game: mark disconnected & autoPilot
    const player = room.state.players[pIdx];
    player.connected = false;
    player.autoPilot = true;
    this.broadcastState(room);
    this.scheduleRoomProgression(room);
  }

  handleDisconnect(socket: Socket): void {
    const info = this.socketIndex.get(socket.id);
    if (!info) return;
    this.socketIndex.delete(socket.id);
    const room = this.rooms.get(info.roomCode);
    if (!room) return;

    // Only mark disconnected if this socket is still the active socket for player
    if (room.sockets.get(info.playerId) === socket.id) {
      room.sockets.delete(info.playerId);
      const player = room.state.players.find((p) => p.id === info.playerId);
      if (player) {
        player.connected = false;
        if (room.state.phase !== 'WAITING' && room.state.phase !== 'GAME_OVER') {
          player.autoPilot = true;
        }
        this.broadcastState(room);
        this.scheduleRoomProgression(room);
      }
    }
  }

  handleIntent(
    socket: Socket,
    intent: ClientIntent
  ): { ok: boolean; error?: string } {
    const ctx = this.getContext(socket);
    if (!ctx) return { ok: false, error: '未加入任何房间' };
    const { room, player } = ctx;

    // Human manual input disables autoPilot
    player.autoPilot = false;
    return this.executeIntent(room, player.id, intent);
  }

  sendChat(socket: Socket, text: string): { ok: boolean; error?: string } {
    const ctx = this.getContext(socket);
    if (!ctx) return { ok: false, error: '未加入任何房间' };
    const { room, player } = ctx;

    const clean = text.trim().slice(0, 200);
    if (!clean) return { ok: false, error: '消息不能为空' };

    const msg: ChatMessage = {
      id: genId('chat'),
      senderId: player.id,
      senderName: player.name,
      senderColor: player.avatarColor,
      text: clean,
      timestamp: Date.now(),
    };
    room.chats.push(msg);
    if (room.chats.length > 50) room.chats = room.chats.slice(-50);
    room.state.lastActivityAt = Date.now();
    this.io.to(room.state.roomCode).emit('chat:message', msg);
    return { ok: true };
  }

  private executeIntent(
    room: ManagedRoom,
    actorId: string,
    intent: ClientIntent
  ): { ok: boolean; error?: string } {
    const res = applyIntent(room.state, room.map.compiled, actorId, intent);
    if (!res.ok) return { ok: false, error: res.error };

    room.state = res.state;
    this.broadcastState(room);
    this.scheduleRoomProgression(room);
    return { ok: true };
  }

  private scheduleRoomProgression(room: ManagedRoom): void {
    this.clearRoomTimers(room);
    const state = room.state;
    if (state.phase === 'WAITING' || state.phase === 'GAME_OVER') return;

    const now = Date.now();

    // 1. Handle MOVING animation window
    if (state.phase === 'MOVING') {
      const stepsCount = state.lastMove?.steps.length ?? 4;
      const delayMs = Math.min(1200, Math.max(450, stepsCount * 115));
      const curr = state.players[state.currentPlayerIndex];
      room.moveTimer = setTimeout(() => {
        if (room.state.phase === 'MOVING') {
          this.executeIntent(room, curr.id, { type: 'FINISH_MOVING' });
        }
      }, delayMs);
      return;
    }

    // 2. Handle AUCTION timer + AI bidders
    if (state.phase === 'AUCTION' && state.auction) {
      const remaining = Math.max(150, state.auction.endsAt - now);
      room.auctionTimer = setTimeout(() => {
        if (room.state.phase === 'AUCTION') {
          const starter = room.state.players[room.state.currentPlayerIndex].id;
          this.executeIntent(room, starter, { type: 'FINALIZE_AUCTION' });
        }
      }, remaining);

      const aiBidder = state.players.find(
        (p) =>
          !p.bankrupt &&
          (p.isAI || p.autoPilot) &&
          chooseAIIntent(state, room.map.compiled, p.id) !== null
      );
      if (aiBidder) {
        room.aiTimer = setTimeout(() => {
          const intent = chooseAIIntent(room.state, room.map.compiled, aiBidder.id);
          if (intent) this.executeIntent(room, aiBidder.id, intent);
        }, 700);
      }
      return;
    }

    // 3. Handle TRADING AI/autoPilot responder or timeout
    if (state.phase === 'TRADING' && state.trade) {
      const responder = state.players.find((p) => p.id === state.trade!.responderId);
      if (responder && (responder.isAI || responder.autoPilot)) {
        room.aiTimer = setTimeout(() => {
          const intent = chooseAIIntent(room.state, room.map.compiled, responder.id);
          if (intent) this.executeIntent(room, responder.id, intent);
        }, 800);
        return;
      }
      if (state.turnEndsAt) {
        room.turnTimer = setTimeout(() => {
          if (room.state.phase === 'TRADING' && room.state.trade) {
            this.executeIntent(room, room.state.trade.responderId, { type: 'REJECT_TRADE' });
          }
        }, Math.max(200, state.turnEndsAt - now));
      }
      return;
    }

    // 4. Current player is AI or autoPilot
    const current = state.players[state.currentPlayerIndex];
    if (current && !current.bankrupt && (current.isAI || current.autoPilot)) {
      room.aiTimer = setTimeout(() => {
        const intent = this.autoIntent(room, current.id);
        if (intent) {
          this.executeIntent(room, current.id, intent);
        }
      }, 650);
      return;
    }

    // 5. Human turn timeout -> autoPilot
    if (state.turnEndsAt && current && !current.bankrupt) {
      const delay = Math.max(200, state.turnEndsAt - now);
      room.turnTimer = setTimeout(() => {
        const currNow = room.state.players[room.state.currentPlayerIndex];
        if (!currNow || currNow.id !== current.id) return;
        currNow.autoPilot = true;
        room.state.logs.push({
          id: genId('log'),
          timestamp: Date.now(),
          type: 'INFO',
          message: `${currNow.name} 操作超时，已由系统自动托管`,
        });
        refreshTurnTimer(room.state, Date.now());
        const intent = this.autoIntent(room, currNow.id);
        if (intent) {
          this.executeIntent(room, currNow.id, intent);
        } else {
          this.broadcastState(room);
        }
      }, delay);
    }
  }

  /**
   * What a bot or a timed-out / disconnected human does next. Humans on autopilot never spend
   * money on a revisit upgrade: they skip it.
   */
  private autoIntent(room: ManagedRoom, playerId: string): ClientIntent | null {
    const state = room.state;
    const player = state.players.find((p) => p.id === playerId);
    if (player && !player.isAI && state.phase === 'ACTION_PENDING' && state.pendingAction === 'UPGRADE_OR_SKIP') {
      return { type: 'SKIP_UPGRADE' };
    }
    return chooseAIIntent(state, room.map.compiled, playerId);
  }

  private detachSocket(socket: Socket): void {
    const prev = this.socketIndex.get(socket.id);
    if (!prev) return;
    socket.leave(prev.roomCode);
    this.socketIndex.delete(socket.id);
    const prevRoom = this.rooms.get(prev.roomCode);
    if (prevRoom && prevRoom.sockets.get(prev.playerId) === socket.id) {
      prevRoom.sockets.delete(prev.playerId);
    }
  }

  private getContext(
    socket: Socket
  ): { room: ManagedRoom; player: Player } | null {
    const info = this.socketIndex.get(socket.id);
    if (!info) return null;
    const room = this.rooms.get(info.roomCode);
    if (!room) return null;
    const player = room.state.players.find((p) => p.id === info.playerId);
    if (!player) return null;
    return { room, player };
  }
}
