/**
 * Accounts and login sessions, kept in one JSON file under DATA_DIR.
 *
 * - Passwords: scrypt with a per-user salt, compared in constant time.
 * - Sessions: a random token goes to the client; only its sha256 is stored, with a 30-day expiry.
 * - New registrations wait for an admin ("pending"); only "active" accounts can log in.
 *   The very first account becomes an active admin so a fresh server can be set up.
 * - Writes are atomic: a temp file, then rename.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AccountInfo, AccountRole, AccountStatus } from '@rento/shared';

export const USERNAME_PATTERN = /^[a-z0-9_]{3,20}$/;
export const DISPLAY_NAME_MAX = 12;
export const PASSWORD_MIN = 6;
export const PASSWORD_MAX = 72;
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

const SCRYPT_KEYLEN = 64;
const FILE_NAME = 'accounts.json';

interface StoredAccount extends AccountInfo {
  salt: string;
  passwordHash: string;
}

interface StoredSession {
  tokenHash: string;
  userId: string;
  createdAt: number;
  expiresAt: number;
}

interface StoreFile {
  version: 1;
  users: StoredAccount[];
  sessions: StoredSession[];
}

export type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string; status?: number };

function hashPassword(password: string, salt: string): string {
  return crypto.scryptSync(password, salt, SCRYPT_KEYLEN).toString('hex');
}

function sha256(text: string): string {
  return crypto.createHash('sha256').update(text).digest('hex');
}

function publicInfo(a: StoredAccount): AccountInfo {
  return {
    id: a.id,
    username: a.username,
    displayName: a.displayName,
    role: a.role,
    status: a.status,
    createdAt: a.createdAt,
    lastLoginAt: a.lastLoginAt,
    canTuneMaps: Boolean(a.canTuneMaps),
  };
}

export function normalizeUsername(raw: unknown): string {
  return String(raw ?? '').trim().toLowerCase();
}

export function checkUsername(username: string): string | null {
  if (!USERNAME_PATTERN.test(username)) return '用户名需要 3–20 位，只能用小写字母、数字和下划线';
  return null;
}

export function cleanDisplayName(raw: unknown): string {
  return Array.from(String(raw ?? '').trim()).slice(0, DISPLAY_NAME_MAX).join('');
}

export function checkPassword(password: unknown): string | null {
  if (typeof password !== 'string' || password.length < PASSWORD_MIN) return `密码至少 ${PASSWORD_MIN} 位`;
  if (password.length > PASSWORD_MAX) return `密码最多 ${PASSWORD_MAX} 位`;
  return null;
}

/** DATA_DIR, else ./data under the working directory (/app/data in Docker). */
export function resolveDataDir(): string {
  return process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.resolve(process.cwd(), 'data');
}

export class AccountStore {
  private data: StoreFile;
  private readonly file: string;

  /**
   * Whether the first account to register becomes an active admin. Handy locally; off in
   * production, where anyone who finds the server first could take it (see index.ts).
   */
  readonly firstUserBecomesAdmin: boolean;

  constructor(
    dir: string,
    private now: () => number = Date.now,
    options: { firstUserBecomesAdmin?: boolean } = {}
  ) {
    this.firstUserBecomesAdmin = options.firstUserBecomesAdmin ?? true;
    fs.mkdirSync(dir, { recursive: true });
    this.file = path.join(dir, FILE_NAME);
    this.data = this.read();
  }

  private read(): StoreFile {
    if (!fs.existsSync(this.file)) return { version: 1, users: [], sessions: [] };
    const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8')) as Partial<StoreFile>;
    return { version: 1, users: parsed.users ?? [], sessions: parsed.sessions ?? [] };
  }

  private save(): void {
    const tmp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    fs.renameSync(tmp, this.file);
  }

  private byId(id: string): StoredAccount | undefined {
    return this.data.users.find((u) => u.id === id);
  }

  private byUsername(username: string): StoredAccount | undefined {
    return this.data.users.find((u) => u.username === username);
  }

  private activeAdminCount(): number {
    return this.data.users.filter((u) => u.role === 'admin' && u.status === 'active').length;
  }

  count(): number {
    return this.data.users.length;
  }

  get(id: string): AccountInfo | null {
    const a = this.byId(id);
    return a ? publicInfo(a) : null;
  }

  list(): AccountInfo[] {
    return this.data.users.map(publicInfo);
  }

