import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Send } from 'lucide-react';
import type { ChatMessage, LogEntry, LogType } from '@rento/shared';
import { stripEmoji } from '../lib/theme';

const TAG: Record<LogType, { text: string; bg: string }> = {
  INFO: { text: '事', bg: '#FFFFFF' },
  ROLL: { text: '骰', bg: '#FFFFFF' },
  BUY: { text: '买', bg: '#FF5DA2' },
  RENT: { text: '租', bg: '#FF3B30' },
  CARD: { text: '卡', bg: '#FFD60A' },
  JAIL: { text: '狱', bg: '#111111' },
  AUCTION: { text: '拍', bg: '#8B5CF6' },
  TRADE: { text: '换', bg: '#00C2A8' },
  BUILD: { text: '建', bg: '#9BE15D' },
  BANKRUPT: { text: '破', bg: '#111111' },
  WIN: { text: '胜', bg: '#FFD60A' },
};

function Tag({ type }: { type: LogType }) {
  const t = TAG[type] ?? TAG.INFO;
  const dark = t.bg === '#111111';
  return (
    <span
      className="grid h-6 w-6 shrink-0 place-items-center border-2 border-ink text-[12px] font-black"
      style={{ background: t.bg, color: dark ? '#FFD60A' : '#111111' }}
      aria-hidden="true"
    >
      {t.text}
    </span>
  );
}

function ago(ts: number, now: number): string {
  const s = Math.max(0, Math.round((now - ts) / 1000));
  if (s < 10) return '刚刚';
  if (s < 60) return `${s} 秒前`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m} 分钟前` : `${Math.round(m / 60)} 小时前`;
}

export function ChatAndLog({
  logs,
  chats,
  onSendChat,
  meId,
}: {
  logs: LogEntry[];
  chats: ChatMessage[];
  onSendChat: (text: string) => void;
  meId?: string;
}) {
  const [tab, setTab] = useState<'LOG' | 'CHAT'>('LOG');
  const [expanded, setExpanded] = useState(false);
  const [text, setText] = useState('');
  const [seenChats, setSeenChats] = useState(chats.length);
  const [now, setNow] = useState(() => Date.now());
  const chatEnd = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 5000);
    return () => window.clearInterval(t);
  }, []);

  useEffect(() => {
    if (tab === 'CHAT') {
      setSeenChats(chats.length);
      chatEnd.current?.scrollIntoView({ block: 'nearest' });
    }
  }, [tab, chats.length]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const v = text.trim();
    if (!v) return;
    onSendChat(v);
    setText('');
  };

  const latest = logs[logs.length - 1];
  const older = logs.slice(0, -1).reverse().slice(0, expanded ? 30 : 3);
  const unread = Math.max(0, chats.length - seenChats);

  return (
    <div className="flex min-h-0 flex-col border-3 border-ink bg-paper shadow-hard-md">
      <div className="flex border-b-3 border-ink text-sm font-black">
        <button
          type="button"
          onClick={() => setTab('LOG')}
          className={`flex-1 py-2 ${tab === 'LOG' ? 'bg-ink text-brand-yellow' : 'bg-white'}`}
        >
          对局
        </button>
        <button
          type="button"
          onClick={() => setTab('CHAT')}
          className={`flex flex-1 items-center justify-center gap-1.5 border-l-3 border-ink py-2 ${
            tab === 'CHAT' ? 'bg-ink text-brand-yellow' : 'bg-white'
          }`}
        >
          聊天
          {unread > 0 && tab !== 'CHAT' && <span className="bg-brand-red px-1 font-mono text-[11px] text-ink">{unread}</span>}
        </button>
      </div>

      {tab === 'LOG' ? (
        <div className="flex min-h-0 flex-col px-4 pb-3 pt-3">
          {latest ? (
            <>
              <div className="font-mono text-xs font-bold">{ago(latest.timestamp, now)}</div>
              <div className="mt-1 font-serif text-[21px] font-black leading-snug">{stripEmoji(latest.message)}</div>
              {older.length > 0 && (
                <ul className={`mt-3 flex flex-col gap-1.5 ${expanded ? 'max-h-64 overflow-y-auto pr-1' : ''}`}>
                  {older.map((l) => (
                    <li key={l.id} className="flex items-start gap-2 text-[13px] font-bold leading-snug">
                      <Tag type={l.type} />
                      <span className="pt-0.5">{stripEmoji(l.message)}</span>
                    </li>
                  ))}
                </ul>
              )}
              {logs.length > 4 && (
                <button
                  type="button"
                  onClick={() => setExpanded((v) => !v)}
                  className="mt-2 self-start text-xs font-black underline decoration-2 underline-offset-2"
                >
                  {expanded ? '收起' : `更早的 ${logs.length - 4} 条`}
                </button>
              )}
            </>
          ) : (
            <div className="py-4 text-sm font-bold">还没有动静。</div>
          )}
        </div>
      ) : (
        <div className="flex min-h-0 flex-col">
          <div className="flex max-h-60 min-h-[120px] flex-col gap-2 overflow-y-auto px-3 py-3">
            {chats.length === 0 && <div className="text-sm font-bold">说点什么吧。</div>}
            {chats.map((c) => (
              <div key={c.id} className={`flex flex-col ${c.senderId === meId ? 'items-end' : 'items-start'}`}>
                <span className="text-[11px] font-black">{c.senderName}</span>
                <span
                  className="max-w-[90%] border-2 border-ink px-2 py-1 text-sm font-bold"
                  style={{ background: c.senderId === meId ? '#FFD60A' : '#FFFFFF' }}
                >
                  {c.text}
                </span>
              </div>
            ))}
            <div ref={chatEnd} />
          </div>
          <form onSubmit={submit} className="flex border-t-3 border-ink">
            <input
              value={text}
              onChange={(e) => setText(e.target.value.slice(0, 200))}
              placeholder="发消息"
              aria-label="聊天消息"
              className="min-w-0 flex-1 bg-white px-3 py-2 text-sm font-bold outline-none placeholder:text-ink/40"
            />
            <button type="submit" aria-label="发送" className="grid w-12 place-items-center border-l-3 border-ink bg-brand-yellow">
              <Send className="h-4 w-4" strokeWidth={2.6} />
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
