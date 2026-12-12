import { Building2, Handshake } from 'lucide-react';
import type { ClientIntent, PublicPlayer, PublicRoomState } from '@rento/shared';
import type { CompiledMap } from '@rento/shared/map';
import { BRAND, formatMoney, stripEmoji } from '../lib/theme';
import { describeLanding, districtColor, upgradePreview } from '../lib/rules';
import { SKIP_UPGRADE_INTENT, UPGRADE_INTENT, isUpgradePending, roomHouseRules } from '../lib/houseRules';
import { Btn } from './ui';

interface ActionBarProps {
  state: PublicRoomState;
  map: CompiledMap;
  me: PublicPlayer | undefined;
  onIntent: (intent: ClientIntent) => void;
  /** An action is on its way to the server: the buttons wait for its answer. */
  sending?: boolean;
  onOpenProperties: () => void;
  onOpenTrade: () => void;
  hoverOption: number | null;
  setHoverOption: (i: number | null) => void;
}

/** The big tilted primary button of B′. */
function HeroButton({
  label,
  sub,
  tone = 'pink',
  disabled,
  onClick,
}: {
  label: string;
  sub?: string;
  tone?: 'pink' | 'yellow' | 'lime' | 'red';
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <Btn
      tone={tone}
      size="xl"
      disabled={disabled}
      onClick={onClick}
      className="w-full -rotate-[1.5deg] !justify-between"
    >
      <span className="font-display text-[40px] leading-none">{label}</span>
      {sub && <span className="font-mono text-xl font-bold">{sub}</span>}
    </Btn>
  );
}

