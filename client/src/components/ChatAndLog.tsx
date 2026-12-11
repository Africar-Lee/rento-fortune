import { useEffect, useRef, useState } from 'react';
import { Send, ScrollText, MessageSquare } from 'lucide-react';
import type { ChatMessage, LogEntry } from '@rento/shared';

interface ChatAndLogProps {
  logs: LogEntry[];
  chats: ChatMessage[];
  onSendChat: (text: string) => void;
}

export function ChatAndLog({ logs, chats, onSendChat }: ChatAndLogProps) {
  const [tab, setTab] = useState<'LOG' | 'CHAT'>('LOG');
  const [text, setText] = useState('');
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [logs.length, chats.length, tab]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    onSendChat(text.trim());
    setText('');
  };

  return (
    <div className="flex h-full flex-col overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/80">
      <div className="grid grid-cols-2 border-b border-slate-800 text-xs font-bold">
        <button
          type="button"
          onClick={() => setTab('LOG')}
          className={`flex items-center justify-center gap-1.5 py-2.5 transition ${
            tab === 'LOG'
              ? 'border-b-2 border-emerald-400 text-emerald-400'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <ScrollText className="h-3.5 w-3.5" />
          对局播报
        </button>
        <button
          type="button"
          onClick={() => setTab('CHAT')}
          className={`flex items-center justify-center gap-1.5 py-2.5 transition ${
            tab === 'CHAT'
              ? 'border-b-2 border-sky-400 text-sky-400'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <MessageSquare className="h-3.5 w-3.5" />
          房间聊天 ({chats.length})
        </button>
      </div>

      <div className="flex-1 space-y-1.5 overflow-y-auto p-3 text-xs">
        {tab === 'LOG' ? (
          logs.map((log) => (
            <div
              key={log.id}
              className={`rounded-lg px-2.5 py-1.5 leading-relaxed ${
                log.type === 'RENT'
                  ? 'bg-rose-500/10 text-rose-200'
                  : log.type === 'BUY' || log.type === 'AUCTION'
                  ? 'bg-emerald-500/10 text-emerald-200'
                  : log.type === 'WIN'
                  ? 'bg-amber-500/20 font-bold text-amber-200'
                  : 'bg-slate-950/50 text-slate-300'
              }`}
            >
              {log.message}
            </div>
          ))
        ) : chats.length === 0 ? (
          <div className="py-8 text-center text-slate-500">暂无聊天消息，打个招呼吧</div>
        ) : (
          chats.map((c) => (
            <div key={c.id} className="rounded-lg bg-slate-950/50 px-2.5 py-1.5">
              <span className="font-bold" style={{ color: c.senderColor }}>
                {c.senderName}：
              </span>
              <span className="text-slate-200 break-words">{c.text}</span>
            </div>
          ))
        )}
        <div ref={endRef} />
      </div>

      <form onSubmit={submit} className="flex gap-1.5 border-t border-slate-800 p-2">
        <input
          type="text"
          maxLength={200}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="发送聊天消息..."
          className="flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white placeholder-slate-500 focus:border-sky-400 focus:outline-none"
        />
        <button
          type="submit"
          className="rounded-xl bg-sky-500 px-3 py-1.5 text-slate-950 hover:bg-sky-400"
        >
          <Send className="h-3.5 w-3.5" />
        </button>
      </form>
    </div>
  );
}
