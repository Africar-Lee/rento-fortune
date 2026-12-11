import { Bot, WifiOff } from 'lucide-react';
import { getPlayerNetWorth, getTile } from '@rento/shared';
import type { PublicRoomState } from '@rento/shared';

export function MobileTopBar({ roomState }: { roomState: PublicRoomState }) {
  const current = roomState.players[roomState.currentPlayerIndex];

  return (
    <div className="flex w-full gap-2 overflow-x-auto pb-1 no-scrollbar lg:hidden">
      {roomState.players.map((p) => {
        const isCurrent = p.id === current?.id;
        const isMe = p.id === roomState.youPlayerId;
        return (
          <div
            key={p.id}
            style={{
              borderColor: isCurrent ? '#fbbf24' : p.avatarColor,
            }}
            className={`flex min-w-[116px] shrink-0 items-center gap-2 rounded-xl border-2 px-2.5 py-1.5 transition ${
              p.bankrupt
                ? 'bg-slate-900/40 opacity-45 grayscale'
                : isCurrent
                ? 'bg-slate-800 shadow-lg shadow-amber-500/10'
                : 'bg-slate-900/80'
            }`}
          >
            <div
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-sm"
              style={{ backgroundColor: `${p.avatarColor}30` }}
            >
              {p.avatarIcon}
            </div>
            <div className="min-w-0 flex-1 leading-tight">
              <div className="flex items-center gap-1 truncate text-[11px] font-bold text-white">
                <span className="truncate">{p.name}</span>
                {isMe && <span className="text-[9px] text-emerald-400">(我)</span>}
              </div>
              <div className="flex items-center gap-1 text-[11px] font-mono font-bold text-emerald-400">
                {p.bankrupt ? (
                  <span className="text-rose-400">破产</span>
                ) : (
                  <span>${p.cash}</span>
                )}
                {p.inJail && <span title="狱中">⛓️</span>}
                {!p.connected && !p.isAI && <WifiOff className="h-2.5 w-2.5 text-rose-400" />}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function DesktopPlayerList({ roomState }: { roomState: PublicRoomState }) {
  const current = roomState.players[roomState.currentPlayerIndex];

  return (
    <div className="space-y-2">
      {roomState.players.map((p) => {
        const isCurrent = p.id === current?.id;
        const isMe = p.id === roomState.youPlayerId;
        const ownedIndices = Object.entries(roomState.properties)
          .filter(([, own]) => own.ownerId === p.id)
          .map(([idx]) => Number(idx));
        const netWorth = getPlayerNetWorth(roomState as never, p.id);

        return (
          <div
            key={p.id}
            className={`rounded-2xl border px-3.5 py-2.5 transition ${
              p.bankrupt
                ? 'border-slate-800 bg-slate-900/40 opacity-50 grayscale'
                : isCurrent
                ? 'border-amber-400/80 bg-slate-800/90 shadow-lg shadow-amber-500/10'
                : 'border-slate-800 bg-slate-900/75'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-lg"
                  style={{
                    backgroundColor: `${p.avatarColor}28`,
                    border: `2px solid ${p.avatarColor}`,
                  }}
                >
                  {p.avatarIcon}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 truncate text-sm font-bold text-white">
                    <span className="truncate">{p.name}</span>
                    {isMe && (
                      <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] text-emerald-300">
                        我
                      </span>
                    )}
                    {p.isAI && <Bot className="h-3.5 w-3.5 text-indigo-400" />}
                    {p.autoPilot && !p.isAI && (
                      <span className="rounded bg-amber-500/20 px-1 text-[10px] text-amber-300">
                        托管
                      </span>
                    )}
                    {!p.connected && !p.isAI && (
                      <WifiOff className="h-3.5 w-3.5 text-rose-400" />
                    )}
                  </div>
                  <div className="flex items-center gap-2 text-[11px] text-slate-400">
                    <span>位置: {getTile(p.position).shortName}</span>
                    <span>·</span>
                    <span>地产 {ownedIndices.length}</span>
                    {p.getOutOfJailCards > 0 && (
                      <span className="text-amber-300">· 🎫x{p.getOutOfJailCards}</span>
                    )}
                    {p.inJail && <span className="text-rose-300">· ⛓️服刑</span>}
                  </div>
                </div>
              </div>

              <div className="text-right shrink-0">
                {p.bankrupt ? (
                  <span className="rounded-lg bg-rose-500/20 px-2 py-0.5 text-xs font-bold text-rose-400">
                    已破产
                  </span>
                ) : (
                  <>
                    <div className="font-mono text-base font-extrabold text-emerald-400">
                      ${p.cash}
                    </div>
                    <div className="text-[10px] text-slate-400">净资产 ${netWorth}</div>
                  </>
                )}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
