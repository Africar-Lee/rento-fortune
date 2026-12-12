import { useEffect, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import type { ClientIntent, PublicPlayer, PublicRoomState, TradeDraft } from '@rento/shared';
import type { CompiledMap } from '@rento/shared/map';
import { formatMoney } from '../lib/theme';
import { districtColor, districtHasHouses, ownedTileIndices } from '../lib/rules';
import { Btn, Modal, PlayerToken } from './ui';

interface TradeModalProps {
  state: PublicRoomState;
  map: CompiledMap;
  isCreateOpen: boolean;
  onCloseCreate: () => void;
  onIntent: (intent: ClientIntent) => Promise<boolean>;
}

export function TradeModal({ state, map, isCreateOpen, onCloseCreate, onIntent }: TradeModalProps) {
  const me = state.players.find((p) => p.id === state.youPlayerId);
  const opponents = state.players.filter((p) => p.id !== me?.id && !p.bankrupt);
  const active = state.phase === 'TRADING' ? state.trade : null;
  const isParticipant = Boolean(me && active && (active.proposerId === me.id || active.responderId === me.id));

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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isCreateOpen]);

  useEffect(() => {
    if (!active) setCounterMode(false);
  }, [active]);

  if (!me) return null;

  const showEditor = isCreateOpen || Boolean(active && counterMode && active.responderId === me.id);
  const showReview = Boolean(active && isParticipant && !counterMode);
  if (!showEditor && !showReview) return null;

  const tileChip = (idx: number) => {
    const t = map.tiles[idx];
    const band = districtColor(map, t);
    return (
      <div key={idx} className="flex items-center gap-2 border-2 border-ink bg-white px-2 py-1 text-sm font-bold">
        <span className="h-3.5 w-3.5 shrink-0 border-2 border-ink" style={{ background: band ?? '#fff' }} aria-hidden="true" />
        <span className="truncate">{t?.name ?? `#${idx}`}</span>
        {state.properties[idx]?.mortgaged && <span className="ml-auto text-[11px]">已押</span>}
      </div>
    );
  };

  if (showReview && active) {
    const proposer = state.players.find((p) => p.id === active.proposerId);
    const responder = state.players.find((p) => p.id === active.responderId);
    const amResponder = active.responderId === me.id;
    const side = (who: PublicPlayer | undefined, cash: number, jail: number, props: number[]) => (
      <div className="flex flex-col gap-1.5 border-3 border-ink bg-paper p-3">
        <div className="mb-1 flex items-center gap-2 font-black">
          {who && <PlayerToken player={who} size={24} />}
          {who?.name} 给出
        </div>
        {cash > 0 && <div className="font-mono text-lg font-bold">{formatMoney(cash)}</div>}
        {jail > 0 && <div className="text-sm font-black">出狱卡 ×{jail}</div>}
        {props.map(tileChip)}
        {cash === 0 && jail === 0 && props.length === 0 && <div className="text-sm font-bold opacity-60">什么也不给</div>}
      </div>
    );
    const startCounter = () => {
      setCounterMode(true);
      setTargetId(active.proposerId);
      setOfferCash(active.requestCash);
      setOfferProps([...active.requestProperties]);
      setOfferJail(active.requestJailCards);
      setRequestCash(active.offerCash);
      setRequestProps([...active.offerProperties]);
      setRequestJail(active.offerJailCards);
    };
    return (
      <Modal
        kicker={`交易 · 第 ${active.round} 轮`}
        title={
          <span className="flex items-center gap-2">
            {proposer?.name} <ArrowRight className="h-5 w-5" strokeWidth={3} /> {responder?.name}
          </span>
        }
        footer={
          amResponder ? (
            <>
              <Btn onClick={() => onIntent({ type: 'REJECT_TRADE' })}>拒绝</Btn>
              <Btn tone="yellow" onClick={startCounter}>还价</Btn>
              <Btn tone="lime" onClick={() => onIntent({ type: 'ACCEPT_TRADE' })}>成交</Btn>
            </>
          ) : (
            <Btn onClick={() => onIntent({ type: 'REJECT_TRADE' })}>撤回提议</Btn>
          )
        }
      >
        <div className="grid gap-3 sm:grid-cols-2">
          {side(proposer, active.offerCash, active.offerJailCards, active.offerProperties)}
          {side(responder, active.requestCash, active.requestJailCards, active.requestProperties)}
        </div>
        {!amResponder && <p className="mt-3 text-sm font-black">等 {responder?.name} 回应。</p>}
      </Modal>
    );
  }

  const partner = opponents.find((p) => p.id === targetId) ?? opponents[0];
  if (!partner) return null;

  const submit = async () => {
    const draft: TradeDraft = {
      responderId: partner.id,
      offerCash: Math.max(0, Math.floor(offerCash)),
      offerProperties: offerProps,
      offerJailCards: offerJail,
      requestCash: Math.max(0, Math.floor(requestCash)),
      requestProperties: requestProps,
      requestJailCards: requestJail,
    };
    if (counterMode && active) {
      if (await onIntent({ type: 'COUNTER_TRADE', draft })) setCounterMode(false);
    } else if (await onIntent({ type: 'PROPOSE_TRADE', draft })) onCloseCreate();
  };

  const toggle = (list: number[], set: (v: number[]) => void, idx: number) =>
    set(list.includes(idx) ? list.filter((i) => i !== idx) : [...list, idx]);

  const column = (
    who: PublicPlayer,
    label: string,
    cash: number,
    setCash: (n: number) => void,
    jail: number,
    setJail: (n: number) => void,
    picked: number[],
    setPicked: (v: number[]) => void
  ) => (
    <div className="flex min-w-0 flex-col gap-2.5 border-3 border-ink bg-white p-3">
      <div className="flex items-center gap-2 font-black">
        <PlayerToken player={who} size={24} />
        {label}
      </div>
      <label className="flex items-center gap-2 text-sm font-bold">
        现金
        <span className="flex flex-1 items-center border-2 border-ink">
          <span className="pl-2 font-mono">$</span>
          <input
            type="number"
            min={0}
            max={who.cash}
            value={cash}
            onChange={(e) => setCash(Math.min(who.cash, Math.max(0, Number(e.target.value) || 0)))}
            className="w-full min-w-0 bg-transparent px-1.5 py-1 font-mono font-bold outline-none"
          />
        </span>
      </label>
      {who.getOutOfJailCards > 0 && (
        <label className="flex items-center gap-2 text-sm font-bold">
          出狱卡
          <input
            type="number"
            min={0}
            max={who.getOutOfJailCards}
            value={jail}
            onChange={(e) => setJail(Math.min(who.getOutOfJailCards, Math.max(0, Number(e.target.value) || 0)))}
            className="w-16 border-2 border-ink px-1.5 py-1 font-mono font-bold outline-none"
          />
        </label>
      )}
      <div className="flex max-h-56 flex-col gap-1.5 overflow-y-auto pr-1">
        {ownedTileIndices(state, who.id).map((idx) => {
          const t = map.tiles[idx];
          if (!t) return null;
          const locked = Boolean(t.district && districtHasHouses(state, map, t.district));
          const on = picked.includes(idx);
          const band = districtColor(map, t);
          return (
            <button
              key={idx}
              type="button"
              disabled={locked}
              onClick={() => toggle(picked, setPicked, idx)}
              aria-pressed={on}
              className={`flex items-center gap-2 border-2 border-ink px-2 py-1 text-left text-sm font-bold disabled:opacity-40 ${
                on ? 'bg-brand-yellow' : 'bg-white'
              }`}
            >
              <span className="h-3.5 w-3.5 shrink-0 border-2 border-ink" style={{ background: band ?? '#fff' }} aria-hidden="true" />
              <span className="truncate">{t.name}</span>
              <span className="ml-auto shrink-0 font-mono text-[11px]">
                {locked ? '有房' : state.properties[idx]?.mortgaged ? '已押' : formatMoney(t.price ?? 0)}
              </span>
            </button>
          );
        })}
        {ownedTileIndices(state, who.id).length === 0 && <div className="text-sm font-bold opacity-60">没有地产</div>}
      </div>
    </div>
  );

  const empty =
    offerCash === 0 && requestCash === 0 && offerProps.length === 0 && requestProps.length === 0 && offerJail === 0 && requestJail === 0;

  return (
    <Modal
      kicker={counterMode ? '还价' : '发起交易'}
      title="谈一笔交易"
      width="max-w-2xl"
      onClose={counterMode ? () => setCounterMode(false) : onCloseCreate}
      footer={
        <>
          <Btn onClick={counterMode ? () => setCounterMode(false) : onCloseCreate}>取消</Btn>
          <Btn tone="pink" disabled={empty} onClick={submit}>
            {counterMode ? '发出还价' : '发出提议'}
          </Btn>
        </>
      }
    >
      {!counterMode && (
        <div className="mb-3 flex flex-wrap gap-2">
          {opponents.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => {
                setTargetId(p.id);
                setRequestProps([]);
                setRequestCash(0);
                setRequestJail(0);
              }}
              aria-pressed={p.id === partner.id}
              className={`press flex items-center gap-2 border-3 border-ink px-2.5 py-1.5 font-black shadow-hard-xs ${
                p.id === partner.id ? 'bg-ink text-brand-yellow' : 'bg-white'
              }`}
            >
              <PlayerToken player={p} size={22} />
              {p.name}
            </button>
          ))}
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        {column(me, '你给出', offerCash, setOfferCash, offerJail, setOfferJail, offerProps, setOfferProps)}
        {column(partner, `你想要 ${partner.name} 的`, requestCash, setRequestCash, requestJail, setRequestJail, requestProps, setRequestProps)}
      </div>
    </Modal>
  );
}
