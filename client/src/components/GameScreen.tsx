import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, LogOut, Minus, Plus, Scan } from 'lucide-react';
import type { ChatMessage, ClientIntent, PublicRoomState } from '@rento/shared';
import type { CompiledMap } from '@rento/shared/map';
import { computeGeometry } from '../lib/layout';
import { managePerms } from '../lib/rules';
import { describeHouseRules, roomHouseRules } from '../lib/houseRules';
import { formatMoney } from '../lib/theme';
import { useGameEvents } from '../hooks/useGameEvents';
import { useGameSounds } from '../hooks/useGameSounds';
import { SoundControl } from './SoundControl';
import { Board, type StageMode, type StagePart } from './Board';
import { Stage } from './Stage';
import { PlayerList } from './PlayerPanel';
import { ActionBar } from './ActionBar';
import { ChatAndLog } from './ChatAndLog';
import { AuctionModal } from './AuctionModal';
import { TradeModal } from './TradeModal';
import { PropertyModal } from './PropertyModal';
import { GameOverModal } from './GameOverModal';
import { Modal } from './ui';

interface GameScreenProps {
  state: PublicRoomState;
  map: CompiledMap;
  chats: ChatMessage[];
  connected: boolean;
  /** Last measured round trip to the server, null while unknown. */
  latencyMs: number | null;
  sendIntent: (intent: ClientIntent) => Promise<boolean>;
  sendChat: (text: string) => void;
  onLeave: () => void;
}

