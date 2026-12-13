/**
 * HTTP API for accounts (/api/auth/*) and admins (/api/admin/*), and the socket.io login check.
 * Clients send the session token as `Authorization: Bearer <token>` and as the socket handshake
 * `auth.token`.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Server, Socket } from 'socket.io';
import type { AccountInfo, AccountRole, AccountStatus } from '@rento/shared';
import type { AccountStore, Result } from './accounts.js';
import type { RoomManager } from './roomManager.js';

/** What a socket knows about its account (socket.data.account). */
export interface SocketAccount {
  id: string;
  displayName: string;
  role: AccountRole;
}

/** Message the socket.io middleware rejects with; the client goes back to the login screen. */
export const AUTH_REQUIRED = 'AUTH_REQUIRED';

/** Rejects sockets without a valid session token. */
export function socketAuthMiddleware(store: AccountStore) {
  return (socket: Socket, next: (err?: Error) => void) => {
    const token = (socket.handshake.auth as { token?: unknown } | undefined)?.token;
    const account = store.authenticate(token);
    if (!account) {
      next(new Error(AUTH_REQUIRED));
      return;
    }
    const data: SocketAccount = { id: account.id, displayName: account.displayName, role: account.role };
    socket.data.account = data;
    next();
  };
}

/** Failed logins per username and per address: at most 8 in 10 minutes. */
export class LoginLimiter {
  private hits = new Map<string, number[]>();

  constructor(
    private max = 8,
    private windowMs = 10 * 60 * 1000,
    private now: () => number = Date.now
  ) {}

  private recent(key: string): number[] {
    const cutoff = this.now() - this.windowMs;
    const list = (this.hits.get(key) ?? []).filter((t) => t > cutoff);
    if (list.length) this.hits.set(key, list);
    else this.hits.delete(key);
    return list;
  }

  blocked(keys: string[]): boolean {
    return keys.some((k) => this.recent(k).length >= this.max);
  }

  fail(keys: string[]): void {
    for (const k of keys) this.hits.set(k, [...this.recent(k), this.now()]);
  }

  clear(keys: string[]): void {
    for (const k of keys) this.hits.delete(k);
  }
}

export function bearer(req: FastifyRequest): string | undefined {
  const h = req.headers.authorization;
  if (!h || !h.startsWith('Bearer ')) return undefined;
  return h.slice(7).trim();
}

export function body(req: FastifyRequest): Record<string, unknown> {
  return req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
}

function send<T extends object>(reply: FastifyReply, res: Result<T>, ok: (r: T) => unknown = (r) => r) {
  if (!res.ok) {
    reply.code(res.status ?? 400);
    return { ok: false, error: res.error };
  }
  return { ok: true, ...(ok(res as unknown as T) as object) };
}

