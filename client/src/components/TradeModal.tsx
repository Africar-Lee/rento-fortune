import { useEffect, useState } from 'react';
import { ArrowLeftRight, Check, RefreshCw, X } from 'lucide-react';
import { COLOR_GROUP_HEX, getTile, hasAnyHousesInGroup } from '@rento/shared';
import type { ClientIntent, PublicRoomState, RoomState } from '@rento/shared';

interface TradeModalProps {
  roomState: PublicRoomState;
  isCreateOpen: boolean;
  onCloseCreate: () => void;
  onIntent: (intent: ClientIntent) => Promise<boolean>;
}

export function TradeModal({
  roomState,
  isCreateOpen,
  onCloseCreate,
  onIntent,
}: TradeModalProps) {
  const me = roomState.players.find((p) => p.id === roomState.youPlayerId);
  const opponents = roomState.players.filter((p) => p.id !== me?.id && !p.bankrupt);

  const activeTrade = roomState.phase === 'TRADING' ? roomState.trade : null;
  const isParticipant = Boolean(
    me &&
      activeTrade &&
      (activeTrade.proposerId === me.id || activeTrade.responderId === me.id)
  );

  const [counterMode, setCounterMode] = useState(false);
  const [targetId, setTargetId] = useState('');
  const [offerCash, setOfferCash] = useState(0);
  const [requestCash, setRequestCash] = useState(0);
  const [offerProps, setOfferProps] = useState<number[]>([]);
  const [requestProps, setRequestProps] = useState<number[]>([]);
  const [offerJail, setOfferJail] = useState(0);
  const [requestJail, setRequestJail] = useState(0);

  useEffect(() => {
    if (isCreateOpen && opponents.length > 0) {
      setCounterMode(false);
      setTargetId(opponents[0].id);
      setOfferCash(0);
      setRequestCash(0);
      setOfferProps([]);
      setRequestProps([]);
      setOfferJail(0);
      setRequestJail(0);
    }
  }, [isCreateOpen]);

  useEffect(() => {
    if (!activeTrade) setCounterMode(false);
  }, [activeTrade]);

  if (!me) return null;

  const showEditor = isCreateOpen || (activeTrade && counterMode && activeTrade.responderId === me.id);
  const showReview = Boolean(activeTrade && isParticipant && !counterMode);

  if (!showEditor && !showReview) return null;

  const partner = showEditor
    ? opponents.find((p) => p.id === targetId) ?? opponents[0]
    : null;

  const getPlayerProps = (playerId: string) =>
    Object.entries(roomState.properties)
      .filter(([, own]) => own.ownerId === playerId)
      .map(([idx]) => Number(idx));

  const toggleProp = (list: number[], setList: (v: number[]) => void, idx: number) => {
    setList(list.includes(idx) ? list.filter((i) => i !== idx) : [...list, idx]);
  };

  const enterCounterMode = () => {
    if (!activeTrade) return;
    setCounterMode(true);
    setTargetId(activeTrade.proposerId);
    setOfferCash(activeTrade.requestCash);
    setOfferProps([...activeTrade.requestProperties]);
    setOfferJail(activeTrade.requestJailCards);
    setRequestCash(activeTrade.offerCash);
    setRequestProps([...activeTrade.offerProperties]);
    setRequestJail(activeTrade.offerJailCards);
  };

  const handleSubmitEditor = async () => {
    if (!partner) return;
    const draft = {
      responderId: partner.id,
      offerCash: Math.max(0, Math.floor(offerCash)),
      offerProperties: offerProps,
      offerJailCards: offerJail,
      requestCash: Math.max(0, Math.floor(requestCash)),
      requestProperties: requestProps,
      requestJailCards: requestJail,
    };

    if (counterMode && activeTrade) {
      const ok = await onIntent({ type: 'COUNTER_TRADE', draft });
      if (ok) setCounterMode(false);
    } else {
      const ok = await onIntent({ type: 'PROPOSE_TRADE', draft });
      if (ok) onCloseCreate();
    }
  };

  if (showReview && activeTrade) {
    const proposer = roomState.players.find((p) => p.id === activeTrade.proposerId)!;
    const responder = roomState.players.find((p) => p.id === activeTrade.responderId)!;
    const amResponder = activeTrade.responderId === me.id;

    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
        <div className="w-full max-w-lg rounded-3xl border border-indigo-500/40 bg-slate-900 p-5 shadow-2xl">
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <div className="flex items-center gap-2">
              <ArrowLeftRight className="h-5 w-5 text-amber-400" />
              <h3 className="text-lg font-extrabold text-white">
                交易协议 · 第 {activeTrade.round} 轮
              </h3>
            </div>
            <span className="rounded-full bg-slate-800 px-2.5 py-0.5 text-xs text-slate-300">
              {proposer.name} ➔ {responder.name}
            </span>
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <div className="rounded-2xl border border-slate-800 bg-slate-950/70 p-3">
              <div className="mb-2 text-xs font-bold text-emerald-400">
                {proposer.avatarIcon} {proposer.name} 出让：
              </div>
              <div className="space-y-1.5 text-xs text-slate-200">
                {activeTrade.offerCash > 0 && <div>💵 现金 ${activeTrade.offerCash}</div>}
                {activeTrade.offerJailCards > 0 && (
                  <div>🎫 出狱卡 × {activeTrade.offerJailCards}</div>
                )}
                {activeTrade.offerProperties.map((idx) => {
                  const t = getTile(idx);
                  return (
                    <div key={idx} className="flex items-center gap-1.5">
                      <span
                        className="h-2.5 w-2.5 rounded-full"
                        style={{
                          backgroundColor: t.colorGroup ? COLOR_GROUP_HEX[t.colorGroup] : '#94a3b8',
                        }}
                      />
                      <span>{t.name}</span>
                      {roomState.properties[idx]?.mortgaged && (
                        <span className="text-[10px] text-amber-400">(已抵押)</span>
                      )}
                    </div>
                  );
                })}
                {activeTrade.offerCash === 0 &&
                  activeTrade.offerJailCards === 0 &&
                  activeTrade.offerProperties.length === 0 && (
                    <div className="text-slate-500">无</div>
                  )}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-800 bg-slate-950/70 p-3">
              <div className="mb-2 text-xs font-bold text-amber-400">
                {responder.avatarIcon} {responder.name} 出让：
              </div>
              <div className="space-y-1.5 text-xs text-slate-200">
                {activeTrade.requestCash > 0 && <div>💵 现金 ${activeTrade.requestCash}</div>}
                {activeTrade.requestJailCards > 0 && (
                  <div>🎫 出狱卡 × {activeTrade.requestJailCards}</div>
                )}
                {activeTrade.requestProperties.map((idx) => {
                  const t = getTile(idx);
                  return (
                    <div key={idx} className="flex items-center gap-1.5">
                      <span
                        className="h-2.5 w-2.5 rounded-full"
                        style={{
                          backgroundColor: t.colorGroup ? COLOR_GROUP_HEX[t.colorGroup] : '#94a3b8',
                        }}
                      />
                      <span>{t.name}</span>
                      {roomState.properties[idx]?.mortgaged && (
                        <span className="text-[10px] text-amber-400">(已抵押)</span>
                      )}
                    </div>
                  );
                })}
                {activeTrade.requestCash === 0 &&
                  activeTrade.requestJailCards === 0 &&
                  activeTrade.requestProperties.length === 0 && (
                    <div className="text-slate-500">无</div>
                  )}
              </div>
            </div>
          </div>

          <div className="mt-5 flex flex-wrap gap-2">
            {amResponder ? (
              <>
                <button
                  onClick={() => onIntent({ type: 'ACCEPT_TRADE' })}
                  className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-500 py-2.5 text-sm font-bold text-slate-950 hover:bg-emerald-400"
                >
                  <Check className="h-4 w-4" />
                  接受交易
                </button>
                <button
                  onClick={enterCounterMode}
                  className="flex items-center justify-center gap-1.5 rounded-xl bg-amber-400 px-4 py-2.5 text-sm font-bold text-slate-950 hover:bg-amber-300"
                >
                  <RefreshCw className="h-4 w-4" />
                  反报价
                </button>
                <button
                  onClick={() => onIntent({ type: 'REJECT_TRADE' })}
                  className="rounded-xl bg-rose-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-rose-500"
                >
                  拒绝
                </button>
              </>
            ) : (
              <button
                onClick={() => onIntent({ type: 'REJECT_TRADE' })}
                className="w-full rounded-xl bg-slate-700 py-2.5 text-sm font-semibold text-white hover:bg-slate-600"
              >
                等待 {responder.name} 回应（点击撤回）
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  // Editor View (New proposal or Counter-offer)
  const myProps = getPlayerProps(me.id);
  const partnerProps = partner ? getPlayerProps(partner.id) : [];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 backdrop-blur-sm sm:p-4">
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-3xl border border-slate-700 bg-slate-900 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <ArrowLeftRight className="h-5 w-5 text-amber-400" />
            <h3 className="text-base font-extrabold text-white sm:text-lg">
              {counterMode ? '提出反报价' : '发起一对一资产交易'}
            </h3>
          </div>
          <button
            onClick={() => {
              if (counterMode) setCounterMode(false);
              else onCloseCreate();
            }}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 sm:p-5">
          {!counterMode && (
            <div className="mb-4">
              <label className="mb-1.5 block text-xs font-semibold text-slate-400">选择交易对象</label>
              <div className="flex flex-wrap gap-2">
                {opponents.map((op) => (
                  <button
                    key={op.id}
                    type="button"
                    onClick={() => {
                      setTargetId(op.id);
                      setRequestProps([]);
                      setRequestCash(0);
                      setRequestJail(0);
                    }}
                    className={`flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                      partner?.id === op.id
                        ? 'border-amber-400 bg-amber-400/15 text-white'
                        : 'border-slate-700 bg-slate-800/70 text-slate-300'
                    }`}
                  >
                    <span>{op.avatarIcon}</span>
                    <span>{op.name}</span>
                    <span className="font-mono text-emerald-400">${op.cash}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {partner && (
            <div className="grid gap-4 sm:grid-cols-2">
              {/* My Offer */}
              <div className="rounded-2xl border border-slate-800 bg-slate-950/60 p-3.5">
                <div className="mb-2 text-xs font-bold text-emerald-400">
                  我方出让（现金 ${me.cash}）
                </div>
                <div className="mb-2.5">
                  <label className="text-[11px] text-slate-400">出让现金</label>
                  <input
                    type="number"
                    min={0}
                    max={me.cash}
                    value={offerCash}
                    onChange={(e) => setOfferCash(Math.min(me.cash, Math.max(0, Number(e.target.value))))}
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-sm text-white"
                  />
                </div>
                {me.getOutOfJailCards > 0 && (
                  <label className="mb-2.5 flex items-center justify-between text-xs text-slate-300">
                    <span>出狱卡（持有 {me.getOutOfJailCards}）</span>
                    <input
                      type="number"
                      min={0}
                      max={me.getOutOfJailCards}
                      value={offerJail}
                      onChange={(e) =>
                        setOfferJail(Math.min(me.getOutOfJailCards, Math.max(0, Number(e.target.value))))
                      }
                      className="w-14 rounded border border-slate-700 bg-slate-900 px-2 py-1 text-center font-mono text-white"
                    />
                  </label>
                )}
                <div className="text-[11px] text-slate-400">选择地产（同色有房不可交易）</div>
                <div className="mt-1.5 max-h-44 space-y-1 overflow-y-auto pr-1">
                  {myProps.length === 0 && <div className="text-xs text-slate-600">暂无地产</div>}
                  {myProps.map((idx) => {
                    const t = getTile(idx);
                    const locked = Boolean(
                      t.colorGroup && hasAnyHousesInGroup(roomState as RoomState, t.colorGroup)
                    );
                    const checked = offerProps.includes(idx);
                    return (
                      <button
                        key={idx}
                        type="button"
                        disabled={locked}
                        onClick={() => toggleProp(offerProps, setOfferProps, idx)}
                        className={`flex w-full items-center justify-between rounded-lg border px-2.5 py-1.5 text-left text-xs ${
                          checked
                            ? 'border-emerald-500 bg-emerald-500/20 text-white'
                            : 'border-slate-800 bg-slate-900/70 text-slate-300'
                        } disabled:opacity-40`}
                      >
                        <span className="flex items-center gap-1.5 truncate">
                          <span
                            className="h-2.5 w-2.5 shrink-0 rounded-full"
                            style={{
                              backgroundColor: t.colorGroup ? COLOR_GROUP_HEX[t.colorGroup] : '#94a3b8',
                            }}
                          />
                          <span className="truncate">{t.name}</span>
                        </span>
                        <span className="text-[10px] text-slate-400">
                          {locked ? '有房' : roomState.properties[idx]?.mortgaged ? '已押' : `$${t.price}`}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Partner Offer */}
              <div className="rounded-2xl border border-slate-800 bg-slate-950/60 p-3.5">
                <div className="mb-2 text-xs font-bold text-amber-400">
                  请求 {partner.name}（现金 ${partner.cash}）
                </div>
                <div className="mb-2.5">
                  <label className="text-[11px] text-slate-400">请求现金</label>
                  <input
                    type="number"
                    min={0}
                    max={partner.cash}
                    value={requestCash}
                    onChange={(e) =>
                      setRequestCash(Math.min(partner.cash, Math.max(0, Number(e.target.value))))
                    }
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-sm text-white"
                  />
                </div>
                {partner.getOutOfJailCards > 0 && (
                  <label className="mb-2.5 flex items-center justify-between text-xs text-slate-300">
                    <span>对方出狱卡（持有 {partner.getOutOfJailCards}）</span>
                    <input
                      type="number"
                      min={0}
                      max={partner.getOutOfJailCards}
                      value={requestJail}
                      onChange={(e) =>
                        setRequestJail(
                          Math.min(partner.getOutOfJailCards, Math.max(0, Number(e.target.value)))
                        )
                      }
                      className="w-14 rounded border border-slate-700 bg-slate-900 px-2 py-1 text-center font-mono text-white"
                    />
                  </label>
                )}
                <div className="text-[11px] text-slate-400">选择对方地产</div>
                <div className="mt-1.5 max-h-44 space-y-1 overflow-y-auto pr-1">
                  {partnerProps.length === 0 && <div className="text-xs text-slate-600">暂无地产</div>}
                  {partnerProps.map((idx) => {
                    const t = getTile(idx);
                    const locked = Boolean(
                      t.colorGroup && hasAnyHousesInGroup(roomState as RoomState, t.colorGroup)
                    );
                    const checked = requestProps.includes(idx);
                    return (
                      <button
                        key={idx}
                        type="button"
                        disabled={locked}
                        onClick={() => toggleProp(requestProps, setRequestProps, idx)}
                        className={`flex w-full items-center justify-between rounded-lg border px-2.5 py-1.5 text-left text-xs ${
                          checked
                            ? 'border-amber-400 bg-amber-400/20 text-white'
                            : 'border-slate-800 bg-slate-900/70 text-slate-300'
                        } disabled:opacity-40`}
                      >
                        <span className="flex items-center gap-1.5 truncate">
                          <span
                            className="h-2.5 w-2.5 shrink-0 rounded-full"
                            style={{
                              backgroundColor: t.colorGroup ? COLOR_GROUP_HEX[t.colorGroup] : '#94a3b8',
                            }}
                          />
                          <span className="truncate">{t.name}</span>
                        </span>
                        <span className="text-[10px] text-slate-400">
                          {locked ? '有房' : roomState.properties[idx]?.mortgaged ? '已押' : `$${t.price}`}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2 border-t border-slate-800 px-5 py-3.5">
          <button
            onClick={() => {
              if (counterMode) setCounterMode(false);
              else onCloseCreate();
            }}
            className="rounded-xl bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-300 hover:bg-slate-700"
          >
            取消
          </button>
          <button
            onClick={handleSubmitEditor}
            className="rounded-xl bg-emerald-500 px-5 py-2 text-xs font-bold text-slate-950 hover:bg-emerald-400"
          >
            {counterMode ? '发送反报价' : '发送交易提案'}
          </button>
        </div>
      </div>
    </div>
  );
}
