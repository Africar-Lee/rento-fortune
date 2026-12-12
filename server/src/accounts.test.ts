import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Socket } from 'socket.io';
import { AccountStore, SESSION_TTL_MS } from './accounts.js';
import { AUTH_REQUIRED, LoginLimiter, socketAuthMiddleware } from './authRoutes.js';

const dirs: string[] = [];
function tempDir(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'rento-accounts-'));
  dirs.push(d);
  return d;
}
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

function seeded() {
  const dir = tempDir();
  const store = new AccountStore(dir);
  const admin = store.register({ username: 'boss', password: 'secret1', displayName: '老板' });
  if (!admin.ok) throw new Error(admin.error);
  return { dir, store, adminId: admin.account.id };
}

describe('AccountStore', () => {
  it('does not hand admin to the first registrant when that is turned off (production)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rento-acc-'));
    const store = new AccountStore(dir, Date.now, { firstUserBecomesAdmin: false });
    const first = store.register({ username: 'early_bird', password: 'secret1', displayName: '抢先' });
    expect(first.ok && first.account).toMatchObject({ role: 'user', status: 'pending' });
  });

  it('only promotes an existing account to admin when the configured password matches', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rento-acc-'));
    const store = new AccountStore(dir, Date.now, { firstUserBecomesAdmin: false });
    store.register({ username: 'admin', password: 'squatter1', displayName: '冒名' });
    expect(store.ensureAdmin('admin', 'the-real-one').ok).toBe(false);
    expect(store.list()[0]).toMatchObject({ username: 'admin', role: 'user', status: 'pending' });
    expect(store.ensureAdmin('admin', 'squatter1').ok).toBe(true);
    const fresh = store.ensureAdmin('owner', 'the-real-one');
    expect(fresh.ok && fresh.account).toMatchObject({ username: 'owner', role: 'admin', status: 'active' });
  });

  it('makes the first account an active admin and later ones pending', () => {
    const { store } = seeded();
    const second = store.register({ username: 'Xiao_Lin', password: 'secret2', displayName: '小林' });
    expect(second.ok && second.account).toMatchObject({ username: 'xiao_lin', role: 'user', status: 'pending' });
    expect(store.list()[0]).toMatchObject({ username: 'boss', role: 'admin', status: 'active' });
  });

  it('checks usernames, passwords and duplicates', () => {
    const { store } = seeded();
    expect(store.register({ username: 'ab', password: 'secret1', displayName: '' }).ok).toBe(false);
    expect(store.register({ username: '中文名', password: 'secret1', displayName: '' }).ok).toBe(false);
    expect(store.register({ username: 'okname', password: '123', displayName: '' }).ok).toBe(false);
    const dup = store.register({ username: 'BOSS', password: 'secret1', displayName: '' });
    expect(dup.ok).toBe(false);
  });

  it('runs register → approve → login, and blocks disabled accounts', () => {
    const { store, adminId } = seeded();
    const reg = store.register({ username: 'xiaolin', password: 'secret2', displayName: '小林' });
    if (!reg.ok) throw new Error(reg.error);

    const pending = store.login('xiaolin', 'secret2');
    expect(pending).toMatchObject({ ok: false, status: 403 });
    expect(store.login('xiaolin', 'wrong-pass')).toMatchObject({ ok: false, status: 401 });

    expect(store.setStatus(adminId, reg.account.id, 'active').ok).toBe(true);
    const login = store.login('XiaoLin', 'secret2');
    if (!login.ok) throw new Error(login.error);
    expect(store.authenticate(login.token)?.displayName).toBe('小林');

    expect(store.setStatus(adminId, reg.account.id, 'disabled').ok).toBe(true);
    expect(store.authenticate(login.token)).toBeNull();
    expect(store.login('xiaolin', 'secret2')).toMatchObject({ ok: false, status: 403 });
  });

  it('keeps only token hashes on disk and survives a restart', () => {
    const { dir, store } = seeded();
    const login = store.login('boss', 'secret1');
    if (!login.ok) throw new Error(login.error);
    const raw = fs.readFileSync(path.join(dir, 'accounts.json'), 'utf8');
    expect(raw).not.toContain(login.token);
    expect(raw).not.toContain('secret1');
    expect(new AccountStore(dir).authenticate(login.token)?.username).toBe('boss');
  });

  it('expires sessions after 30 days', () => {
    let now = 1_000_000;
    const store = new AccountStore(tempDir(), () => now);
    store.register({ username: 'boss', password: 'secret1', displayName: '' });
    const login = store.login('boss', 'secret1');
    if (!login.ok) throw new Error(login.error);
    now += SESSION_TTL_MS - 1;
    expect(store.authenticate(login.token)).not.toBeNull();
    now += 2;
    expect(store.authenticate(login.token)).toBeNull();
  });

  it('never removes the last admin, and admins cannot act on themselves', () => {
    const { store, adminId } = seeded();
    expect(store.setRole(adminId, adminId, 'user').ok).toBe(false);
    expect(store.setStatus(adminId, adminId, 'disabled').ok).toBe(false);
    const other = store.register({ username: 'second', password: 'secret2', displayName: '' });
    if (!other.ok) throw new Error(other.error);
    expect(store.setStatus(adminId, other.account.id, 'active').ok).toBe(true);
    expect(store.setRole(adminId, other.account.id, 'admin').ok).toBe(true);
    // Now two admins: the second may demote the first, but not the other way round afterwards.
    expect(store.setRole(other.account.id, adminId, 'user').ok).toBe(true);
    expect(store.setRole(adminId, other.account.id, 'user').ok).toBe(false);
    expect(store.remove(adminId, other.account.id).ok).toBe(false);
  });

  it('password changes and admin resets end the other sessions', () => {
    const { store, adminId } = seeded();
    const reg = store.register({ username: 'xiaolin', password: 'secret2', displayName: '' });
    if (!reg.ok) throw new Error(reg.error);
    store.setStatus(adminId, reg.account.id, 'active');
    const a = store.login('xiaolin', 'secret2');
    const b = store.login('xiaolin', 'secret2');
    if (!a.ok || !b.ok) throw new Error('login failed');
    expect(store.changePassword(reg.account.id, 'nope', 'newpass1', a.token).ok).toBe(false);
    expect(store.changePassword(reg.account.id, 'secret2', 'newpass1', a.token).ok).toBe(true);
    expect(store.authenticate(a.token)).not.toBeNull();
    expect(store.authenticate(b.token)).toBeNull();
    expect(store.resetPassword(adminId, reg.account.id, 'temp123').ok).toBe(true);
    expect(store.authenticate(a.token)).toBeNull();
    expect(store.login('xiaolin', 'temp123').ok).toBe(true);
  });

  it('ensureAdmin creates or promotes the env admin', () => {
    const { store } = seeded();
    expect(store.ensureAdmin('ops', 'opspass').ok).toBe(true);
    expect(store.login('ops', 'opspass').ok).toBe(true);
    expect(store.list().find((a) => a.username === 'ops')).toMatchObject({ role: 'admin', status: 'active' });
  });
});

