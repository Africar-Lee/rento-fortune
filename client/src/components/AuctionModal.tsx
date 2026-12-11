import { useEffect, useState } from 'react';
import { Gavel, Lock, Timer } from 'lucide-react';
import { COLOR_GROUP_HEX, getTile } from '@rento/shared';
import type { ClientIntent, PublicRoomState } from '@rento/shared';

export function AuctionModal({
  roomState,
  onIntent,
}: {
  roomState: PublicRoomState;
  onIntent: (intent: ClientIntent) => void;
}) {
  const auction = roomState.auction;
  const [now, setNow] = useState(Date.now());
  const [customBid, setCustomBid] = useState('10');

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (!auction) return;
    if (auction.mode === 'OPEN') {
      const nextMin = auction.highestBidderId ? auction.highestBid + 10 : 10;
      setCustomBid(String(nextMin));
    }
  }, [auction?.highestBid, auction?.highestBidderId, auction?.mode]);

  if (!auction || roomState.phase !== 'AUCTION') return null;

  const tile = getTile(auction.tileIndex);
  const me = roomState.players.find((p) => p.id === roomState.youPlayerId);
  const leader = auction.highestBidderId
    ? roomState.players.find((p) => p.id === auction.highestBidderId)
    : null;

  const remainingSec = Math.max(0, Math.ceil((auction.endsAt - now) / 1000));
  const hasPassed = Boolean(me && auction.passedPlayerIds.includes(me.id));
  const hasSealedSubmitted = Boolean(me && auction.sealedSubmittedIds.includes(me.id));
  const isLeader = Boolean(me && auction.highestBidderId === me.id);
  const canParticipate = Boolean(me && !me.bankrupt && !hasPassed);

  const minNextBid =
    auction.mode === 'OPEN'
      ? auction.highestBidderId
        ? auction.highestBid + 1
        : 1
      : 1;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div className="w-full max-w-md rounded-3xl border border-amber-500/40 bg-slate-900 p-5 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <div className="flex items-center gap-2">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-500/20 text-amber-400">
              {auction.mode === 'SEALED' ? <Lock className="h-5 w-5" /> : <Gavel className="h-5 w-5" />}
            </div>
            <div>
              <div className="text-xs font-semibold text-amber-400">
                {auction.mode === 'SEALED' ? '全员单轮暗拍' : '实时公开竞拍'}
              </div>
              <h3 className="text-lg font-extrabold text-white">{tile.name}</h3>
            </div>
          </div>

          <div className="flex items-center gap-1 rounded-full bg-rose-500/20 px-3 py-1 font-mono text-sm font-bold text-rose-300">
            <Timer className="h-4 w-4" />
            {remainingSec}s
          </div>
        </div>

        {/* Tile Info */}
        <div className="mt-3 flex items-center justify-between rounded-2xl border border-slate-800 bg-slate-950/70 px-4 py-3 text-xs">
          <div className="flex items-center gap-2">
            {tile.colorGroup && (
              <span
                className="h-4 w-4 rounded-full"
                style={{ backgroundColor: COLOR_GROUP_HEX[tile.colorGroup] }}
              />
            )}
            <span className="text-slate-300">官方标价</span>
          </div>
          <span className="font-mono text-sm font-bold text-white">${tile.price}</span>
        </div>

        {/* Current Bid Status */}
        {auction.mode === 'OPEN' ? (
          <div className="mt-3 rounded-2xl bg-slate-800/70 p-4 text-center">
            <div className="text-xs text-slate-400">当前最高出价</div>
            <div className="mt-1 font-mono text-3xl font-black text-emerald-400">
              ${auction.highestBid}
            </div>
            <div className="mt-1 text-xs text-slate-300">
              {leader ? `领先者：${leader.avatarIcon} ${leader.name}` : '尚无人出价'}
            </div>
          </div>
        ) : (
          <div className="mt-3 rounded-2xl bg-slate-800/70 p-4 text-center text-xs text-slate-300">
            <div className="font-semibold text-amber-300">暗拍规则：每人仅可出价一次，时间结束亮牌</div>
            <div className="mt-1">
              已出价 {auction.sealedSubmittedIds.length} 人 · 已放弃{' '}
              {auction.passedPlayerIds.length} 人
            </div>
          </div>
        )}

        {/* Controls */}
        {canParticipate && !(auction.mode === 'SEALED' && hasSealedSubmitted) ? (
          <div className="mt-4 space-y-3">
            {auction.mode === 'OPEN' && (
              <div className="grid grid-cols-3 gap-2">
                {[10, 50, 100].map((inc) => {
                  const target = (auction.highestBidderId ? auction.highestBid : 0) + inc;
                  return (
                    <button
                      key={inc}
                      disabled={isLeader || (me?.cash ?? 0) < target}
                      onClick={() => onIntent({ type: 'PLACE_BID', amount: target })}
                      className="rounded-xl bg-emerald-600 py-2 text-xs font-bold text-white transition hover:bg-emerald-500 disabled:opacity-40"
                    >
                      +${inc} (${target})
                    </button>
                  );
                })}
              </div>
            )}

            <div className="flex gap-2">
              <input
                type="number"
                min={minNextBid}
                max={me?.cash ?? 0}
                value={customBid}
                onChange={(e) => setCustomBid(e.target.value)}
                className="w-28 flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 font-mono text-sm text-white focus:border-emerald-500 focus:outline-none"
                placeholder="输入金额"
              />
              <button
                disabled={
                  (auction.mode === 'OPEN' && isLeader) ||
                  Number(customBid) < minNextBid ||
                  Number(customBid) > (me?.cash ?? 0)
                }
                onClick={() =>
                  onIntent({ type: 'PLACE_BID', amount: Math.floor(Number(customBid)) })
                }
                className="rounded-xl bg-amber-400 px-4 py-2.5 text-sm font-bold text-slate-950 hover:bg-amber-300 disabled:opacity-40"
              >
                出价
              </button>
              <button
                disabled={auction.mode === 'OPEN' && isLeader}
                onClick={() => onIntent({ type: 'PASS_AUCTION' })}
                className="rounded-xl bg-slate-700 px-3.5 py-2.5 text-xs font-semibold text-slate-200 hover:bg-slate-600 disabled:opacity-40"
              >
                放弃
              </button>
            </div>
            <div className="text-right text-[11px] text-slate-400">
              你的可用现金：<span className="font-mono text-emerald-400">${me?.cash ?? 0}</span>
            </div>
          </div>
        ) : (
          <div className="mt-4 rounded-xl bg-slate-800/60 py-3 text-center text-xs text-slate-400">
            {me?.bankrupt
              ? '你已破产，无法参与竞拍'
              : hasPassed
              ? '你已放弃本轮竞拍，等待其他玩家结束...'
              : hasSealedSubmitted
              ? '你已提交暗拍报价，等待开标...'
              : '等待竞拍结算...'}
          </div>
        )}
      </div>
    </div>
  );
}