  private create(username: string, password: string, displayName: string, role: AccountRole, status: AccountStatus): StoredAccount {
    const salt = crypto.randomBytes(16).toString('hex');
    const account: StoredAccount = {
      id: `u_${crypto.randomBytes(6).toString('hex')}`,
      username,
      displayName,
      role,
      status,
      createdAt: this.now(),
      lastLoginAt: null,
      salt,
      passwordHash: hashPassword(password, salt),
    };
    this.data.users.push(account);
    return account;
  }

  /** New accounts wait for approval, except the first one when firstUserBecomesAdmin is on. */
  register(input: { username: unknown; password: unknown; displayName: unknown }): Result<{ account: AccountInfo }> {
    const username = normalizeUsername(input.username);
    const usernameError = checkUsername(username);
    if (usernameError) return { ok: false, error: usernameError, status: 400 };
    const passwordError = checkPassword(input.password);
    if (passwordError) return { ok: false, error: passwordError, status: 400 };
    const displayName = cleanDisplayName(input.displayName) || username.slice(0, DISPLAY_NAME_MAX);
    if (this.byUsername(username)) return { ok: false, error: '这个用户名已经被注册了', status: 409 };

    const first = this.data.users.length === 0 && this.firstUserBecomesAdmin;
    const account = this.create(username, input.password as string, displayName, first ? 'admin' : 'user', first ? 'active' : 'pending');
    this.save();
    return { ok: true, account: publicInfo(account) };
  }

  /** RENTO_ADMIN_USERNAME / RENTO_ADMIN_PASSWORD: make sure this account exists as an active admin. */
  ensureAdmin(rawUsername: string, password: string): Result<{ account: AccountInfo }> {
    const username = normalizeUsername(rawUsername);
    const usernameError = checkUsername(username) ?? checkPassword(password);
    if (usernameError) return { ok: false, error: usernameError };
    let account = this.byUsername(username);
    if (!account) {
      account = this.create(username, password, username.slice(0, DISPLAY_NAME_MAX), 'admin', 'active');
    } else {
      // Someone else may have registered this username first: only promote it with the right password.
      if (account.role !== 'admin' && !this.passwordMatches(account, password)) {
        return { ok: false, error: `用户名 ${username} 已被别人注册且密码不符，没有提升为管理员；换一个管理员用户名` };
      }
      account.role = 'admin';
      account.status = 'active';
    }
    this.save();
    return { ok: true, account: publicInfo(account) };
  }

  private passwordMatches(account: StoredAccount, password: string): boolean {
    const expected = Buffer.from(account.passwordHash, 'hex');
    const actual = Buffer.from(hashPassword(password, account.salt), 'hex');
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  }

  login(rawUsername: unknown, password: unknown): Result<{ token: string; account: AccountInfo }> {
    const account = this.byUsername(normalizeUsername(rawUsername));
    const candidate = typeof password === 'string' ? password : '';
    // Hash even for unknown users so response time does not reveal which usernames exist.
    const salt = account?.salt ?? 'no-such-user';
    const expected = Buffer.from(account?.passwordHash ?? hashPassword('x', salt), 'hex');
    const actual = Buffer.from(hashPassword(candidate, salt), 'hex');
    const match = expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
    if (!account || !match) return { ok: false, error: '用户名或密码不对', status: 401 };
    if (account.status === 'pending') return { ok: false, error: '账号还在等管理员审核', status: 403 };
    if (account.status === 'disabled') return { ok: false, error: '这个账号已被管理员停用', status: 403 };

    const token = crypto.randomBytes(32).toString('base64url');
    const now = this.now();
    this.data.sessions = this.data.sessions.filter((s) => s.expiresAt > now);
    this.data.sessions.push({ tokenHash: sha256(token), userId: account.id, createdAt: now, expiresAt: now + SESSION_TTL_MS });
    account.lastLoginAt = now;
    this.save();
    return { ok: true, token, account: publicInfo(account) };
  }

  /** The active account behind a session token, or null. */
  authenticate(token: unknown): AccountInfo | null {
    if (typeof token !== 'string' || token.length < 16) return null;
    const hash = sha256(token);
    const session = this.data.sessions.find((s) => s.tokenHash === hash);
    if (!session || session.expiresAt <= this.now()) return null;
    const account = this.byId(session.userId);
    if (!account || account.status !== 'active') return null;
    return publicInfo(account);
  }

  logout(token: unknown): void {
    if (typeof token !== 'string') return;
    const hash = sha256(token);
    const before = this.data.sessions.length;
    this.data.sessions = this.data.sessions.filter((s) => s.tokenHash !== hash);
    if (this.data.sessions.length !== before) this.save();
  }

