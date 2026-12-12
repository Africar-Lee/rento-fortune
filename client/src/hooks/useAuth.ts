import { useCallback, useEffect, useState } from 'react';
import type { AccountInfo } from '@rento/shared';
import { api, loadToken, saveToken } from '../lib/auth';

export type AuthState =
  | { status: 'loading' }
  | { status: 'anonymous'; notice?: string }
  | { status: 'authed'; token: string; account: AccountInfo };

/** The logged-in account: restored from the saved token, then kept in sync with the server. */
export function useAuth() {
  const [state, setState] = useState<AuthState>(() => (loadToken() ? { status: 'loading' } : { status: 'anonymous' }));

  useEffect(() => {
    const token = loadToken();
    if (!token) return;
    let cancelled = false;
    void api<{ account: AccountInfo }>('/api/auth/me', { token }).then((res) => {
      if (cancelled) return;
      if (res.ok) setState({ status: 'authed', token, account: res.account });
      else if (res.status === 0) setState({ status: 'anonymous', notice: res.error });
      else {
        saveToken(null);
        setState({ status: 'anonymous' });
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const login = useCallback(async (username: string, password: string) => {
    const res = await api<{ token: string; account: AccountInfo }>('/api/auth/login', { body: { username, password }, token: null });
    if (!res.ok) return res.error;
    saveToken(res.token);
    setState({ status: 'authed', token: res.token, account: res.account });
    return null;
  }, []);

  /** Returns a message for the user; logs straight in when the server made this the first admin. */
  const register = useCallback(async (username: string, password: string, displayName: string) => {
    const res = await api<{ token?: string; account: AccountInfo; message: string }>('/api/auth/register', {
      body: { username, password, displayName },
      token: null,
    });
    if (!res.ok) return { error: res.error };
    if (res.token) {
      saveToken(res.token);
      setState({ status: 'authed', token: res.token, account: res.account });
    }
    return { message: res.message };
  }, []);

  /** Logs out locally (and on the server unless the session is already gone). */
  const logout = useCallback((notice?: string) => {
    const token = loadToken();
    if (token) void api('/api/auth/logout', { method: 'POST', token });
    saveToken(null);
    setState({ status: 'anonymous', notice });
  }, []);

  const setAccount = useCallback((account: AccountInfo) => {
    setState((prev) => (prev.status === 'authed' ? { ...prev, account } : prev));
  }, []);

  return { state, login, register, logout, setAccount };
}
