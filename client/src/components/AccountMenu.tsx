import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ChevronDown, KeyRound, LogOut, PenLine, ShieldCheck } from 'lucide-react';
import type { AccountInfo } from '@rento/shared';
import { api } from '../lib/auth';
import { Btn, Modal } from './ui';

const INPUT = 'border-3 border-ink bg-white px-3 py-2 text-base font-black outline-none placeholder:text-ink/35';

function PasswordDialog({ onClose }: { onClose: () => void }) {
  const [oldPassword, setOld] = useState('');
  const [newPassword, setNew] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const res = await api('/api/auth/password', { body: { oldPassword, newPassword } });
    setBusy(false);
    setMsg(res.ok ? { ok: true, text: '密码改好了，其他设备上的登录已失效' } : { ok: false, text: res.error });
    if (res.ok) {
      setOld('');
      setNew('');
    }
  };

  return (
    <Modal title="改密码" onClose={onClose} width="max-w-sm">
      <form onSubmit={submit} className="flex flex-col gap-3">
        {msg && (
          <div className={`border-3 border-ink px-3 py-2 text-sm font-black ${msg.ok ? 'bg-brand-lime' : 'bg-brand-red text-white'}`}>{msg.text}</div>
        )}
        <input type="password" value={oldPassword} onChange={(e) => setOld(e.target.value)} placeholder="原密码" autoComplete="current-password" className={INPUT} />
        <input type="password" value={newPassword} onChange={(e) => setNew(e.target.value)} placeholder="新密码（至少 6 位）" autoComplete="new-password" className={INPUT} />
        <Btn type="submit" tone="pink" disabled={busy || !oldPassword || newPassword.length < 6}>
          保存
        </Btn>
      </form>
    </Modal>
  );
}

function NameDialog({ account, onClose, onSaved }: { account: AccountInfo; onClose: () => void; onSaved: (a: AccountInfo) => void }) {
  const [name, setName] = useState(account.displayName);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const res = await api<{ account: AccountInfo }>('/api/auth/profile', { body: { displayName: name } });
    setBusy(false);
    if (res.ok) {
      onSaved(res.account);
      onClose();
    } else setError(res.error);
  };

  return (
    <Modal title="改昵称" onClose={onClose} width="max-w-sm">
      <form onSubmit={submit} className="flex flex-col gap-3">
        {error && <div className="border-3 border-ink bg-brand-red px-3 py-2 text-sm font-black text-white">{error}</div>}
        <input value={name} maxLength={12} onChange={(e) => setName(e.target.value)} className={INPUT} />
        <p className="text-xs font-bold">新开或新加入的房间用新昵称，已经在的房间不变。</p>
        <Btn type="submit" tone="pink" disabled={busy || !name.trim()}>
          保存
        </Btn>
      </form>
    </Modal>
  );
}

/** Top-right account button: name, admin link, password, nickname, logout. */
export function AccountMenu({
  account,
  onLogout,
  onAccountChange,
}: {
  account: AccountInfo;
  onLogout: () => void;
  onAccountChange: (a: AccountInfo) => void;
}) {
  const [open, setOpen] = useState(false);
  const [dialog, setDialog] = useState<'password' | 'name' | null>(null);
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [open]);

  const item = 'flex w-full items-center gap-2.5 px-3 py-2.5 text-left font-black hover:bg-brand-yellow';

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="press flex items-center gap-2 border-3 border-ink bg-white px-3 py-2 shadow-hard-sm"
      >
        <span className="max-w-[10em] truncate font-black">{account.displayName}</span>
        {account.role === 'admin' && <span className="bg-ink px-1.5 text-[11px] font-black text-brand-yellow">管理员</span>}
        <ChevronDown className="h-4 w-4" strokeWidth={3} />
      </button>
      {open && (
        <div className="absolute right-0 top-full z-40 mt-2 w-48 border-3 border-ink bg-white shadow-hard-md">
          <div className="border-b-3 border-ink px-3 py-2 font-mono text-xs font-bold">@{account.username}</div>
          {account.role === 'admin' && (
            <a href="/admin" className={item}>
              <ShieldCheck className="h-4 w-4" strokeWidth={2.8} />
              管理
            </a>
          )}
          <button type="button" className={item} onClick={() => (setDialog('name'), setOpen(false))}>
            <PenLine className="h-4 w-4" strokeWidth={2.8} />
            改昵称
          </button>
          <button type="button" className={item} onClick={() => (setDialog('password'), setOpen(false))}>
            <KeyRound className="h-4 w-4" strokeWidth={2.8} />
            改密码
          </button>
          <button type="button" className={`${item} border-t-3 border-ink`} onClick={onLogout}>
            <LogOut className="h-4 w-4" strokeWidth={2.8} />
            退出登录
          </button>
        </div>
      )}
      {dialog === 'password' && <PasswordDialog onClose={() => setDialog(null)} />}
      {dialog === 'name' && <NameDialog account={account} onClose={() => setDialog(null)} onSaved={onAccountChange} />}
    </div>
  );
}
