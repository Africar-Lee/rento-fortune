import {
  ArrowLeftRight,
  Building2,
  Dices,
  Gavel,
  HandCoins,
  KeyRound,
  MessageSquare,
  SkipForward,
  Skull,
} from 'lucide-react';
import { JAIL_BAIL_AMOUNT, getTile } from '@rento/shared';
import type { ClientIntent, PublicRoomState } from '@rento/shared';

interface ActionBarProps {
  roomState: PublicRoomState;
  onIntent: (intent: ClientIntent) => void;
  onOpenProperties: () => void;
  onOpenTrade: () => void;
  onOpenChat?: () => void;
}

export function ActionBar({
  roomState,
  onIntent,
  onOpenProperties,
  onOpenTrade,
  onOpenChat,
}: ActionBarProps) {
  const me = roomState.players.find((p) => p.id === roomState.youPlayerId);
  const current = roomState.players[roomState.currentPlayerIndex];
  const isMyTurn = Boolean(me && current && me.id === current.id && !me.bankrupt);

  const pendingTile =
    roomState.pendingTileIndex !== null ? getTile(roomState.pendingTileIndex) : null;

  const inDebt =
    roomState.phase === 'ACTION_PENDING' &&
    roomState.pendingAction === 'DEBT_SETTLEMENT' &&
    roomState.debt?.debtorId === me?.id;

  const canTradeNow =
    isMyTurn &&
    (roomState.phase === 'ROLLING' || roomState.phase === 'TURN_END' || inDebt);

  return (
    <div className="flex flex-col gap-2">
      {/* Debt Banner */}
      {inDebt && roomState.debt && (
        <div className="rounded-xl border border-rose-500/60 bg-rose-950/70 p-2.5 text-xs text-rose-100">
          <div className="font-bold">
            ⚠️ 资金不足！需支付 ${roomState.debt.amount}（{roomState.debt.reason}）
          </div>
          <div className="mt-1 text-[11px] text-rose-200/80">
            当前现金 ${me?.cash ?? 0}，请点击「我的地产」变卖房屋/抵押或「发起交易」筹钱。
          </div>
        </div>
      )}

      {/* Primary Action Buttons */}
      <div className="flex flex-wrap items-center gap-2">
        {isMyTurn && roomState.phase === 'ROLLING' && (
          <>
            <button
              onClick={() => onIntent({ type: 'ROLL_DICE' })}
              className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-500 px-4 py-2.5 text-sm font-extrabold text-slate-950 shadow-lg shadow-emerald-500/20 transition hover:brightness-110 active:scale-95"
            >
              <Dices className="h-4 w-4" />
              {me?.inJail ? '尝试掷豹子出狱' : '掷骰子'}
            </button>

            {me?.inJail && (
              <>
                <button
                  onClick={() => onIntent({ type: 'PAY_JAIL_BAIL' })}
                  disabled={(me.cash ?? 0) < JAIL_BAIL_AMOUNT}
                  className="flex items-center gap-1 rounded-xl bg-amber-500 px-3 py-2.5 text-xs font-bold text-slate-950 hover:bg-amber-400 disabled:opacity-40"
                >
                  <HandCoins className="h-3.5 w-3.5" />
                  保释 ${JAIL_BAIL_AMOUNT}
                </button>
                {me.getOutOfJailCards > 0 && (
                  <button
                    onClick={() => onIntent({ type: 'USE_JAIL_CARD' })}
                    className="flex items-center gap-1 rounded-xl bg-indigo-500 px-3 py-2.5 text-xs font-bold text-white hover:bg-indigo-400"
                  >
                    <KeyRound className="h-3.5 w-3.5" />
                    用出狱卡
                  </button>
                )}
              </>
            )}
          </>
        )}

        {isMyTurn &&
          roomState.phase === 'ACTION_PENDING' &&
          roomState.pendingAction === 'BUY_OR_AUCTION' &&
          pendingTile && (
            <>
              <button
                onClick={() => onIntent({ type: 'BUY_PROPERTY' })}
                disabled={(me?.cash ?? 0) < (pendingTile.price ?? 0)}
                className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-500 px-3 py-2.5 text-xs font-extrabold text-slate-950 hover:bg-emerald-400 disabled:opacity-40 sm:text-sm"
              >
                购入 {pendingTile.shortName} (${pendingTile.price})
              </button>
              <button
                onClick={() => onIntent({ type: 'DECLINE_PROPERTY' })}
                className="flex items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-2.5 text-xs font-bold text-slate-950 hover:bg-amber-400 sm:text-sm"
              >
                <Gavel className="h-4 w-4" />
                放弃并拍卖
              </button>
            </>
          )}

        {inDebt && roomState.debt && (
          <>
            <button
              onClick={() => onIntent({ type: 'SETTLE_DEBT' })}
              disabled={(me?.cash ?? 0) < roomState.debt.amount}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-500 px-3 py-2.5 text-xs font-bold text-slate-950 hover:bg-emerald-400 disabled:opacity-40"
            >
              确认偿付 ${roomState.debt.amount}
            </button>
            <button
              onClick={() => onIntent({ type: 'DECLARE_BANKRUPTCY' })}
              className="flex items-center gap-1 rounded-xl bg-rose-600 px-3 py-2.5 text-xs font-bold text-white hover:bg-rose-500"
            >
              <Skull className="h-3.5 w-3.5" />
              宣告破产
            </button>
          </>
        )}

        {isMyTurn && roomState.phase === 'TURN_END' && (
          <button
            onClick={() => onIntent({ type: 'END_TURN' })}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-sky-400 to-blue-500 px-4 py-2.5 text-sm font-extrabold text-slate-950 shadow-lg hover:brightness-110 active:scale-95"
          >
            <SkipForward className="h-4 w-4" />
            {me?.rolledDoublesThisTurn && !me.inJail ? '再掷一次（豹子）' : '结束回合'}
          </button>
        )}

        {!isMyTurn && (
          <div className="flex-1 rounded-xl border border-slate-800 bg-slate-900/70 px-3 py-2 text-center text-xs text-slate-400">
            {roomState.phase === 'AUCTION'
              ? '全员竞拍进行中...'
              : roomState.phase === 'TRADING'
              ? '交易谈判进行中...'
              : `等待 ${current?.name ?? '其他玩家'} 行动`}
          </div>
        )}
      </div>

      {/* Utility Drawer Buttons */}
      <div className="grid grid-cols-2 gap-2 sm:flex">
        <button
          type="button"
          onClick={onOpenProperties}
          className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800/90 px-3 py-2 text-xs font-semibold text-slate-200 transition hover:bg-slate-700"
        >
          <Building2 className="h-3.5 w-3.5 text-emerald-400" />
          我的地产
        </button>

        <button
          type="button"
          onClick={onOpenTrade}
          disabled={!canTradeNow}
          className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800/90 px-3 py-2 text-xs font-semibold text-slate-200 transition hover:bg-slate-700 disabled:opacity-40"
        >
          <ArrowLeftRight className="h-3.5 w-3.5 text-amber-400" />
          发起交易
        </button>

        {onOpenChat && (
          <button
            type="button"
            onClick={onOpenChat}
            className="col-span-2 flex items-center justify-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800/90 px-3 py-2 text-xs font-semibold text-slate-200 transition hover:bg-slate-700 lg:hidden"
          >
            <MessageSquare className="h-3.5 w-3.5 text-sky-400" />
            日志与聊天
          </button>
        )}
      </div>
    </div>
  );
}
