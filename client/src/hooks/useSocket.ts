import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import type {
  ChatMessage,
  ClientIntent,
  HeldSeat,
  MapSummary,
  PublicRoomState,
  RoomListing,
  RoomSettingsPatch,
} from '@rento/shared';
import { compileMap, type CompiledMap, type MapDef } from '@rento/shared/map';

const STORAGE_KEY = 'rento_fortune_session_v1';

interface SavedSession {
  roomCode: string;
  playerToken: string;
  /** The account that holds the seat; another account on this browser does not try to reconnect. */
  accountId?: string;
}

function loadSession(): SavedSession | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SavedSession;
    if (parsed.roomCode && parsed.playerToken) return parsed;
  } catch {
    // ignore
  }
  return null;
}

function saveSession(session: SavedSession | null): void {
  try {
    if (!session) {
      localStorage.removeItem(STORAGE_KEY);
    } else {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
    }
  } catch {
    // ignore
  }
}

/** The server rejects sockets without a valid login with this message (server/src/authRoutes.ts). */
const AUTH_REQUIRED = 'AUTH_REQUIRED';

/** How long to wait for the server to answer before telling the player; lines can lag for seconds. */
const REQUEST_TIMEOUT_MS = 15000;
/** How often to measure the round trip shown in the game. */
const PING_EVERY_MS = 5000;

type Ack = { ok: boolean; error?: string; roomCode?: string; playerToken?: string };

/**
 * The game connection for a logged-in account. `onAuthLost` runs when the server no longer
 * accepts the login (expired, disabled, password reset): the app goes back to the login screen.
 */
