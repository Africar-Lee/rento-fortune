import { Building2, Home, X } from 'lucide-react';
import {
  COLOR_GROUP_HEX,
  COLOR_GROUP_NAMES,
  getTile,
  hasColorMonopoly,
} from '@rento/shared';
import type { ClientIntent, PublicRoomState, RoomState } from '@rento/shared';

interface PropertyModalProps {
  roomState: PublicRoomState;
  isOpen: boolean;
  onClose: () => void;
  onIntent: (intent: ClientIntent) => void;
}

export function PropertyModal({
  roomState,
  isOpen,
  onClose,
  onIntent,
}: PropertyModalProps) {
  if (!isOpen) return null;

  const me = roomState.players.find((p) => p.id === roomState.youPlayerId);
  const current = roomState.players[roomState.currentPlayerIndex];
  const isMyTurn = Boolean(me && current && me.id === current.id);
  const inDebt =
    roomState.phase === 'ACTION_PENDING' &&
    roomState.pendingAction === 'DEBT_SETTLEMENT' &&
    roomState.debt?.debtorId === me?.id;

  const canBuildOrRedeem =
    isMyTurn && (roomState.phase === 'ROLLING' || roomState.phase === 'TURN_END');
  const canLiquidate = canBuildOrRedeem || inDebt;

  const myTiles = Object.entries(roomState.properties)
    .filter(([, own]) => own.ownerId === me?.id)
    .map(([idxStr, own]) => ({ tile: getTile(Number(idxStr)), own }))
    .sort((a, b) => a.tile.index - b.tile.index);

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 backdrop-blur-sm sm:items-center sm:p-4">
      <div className="flex max-h-[86vh] w-full max-w-xl flex-col rounded-t-3xl border border-slate-700 bg-slate-900 shadow-2xl sm:rounded-3xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Building2 className="h-5 w-5 text-emerald-400" />
            <div>
              <h3 className="text-base font-extrabold text-white">我的地产与建筑管理</h3>
              <p className="text-[11px] text-slate-400">
                当前现金：<span className="font-mono font-bold text-emerald-400">${me?.cash ?? 0}</span> · 共{' '}
                {myTiles.length} 块地产
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-2.5 overflow-y-auto p-4">
          {myTiles.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-500">
              你还没有购入任何地产。踩到无主地产或参与拍卖即可扩充版图！
            </div>
          ) : (
            myTiles.map(({ tile, own }) => {
              const hasMonopoly =
                me && tile.colorGroup
                  ? hasColorMonopoly(roomState as RoomState, me.id, tile.colorGroup)
                  : false;
              const mortgageGain = Math.floor((tile.price ?? 0) / 2);
              const redeemCost = Math.ceil(mortgageGain * 1.1);

              return (
                <div
                  key={tile.index}
                  className={`flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-3.5 py-2.5 ${
                    own.mortgaged
                      ? 'border-slate-700 bg-slate-950/60 opacity-75'
                      : 'border-slate-800 bg-slate-950/80'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <span
                      className="h-8 w-2 rounded-full"
                      style={{
                        backgroundColor: tile.colorGroup
                          ? COLOR_GROUP_HEX[tile.colorGroup]
                          : '#64748b',
                      }}
                    />
                    <div>
                      <div className="flex items-center gap-1.5 text-sm font-bold text-white">
                        <span>{tile.name}</span>
                        {hasMonopoly && (
                          <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] text-emerald-300">
                            {COLOR_GROUP_NAMES[tile.colorGroup!]} 垄断
                          </span>
                        )}
                        {own.mortgaged && (
                          <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] text-amber-300">
                            已抵押
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 text-[11px] text-slate-400">
                        <span>原价 ${tile.price}</span>
                        {tile.houseCost && (
                          <span>
                            · 建筑: {own.houses === 5 ? '🏨 酒店' : `${own.houses} 栋房屋`}（造价 $
                            {tile.houseCost}）
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5">
                    {tile.type === 'PROPERTY' && hasMonopoly && !own.mortgaged && (
                      <>
                        <button
                          disabled={!canBuildOrRedeem || own.houses >= 5}
                          onClick={() => onIntent({ type: 'BUILD_HOUSE', tileIndex: tile.index })}
                          className="flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-emerald-500 disabled:opacity-35"
                        >
                          <Home className="h-3 w-3" />
                          {own.houses === 4 ? '建酒店' : '+建房'}
                        </button>
                        <button
                          disabled={!canLiquidate || own.houses <= 0}
                          onClick={() => onIntent({ type: 'SELL_HOUSE', tileIndex: tile.index })}
                          className="rounded-lg bg-slate-700 px-2.5 py-1.5 text-[11px] font-semibold text-slate-200 hover:bg-slate-600 disabled:opacity-35"
                        >
                          拆房
                        </button>
                      </>
                    )}

                    {!own.mortgaged ? (
                      <button
                        disabled={!canLiquidate || own.houses > 0}
                        onClick={() =>
                          onIntent({ type: 'MORTGAGE_PROPERTY', tileIndex: tile.index })
                        }
                        className="rounded-lg bg-amber-600/90 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-amber-500 disabled:opacity-35"
                      >
                        抵押 +${mortgageGain}
                      </button>
                    ) : (
                      <button
                        disabled={!canBuildOrRedeem || (me?.cash ?? 0) < redeemCost}
                        onClick={() =>
                          onIntent({ type: 'UNMORTGAGE_PROPERTY', tileIndex: tile.index })
                        }
                        className="rounded-lg bg-indigo-600 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-indigo-500 disabled:opacity-35"
                      >
                        赎回 -${redeemCost}
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
