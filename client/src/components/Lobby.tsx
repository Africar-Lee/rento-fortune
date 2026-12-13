import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Bot, Check, Copy, Crown, Eye, EyeOff, LogOut, Map as MapIcon, Play, UserPlus, Users, X } from 'lucide-react';
import type { AccountInfo, HeldSeat, MapSummary, PublicRoomState, RoomListing, RoomSettingsPatch, RoomVisibility } from '@rento/shared';
import type { CompiledMap, MapDef } from '@rento/shared/map';
import { clearTestMap, loadTestMap } from '../lib/testMap';
import { BUILD_MODE_LABEL, buildRuleText, houseRulesPatch, levelLabel, roomHouseRules, type HouseRules } from '../lib/houseRules';
import { PLAYER_COLORS, TOKEN_SHAPES, TOKEN_SHAPE_LABELS, districtTint, formatMoney, playerGlyph, type TokenShape } from '../lib/theme';
import { Btn, PlayerToken, TokenGlyph } from './ui';
import { MiniMap } from './MiniMap';
import { Title } from './Title';
import { AccountMenu } from './AccountMenu';
import { SoundControl } from './SoundControl';

const MAX_PLAYERS = 6;

interface TokenPayload {
  avatarColor: string;
  avatarIcon: string;
}

interface LobbyProps {
  account: AccountInfo;
  roomState: PublicRoomState | null;
  map: CompiledMap | null;
  mapSummaries: MapSummary[];
  roomList: RoomListing[];
  /** Seats the account holds in other rooms (another tab or device, autopilot, or left). */
  heldSeats: HeldSeat[];
  connected: boolean;
  onCreateRoom: (payload: TokenPayload & { settings?: RoomSettingsPatch; customMap?: MapDef }) => Promise<boolean>;
  onJoinRoom: (payload: TokenPayload & { roomCode: string }) => Promise<boolean>;
  onAddAI: () => void;
  onRemovePlayer: (playerId: string) => void;
  onUpdateSettings: (settings: RoomSettingsPatch) => void;
  onStartGame: () => void;
  onLeaveRoom: () => void;
  onLogout: () => void;
  onAccountChange: (account: AccountInfo) => void;
}

const PHASE_LABEL: Record<RoomListing['phase'], string> = { WAITING: '等待中', PLAYING: '进行中', GAME_OVER: '已结束' };

/** What is going on with a seat the account holds elsewhere, for the lobby banner. */
function heldSeatStatus(seat: HeldSeat): { title: string; hint: string } {
  if (seat.phase === 'WAITING') {
    return {
      title: `「${seat.roomName}」还在等人`,
      hint: seat.elsewhere ? '你在另一个页面或设备上开着它；回到房间会把座位接到这里。' : '你的座位还留着。',
    };
  }
  const where = `「${seat.roomName}」第 ${seat.round} 回合`;
  if (seat.elsewhere) return { title: `${where}，在另一个页面或设备上开着`, hint: '回到对局会把座位接到这里，另一处会下线。' };
  if (seat.autoPilot) return { title: `${where}，托管正在替你打`, hint: seat.left ? '你离开了这局，座位还在。回到对局立刻接回。' : '回到对局立刻接回托管。' };
  return { title: `${where}，你的座位空着`, hint: '回到对局接着打。' };
}