describe('socket login check', () => {
  const run = (store: AccountStore, token?: string) => {
    const socket = { handshake: { auth: token ? { token } : {} }, data: {} } as unknown as Socket;
    let error: Error | undefined;
    socketAuthMiddleware(store)(socket, (err) => {
      error = err;
    });
    return { socket, error };
  };

  it('rejects sockets without a valid token and tags the rest with their account', () => {
    const { store } = seeded();
    expect(run(store).error?.message).toBe(AUTH_REQUIRED);
    expect(run(store, 'not-a-real-token-1234').error?.message).toBe(AUTH_REQUIRED);
    const login = store.login('boss', 'secret1');
    if (!login.ok) throw new Error(login.error);
    const ok = run(store, login.token);
    expect(ok.error).toBeUndefined();
    expect(ok.socket.data.account).toMatchObject({ displayName: '老板', role: 'admin' });
  });
});

describe('LoginLimiter', () => {
  it('blocks after 8 failures in 10 minutes', () => {
    let now = 0;
    const limiter = new LoginLimiter(8, 600_000, () => now);
    const keys = ['ip:1', 'user:x'];
    for (let i = 0; i < 8; i++) limiter.fail(keys);
    expect(limiter.blocked(keys)).toBe(true);
    now += 600_001;
    expect(limiter.blocked(keys)).toBe(false);
  });
});
