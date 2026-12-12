import { motion } from 'framer-motion';
import type { ClientIntent, PublicRoomState } from '@rento/shared';
import type { CompiledMap } from '@rento/shared/map';
import { formatMoney } from '../lib/theme';
import { netWorth, ownedTileIndices } from '../lib/rules';
import { Btn, PlayerToken } from './ui';

export function GameOverModal({
  state,
  map,
  onIntent,
  onLeave,
}: {
  state: PublicRoomState;
  map: CompiledMap;
  onIntent: (intent: ClientIntent) => void;
  onLeave: () => void;
}) {
  if (state.phase !== 'GAME_OVER') return null;
  const me = state.players.find((p) => p.id === state.youPlayerId);
  const winner = state.players.find((p) => p.id === state.winnerId);
  const ranked = [...state.players].sort(
    (a, b) => Number(a.bankrupt) - Number(b.bankrupt) || netWorth(state, map, b.id) - netWorth(state, map, a.id)
  );
  const reasonLabel =
    state.endReason === 'GOAL'
      ? `身家达到 ${formatMoney(state.settings.goalNetWorth ?? 0)}`
      : state.endReason === 'ROUND_LIMIT'
      ? `${state.settings.turnLimit} 回合到，比身家`
      : state.endReason === 'LAST_STANDING'
      ? '其他人都破产了'
      : '对局结束';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/70 p-6">
      <motion.div
        initial={{ scale: 0.7, rotate: -8, opacity: 0 }}
        animate={{ scale: 1, rotate: -1.5, opacity: 1 }}
        transition={{ type: 'spring', stiffness: 260, damping: 18 }}
        className="w-full max-w-lg border-4 border-ink bg-paper shadow-hard-xl"
      >
        <div className="dots-pink border-b-4 border-ink px-6 pb-5 pt-6 text-center">
          <div className="inline-block bg-ink px-2 py-1 font-mono text-xs font-bold text-brand-yellow">
            {reasonLabel}
          </div>
          {winner && (
            <div className="mt-3 flex items-center justify-center gap-3">
              <PlayerToken player={winner} size={52} />
              <div
                className="text-stroke font-display text-[56px] leading-none text-brand-yellow"
                style={{ textShadow: '5px 5px 0 #111' }}
              >
                {winner.name} 赢了
              </div>
            </div>
          )}
        </div>
        <ol className="flex flex-col gap-2 px-6 py-5">
          {ranked.map((p, i) => (
            <li
              key={p.id}
              className={`flex items-center gap-3 border-3 border-ink px-3 py-2 ${p.id === winner?.id ? 'bg-brand-yellow' : 'bg-white'} ${
                p.bankrupt ? 'opacity-50' : ''
              }`}
            >
              <span className="w-6 font-latin text-xl">{i + 1}</span>
              <PlayerToken player={p} size={26} />
              <span className="flex-1 truncate font-black">{p.name}</span>
              <span className="text-xs font-bold">{p.bankrupt ? '破产' : `${ownedTileIndices(state, p.id).length} 块地`}</span>
              <span className="w-24 text-right font-mono font-bold">{formatMoney(netWorth(state, map, p.id))}</span>
            </li>
          ))}
        </ol>
        <div className="flex justify-end gap-3 border-t-3 border-ink bg-white px-6 py-4">
          <Btn onClick={onLeave}>离开房间</Btn>
          {me?.isHost && (
            <Btn tone="pink" onClick={() => onIntent({ type: 'PLAY_AGAIN' })}>
              再来一局
            </Btn>
          )}
        </div>
      </motion.div>
    </div>
  );
}
