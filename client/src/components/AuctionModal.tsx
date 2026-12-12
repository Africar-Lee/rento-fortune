import { useEffect, useState } from 'react';
import type { ClientIntent, PublicRoomState } from '@rento/shared';
import type { CompiledMap } from '@rento/shared/map';
import { formatMoney } from '../lib/theme';
import { districtColor, districtName } from '../lib/rules';
import { Btn, Modal, PlayerToken } from './ui';

export function AuctionModal({
  state,
  map,
  onIntent,
}: {
  state: PublicRoomState;
  map: CompiledMap;
  onIntent: (intent: ClientIntent) => void;
}) {
  const auction = state.auction;
  const [now, setNow] = useState(Date.now());
  const [customBid, setCustomBid] = useState('10');

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (!auction) return;
    if (auction.mode === 'OPEN') setCustomBid(String(auction.highestBidderId ? auction.highestBid + 10 : 10));
  }, [auction?.highestBid, auction?.highestBidderId, auction?.mode]);

  if (!auction || state.phase !== 'AUCTION') return null;

  const tile = map.tiles[auction.tileIndex];
  const band = districtColor(map, tile);
  const me = state.players.find((p) => p.id === state.youPlayerId);
  const leader = auction.highestBidderId ? state.players.find((p) => p.id === auction.highestBidderId) : null;
  const remaining = Math.max(0, Math.ceil((auction.endsAt - now) / 1000));
  const hasPassed = Boolean(me && auction.passedPlayerIds.includes(me.id));
  const sealedDone = Boolean(me && auction.sealedSubmittedIds.includes(me.id));
  const isLeader = Boolean(me && auction.highestBidderId === me.id);
  const canPlay = Boolean(me && !me.bankrupt && !hasPassed && !(auction.mode === 'SEALED' && sealedDone));
  const minBid = auction.mode === 'OPEN' && auction.highestBidderId ? auction.highestBid + 1 : 1;
  const custom = Math.floor(Number(customBid));
  const sealed = auction.mode === 'SEALED';

  return (
    <Modal
      kicker={`${sealed ? '暗拍 · 每人一口价' : '公开竞拍'}${tile?.district ? ` · ${districtName(map, tile.district)}` : ''}`}
      title={tile?.name ?? '拍卖'}
      width="max-w-md"
      tilt={-1}
    >
      {band && <div className="-mx-5 -mt-4 mb-4 h-5 border-b-3 border-ink" style={{ background: band }} aria-hidden="true" />}
      <div className="flex items-stretch gap-3">
        <div className="flex-1 border-3 border-ink bg-white px-3 py-2">
          <div className="text-xs font-black">{sealed ? '已出价' : '最高价'}</div>
          {sealed ? (
            <div className="font-mono text-2xl font-bold">
              {auction.sealedSubmittedIds.length}/{state.players.filter((p) => !p.bankrupt).length}
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <span className="font-mono text-2xl font-bold">{leader ? formatMoney(auction.highestBid) : '–'}</span>
              {leader && <PlayerToken player={leader} size={24} />}
            </div>
          )}
          <div className="text-xs font-bold">地价 {formatMoney(tile?.price ?? 0)}</div>
        </div>
        <div
          className={`grid w-24 place-items-center border-3 border-ink font-mono text-3xl font-bold ${
            remaining <= 5 ? 'bg-brand-red' : 'bg-brand-yellow'
          }`}
          aria-label={`剩余 ${remaining} 秒`}
        >
          {remaining}s
        </div>
      </div>

      {canPlay ? (
        <div className="mt-4 flex flex-col gap-3">
          {!sealed && (
            <div className="grid grid-cols-3 gap-2">
              {[10, 50, 100].map((inc) => {
                const target = (auction.highestBidderId ? auction.highestBid : 0) + inc;
                return (
                  <Btn
                    key={inc}
                    tone="lime"
                    disabled={isLeader || (me?.cash ?? 0) < target}
                    onClick={() => onIntent({ type: 'PLACE_BID', amount: target })}
                  >
                    +{inc}
                  </Btn>
                );
              })}
            </div>
          )}
          <div className="flex gap-2">
            <label className="flex min-w-0 flex-1 items-center border-3 border-ink bg-white">
              <span className="pl-3 font-mono font-bold">$</span>
              <input
                type="number"
                min={minBid}
                max={me?.cash ?? 0}
                value={customBid}
                onChange={(e) => setCustomBid(e.target.value)}
                aria-label="出价金额"
                className="min-w-0 flex-1 bg-transparent px-2 py-2.5 font-mono text-lg font-bold outline-none"
              />
            </label>
            <Btn
              tone="pink"
              disabled={!Number.isFinite(custom) || custom < minBid || custom > (me?.cash ?? 0) || (!sealed && isLeader)}
              onClick={() => onIntent({ type: 'PLACE_BID', amount: custom })}
            >
              {sealed ? '封价' : '出价'}
            </Btn>
          </div>
          <Btn disabled={!sealed && isLeader} onClick={() => onIntent({ type: 'PASS_AUCTION' })}>
            放弃
          </Btn>
          {isLeader && !sealed && <p className="text-xs font-black">你领先。别人加价前不能再出。</p>}
        </div>
      ) : (
        <div className="mt-4 border-3 border-dashed border-ink bg-white/60 px-3 py-3 text-center font-black">
          {hasPassed ? '你已放弃，等结果' : sealedDone ? '已封价，等其他人' : '观战中'}
        </div>
      )}
    </Modal>
  );
}
