import { RotateCcw, Trophy } from 'lucide-react';
import { getPlayerNetWorth } from '@rento/shared';
import type { PublicRoomState } from '@rento/shared';

export function GameOverModal({
  roomState,
  onPlayAgain,
  onLeave,
}: {
  roomState: PublicRoomState;
  onPlayAgain: () => void;
  onLeave: () => void;
}) {
  if (roomState.phase !== 'GAME_OVER') return null;

  const winner = roomState.players.find((p) => p.id === roomState.winnerId);
  const me = roomState.players.find((p) => p.id === roomState.youPlayerId);
  const sorted = [...roomState.players].sort((a, b) => {
    if (a.bankrupt !== b.bankrupt) return a.bankrupt ? 1 : -1;
    return getPlayerNetWorth(roomState as never, b.id) - getPlayerNetWorth(roomState as never, a.id);
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="w-full max-w-md rounded-3xl border border-amber-400/50 bg-slate-900 p-6 text-center shadow-2xl">
        <div className="mx-auto mb-3 flex h-16 w-16 items-center justify-center rounded-2xl bg-amber-400/20 text-amber-300">
          <Trophy className="h-9 w-9" />
        </div>
        <h2 className="text-2xl font-black text-white">对局结束！</h2>
        {winner && (
          <p className="mt-1 text-sm font-semibold text-amber-300">
            🎉 {winner.avatarIcon} {winner.name} 称霸地产界，获得最终胜利！
          </p>
        )}

        <div className="mt-5 space-y-2 text-left text-xs">
          {sorted.map((p, idx) => (
            <div
              key={p.id}
              className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/70 px-3.5 py-2.5"
            >
              <div className="flex items-center gap-2">
                <span className="font-mono font-bold text-slate-400">#{idx + 1}</span>
                <span>{p.avatarIcon}</span>
                <span className="font-bold text-white">{p.name}</span>
              </div>
              <span className="font-mono font-bold text-emerald-400">
                {p.bankrupt ? '破产' : `$${getPlayerNetWorth(roomState as never, p.id)}`}
              </span>
            </div>
          ))}
        </div>

        <div className="mt-6 flex gap-2">
          {me?.isHost && (
            <button
              onClick={onPlayAgain}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-500 py-3 text-sm font-bold text-slate-950 hover:bg-emerald-400"
            >
              <RotateCcw className="h-4 w-4" />
              再来一局
            </button>
          )}
          <button
            onClick={onLeave}
            className="flex-1 rounded-xl bg-slate-800 py-3 text-sm font-semibold text-slate-200 hover:bg-slate-700"
          >
            退出房间
          </button>
        </div>
      </div>
    </div>
  );
}