/** One row of the public room list. */
function RoomRow({ room, held, disabled, onJoin }: { room: RoomListing; held?: HeldSeat; disabled: boolean; onJoin: () => void }) {
  const seated = room.humans + room.ai;
  const full = seated >= room.maxPlayers;
  const canJoin = room.phase === 'WAITING' && !full;
  return (
    <li className="flex items-center gap-4 border-3 border-ink bg-white p-3 shadow-hard-sm">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate text-lg font-black leading-tight">{room.name}</span>
          <span
            className={`shrink-0 border-2 border-ink px-1.5 text-xs font-black ${
              room.phase === 'WAITING' ? 'bg-brand-lime' : room.phase === 'PLAYING' ? 'bg-brand-yellow' : 'bg-[#DADADA]'
            }`}
          >
            {PHASE_LABEL[room.phase]}
            {room.phase === 'PLAYING' && ` 第 ${room.round} 回合`}
          </span>
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-sm font-bold">
          <span>房主 {room.hostName}</span>
          <span>{room.mapName}</span>
          <span className="inline-flex items-center gap-1 font-mono">
            <Users className="h-3.5 w-3.5" strokeWidth={3} />
            {room.humans} 人{room.ai > 0 ? ` + ${room.ai} 电脑` : ''} / {room.maxPlayers}
          </span>
          <span className="font-mono text-ink/60">{room.roomCode}</span>
        </div>
      </div>
      {held && room.phase !== 'GAME_OVER' ? (
        <Btn tone="pink" size="sm" disabled={disabled} onClick={onJoin} aria-label={`回到 ${room.name}`}>
          {room.phase === 'WAITING' ? '回到房间' : '回到对局'}
        </Btn>
      ) : canJoin ? (
        <Btn tone="yellow" size="sm" disabled={disabled} onClick={onJoin} aria-label={`加入 ${room.name}`}>
          加入
        </Btn>
      ) : (
        <span className="shrink-0 text-sm font-black text-ink/55">{room.phase === 'WAITING' ? '已满' : '不能中途加入'}</span>
      )}
    </li>
  );
}

const ON_OFF = [
  { value: true, label: '开' },
  { value: false, label: '关' },
];

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm font-black">{label}</span>
      {children}
    </div>
  );
}

function RuleRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-sm font-black">{label}</span>
      <div className="w-[214px] shrink-0">{children}</div>
    </div>
  );
}

/**
 * A row of mutually exclusive options. The lines are the ink background showing through 3px gaps,
 * so every option keeps all four edges. When the options do not fit on one line they split
 * evenly over two, and the last one stretches over any empty cell.
 */
