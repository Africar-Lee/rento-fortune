import type { AccountInfo } from '@rento/shared';

const TOKEN_KEY = 'rento_auth_token';

export function loadToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function saveToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* storage unavailable */
  }
}

export type ApiResult<T> = ({ ok: true } & T) | { ok: false; error: string; status: number };

/** JSON call to the server's /api, with the session token when there is one. */
export async function api<T extends object = object>(
  path: string,
  opts: { method?: string; body?: unknown; token?: string | null } = {}
): Promise<ApiResult<T>> {
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  const token = opts.token === undefined ? loadToken() : opts.token;
  if (token) headers.Authorization = `Bearer ${token}`;
  try {
    const res = await fetch(path, {
      method: opts.method ?? (opts.body === undefined ? 'GET' : 'POST'),
      headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string } & T;
    if (!res.ok || data.ok === false) {
      return { ok: false, error: data.error ?? `请求失败（${res.status}）`, status: res.status };
    }
    return { ok: true, ...data };
  } catch {
    return { ok: false, error: '连不上服务器', status: 0 };
  }
}

export type { AccountInfo };
