import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import type {
  ChatMessage,
  ClientIntent,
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

  useEffect(() => {
    const socket = io({
      auth: { token },
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 4000,
    });
    socketRef.current = socket;

    const tryReconnect = () => {
      const saved = loadSession();
      if (!saved) return;
      if (saved.accountId && saved.accountId !== accountId) {
        saveSession(null);
        return;
      }
      setReconnecting(true);
      socket.emit(
        'room:reconnect',
        { roomCode: saved.roomCode, playerToken: saved.playerToken },
        (res: { ok: boolean; error?: string }) => {
          setReconnecting(false);
          if (!res?.ok) {
            saveSession(null);
            setRoomState(null);
            setMapDef(null);
            if (res?.error) setError(res.error);
          }
        }
      );
    };

    socket.on('connect', () => {
      setConnected(true);
      tryReconnect();
    });

    socket.on('disconnect', () => {
      setConnected(false);
    });

    socket.on('connect_error', (err: Error) => {
      if (err?.message === AUTH_REQUIRED) {
        socket.disconnect();
        onAuthLostRef.current('登录已失效，请重新登录');
      }
    });

    socket.on('auth:revoked', (payload: { reason?: string }) => {
      socket.disconnect();
      saveSession(null);
      onAuthLostRef.current(payload?.reason ?? '登录已失效，请重新登录');
    });

    socket.on('rooms:list', (list: RoomListing[]) => {
      setRoomList(Array.isArray(list) ? list : []);
    });

    socket.on('room:closed', (payload: { reason?: string }) => {
      saveSession(null);
      setRoomState(null);
      setMapDef(null);
      setChats([]);
      setClosedReason(payload?.reason ?? '房间已关闭');
    });

    socket.on('room:state', (nextState: PublicRoomState) => {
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
      setRoomState(null);
      setMapDef(null);
      setChats([]);
      setError(payload?.reason ?? '你已被移出房间');
    });

    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [token, accountId]);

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
      return new Promise<boolean>((resolve) => {
        socketRef.current?.emit(
          'room:create',
          payload,
          (res: {
            ok: boolean;
            roomCode?: string;
            playerToken?: string;
            error?: string;
          }) => {
            if (res?.ok && res.roomCode && res.playerToken) {
              saveSession({ roomCode: res.roomCode, playerToken: res.playerToken, accountId });
              setError(null);
              setClosedReason(null);
              resolve(true);
            } else {
              setError(res?.error ?? '创建房间失败');
              resolve(false);
            }
          }
        );
      });
    },
    [accountId]
  );

  const joinRoom = useCallback(
    (payload: { roomCode: string; avatarColor: string; avatarIcon: string }) => {
      return new Promise<boolean>((resolve) => {
        socketRef.current?.emit(
          'room:join',
          payload,
          (res: {
            ok: boolean;
            roomCode?: string;
            playerToken?: string;
            error?: string;
          }) => {
            if (res?.ok && res.roomCode && res.playerToken) {
              saveSession({ roomCode: res.roomCode, playerToken: res.playerToken, accountId });
              setError(null);
              setClosedReason(null);
              resolve(true);
            } else {
              setError(res?.error ?? '加入房间失败');
              resolve(false);
            }
          }
        );
      });
    },
    [accountId]
  );

  const leaveRoom = useCallback(() => {
    socketRef.current?.emit('room:leave');
    saveSession(null);
    setRoomState(null);
    setMapDef(null);
    setChats([]);
  }, []);

  const addAI = useCallback(() => {
    socketRef.current?.emit('room:add_ai', (res: { ok: boolean; error?: string }) => {
      if (!res?.ok && res?.error) setError(res.error);
    });
  }, []);

  const removePlayer = useCallback((playerId: string) => {
    socketRef.current?.emit(
      'room:remove_player',
      { playerId },
      (res: { ok: boolean; error?: string }) => {
        if (!res?.ok && res?.error) setError(res.error);
      }
    );
  }, []);

  const updateSettings = useCallback((settings: RoomSettingsPatch) => {
    socketRef.current?.emit(
      'room:update_settings',
      settings,
      (res: { ok: boolean; error?: string }) => {
        if (!res?.ok && res?.error) setError(res.error);
      }
    );
  }, []);

  const sendIntent = useCallback((intent: ClientIntent) => {
    return new Promise<boolean>((resolve) => {
      socketRef.current?.emit(
        'game:intent',
        intent,
        (res: { ok: boolean; error?: string }) => {
          if (!res?.ok) {
            if (res?.error) setError(res.error);
            resolve(false);
          } else {
            resolve(true);
          }
        }
      );
    });
  }, []);

  const sendChat = useCallback((text: string) => {
    socketRef.current?.emit(
      'chat:send',
      { text },
      (res: { ok: boolean; error?: string }) => {
        if (!res?.ok && res?.error) setError(res.error);
      }
    );
  }, []);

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
    reconnecting,
    roomState,
    mapDef,
    compiled,
    mapSummaries,
    roomList,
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
