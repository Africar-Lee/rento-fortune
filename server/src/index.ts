import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import { Server } from 'socket.io';
import type { ClientIntent, RoomSettingsPatch } from '@rento/shared';
import { MapRegistry, resolveMapsDir } from './maps.js';
import { RoomManager } from './roomManager.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT ?? 3000);
const HOST = process.env.HOST ?? '0.0.0.0';

function resolveClientDist(): string | null {
  const candidates = [
    path.resolve(__dirname, '../../../../client/dist'),
    path.resolve(__dirname, '../../../client/dist'),
    path.resolve(process.cwd(), 'client/dist'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'index.html'))) {
      return dir;
    }
  }
  return null;
}

async function bootstrap() {
  const mapsDir = resolveMapsDir();
  if (!mapsDir) throw new Error('maps/ directory with *.map.json not found (set MAPS_DIR)');
  const maps = MapRegistry.load(mapsDir);

  const fastify = Fastify({ logger: false });

  const io = new Server(fastify.server, {
    cors: {
      origin: true,
      credentials: true,
    },
    transports: ['websocket', 'polling'],
    pingInterval: 25000,
    pingTimeout: 20000,
  });

  const roomManager = new RoomManager(io, maps);

  fastify.get('/healthz', async () => {
    const mem = process.memoryUsage();
    return {
      ok: true,
      rooms: roomManager.getRoomCount(),
      maps: maps.size,
      rssMB: Math.round(mem.rss / 1024 / 1024),
      heapUsedMB: Math.round(mem.heapUsed / 1024 / 1024),
    };
  });

  // Map files for the editor: list, and one map's full definition.
  fastify.get('/api/maps', async () => maps.summaries());
  fastify.get<{ Params: { id: string } }>('/api/maps/:id', async (req, reply) => {
    const m = maps.get(req.params.id);
    if (!m) {
      reply.code(404);
      return { error: '地图不存在' };
    }
    return m.def;
  });

  const clientDist = resolveClientDist();
  if (clientDist) {
    await fastify.register(fastifyStatic, {
      root: clientDist,
      prefix: '/',
      maxAge: '7d',
      index: ['index.html'],
    });

    fastify.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/socket.io') || req.url.startsWith('/healthz') || req.url.startsWith('/api')) {
        reply.code(404).send({ error: 'Not found' });
        return;
      }
      reply.sendFile('index.html');
    });
  }

  io.on('connection', (socket) => {
    socket.emit('maps:list', maps.summaries());
    socket.on('maps:list', (ack?: (res: unknown) => void) => {
      ack?.(maps.summaries());
    });

    socket.on(
      'room:create',
      (
        payload: {
          name: string;
          avatarColor?: string;
          avatarIcon?: string;
          settings?: RoomSettingsPatch;
          customMap?: unknown;
        },
        ack?: (res: unknown) => void
      ) => {
        if (!payload || typeof payload !== 'object') {
          ack?.({ ok: false, error: '参数错误' });
          return;
        }
        const res = roomManager.createRoom(socket, payload);
        ack?.(res);
      }
    );

    socket.on(
      'room:join',
      (
        payload: {
          roomCode: string;
          name: string;
          avatarColor?: string;
          avatarIcon?: string;
        },
        ack?: (res: unknown) => void
      ) => {
        const res = roomManager.joinRoom(socket, payload);
        ack?.(res);
      }
    );

    socket.on(
      'room:reconnect',
      (
        payload: { roomCode: string; playerToken: string },
        ack?: (res: unknown) => void
      ) => {
        const res = roomManager.reconnect(socket, payload);
        ack?.(res);
      }
    );

    socket.on('room:add_ai', (ack?: (res: unknown) => void) => {
      ack?.(roomManager.addAI(socket));
    });

    socket.on(
      'room:remove_player',
      (payload: { playerId: string }, ack?: (res: unknown) => void) => {
        ack?.(roomManager.removePlayer(socket, payload.playerId));
      }
    );

    socket.on(
      'room:update_settings',
      (payload: RoomSettingsPatch, ack?: (res: unknown) => void) => {
        ack?.(roomManager.updateSettings(socket, payload));
      }
    );

    socket.on('room:leave', () => {
      roomManager.leaveRoom(socket);
    });

    socket.on(
      'game:intent',
      (intent: ClientIntent, ack?: (res: unknown) => void) => {
        ack?.(roomManager.handleIntent(socket, intent));
      }
    );

    socket.on(
      'chat:send',
      (payload: { text: string }, ack?: (res: unknown) => void) => {
        ack?.(roomManager.sendChat(socket, payload.text));
      }
    );

    socket.on('disconnect', () => {
      roomManager.handleDisconnect(socket);
    });
  });

  await fastify.listen({ port: PORT, host: HOST });
  console.log(
    `[Rento Fortune] Server listening on http://${HOST}:${PORT} (static: ${clientDist ?? 'dev-mode'})`
  );

  const shutdown = async () => {
    roomManager.destroy();
    io.close();
    await fastify.close();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

bootstrap().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