export function ActionBar({
  state,
  map,
  me,
  onIntent,
  sending = false,
  onOpenProperties,
  onOpenTrade,
  hoverOption,
  setHoverOption,
}: ActionBarProps) {
  const current = state.players[state.currentPlayerIndex];
  const isMyTurn = Boolean(me && current && me.id === current.id);
  const inDebt =
    state.phase === 'ACTION_PENDING' && state.pendingAction === 'DEBT_SETTLEMENT' && state.debt?.debtorId === me?.id;
  const canTradeNow = isMyTurn && (state.phase === 'ROLLING' || state.phase === 'TURN_END' || inDebt);
  const bail = map.rules.jailBail;
  const send = (intent: ClientIntent) => onIntent(intent);
  const hr = roomHouseRules(state, map);
  const upgrading = isUpgradePending(state) && state.pendingTileIndex !== null;

  let body: JSX.Element;

  if (!me || me.bankrupt) {
    body = <Waiting text={me?.bankrupt ? '你已破产，观战中' : '观战中'} />;
  } else if (inDebt && state.debt) {
    const short = state.debt.amount - me.cash;
    body = (
      <div className="flex flex-col gap-3">
        <div className="border-3 border-ink bg-brand-red px-3 py-2.5">
          <div className="text-xs font-black">欠款 · {stripEmoji(state.debt.reason)}</div>
          <div className="font-mono text-2xl font-bold">{formatMoney(state.debt.amount)}</div>
          {short > 0 && <div className="text-xs font-black">还差 {formatMoney(short)}：卖房或抵押地产凑钱</div>}
        </div>
        <HeroButton
          label="还债"
          sub={formatMoney(state.debt.amount)}
          tone="yellow"
          disabled={me.cash < state.debt.amount}
          onClick={() => send({ type: 'SETTLE_DEBT' })}
        />
        <Btn tone="white" onClick={() => send({ type: 'DECLARE_BANKRUPTCY' })}>
          宣告破产
        </Btn>
      </div>
    );
  } else if (isMyTurn && state.phase === 'ROLLING' && me.inJail) {
    body = (
      <div className="flex flex-col gap-3">
        <HeroButton label="掷骰越狱" sub={`${me.jailTurns + 1}/${map.rules.maxJailTurns}`} tone="yellow" onClick={() => send({ type: 'ROLL_DICE' })} />
        <div className="grid grid-cols-2 gap-2.5">
          <Btn disabled={me.cash < bail} onClick={() => send({ type: 'PAY_JAIL_BAIL' })}>
            保释 {formatMoney(bail)}
          </Btn>
          <Btn disabled={me.getOutOfJailCards <= 0} onClick={() => send({ type: 'USE_JAIL_CARD' })}>
            出狱卡 ×{me.getOutOfJailCards}
          </Btn>
        </div>
      </div>
    );
  } else if (isMyTurn && state.phase === 'ROLLING') {
    body = <HeroButton label="掷骰子!" tone="yellow" onClick={() => send({ type: 'ROLL_DICE' })} />;
  } else if (state.phase === 'CHOOSING_PATH' && state.pendingMove) {
    const pm = state.pendingMove;
    const diceTotal = state.lastDice ? state.lastDice[0] + state.lastDice[1] : pm.steps;
    body = (
      <div className="flex flex-col gap-2.5">
        <div className="flex items-baseline justify-between">
          <div className="text-2xl font-black leading-none">{isMyTurn ? '选个落点' : `${current?.name ?? ''} 在选路`}</div>
          <div className="font-mono text-sm font-bold">走 {pm.steps} 步</div>
        </div>
        <div
          className="thin-scrollbar -mr-1 flex max-h-[min(340px,36vh)] flex-col gap-2 overflow-y-auto pb-1.5 pr-2"
          onMouseLeave={() => setHoverOption(null)}
        >
          {pm.options.map((o, i) => {
            const t = map.tiles[o.to];
            if (!t) return null;
            const preview = describeLanding(state, map, o.to, current, diceTotal);
            const band = districtColor(map, t);
            const hovered = hoverOption === i;
            return (
              <button
                key={`${o.to}-${i}`}
                type="button"
                disabled={!isMyTurn}
                onMouseEnter={() => setHoverOption(i)}
                onFocus={() => setHoverOption(i)}
                onBlur={() => setHoverOption(null)}
                onClick={() => send({ type: 'CHOOSE_PATH', optionIndex: i })}
                className={`press flex items-stretch border-3 border-ink text-left shadow-hard-sm disabled:cursor-default ${
                  hovered ? 'bg-brand-pink' : 'bg-white'
                }`}
              >
                <span
                  className="grid w-11 shrink-0 place-items-center border-r-3 border-ink font-latin text-2xl"
                  style={{ background: hovered ? BRAND.yellow : BRAND.yellow }}
                >
                  {i + 1}
                </span>
                {band && <span className="w-2 shrink-0 border-r-3 border-ink" style={{ background: band }} aria-hidden="true" />}
                <span className="flex min-w-0 flex-1 flex-col justify-center px-3 py-1.5">
                  <span className="flex items-center gap-2">
                    <span className="truncate font-black">{t.name}</span>
                    {i === 0 && <span className="shrink-0 bg-ink px-1 text-[10px] font-black text-white">默认</span>}
                  </span>
                  <span className="mt-0.5 flex flex-wrap gap-x-2 text-[12px] font-bold">
                    <span
                      className={
                        preview.tone === 'bad' ? 'bg-brand-red px-1' : preview.tone === 'good' ? 'bg-brand-lime px-1' : ''
                      }
                    >
                      {preview.label}
                    </span>
                    {o.passesStart && pm.collectStart && <span>过起点 +{formatMoney(map.rules.passStartBonus)}</span>}
                    {o.tollTotal > 0 && <span>过路费 -{formatMoney(o.tollTotal)}</span>}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
        {isMyTurn && <div className="text-xs font-bold">也可以直接点地图上的号码。超时走默认路线。</div>}
      </div>
    );
  } else if (isMyTurn && state.phase === 'ACTION_PENDING' && state.pendingAction === 'BUY_OR_AUCTION' && state.pendingTileIndex !== null) {
    const tile = map.tiles[state.pendingTileIndex];
    const price = tile?.price ?? 0;
    const band = districtColor(map, tile);
    body = (
      <div className="flex flex-col gap-3">
        <div className="flex items-center gap-2 text-sm font-black">
          {band && <span className="h-4 w-4 border-2 border-ink" style={{ background: band }} aria-hidden="true" />}
          {tile?.name}
          {me.cash < price && <span className="bg-brand-red px-1 text-[11px]">现金不够</span>}
        </div>
        <HeroButton label="买下！" sub={formatMoney(price)} disabled={me.cash < price} onClick={() => send({ type: 'BUY_PROPERTY' })} />
        <Btn onClick={() => send({ type: 'DECLINE_PROPERTY' })}>{hr.auctionOnDecline ? '不买，拍卖' : '不买'}</Btn>
      </div>
    );
  } else if (isMyTurn && upgrading && state.pendingTileIndex !== null) {
    const tile = map.tiles[state.pendingTileIndex];
    const up = upgradePreview(state, map, state.pendingTileIndex);
    const band = districtColor(map, tile);
    const short = up ? me.cash < up.cost : true;
    body = (
      <div className="flex flex-col gap-3">
        <div className="flex items-center gap-2 text-sm font-black">
          {band && <span className="h-4 w-4 border-2 border-ink" style={{ background: band }} aria-hidden="true" />}
          {tile?.name}
          <span className="bg-ink px-1 text-[11px] text-brand-yellow">自己的地</span>
          {short && <span className="bg-brand-red px-1 text-[11px]">现金不够</span>}
        </div>
        {up && (
          <div className="grid grid-cols-2 border-3 border-ink bg-white text-center">
            <div className="border-r-3 border-ink px-2 py-1.5">
              <div className="text-[11px] font-black">房子</div>
              <div className="text-lg font-black leading-tight">
                {up.from} <span aria-hidden="true">→</span> {up.to}
              </div>
            </div>
            <div className="px-2 py-1.5">
              <div className="text-[11px] font-black">租金</div>
              <div className="font-mono text-lg font-bold leading-tight">
                {formatMoney(up.rentBefore)} <span aria-hidden="true">→</span>{' '}
                <span className="bg-brand-lime px-0.5">{formatMoney(up.rentAfter)}</span>
              </div>
            </div>
          </div>
        )}
        <HeroButton
          label={up?.toHotel ? '升级酒店' : '加盖一栋'}
          sub={formatMoney(up?.cost ?? 0)}
          tone="lime"
          disabled={short}
          onClick={() => send(UPGRADE_INTENT)}
        />
        <Btn onClick={() => send(SKIP_UPGRADE_INTENT)}>不盖</Btn>
      </div>
    );
  } else if (isMyTurn && state.phase === 'TURN_END') {
    body = me.rolledDoublesThisTurn && !me.inJail ? (
      <HeroButton label="再掷一次" sub="豹子" tone="yellow" onClick={() => send({ type: 'ROLL_DICE' })} />
    ) : (
      <HeroButton label="结束回合" tone="lime" onClick={() => send({ type: 'END_TURN' })} />
    );
  } else {
    const who = current?.name ?? '';
    const text =
      state.phase === 'AUCTION'
        ? '拍卖进行中'
        : state.phase === 'TRADING'
        ? '交易谈判中'
        : state.phase === 'MOVING'
        ? `${who} 移动中`
        : upgrading
        ? `${who} 在考虑加盖`
        : state.phase === 'ACTION_PENDING' && state.pendingAction === 'DEBT_SETTLEMENT'
        ? `${state.players.find((p) => p.id === state.debt?.debtorId)?.name ?? who} 在凑钱还债`
        : state.phase === 'ACTION_PENDING'
        ? `${who} 在考虑买不买`
        : `等 ${who} 行动`;
    body = <Waiting text={text} />;
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="relative" aria-busy={sending}>
        {body}
        {sending && (
          <div className="absolute inset-0 grid place-items-center bg-paper/75 text-lg font-black" role="status">
            发送中…
          </div>
        )}
      </div>
      <div className="grid grid-cols-2 gap-2.5">
        <Btn size="sm" onClick={onOpenProperties}>
          <Building2 className="h-4 w-4" strokeWidth={2.6} />
          我的地产
        </Btn>
        <Btn size="sm" disabled={!canTradeNow} onClick={onOpenTrade} title={canTradeNow ? undefined : '轮到你时才能发起交易'}>
          <Handshake className="h-4 w-4" strokeWidth={2.6} />
          发起交易
        </Btn>
      </div>
    </div>
  );
}

function Waiting({ text }: { text: string }) {
  return (
    <div className="flex min-h-[80px] items-center justify-center border-3 border-dashed border-ink bg-white/60 px-4 text-center text-lg font-black">
      {text}
    </div>
  );
}