export function useSocket(token: string, accountId: string, onAuthLost: (reason: string) => void) {
  const socketRef = useRef<Socket | null>(null);
  const onAuthLostRef = useRef(onAuthLost);
  onAuthLostRef.current = onAuthLost;
  const [connected, setConnected] = useState(false);
  const [roomState, setRoomState] = useState<PublicRoomState | null>(null);
  const [chats, setChats] = useState<ChatMessage[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [reconnecting, setReconnecting] = useState(false);
  const [mapSummaries, setMapSummaries] = useState<MapSummary[]>([]);
  const [mapDef, setMapDef] = useState<MapDef | null>(null);
  const [roomList, setRoomList] = useState<RoomListing[]>([]);
  /** Why the server closed the room we were in, until the player dismisses it. */
  const [closedReason, setClosedReason] = useState<string | null>(null);
  /** Last measured round trip to the server, null while unknown or disconnected. */
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  /** Seats the account holds in rooms this page is not in; the lobby offers to go back. */
  const [heldSeats, setHeldSeats] = useState<HeldSeat[]>([]);
  /** The room this page shows, for going back to it after a reconnect (see tryReconnect). */
  const roomCodeRef = useRef<string | null>(null);

  useEffect(() => {
    const socket = io({
      auth: { token },
      transports: ['websocket', 'polling'],
      // Some browsers and networks refuse WebSocket (e.g. Safari with a self-signed certificate):
      // fall back to HTTP long-polling instead of retrying WebSocket forever.
      tryAllTransports: true,
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 2500,
    });
    socketRef.current = socket;

    const refreshHeldSeats = () => {
      socket.timeout(REQUEST_TIMEOUT_MS).emit('seats:held', (err: Error | null, seats: HeldSeat[]) => {
        if (!err) setHeldSeats(Array.isArray(seats) ? seats : []);
      });
    };

    const leaveShownRoom = (reason?: string) => {
      saveSession(null);
      roomCodeRef.current = null;
      setRoomState(null);
      setMapDef(null);
      if (reason) setError(reason);
    };

    const tryReconnect = () => {
      let saved = loadSession();
      if (saved?.accountId && saved.accountId !== accountId) {
        saveSession(null);
        saved = null;
      }
      if (!saved) {
        // No saved seat (another tab of this browser took it over and then lost it, which clears
        // the shared storage), yet this page still shows a room: go back to it by its code. The
        // server finds the account's seat there and takes it over from any stale connection.
        const code = roomCodeRef.current;
        if (!code) return;
        setReconnecting(true);
        socket.timeout(REQUEST_TIMEOUT_MS).emit('room:join', { roomCode: code }, (err: Error | null, res: Ack) => {
          setReconnecting(false);
          if (err) return;
          if (res?.ok && res.roomCode && res.playerToken) saveSession({ roomCode: res.roomCode, playerToken: res.playerToken, accountId });
          else leaveShownRoom(res?.error);
        });
        return;
      }
      setReconnecting(true);
      socket.timeout(REQUEST_TIMEOUT_MS).emit(
        'room:reconnect',
        { roomCode: saved.roomCode, playerToken: saved.playerToken },
        (err: Error | null, res: { ok: boolean; error?: string }) => {
          setReconnecting(false);
          // No answer in time: keep the session; the room state arrives if it worked.
          if (err) return;
          if (!res?.ok) leaveShownRoom(res?.error);
        }
      );
    };

    const ping = () => {
      if (!socket.connected) return;
      const sentAt = performance.now();
      socket.timeout(REQUEST_TIMEOUT_MS).emit('net:ping', (err: Error | null) => {
        setLatencyMs(err ? REQUEST_TIMEOUT_MS : Math.round(performance.now() - sentAt));
      });
    };
    const pingTimer = window.setInterval(ping, PING_EVERY_MS);

    socket.on('connect', () => {
      setConnected(true);
      tryReconnect();
      refreshHeldSeats();
      ping();
    });

    socket.on('disconnect', () => {
      setConnected(false);
      setLatencyMs(null);
    });

    socket.on('connect_error', (err: Error) => {
      if (err?.message === AUTH_REQUIRED) {
        socket.disconnect();
        onAuthLostRef.current('登录已失效，请重新登录');
        return;
      }
      // A WebSocket that a proxy accepts and then cuts is no error to `tryAllTransports`: every
      // attempt would wait out the connect timeout and try WebSocket again. After a failure, start
      // over HTTP long-polling and upgrade to WebSocket only once that works.
      if (socket.io.opts.transports?.[0] === 'websocket') socket.io.opts.transports = ['polling', 'websocket'];
    });

    socket.on('auth:revoked', (payload: { reason?: string }) => {
      socket.disconnect();
      saveSession(null);
      onAuthLostRef.current(payload?.reason ?? '登录已失效，请重新登录');
    });

    // The server put this connection back in a seat the account holds (see RoomManager.resumeSeat).
    socket.on('room:resumed', (seat: { roomCode: string; playerToken: string }) => {
      if (!seat?.roomCode || !seat.playerToken) return;
      saveSession({ ...seat, accountId });
      setError(null);
    });

    socket.on('rooms:list', (list: RoomListing[]) => {
      setRoomList(Array.isArray(list) ? list : []);
      // Rooms changed somewhere: a seat held elsewhere may have freed up, ended or closed.
      if (!roomCodeRef.current) refreshHeldSeats();
    });

    socket.on('room:closed', (payload: { reason?: string }) => {
      saveSession(null);
      roomCodeRef.current = null;
      setRoomState(null);
      setMapDef(null);
      setChats([]);
      setClosedReason(payload?.reason ?? '房间已关闭');
      refreshHeldSeats();
    });

    socket.on('room:state', (nextState: PublicRoomState) => {
      roomCodeRef.current = nextState?.roomCode ?? null;
      setRoomState(nextState);
    });

    socket.on('maps:list', (list: MapSummary[]) => {
      setMapSummaries(Array.isArray(list) ? list : []);
    });

    socket.on('room:map', (payload: { map: MapDef }) => {
      if (payload?.map) setMapDef(payload.map);
    });

    socket.on('chat:history', (history: ChatMessage[]) => {
      setChats(history);
    });

    socket.on('chat:message', (msg: ChatMessage) => {
      setChats((prev) => [...prev.slice(-49), msg]);
    });

    socket.on('room:kicked', (payload: { reason?: string }) => {
      saveSession(null);
      roomCodeRef.current = null;
      setRoomState(null);
      setMapDef(null);
      setChats([]);
      setError(payload?.reason ?? '你已被移出房间');
      refreshHeldSeats();
    });

    return () => {
      window.clearInterval(pingTimer);
      socket.disconnect();
      socketRef.current = null;
    };
  }, [token, accountId]);

  /**
   * Sends a request and waits for the server's answer. While disconnected nothing is sent (the
   * socket would otherwise queue it and fire it after reconnecting, into a game that has moved
   * on); after REQUEST_TIMEOUT_MS without an answer the player is told. Resolves null in both cases.
   */
  const request = useCallback((event: string, ...args: unknown[]): Promise<Ack | null> => {
    const socket = socketRef.current;
    if (!socket?.connected) {
      setError('网络断开了，正在重连，这次操作没有发出去');
      return Promise.resolve(null);
    }
    return new Promise((resolve) => {
      let settled = false;
      const settle = (res: Ack | null, failure?: string) => {
        if (settled) return;
        settled = true;
        socket.off('disconnect', onDrop);
        if (failure) setError(failure);
        resolve(res);
      };
      // The answer of a dropped connection never comes: stop waiting at once.
      const onDrop = () => settle(null, '网络断了，这次操作可能没送到');
      socket.once('disconnect', onDrop);
      socket.timeout(REQUEST_TIMEOUT_MS).emit(event, ...args, (err: Error | null, res: Ack) => {
        if (err) settle(null, '网络太慢：服务器 15 秒没有回应，这次操作可能没送到');
        else settle(res ?? null);
      });
    });
  }, []);

  const clearError = useCallback(() => setError(null), []);
  const clearClosedReason = useCallback(() => setClosedReason(null), []);

  const createRoom = useCallback(
    (payload: {
      avatarColor: string;
      avatarIcon: string;
      settings?: RoomSettingsPatch;
      /** A map from the editor ("试玩"); the server validates it and uses it for this room only. */
      customMap?: MapDef;
    }) => {
      return request('room:create', payload).then((res) => {
        if (res?.ok && res.roomCode && res.playerToken) {
          saveSession({ roomCode: res.roomCode, playerToken: res.playerToken, accountId });
          setError(null);
          setClosedReason(null);
          return true;
        }
        if (res) setError(res.error ?? '创建房间失败');
        return false;
      });
    },
    [accountId, request]
  );

  const joinRoom = useCallback(
    (payload: { roomCode: string; avatarColor: string; avatarIcon: string }) => {
      return request('room:join', payload).then((res) => {
        if (res?.ok && res.roomCode && res.playerToken) {
          saveSession({ roomCode: res.roomCode, playerToken: res.playerToken, accountId });
          setError(null);
          setClosedReason(null);
          return true;
        }
        if (res) setError(res.error ?? '加入房间失败');
        return false;
      });
    },
    [accountId, request]
  );

  const leaveRoom = useCallback(() => {
    socketRef.current?.emit('room:leave');
    saveSession(null);
    roomCodeRef.current = null;
    setRoomState(null);
    setMapDef(null);
    setChats([]);
  }, []);

  const reportFailure = useCallback((res: Ack | null) => {
    if (res && !res.ok && res.error) setError(res.error);
  }, []);

  const addAI = useCallback(() => {
    void request('room:add_ai').then(reportFailure);
  }, [request, reportFailure]);

  const removePlayer = useCallback(
    (playerId: string) => {
      void request('room:remove_player', { playerId }).then(reportFailure);
    },
    [request, reportFailure]
  );

  const updateSettings = useCallback(
    (settings: RoomSettingsPatch) => {
      void request('room:update_settings', settings).then(reportFailure);
    },
    [request, reportFailure]
  );

  const sendIntent = useCallback(
    (intent: ClientIntent) =>
      request('game:intent', intent).then((res) => {
        reportFailure(res);
        return Boolean(res?.ok);
      }),
    [request, reportFailure]
  );

  const sendChat = useCallback(
    (text: string) => {
      void request('chat:send', { text }).then(reportFailure);
    },
    [request, reportFailure]
  );

  /** The room's map, compiled once per map file. Null until `room:map` arrives. */
  const compiled = useMemo<CompiledMap | null>(() => {
    if (!mapDef) return null;
    try {
      return compileMap(mapDef);
    } catch {
      return null;
    }
  }, [mapDef]);

  return {
    connected,
    latencyMs,
    reconnecting,
    roomState,
    mapDef,
    compiled,
    mapSummaries,
    roomList,
    heldSeats,
    closedReason,
    clearClosedReason,
    chats,
    error,
    clearError,
    createRoom,
    joinRoom,
    leaveRoom,
    addAI,
    removePlayer,
    updateSettings,
    sendIntent,
    sendChat,
  };
}