export function GameScreen({ state, map, chats, connected, latencyMs, sendIntent, sendChat, onLeave }: GameScreenProps) {
  const [propertyOpen, setPropertyOpen] = useState(false);
  const [tradeOpen, setTradeOpen] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [hoverOption, setHoverOption] = useState<number | null>(null);
  const [stageOnBoard, setStageOnBoard] = useState<StageMode | null>(null);
  const [now, setNow] = useState(Date.now());
  const [zoom, setZoom] = useState(1);

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (state.phase !== 'CHOOSING_PATH') setHoverOption(null);
  }, [state.phase]);

  const geometry = useMemo(() => computeGeometry(map), [map]);
  const events = useGameEvents(state, map);
  const me = state.players.find((p) => p.id === state.youPlayerId);
  const current = state.players[state.currentPlayerIndex];
  const isMyTurn = Boolean(me && current && me.id === current.id);
  const perms = managePerms(state, me?.id, map);
  const countdownSec = state.turnEndsAt !== null ? Math.max(0, Math.ceil((state.turnEndsAt - now) / 1000)) : null;
  useGameSounds(state, me?.id, chats, countdownSec, isMyTurn && !me?.autoPilot && state.phase !== 'MOVING');
  // One action at a time: on a slow line nothing changes for seconds after a click, and a second
  // click would arrive after the game has moved on (e.g. roll again after doubles).
  const [sending, setSending] = useState(false);
  const sendingRef = useRef(false);
  const intent = useCallback(
    (i: ClientIntent) => {
      if (sendingRef.current) return;
      sendingRef.current = true;
      setSending(true);
      void sendIntent(i).finally(() => {
        sendingRef.current = false;
        setSending(false);
      });
    },
    [sendIntent]
  );
  const onStagePlacement = useCallback((m: StageMode | null) => setStageOnBoard(m), []);

  const rollKey = useMemo(() => {
    for (let i = state.logs.length - 1; i >= 0; i--) if (state.logs[i].type === 'ROLL') return state.logs[i].id;
    return 'none';
  }, [state.logs]);

  const turnLabel = state.phase === 'GAME_OVER' ? '对局结束' : isMyTurn ? '轮到你了' : `${current?.name ?? ''} 的回合`;
  const hint =
    state.phase === 'CHOOSING_PATH' && state.pendingMove
      ? isMyTurn
        ? `走 ${state.pendingMove.steps} 步 · 点号码选落点`
        : `${current?.name ?? ''} 在选路`
      : null;

  const renderStage = useCallback(
    (part: StagePart) => (
      <Stage state={state} countdownSec={countdownSec} turnLabel={turnLabel} layout={part} rollKey={rollKey} hint={hint} />
    ),
    [state, countdownSec, turnLabel, rollKey, hint]
  );

  const leave = () => {
    if (state.phase === 'GAME_OVER' || window.confirm('确定离开这局吗？')) onLeave();
  };

  return (
    <div className="flex min-h-screen flex-col xl:h-screen xl:overflow-hidden">
      <header className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 px-6 pb-2 pt-4">
        <h1
          className="text-stroke -rotate-3 truncate font-display text-[44px] leading-none text-brand-yellow"
          style={{ textShadow: '4px 4px 0 #111' }}
        >
          {map.name}
        </h1>
        <span className="whitespace-nowrap bg-ink px-2.5 py-1.5 font-mono text-sm font-bold text-white">
          第 {state.round} 回合{state.settings.turnLimit > 0 ? ` / ${state.settings.turnLimit}` : ''}
        </span>
        {(state.settings.goalNetWorth ?? 0) > 0 && (
          <span className="whitespace-nowrap border-3 border-ink bg-brand-yellow px-2.5 py-1 font-mono text-sm font-bold text-ink">
            目标身家 {formatMoney(state.settings.goalNetWorth ?? 0)}
          </span>
        )}
        <LatencyChip connected={connected} latencyMs={latencyMs} />
        <div className="ml-auto flex gap-2.5">
          <div className="mr-3 hidden md:flex">
            {[
              { label: '缩小', icon: Minus, fn: () => setZoom((z) => Math.max(1, +(z - 0.25).toFixed(2))), off: zoom <= 1 },
              { label: '适应窗口', icon: Scan, fn: () => setZoom(1), off: zoom === 1 },
              { label: '放大', icon: Plus, fn: () => setZoom((z) => Math.min(2.2, +(z + 0.25).toFixed(2))), off: zoom >= 2.2 },
            ].map(({ label, icon: Icon, fn, off }, i) => (
              <button
                key={label}
                type="button"
                aria-label={label}
                title={label}
                onClick={fn}
                disabled={off}
                className={`grid h-11 w-11 place-items-center border-3 border-ink bg-white disabled:text-ink/35 ${i > 0 ? '-ml-[3px]' : ''}`}
              >
                <Icon className="h-5 w-5" strokeWidth={2.8} />
              </button>
            ))}
          </div>
          <SoundControl />
          <button
            type="button"
            onClick={() => setRulesOpen(true)}
            aria-label="规则"
            className="press grid h-11 w-11 place-items-center border-3 border-ink bg-white shadow-hard-sm"
          >
            <BookOpen className="h-5 w-5" strokeWidth={2.8} />
          </button>
          <button
            type="button"
            onClick={leave}
            aria-label="离开房间"
            className="press grid h-11 w-11 place-items-center border-3 border-ink bg-brand-red shadow-hard-sm"
          >
            <LogOut className="h-5 w-5" strokeWidth={2.8} />
          </button>
        </div>
      </header>
      {!connected && (
        <div role="status" className="hazard mx-6 mb-2 flex shrink-0 flex-wrap items-center gap-2 border-3 border-ink px-3 py-2 shadow-hard-xs">
          <span className="bg-ink px-2 py-0.5 text-base font-black text-brand-yellow">网络断开，正在重连…</span>
          <span className="border-2 border-ink bg-white px-2 py-0.5 text-sm font-black text-ink">
            你的回合倒计时照常走，超时会自动托管；连上后自动接回
          </span>
        </div>
      )}

      <div className="flex min-h-0 flex-1 flex-col gap-5 px-4 pb-4 xl:flex-row xl:pl-3 xl:pr-6">
        <main className="relative h-[70vh] min-h-[420px] min-w-0 xl:h-auto xl:flex-1">
          <Board
            state={state}
            map={map}
            geometry={geometry}
            me={me}
            events={events}
            hoverOption={hoverOption}
            setHoverOption={setHoverOption}
            onIntent={intent}
            onStagePlacement={onStagePlacement}
            renderStage={renderStage}
            perms={perms}
            zoom={zoom}
          />
        </main>

        <aside className="thin-scrollbar flex w-full shrink-0 flex-col gap-4 overflow-y-auto pb-2 pr-2 pt-2 xl:w-[384px]">
          {!stageOnBoard && (
            <Stage state={state} countdownSec={countdownSec} turnLabel={turnLabel} layout="sidebar" rollKey={rollKey} hint={hint} />
          )}
          <PlayerList state={state} map={map} money={events.money} />
          <ActionBar
            state={state}
            map={map}
            me={me}
            onIntent={intent}
            sending={sending}
            onOpenProperties={() => setPropertyOpen(true)}
            onOpenTrade={() => setTradeOpen(true)}
            hoverOption={hoverOption}
            setHoverOption={setHoverOption}
          />
          <ChatAndLog logs={state.logs} chats={chats} onSendChat={sendChat} meId={me?.id} />
        </aside>
      </div>

      <AuctionModal state={state} map={map} onIntent={intent} />
      <TradeModal state={state} map={map} isCreateOpen={tradeOpen} onCloseCreate={() => setTradeOpen(false)} onIntent={sendIntent} />
      <PropertyModal state={state} map={map} isOpen={propertyOpen} onClose={() => setPropertyOpen(false)} onIntent={intent} />
      <GameOverModal state={state} map={map} onIntent={intent} onLeave={onLeave} />
      {rulesOpen && <RulesModal map={map} state={state} onClose={() => setRulesOpen(false)} />}
    </div>
  );
}