export function registerAuthRoutes(
  fastify: FastifyInstance,
  deps: { store: AccountStore; rooms: RoomManager; io: Server; limiter?: LoginLimiter }
): void {
  const { store, rooms, io } = deps;
  const limiter = deps.limiter ?? new LoginLimiter();

  /** Sockets of one account: refreshed after a rename, dropped when the account loses access. */
  const socketsOf = (accountId: string) =>
    [...io.sockets.sockets.values()].filter((s) => (s.data.account as SocketAccount | undefined)?.id === accountId);
  const dropSockets = (accountId: string, reason: string) => {
    for (const s of socketsOf(accountId)) {
      s.emit('auth:revoked', { reason });
      s.disconnect(true);
    }
  };

  const requireAccount = (req: FastifyRequest, reply: FastifyReply): AccountInfo | null => {
    const account = store.authenticate(bearer(req));
    if (!account) {
      reply.code(401).send({ ok: false, error: '请先登录' });
      return null;
    }
    return account;
  };
  const requireAdmin = (req: FastifyRequest, reply: FastifyReply): AccountInfo | null => {
    const account = requireAccount(req, reply);
    if (!account) return null;
    if (account.role !== 'admin') {
      reply.code(403).send({ ok: false, error: '只有管理员可以这样做' });
      return null;
    }
    return account;
  };

  /* ------------------------------ auth ------------------------------ */

  fastify.post('/api/auth/register', async (req, reply) => {
    const b = body(req);
    const res = store.register({ username: b.username, password: b.password, displayName: b.displayName });
    if (!res.ok) return send(reply, res);
    if (res.account.status === 'active') {
      // The first account: log it in straight away.
      const login = store.login(res.account.username, b.password);
      if (login.ok) return { ok: true, account: login.account, token: login.token, message: '你是第一位用户，已成为管理员' };
    }
    return { ok: true, account: res.account, message: '注册成功，等管理员审核通过后就能登录' };
  });

  fastify.post('/api/auth/login', async (req, reply) => {
    const b = body(req);
    const keys = [`ip:${req.ip}`, `user:${String(b.username ?? '').trim().toLowerCase()}`];
    if (limiter.blocked(keys)) {
      reply.code(429);
      return { ok: false, error: '尝试太多次了，过 10 分钟再试' };
    }
    const res = store.login(b.username, b.password);
    if (!res.ok) {
      if (res.status === 401) limiter.fail(keys);
      return send(reply, res);
    }
    limiter.clear(keys);
    return { ok: true, token: res.token, account: res.account };
  });

  fastify.post('/api/auth/logout', async (req) => {
    store.logout(bearer(req));
    return { ok: true };
  });

  fastify.get('/api/auth/me', async (req, reply) => {
    const account = requireAccount(req, reply);
    if (!account) return reply;
    return { ok: true, account };
  });

  fastify.post('/api/auth/password', async (req, reply) => {
    const account = requireAccount(req, reply);
    if (!account) return reply;
    const b = body(req);
    return send(reply, store.changePassword(account.id, b.oldPassword, b.newPassword, bearer(req)));
  });

  fastify.post('/api/auth/profile', async (req, reply) => {
    const account = requireAccount(req, reply);
    if (!account) return reply;
    const res = store.setDisplayName(account.id, body(req).displayName);
    if (res.ok) {
      for (const s of socketsOf(account.id)) (s.data.account as SocketAccount).displayName = res.account.displayName;
    }
    return send(reply, res);
  });

  /* ------------------------------ admin ------------------------------ */

  fastify.get('/api/admin/users', async (req, reply) => {
    if (!requireAdmin(req, reply)) return reply;
    return { ok: true, users: store.list() };
  });

  fastify.post<{ Params: { id: string } }>('/api/admin/users/:id/status', async (req, reply) => {
    const admin = requireAdmin(req, reply);
    if (!admin) return reply;
    const status = body(req).status as AccountStatus;
    const res = store.setStatus(admin.id, req.params.id, status);
    if (res.ok && status === 'disabled') dropSockets(req.params.id, '你的账号已被管理员停用');
    return send(reply, res);
  });

  fastify.post<{ Params: { id: string } }>('/api/admin/users/:id/role', async (req, reply) => {
    const admin = requireAdmin(req, reply);
    if (!admin) return reply;
    const role = body(req).role as AccountRole;
    const res = store.setRole(admin.id, req.params.id, role);
    if (res.ok) for (const s of socketsOf(req.params.id)) (s.data.account as SocketAccount).role = role;
    return send(reply, res);
  });

  fastify.post<{ Params: { id: string } }>('/api/admin/users/:id/map-tuner', async (req, reply) => {
    const admin = requireAdmin(req, reply);
    if (!admin) return reply;
    return send(reply, store.setMapTuner(admin.id, req.params.id, body(req).allowed));
  });

  fastify.post<{ Params: { id: string } }>('/api/admin/users/:id/password', async (req, reply) => {
    const admin = requireAdmin(req, reply);
    if (!admin) return reply;
    const res = store.resetPassword(admin.id, req.params.id, body(req).password);
    if (res.ok) dropSockets(req.params.id, '管理员重置了你的密码，请用新密码登录');
    return send(reply, res);
  });

  fastify.delete<{ Params: { id: string } }>('/api/admin/users/:id', async (req, reply) => {
    const admin = requireAdmin(req, reply);
    if (!admin) return reply;
    const res = store.remove(admin.id, req.params.id);
    if (res.ok) dropSockets(req.params.id, '你的账号已被管理员删除');
    return send(reply, res);
  });

  fastify.get('/api/admin/rooms', async (req, reply) => {
    if (!requireAdmin(req, reply)) return reply;
    return { ok: true, rooms: rooms.listRooms({ includePrivate: true }) };
  });

  fastify.post<{ Params: { code: string } }>('/api/admin/rooms/:code/close', async (req, reply) => {
    const admin = requireAdmin(req, reply);
    if (!admin) return reply;
    const closed = rooms.closeRoom(req.params.code.toUpperCase(), `管理员 ${admin.displayName} 关闭了这个房间`);
    if (!closed) {
      reply.code(404);
      return { ok: false, error: '房间不存在' };
    }
    return { ok: true };
  });
}