  private revokeSessions(userId: string, keepToken?: string): void {
    const keep = keepToken ? sha256(keepToken) : null;
    this.data.sessions = this.data.sessions.filter((s) => s.userId !== userId || s.tokenHash === keep);
  }

  changePassword(userId: string, oldPassword: unknown, newPassword: unknown, currentToken?: string): Result {
    const account = this.byId(userId);
    if (!account) return { ok: false, error: '账号不存在', status: 404 };
    const old = typeof oldPassword === 'string' ? oldPassword : '';
    const a = Buffer.from(account.passwordHash, 'hex');
    const b = Buffer.from(hashPassword(old, account.salt), 'hex');
    if (!crypto.timingSafeEqual(a, b)) return { ok: false, error: '原密码不对', status: 400 };
    const err = checkPassword(newPassword);
    if (err) return { ok: false, error: err, status: 400 };
    account.salt = crypto.randomBytes(16).toString('hex');
    account.passwordHash = hashPassword(newPassword as string, account.salt);
    this.revokeSessions(userId, currentToken);
    this.save();
    return { ok: true };
  }

  setDisplayName(userId: string, raw: unknown): Result<{ account: AccountInfo }> {
    const account = this.byId(userId);
    if (!account) return { ok: false, error: '账号不存在', status: 404 };
    const name = cleanDisplayName(raw);
    if (!name) return { ok: false, error: '昵称不能为空', status: 400 };
    account.displayName = name;
    this.save();
    return { ok: true, account: publicInfo(account) };
  }

  /* ------------------------------ admin ------------------------------ */

  /** Admin actions never leave the server without an active admin, and never target yourself. */
  private guard(actorId: string, userId: string, losesAdmin: boolean): Result<{ account: StoredAccount }> {
    const account = this.byId(userId);
    if (!account) return { ok: false, error: '账号不存在', status: 404 };
    if (actorId === userId) return { ok: false, error: '不能对自己的账号做这个操作', status: 400 };
    if (losesAdmin && account.role === 'admin' && account.status === 'active' && this.activeAdminCount() <= 1) {
      return { ok: false, error: '这是最后一位管理员，不能这样改', status: 400 };
    }
    return { ok: true, account };
  }

  setStatus(actorId: string, userId: string, status: AccountStatus): Result<{ account: AccountInfo }> {
    if (status !== 'active' && status !== 'disabled') return { ok: false, error: '状态只能是启用或停用', status: 400 };
    const g = this.guard(actorId, userId, status === 'disabled');
    if (!g.ok) return g;
    g.account.status = status;
    if (status === 'disabled') this.revokeSessions(userId);
    this.save();
    return { ok: true, account: publicInfo(g.account) };
  }

  setRole(actorId: string, userId: string, role: AccountRole): Result<{ account: AccountInfo }> {
    if (role !== 'admin' && role !== 'user') return { ok: false, error: '角色只能是管理员或玩家', status: 400 };
    const g = this.guard(actorId, userId, role === 'user');
    if (!g.ok) return g;
    g.account.role = role;
    this.save();
    return { ok: true, account: publicInfo(g.account) };
  }

  /** Lets a player save tuned numbers of server maps (admins can anyway). */
  setMapTuner(actorId: string, userId: string, allowed: unknown): Result<{ account: AccountInfo }> {
    if (typeof allowed !== 'boolean') return { ok: false, error: '要写明授权还是收回', status: 400 };
    const g = this.guard(actorId, userId, false);
    if (!g.ok) return g;
    if (allowed) g.account.canTuneMaps = true;
    else delete g.account.canTuneMaps;
    this.save();
    return { ok: true, account: publicInfo(g.account) };
  }

  resetPassword(actorId: string, userId: string, password: unknown): Result {
    const g = this.guard(actorId, userId, false);
    if (!g.ok) return g;
    const err = checkPassword(password);
    if (err) return { ok: false, error: err, status: 400 };
    g.account.salt = crypto.randomBytes(16).toString('hex');
    g.account.passwordHash = hashPassword(password as string, g.account.salt);
    this.revokeSessions(userId);
    this.save();
    return { ok: true };
  }

  /** Deletes an account (also how a pending registration is rejected). */
  remove(actorId: string, userId: string): Result {
    const g = this.guard(actorId, userId, true);
    if (!g.ok) return g;
    this.data.users = this.data.users.filter((u) => u.id !== userId);
    this.revokeSessions(userId);
    this.save();
    return { ok: true };
  }
}
