import { AnimatePresence, motion } from 'framer-motion';
import { Bot, WifiOff } from 'lucide-react';
import type { PublicRoomState } from '@rento/shared';
import type { CompiledMap } from '@rento/shared/map';
import { formatMoney } from '../lib/theme';
import { netWorth, ownedTileIndices } from '../lib/rules';
import type { MoneyFlash } from '../hooks/useGameEvents';
import { PlayerToken } from './ui';

export function PlayerList({
  state,
  map,
  money,
}: {
  state: PublicRoomState;
  map: CompiledMap;
  money: MoneyFlash[];
}) {
  const current = state.players[state.currentPlayerIndex];
  return (
    <div className="flex flex-col gap-2.5">
      {state.players.map((p) => {
        const isCur = p.id === current?.id && state.phase !== 'GAME_OVER';
        const isMe = p.id === state.youPlayerId;
        const flash = money.find((m) => m.playerId === p.id);
        const props = ownedTileIndices(state, p.id).length;
        return (
          <div
            key={p.id}
            className={`relative flex items-center gap-3 border-3 border-ink px-3 py-2.5 ${
              isCur ? 'bg-ink text-brand-yellow shadow-hard-yellow' : 'bg-white text-ink shadow-hard-sm'
            } ${p.bankrupt ? 'opacity-50' : ''}`}
            style={{ transform: isCur ? 'rotate(-1.5deg)' : undefined }}
          >
            <PlayerToken player={p} size={isCur ? 36 : 30} />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className={`truncate font-black ${isCur ? 'text-lg' : 'text-base'}`}>{p.name}</span>
                {isMe && (
                  <span className={`px-1 text-[10px] font-black ${isCur ? 'bg-brand-yellow text-ink' : 'bg-ink text-white'}`}>你</span>
                )}
                {p.isAI && <Bot className="h-4 w-4 shrink-0" strokeWidth={2.6} aria-label="电脑玩家" />}
                {!p.connected && !p.isAI && <WifiOff className="h-4 w-4 shrink-0" strokeWidth={2.6} aria-label="离线" />}
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] font-bold opacity-80">
                {p.bankrupt ? (
                  <span>已破产</span>
                ) : (
                  <>
                    <span>{props} 块地</span>
                    <span>身家 {formatMoney(netWorth(state, map, p.id))}</span>
                  </>
                )}
              </div>
            </div>
            <div className="text-right">
              <div className={`font-mono font-bold leading-none ${isCur ? 'text-xl' : 'text-lg'}`}>{formatMoney(p.cash)}</div>
              {(p.inJail || p.getOutOfJailCards > 0 || p.autoPilot) && (
                <div className="mt-1 flex justify-end gap-1">
                  {p.inJail && (
                    <span className="bg-brand-red px-1 text-[10px] font-black text-ink">狱中 {p.jailTurns}/{map.rules.maxJailTurns}</span>
                  )}
                  {p.getOutOfJailCards > 0 && (
                    <span className={`px-1 text-[10px] font-black ${isCur ? 'bg-brand-yellow text-ink' : 'bg-ink text-white'}`}>
                      出狱卡×{p.getOutOfJailCards}
                    </span>
                  )}
                  {p.autoPilot && !p.isAI && (
                    <span className={`px-1 text-[10px] font-black ${isCur ? 'bg-white text-ink' : 'bg-ink text-white'}`}>托管</span>
                  )}
                </div>
              )}
            </div>
            <AnimatePresence>
              {flash && (
                <motion.span
                  key={flash.key}
                  initial={{ opacity: 0, scale: 1.8, rotate: -14, y: 6 }}
                  animate={{ opacity: 1, scale: 1, rotate: -6, y: 0 }}
                  exit={{ opacity: 0, y: -14 }}
                  transition={{ type: 'spring', stiffness: 520, damping: 22 }}
                  className={`pointer-events-none absolute -top-4 right-[118px] z-10 border-3 border-ink px-2 py-0.5 font-mono text-base font-bold text-ink shadow-hard-xs ${
                    flash.delta > 0 ? 'bg-brand-lime' : 'bg-brand-red'
                  }`}
                >
                  {flash.delta > 0 ? '+' : '-'}
                  {formatMoney(Math.abs(flash.delta))}
                </motion.span>
              )}
            </AnimatePresence>
          </div>
        );
      })}
    </div>
  );
}
