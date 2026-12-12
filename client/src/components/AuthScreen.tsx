import { useState, type FormEvent, type ReactNode } from 'react';
import { Btn } from './ui';
import { Title } from './Title';

type Tab = 'login' | 'register';

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="flex items-baseline justify-between gap-2">
        <span className="text-sm font-black">{label}</span>
        {hint && <span className="text-[11px] font-bold text-ink/60">{hint}</span>}
      </span>
      {children}
    </label>
  );
}

const INPUT =
  'border-3 border-ink bg-white px-3 py-2.5 text-lg font-black outline-none placeholder:text-ink/35 focus:bg-brand-yellow/30';

export function AuthScreen({
  notice,
  onLogin,
  onRegister,
}: {
  notice?: string;
  onLogin: (username: string, password: string) => Promise<string | null>;
  onRegister: (username: string, password: string, displayName: string) => Promise<{ error?: string; message?: string }>;
}) {
  const [tab, setTab] = useState<Tab>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [password2, setPassword2] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const switchTab = (t: Tab) => {
    setTab(t);
    setError(null);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError(null);
    if (tab === 'register' && password !== password2) {
      setError('两次输入的密码不一样');
      return;
    }
    setBusy(true);
    if (tab === 'login') {
      const err = await onLogin(username, password);
      if (err) setError(err);
    } else {
      const res = await onRegister(username, password, displayName);
      if (res.error) setError(res.error);
      else {
        setMessage(res.message ?? '注册成功');
        setTab('login');
        setPassword('');
        setPassword2('');
      }
    }
    setBusy(false);
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-10 px-6 py-12">
      <Title />
      <form onSubmit={submit} className="w-full max-w-md border-4 border-ink bg-paper shadow-hard-xl">
        <div className="flex border-b-3 border-ink" role="tablist">
          {(
            [
              ['login', '登录'],
              ['register', '注册'],
            ] as const
          ).map(([t, label], i) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={tab === t}
              onClick={() => switchTab(t)}
              className={`flex-1 py-3 text-lg font-black ${i > 0 ? 'border-l-3 border-ink' : ''} ${
                tab === t ? 'bg-ink text-brand-yellow' : 'bg-white hover:bg-paper'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="flex flex-col gap-4 p-6">
          {notice && !message && <div className="border-3 border-ink bg-brand-yellow px-3 py-2 text-sm font-black">{notice}</div>}
          {message && <div className="border-3 border-ink bg-brand-lime px-3 py-2 text-sm font-black">{message}</div>}
          {error && (
            <div role="alert" className="border-3 border-ink bg-brand-red px-3 py-2 text-sm font-black text-white">
              {error}
            </div>
          )}
          <Field label="用户名" hint={tab === 'register' ? '3–20 位小写字母、数字、下划线' : undefined}>
            <input
              value={username}
              onChange={(e) => setUsername(e.target.value.toLowerCase())}
              autoComplete="username"
              maxLength={20}
              placeholder="登录用的名字"
              className={INPUT}
            />
          </Field>
          {tab === 'register' && (
            <Field label="昵称" hint="游戏里显示，最多 12 个字">
              <input
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                maxLength={12}
                placeholder="大家怎么叫你"
                className={INPUT}
              />
            </Field>
          )}
          <Field label="密码" hint={tab === 'register' ? '至少 6 位' : undefined}>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete={tab === 'login' ? 'current-password' : 'new-password'}
              placeholder="••••••"
              className={INPUT}
            />
          </Field>
          {tab === 'register' && (
            <Field label="再输一遍密码">
              <input
                type="password"
                value={password2}
                onChange={(e) => setPassword2(e.target.value)}
                autoComplete="new-password"
                placeholder="••••••"
                className={INPUT}
              />
            </Field>
          )}
          <Btn
            type="submit"
            tone="pink"
            size="lg"
            disabled={busy || !username.trim() || !password || (tab === 'register' && !password2)}
            className="w-full"
          >
            {tab === 'login' ? '登录' : '注册'}
          </Btn>
          {tab === 'register' && (
            <p className="text-xs font-bold leading-snug">注册后要等管理员审核通过才能登录。服务器上第一个注册的人自动成为管理员。</p>
          )}
        </div>
      </form>
    </div>
  );
}