function RulesModal({ map, state, onClose }: { map: CompiledMap; state: PublicRoomState; onClose: () => void }) {
  const r = map.rules;
  const village = describeHouseRules(roomHouseRules(state, map), { passStartBonus: r.passStartBonus, jackpot: state.settings.freeParkingJackpot });
  const rows: [string, string][] = [
    ['岔路', '掷完骰子能走到不同格子时，自己选落点；不能掉头'],
    ['单行道', '黄色箭头指明方向；没有箭头的路两头都能走'],
    ['收费站', '路过和停下都要交过路费'],
    ...(map.tiles.some((t) => t.passToll)
      ? ([['咽喉要道', '色条上带黄黑斜纹的地产：有主后别人路过要付地主过路费，集齐全区翻倍；停下照常收租']] as [string, string][])
      : []),
    ['入狱', `最多关 ${r.maxJailTurns} 回合；保释金 ${formatMoney(r.jailBail)}，或掷出豹子出狱`],
    ['豹子', '两颗骰子点数相同，再掷一次；连续三次直接入狱'],
    [
      '胜负',
      [
        (state.settings.goalNetWorth ?? 0) > 0
          ? `自己回合结束时身家达到 ${formatMoney(state.settings.goalNetWorth ?? 0)} 立即获胜`
          : '',
        state.settings.turnLimit > 0 ? `第 ${state.settings.turnLimit} 回合结束时身家最高者胜` : '',
        '只剩一位没破产的玩家时也直接获胜',
      ]
        .filter(Boolean)
        .join('；'),
    ],
  ];
  const list = (items: [string, string][], tone: string) => (
    <dl className="flex flex-col gap-2">
      {items.map(([k, v]) => (
        <div key={k} className={`flex gap-3 border-3 border-ink px-3 py-2 ${tone}`}>
          <dt className="w-20 shrink-0 font-black">{k}</dt>
          <dd className="text-sm font-bold">{v}</dd>
        </div>
      ))}
    </dl>
  );
  return (
    <Modal title="规则速查" kicker={map.name} onClose={onClose}>
      <div className="mb-1.5 inline-block -rotate-1 bg-ink px-2 py-0.5 text-sm font-black text-brand-yellow">本局村规</div>
      {list(village, 'bg-brand-yellow')}
      <div className="mb-1.5 mt-4 text-sm font-black">基本规则</div>
      {list(rows, 'bg-white')}
    </Modal>
  );
}

/** Round trip to the server, so a laggy game reads as the network, not as a frozen page. */
function LatencyChip({ connected, latencyMs }: { connected: boolean; latencyMs: number | null }) {
  if (!connected) return <span className="whitespace-nowrap border-3 border-ink bg-brand-red px-2 py-1 text-sm font-black text-white">已断线</span>;
  if (latencyMs === null) return null;
  const tone = latencyMs < 400 ? 'bg-brand-lime text-ink' : latencyMs < 1500 ? 'bg-brand-yellow text-ink' : 'bg-brand-red text-white';
  const text = latencyMs < 1000 ? `${latencyMs} ms` : `${(latencyMs / 1000).toFixed(1)} 秒`;
  return (
    <span
      className={`whitespace-nowrap border-3 border-ink px-2 py-1 font-mono text-sm font-bold ${tone}`}
      title="到服务器来回一次的时间，每 5 秒测一次"
    >
      延迟 {text}
    </span>
  );
}