function Segmented<T extends string | number | boolean>({
  value,
  options,
  onChange,
  disabled,
  compact,
}: {
  value: T;
  options: { value: T; label: string; sub?: string }[];
  onChange: (v: T) => void;
  disabled?: boolean;
  compact?: boolean;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const [twoRows, setTwoRows] = useState(false);
  const labels = options.map((o) => o.label).join('\u0000');

  useLayoutEffect(() => {
    const box = boxRef.current;
    const measure = measureRef.current;
    if (!box || !measure) return;
    // The hidden row holds every label at its natural width: one line fits if it does.
    const check = () => setTwoRows(options.length > 2 && measure.scrollWidth > box.clientWidth);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(box);
    return () => ro.disconnect();
  }, [labels, compact]);

  const n = options.length;
  const cols = twoRows ? Math.ceil(n / 2) : n;
  const spare = cols * Math.ceil(n / cols) - n;
  const cell = compact ? 'min-h-[34px] px-1.5 text-[13px]' : 'min-h-[40px] px-2.5 text-sm';

  return (
    <div className="relative">
      <div
        ref={boxRef}
        role="radiogroup"
        className="grid gap-[3px] border-3 border-ink bg-ink"
        style={{ gridTemplateColumns: `repeat(${cols}, minmax(max-content, 1fr))` }}
      >
        {options.map((o, i) => {
          const on = o.value === value;
          return (
            <button
              key={String(o.value)}
              type="button"
              role="radio"
              aria-checked={on}
              disabled={disabled}
              onClick={() => onChange(o.value)}
              style={i === n - 1 && spare > 0 ? { gridColumn: `span ${spare + 1}` } : undefined}
              className={`flex flex-col items-center justify-center whitespace-nowrap font-black leading-tight disabled:cursor-default ${cell} ${
                on ? 'bg-ink text-brand-yellow' : disabled ? 'bg-white text-ink/50' : 'bg-white hover:bg-paper'
              }`}
            >
              {o.label}
              {o.sub && <span className="text-[10px] leading-none">{o.sub}</span>}
            </button>
          );
        })}
      </div>
      <div ref={measureRef} aria-hidden className="pointer-events-none invisible absolute left-0 top-0 flex h-0 gap-[3px] overflow-hidden whitespace-nowrap border-x-3 font-black">
        {options.map((o) => (
          <span key={String(o.value)} className={`shrink-0 ${cell}`}>
            {o.label}
          </span>
        ))}
      </div>
    </div>
  );
}

export function Lobby({
  account,
  roomState,
  map,
  mapSummaries,
  roomList,
  heldSeats,
  connected,
  onCreateRoom,
  onJoinRoom,
  onAddAI,
  onRemovePlayer,
  onUpdateSettings,
  onStartGame,
  onLeaveRoom,
  onLogout,
  onAccountChange,
}: LobbyProps) {
  const [roomCodeInput, setRoomCodeInput] = useState('');
  // Colours from before the palette change are no longer offered: fall back to the first one.
  const [color, setColor] = useState<string>(() => {
    const stored = localStorage.getItem('rento_color') ?? '';
    return (PLAYER_COLORS as readonly string[]).includes(stored) ? stored : PLAYER_COLORS[0];
  });
  const [shape, setShape] = useState<TokenShape>(() => {
    const s = localStorage.getItem('rento_shape');
    return (TOKEN_SHAPES as readonly string[]).includes(s ?? '') ? (s as TokenShape) : 'square';
  });
  const [roomName, setRoomName] = useState('');
  const [visibility, setVisibility] = useState<RoomVisibility>('public');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  // A map handed over from the editor's "试玩" button.
  const [testMap, setTestMap] = useState<MapDef | null>(() => loadTestMap());
  // The room's editor map, remembered so the host can switch back to it after trying a built-in map.
  const [customSummary, setCustomSummary] = useState<MapSummary | null>(null);

  useEffect(() => {
    const code = new URLSearchParams(window.location.search).get('room');
    if (code) setRoomCodeInput(code.toUpperCase());
  }, []);

  const remember = (k: string, v: string) => {
    try {
      localStorage.setItem(k, v);
    } catch {
      /* storage unavailable */
    }
  };

  const token = { avatarColor: color, avatarIcon: shape };

  const handleCreate = async () => {
    if (busy) return;
    setBusy(true);
    await onCreateRoom({ ...token, settings: { visibility, roomName: roomName.trim() || undefined } });
    setBusy(false);
  };

  const handleTestPlay = async () => {
    if (!testMap || busy) return;
    setBusy(true);
    // Test rooms are private: nobody else needs to see them in the list.
    const ok = await onCreateRoom({ ...token, settings: { visibility: 'private' }, customMap: testMap });
    if (ok) {
      for (let i = 0; i < 3; i++) onAddAI();
      clearTestMap();
      setTestMap(null);
    }
    setBusy(false);
  };

  useEffect(() => {
    if (!roomState || !map || map.id !== roomState.settings.mapId) return;
    if (mapSummaries.some((m) => m.id === map.id)) return;
    setCustomSummary({
      id: map.id,
      name: map.name,
      description: map.description,
      tileCount: map.tiles.length,
      districtCount: map.districts.length,
      junctionCount: map.junctionIds.length,
    });
  }, [roomState, map, mapSummaries]);

  const join = async (code: string) => {
    if (code.trim().length < 4 || busy) return;
    setBusy(true);
    await onJoinRoom({ ...token, roomCode: code.trim().toUpperCase() });
    setBusy(false);
  };

  /* ------------------------------------------------------------ */
  /* Home: create, join, room list                                 */
  /* ------------------------------------------------------------ */
  if (!roomState) {
    return (
      <div className="mx-auto flex min-h-screen max-w-[1240px] flex-col gap-6 px-6 py-6">
        <header className="flex items-center justify-between gap-4">
          <Title small />
          <div className="flex items-center gap-3">
            {!connected && <span className="bg-ink px-3 py-1.5 font-black text-brand-yellow">正在连接服务器</span>}
            <a href="/editor" className="press flex items-center gap-2 border-3 border-ink bg-white px-3 py-2 font-black shadow-hard-sm">
              <MapIcon className="h-5 w-5" strokeWidth={2.6} />
              地图编辑器
            </a>
            <SoundControl />
            <AccountMenu account={account} onLogout={onLogout} onAccountChange={onAccountChange} />
          </div>
        </header>

        {heldSeats
          .filter((seat) => seat.phase !== 'GAME_OVER')
          .map((seat) => {
            const { title, hint } = heldSeatStatus(seat);
            return (
              <div key={seat.roomCode} role="status" className="flex items-center gap-3 border-4 border-ink bg-brand-lime p-3 shadow-hard-lg">
                <div className="min-w-0 flex-1">
                  <div className="font-mono text-[11px] font-bold">你还在这局里 · 房间码 {seat.roomCode}</div>
                  <div className="truncate text-lg font-black leading-tight">{title}</div>
                  <div className="text-xs font-bold">{hint}</div>
                </div>
                <Btn tone="pink" disabled={!connected || busy} onClick={() => join(seat.roomCode)} className="shrink-0">
                  {seat.phase === 'WAITING' ? '回到房间' : '回到对局'}
                </Btn>
              </div>
            );
          })}

        {testMap && (
          <div className="flex items-center gap-3 border-4 border-ink bg-brand-yellow p-3 shadow-hard-lg">
            <div className="min-w-0 flex-1">
              <div className="font-mono text-[11px] font-bold">来自地图编辑器</div>
              <div className="truncate text-lg font-black leading-tight">试玩编辑器地图「{testMap.name}」</div>
              <div className="text-xs font-bold">开一个只有你的私密房间，自动加 3 个电脑。</div>
            </div>
            <Btn tone="pink" disabled={!connected || busy} onClick={handleTestPlay} className="shrink-0">
              <Play className="h-4 w-4" strokeWidth={3} />
              开房试玩
            </Btn>
            <button
              type="button"
              aria-label="不试玩了"
              onClick={() => {
                clearTestMap();
                setTestMap(null);
              }}
              className="press grid h-8 w-8 shrink-0 place-items-center border-2 border-ink bg-white"
            >
              <X className="h-4 w-4" strokeWidth={3} />
            </button>
          </div>
        )}

        <div className="grid flex-1 items-start gap-6 lg:grid-cols-[400px_1fr]">
          <div className="flex flex-col gap-5">
            {/* Create */}
            <section className="border-4 border-ink bg-paper shadow-hard-xl">
              <div className="flex flex-col gap-4 p-5">
                <h2 className="text-2xl font-black leading-none">开房间</h2>
                <Field label="棋子">
                  <div className="flex items-center gap-4">
                    <TokenGlyph color={color} shape={shape} glyph={playerGlyph(account.displayName)} size={56} />
                    <div className="flex flex-1 flex-col gap-2">
                      <div className="grid w-max grid-cols-6 gap-1.5" role="radiogroup" aria-label="颜色">
                        {PLAYER_COLORS.map((c) => (
                          <button
                            key={c}
                            type="button"
                            role="radio"
                            aria-checked={c === color}
                            aria-label={c}
                            onClick={() => {
                              setColor(c);
                              remember('rento_color', c);
                            }}
                            className={`h-7 w-7 border-3 border-ink ${c === color ? 'shadow-hard-xs ring-2 ring-ink ring-offset-2 ring-offset-paper' : ''}`}
                            style={{ background: c }}
                          />
                        ))}
                      </div>
                      <div className="grid w-max grid-cols-6 gap-1.5" role="radiogroup" aria-label="形状">
                        {TOKEN_SHAPES.map((sh) => (
                          <button
                            key={sh}
                            type="button"
                            role="radio"
                            aria-checked={sh === shape}
                            title={TOKEN_SHAPE_LABELS[sh]}
                            onClick={() => {
                              setShape(sh);
                              remember('rento_shape', sh);
                            }}
                            className={`grid h-8 w-8 place-items-center border-3 border-ink ${sh === shape ? 'bg-ink' : 'bg-white'}`}
                          >
                            <TokenGlyph color={sh === shape ? '#FFD60A' : '#FFFFFF'} shape={sh} glyph="" size={20} />
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </Field>
                <Field label="房间名">
                  <input
                    value={roomName}
                    maxLength={20}
                    onChange={(e) => setRoomName(e.target.value)}
                    placeholder={`${account.displayName} 的房间`}
                    className="border-3 border-ink bg-white px-3 py-2 text-base font-black outline-none placeholder:text-ink/35"
                  />
                </Field>
                <Field label="谁能看到">
                  <Segmented
                    value={visibility}
                    onChange={setVisibility}
                    options={[
                      { value: 'public', label: '公开：出现在房间列表' },
                      { value: 'private', label: '私密：凭房间码' },
                    ]}
                    compact
                  />
                </Field>
                <Btn tone="pink" size="lg" disabled={!connected || busy} onClick={handleCreate} className="w-full">
                  开个新房间
                </Btn>
              </div>
              <div className="flex gap-2 border-t-3 border-ink bg-white p-4">
                <input
                  value={roomCodeInput}
                  onChange={(e) => setRoomCodeInput(e.target.value.toUpperCase())}
                  onKeyDown={(e) => e.key === 'Enter' && join(roomCodeInput)}
                  maxLength={6}
                  placeholder="房间码"
                  aria-label="房间码"
                  className="min-w-0 flex-1 border-3 border-ink px-3 py-2 font-mono text-lg font-bold uppercase tracking-[0.2em] outline-none placeholder:tracking-normal placeholder:text-ink/35"
                />
                <Btn tone="yellow" disabled={!connected || roomCodeInput.trim().length < 4 || busy} onClick={() => join(roomCodeInput)}>
                  凭码加入
                </Btn>
              </div>
            </section>
          </div>

          {/* Room list */}
          <section className="flex min-h-[420px] flex-col border-4 border-ink bg-paper shadow-hard-xl">
            <div className="flex items-center justify-between border-b-3 border-ink bg-white px-5 py-3">
              <h2 className="text-2xl font-black leading-none">房间列表</h2>
              <span className="font-mono text-sm font-bold">{roomList.length} 个公开房间</span>
            </div>
            {!connected ? (
              <div className="grid flex-1 place-items-center p-8 text-center">
                <div>
                  <div className="text-xl font-black">还没连上服务器…</div>
                  <div className="mt-1 text-sm font-bold">连上后这里会列出大家的公开房间。网络慢时要多等一会儿。</div>
                </div>
              </div>
            ) : roomList.length === 0 ? (
              <div className="grid flex-1 place-items-center p-8 text-center">
                <div>
                  <div className="text-xl font-black">现在没有公开房间</div>
                  <div className="mt-1 text-sm font-bold">开一个，朋友就能在这里看到它。私密房间只能凭房间码进。</div>
                </div>
              </div>
            ) : (
              <ul className="flex flex-col gap-3 overflow-y-auto p-4" aria-label="公开房间">
                {roomList.map((r) => (
                  <RoomRow
                    key={r.roomCode}
                    room={r}
                    held={heldSeats.find((seat) => seat.roomCode === r.roomCode)}
                    disabled={!connected || busy}
                    onJoin={() => join(r.roomCode)}
                  />
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    );
  }

  /* ------------------------------------------------------------ */
  /* Waiting room                                                  */
  /* ------------------------------------------------------------ */
  const me = roomState.players.find((p) => p.id === roomState.youPlayerId);
  const isHost = Boolean(me?.isHost);
  const s = roomState.settings;
  const set = (patch: RoomSettingsPatch) => isHost && onUpdateSettings(patch);
  const hr = roomHouseRules(roomState, map);
  const setHr = (patch: Partial<HouseRules>) => set(houseRulesPatch(hr, patch));
  const custom = customSummary && !mapSummaries.some((m) => m.id === customSummary.id) ? customSummary : null;
  const mapOptions = custom ? [custom, ...mapSummaries] : mapSummaries;
  const selected = mapOptions.find((m) => m.id === s.mapId);

  const copyInvite = async () => {
    const url = `${window.location.origin}?room=${roomState.roomCode}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard blocked */
    }
  };

  return (
    <div className="mx-auto flex min-h-screen max-w-[1240px] flex-col gap-6 px-6 py-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-4">
          <div
            className="text-stroke -rotate-2 font-display text-[44px] leading-none text-brand-yellow"
            style={{ textShadow: '4px 4px 0 #111' }}
          >
            等人齐
          </div>
          <span className="truncate border-3 border-ink bg-white px-3 py-1.5 text-lg font-black">{s.roomName || '房间'}</span>
        </div>
        <div className="flex items-center gap-3">
          {isHost ? (
            <button
              type="button"
              onClick={() => set({ visibility: visibilityOf(s) === 'public' ? 'private' : 'public' })}
              aria-label={visibilityOf(s) === 'public' ? '公开房间，点一下改成私密' : '私密房间，点一下改成公开'}
              className={`press flex items-center gap-2 border-3 border-ink px-3 py-2 font-black shadow-hard-sm ${
                visibilityOf(s) === 'public' ? 'bg-brand-lime' : 'bg-ink text-brand-yellow'
              }`}
            >
              {visibilityOf(s) === 'public' ? <Eye className="h-5 w-5" strokeWidth={3} /> : <EyeOff className="h-5 w-5" strokeWidth={3} />}
              {visibilityOf(s) === 'public' ? '公开房间' : '私密房间'}
            </button>
          ) : (
            <span className="border-3 border-ink bg-white px-3 py-2 font-black">{visibilityOf(s) === 'public' ? '公开房间' : '私密房间'}</span>
          )}
          <button
            type="button"
            onClick={copyInvite}
            className="press flex items-center gap-3 border-3 border-ink bg-white px-3 py-2 shadow-hard-sm"
            title="复制邀请链接"
          >
            <span className="text-sm font-black">房间码</span>
            <span className="font-mono text-2xl font-bold tracking-[0.2em]">{roomState.roomCode}</span>
            {copied ? <Check className="h-5 w-5" strokeWidth={3} /> : <Copy className="h-5 w-5" strokeWidth={3} />}
          </button>
          <Btn tone="red" onClick={onLeaveRoom} aria-label="离开房间" className="!px-3">
            <LogOut className="h-5 w-5" strokeWidth={3} />
          </Btn>
        </div>
      </header>

      <div className="grid flex-1 gap-6 lg:grid-cols-[380px_1fr]">
        {/* Seats */}
        <section className="flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-black text-white" style={{ textShadow: '2px 2px 0 #111' }}>
              玩家 {roomState.players.length}/{MAX_PLAYERS}
            </h2>
            {isHost && roomState.players.length < MAX_PLAYERS && (
              <Btn size="sm" onClick={onAddAI}>
                <UserPlus className="h-4 w-4" strokeWidth={2.6} />
                加电脑
              </Btn>
            )}
          </div>
          {roomState.players.map((p) => (
            <div key={p.id} className="flex items-center gap-3 border-3 border-ink bg-white px-3 py-2.5 shadow-hard-sm">
              <PlayerToken player={p} size={34} />
              <span className="flex-1 truncate text-lg font-black">{p.name}</span>
              {p.isHost && <Crown className="h-5 w-5" strokeWidth={2.6} aria-label="房主" />}
              {p.isAI && <Bot className="h-5 w-5" strokeWidth={2.6} aria-label="电脑" />}
              {p.id === me?.id && <span className="bg-ink px-1.5 text-xs font-black text-white">你</span>}
              {isHost && p.id !== me?.id && (
                <button
                  type="button"
                  onClick={() => onRemovePlayer(p.id)}
                  aria-label={`移出 ${p.name}`}
                  className="press grid h-8 w-8 place-items-center border-2 border-ink bg-white"
                >
                  <X className="h-4 w-4" strokeWidth={3} />
                </button>
              )}
            </div>
          ))}
          {Array.from({ length: Math.max(0, 2 - roomState.players.length) }, (_, i) => (
            <div key={`empty-${i}`} className="flex h-[58px] items-center justify-center border-3 border-dashed border-ink bg-white/40 font-black">
              空位
            </div>
          ))}

          <div className="mt-3 border-3 border-ink bg-paper px-3.5 pb-3.5 pt-3 shadow-hard-sm">
            <div className="mb-1 flex items-center gap-2">
              <span className="inline-block -rotate-2 bg-ink px-2 py-0.5 text-lg font-black leading-tight text-brand-yellow">村规</span>
              {!isHost && <span className="text-xs font-black">房主定</span>}
            </div>
            <p className="mb-2.5 text-xs font-bold leading-snug">{buildRuleText(hr)}。</p>
            <div className="flex flex-col gap-2">
              <RuleRow label="盖房方式">
                <Segmented
                  compact
                  value={hr.buildMode}
                  disabled={!isHost}
                  onChange={(v) => setHr({ buildMode: v })}
                  options={(['set', 'revisit', 'both'] as const).map((v) => ({ value: v, label: BUILD_MODE_LABEL[v] }))}
                />
              </RuleRow>
              {hr.buildMode !== 'set' && (
                <RuleRow label="踩地最多升到">
                  <Segmented
                    compact
                    value={hr.revisitMaxLevel}
                    disabled={!isHost}
                    onChange={(v) => setHr({ revisitMaxLevel: v })}
                    options={[1, 2, 3, 4, 5].map((v) => ({ value: v, label: levelLabel(v) }))}
                  />
                </RuleRow>
              )}
              <RuleRow label="坐牢照收租">
                <Segmented compact value={hr.rentInJail} disabled={!isHost} onChange={(v) => setHr({ rentInJail: v })} options={ON_OFF} />
              </RuleRow>
              <RuleRow label="正好停起点双倍">
                <Segmented
                  compact
                  value={hr.doubleStartOnLanding}
                  disabled={!isHost}
                  onChange={(v) => setHr({ doubleStartOnLanding: v })}
                  options={ON_OFF}
                />
              </RuleRow>
              <RuleRow label="不买就拍卖">
                <Segmented compact value={hr.auctionOnDecline} disabled={!isHost} onChange={(v) => setHr({ auctionOnDecline: v })} options={ON_OFF} />
              </RuleRow>
              <RuleRow label="税金奖池">
                <Segmented compact value={s.freeParkingJackpot} disabled={!isHost} onChange={(v) => set({ freeParkingJackpot: v })} options={ON_OFF} />
              </RuleRow>
            </div>
          </div>
        </section>

        {/* Settings */}
        <section className="flex flex-col gap-4 border-4 border-ink bg-paper p-5 shadow-hard-xl">
          <Field label="地图">
            {mapOptions.length === 0 ? (
              <div className="border-3 border-dashed border-ink bg-white/60 px-3 py-3 font-bold">地图列表加载中</div>
            ) : (
              <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
                {mapOptions.map((m) => {
                  const on = m.id === s.mapId;
                  const isCustom = m.id === custom?.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      disabled={!isHost}
                      aria-pressed={on}
                      onClick={() => set({ mapId: m.id })}
                      className={`press flex flex-col gap-1 border-3 border-ink p-3 text-left disabled:cursor-default ${
                        on ? 'bg-ink text-brand-yellow shadow-hard-sm' : 'bg-white'
                      } ${!isHost && !on ? 'opacity-60' : ''}`}
                    >
                      <span className="flex items-center gap-2 text-lg font-black leading-tight">
                        {m.name}
                        {isCustom && (
                          <span className={`px-1 text-[11px] ${on ? 'bg-brand-yellow text-ink' : 'bg-ink text-brand-yellow'}`}>编辑器</span>
                        )}
                        {!isCustom && (m.origin === 'edited' || m.origin === 'new') && (
                          <span
                            className={`px-1 text-[11px] ${on ? 'bg-brand-yellow text-ink' : 'bg-ink text-brand-yellow'}`}
                            title={m.origin === 'edited' ? '管理员在服务器上调整过这张地图' : '在服务器上新建的地图'}
                          >
                            {m.origin === 'edited' ? '已调整' : '新地图'}
                          </span>
                        )}
                      </span>
                      <span className="line-clamp-2 text-xs font-bold opacity-80">{m.description}</span>
                      <span className="mt-1 font-mono text-[11px] font-bold">
                        {m.tileCount} 格 · {m.districtCount} 区 · {m.junctionCount} 岔路
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </Field>

          {map && map.id === s.mapId && (
            <div className="flex items-center gap-4 border-3 border-ink bg-white p-3">
              <MiniMap map={map} cell={map.tiles.length > 90 ? 9 : 12} />
              <div className="min-w-0 text-sm font-bold">
                <div className="font-black">{selected?.name ?? map.name}</div>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {map.districts.map((d) => (
                    <span key={d.id} className="inline-flex items-center gap-1 text-xs">
                      <span className="h-3 w-3 border-2 border-ink" style={{ background: districtTint(d.color) }} />
                      {d.name}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          )}

          <div className="grid gap-x-5 gap-y-4 md:grid-cols-2 xl:grid-cols-3">
            <Field label="回合上限（到点比身家）">
              <Segmented
                value={s.turnLimit}
                disabled={!isHost}
                onChange={(v) => set({ turnLimit: v })}
                options={[
                  { value: 0, label: '不限' },
                  { value: 20, label: '20' },
                  { value: 30, label: '30' },
                  { value: 45, label: '45' },
                  { value: 60, label: '60' },
                ]}
              />
            </Field>
            <Field label="目标身家（达到即胜）">
              <Segmented
                value={s.goalNetWorth ?? 0}
                disabled={!isHost}
                onChange={(v) => set({ goalNetWorth: v })}
                options={goalOptions(map?.rules.goalNetWorth ?? 0, s.goalNetWorth ?? 0)}
              />
            </Field>
            <Field label="起始资金">
              <Segmented
                value={s.startingCash}
                disabled={!isHost}
                onChange={(v) => set({ startingCash: v })}
                options={[1000, 1500, 2000, 3000].map((v) => ({ value: v, label: formatMoney(v) }))}
              />
            </Field>
            <Field label="每回合限时">
              <Segmented
                value={s.turnTimeoutSec}
                disabled={!isHost}
                onChange={(v) => set({ turnTimeoutSec: v })}
                options={[30, 45, 60, 90].map((v) => ({ value: v, label: `${v} 秒` }))}
              />
            </Field>
            <Field label="拍卖方式">
              <Segmented
                value={s.auctionMode}
                disabled={!isHost}
                onChange={(v) => set({ auctionMode: v })}
                options={[
                  { value: 'OPEN', label: '公开竞价' },
                  { value: 'SEALED', label: '暗拍' },
                ]}
              />
            </Field>
          </div>


          <div className="mt-auto flex items-center justify-end gap-4">
            {!isHost && <span className="font-black">等房主开始</span>}
            {isHost && (
              <Btn
                tone="pink"
                size="xl"
                disabled={roomState.players.length < 2}
                onClick={onStartGame}
                className="-rotate-[1.5deg] min-w-[260px]"
              >
                <span className="font-display text-[36px] leading-none">
                  {roomState.players.length < 2 ? '至少 2 人' : '开局!'}
                </span>
              </Btn>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

/** Off, the map's recommended goal, and a few round numbers around it. */
function goalOptions(mapGoal: number, current: number): Array<{ value: number; label: string; sub?: string }> {
  const base = mapGoal > 0 ? mapGoal : 4000;
  const values = new Set<number>([base, Math.round((base * 0.75) / 500) * 500, Math.round((base * 1.5) / 500) * 500]);
  if (current > 0) values.add(current);
  const sorted = [...values].filter((v) => v > 0).sort((a, b) => a - b);
  return [
    { value: 0, label: '不设' },
    ...sorted.map((v) => ({ value: v, label: formatMoney(v), sub: v === mapGoal ? '推荐' : undefined })),
  ];
}

function visibilityOf(s: { visibility?: RoomVisibility }): RoomVisibility {
  return s.visibility ?? 'public';
}
