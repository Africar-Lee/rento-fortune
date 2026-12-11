import { useEffect, useState } from 'react';
import {
  Bot,
  Check,
  Copy,
  Crown,
  LogOut,
  Play,
  Settings2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { AVATAR_PRESETS } from '@rento/shared';
import type { PublicRoomState, RoomSettings } from '@rento/shared';

interface LobbyProps {
  roomState: PublicRoomState | null;
  connected: boolean;
  onCreateRoom: (payload: {
    name: string;
    avatarColor: string;
    avatarIcon: string;
  }) => Promise<boolean>;
  onJoinRoom: (payload: {
    roomCode: string;
    name: string;
    avatarColor: string;
    avatarIcon: string;
  }) => Promise<boolean>;
  onAddAI: () => void;
  onRemovePlayer: (playerId: string) => void;
  onUpdateSettings: (settings: Partial<RoomSettings>) => void;
  onStartGame: () => void;
  onLeaveRoom: () => void;
}

export function Lobby({
  roomState,
  connected,
  onCreateRoom,
  onJoinRoom,
  onAddAI,
  onRemovePlayer,
  onUpdateSettings,
  onStartGame,
  onLeaveRoom,
}: LobbyProps) {
  const [name, setName] = useState(() => localStorage.getItem('rento_nick') ?? '');
  const [roomCodeInput, setRoomCodeInput] = useState('');
  const [selectedPreset, setSelectedPreset] = useState(0);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get('room');
    if (code) setRoomCodeInput(code.toUpperCase());
  }, []);

  const saveNick = (val: string) => {
    setName(val);
    try {
      localStorage.setItem('rento_nick', val);
    } catch {
      // ignore
    }
  };

  const preset = AVATAR_PRESETS[selectedPreset] ?? AVATAR_PRESETS[0];

  const handleCreate = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    await onCreateRoom({
      name: name.trim(),
      avatarColor: preset.color,
      avatarIcon: preset.icon,
    });
    setBusy(false);
  };

  const handleJoin = async () => {
    if (!name.trim() || !roomCodeInput.trim() || busy) return;
    setBusy(true);
    await onJoinRoom({
      roomCode: roomCodeInput.trim().toUpperCase(),
      name: name.trim(),
      avatarColor: preset.color,
      avatarIcon: preset.icon,
    });
    setBusy(false);
  };

  const copyInvite = async () => {
    if (!roomState) return;
    const url = `${window.location.origin}?room=${roomState.roomCode}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // fallback ignore
    }
  };

  if (roomState && roomState.phase === 'WAITING') {
    const me = roomState.players.find((p) => p.id === roomState.youPlayerId);
    const isHost = Boolean(me?.isHost);

    return (
      <div className="mx-auto flex min-h-screen max-w-4xl flex-col justify-center px-4 py-6">
        <div className="rounded-3xl border border-slate-800 bg-slate-900/90 p-5 shadow-2xl backdrop-blur sm:p-8">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-5">
            <div>
              <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-emerald-400">
                <span className="h-2 w-2 rounded-full bg-emerald-400" />
                等待大厅 · 2-6 人联机
              </div>
              <h1 className="mt-1 flex items-center gap-3 text-2xl font-extrabold text-white sm:text-3xl">
                房间号 <span className="rounded-xl bg-slate-800 px-3 py-1 font-mono tracking-widest text-amber-400">{roomState.roomCode}</span>
              </h1>
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={copyInvite}
                className="flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3.5 py-2 text-sm font-medium text-slate-200 transition hover:bg-slate-700"
              >
                {copied ? <Check className="h-4 w-4 text-emerald-400" /> : <Copy className="h-4 w-4" />}
                {copied ? '已复制链接' : '复制邀请链接'}
              </button>
              <button
                onClick={onLeaveRoom}
                className="flex items-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm font-medium text-rose-300 transition hover:bg-rose-500/20"
              >
                <LogOut className="h-4 w-4" />
                离开
              </button>
            </div>
          </div>

          <div className="mt-6 grid gap-6 md:grid-cols-5">
            {/* Players List */}
            <div className="md:col-span-3">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-300">
                  <Users className="h-4 w-4 text-emerald-400" />
                  玩家席位 ({roomState.players.length}/6)
                </h2>
                {isHost && roomState.players.length < 6 && (
                  <button
                    onClick={onAddAI}
                    className="flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-500"
                  >
                    <Bot className="h-3.5 w-3.5" />
                    + 添加 AI 补位
                  </button>
                )}
              </div>

              <div className="space-y-2.5">
                {roomState.players.map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between rounded-2xl border border-slate-800 bg-slate-950/60 px-4 py-3"
                  >
                    <div className="flex items-center gap-3">
                      <div
                        className="flex h-10 w-10 items-center justify-center rounded-xl text-xl shadow"
                        style={{ backgroundColor: `${p.avatarColor}25`, border: `2px solid ${p.avatarColor}` }}
                      >
                        {p.avatarIcon}
                      </div>
                      <div>
                        <div className="flex items-center gap-2 font-semibold text-white">
                          {p.name}
                          {p.id === roomState.youPlayerId && (
                            <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] text-emerald-300">
                              我
                            </span>
                          )}
                          {p.isHost && (
                            <span className="inline-flex items-center gap-0.5 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] text-amber-300">
                              <Crown className="h-3 w-3" /> 房主
                            </span>
                          )}
                          {p.isAI && (
                            <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 text-[10px] text-indigo-300">
                              AI
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-400">
                          初始资金 ${p.cash}
                        </div>
                      </div>
                    </div>

                    {isHost && !p.isHost && (
                      <button
                        onClick={() => onRemovePlayer(p.id)}
                        title="移出房间"
                        className="rounded-lg p-1.5 text-slate-400 transition hover:bg-rose-500/20 hover:text-rose-400"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>

            {/* Settings */}
            <div className="rounded-2xl border border-slate-800 bg-slate-950/60 p-4 md:col-span-2">
              <h2 className="mb-4 flex items-center gap-2 text-sm font-semibold text-slate-300">
                <Settings2 className="h-4 w-4 text-amber-400" />
                对局规则设置
              </h2>

              <div className="space-y-4 text-sm">
                <div>
                  <label className="mb-1 block text-xs text-slate-400">初始资金</label>
                  <select
                    disabled={!isHost}
                    value={roomState.settings.startingCash}
                    onChange={(e) => onUpdateSettings({ startingCash: Number(e.target.value) })}
                    className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-white disabled:opacity-60"
                  >
                    <option value={1000}>$1,000（快节奏）</option>
                    <option value={1500}>$1,500（经典标准）</option>
                    <option value={2000}>$2,000（充裕资金）</option>
                    <option value={3000}>$3,000（土豪开局）</option>
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs text-slate-400">回合限时（超时自动托管）</label>
                  <select
                    disabled={!isHost}
                    value={roomState.settings.turnTimeoutSec}
                    onChange={(e) => onUpdateSettings({ turnTimeoutSec: Number(e.target.value) })}
                    className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-white disabled:opacity-60"
                  >
                    <option value={30}>30 秒</option>
                    <option value={45}>45 秒（推荐）</option>
                    <option value={60}>60 秒</option>
                    <option value={90}>90 秒</option>
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs text-slate-400">无主地产拍卖模式</label>
                  <select
                    disabled={!isHost}
                    value={roomState.settings.auctionMode}
                    onChange={(e) =>
                      onUpdateSettings({ auctionMode: e.target.value as 'OPEN' | 'SEALED' })
                    }
                    className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-white disabled:opacity-60"
                  >
                    <option value="OPEN">公开实时竞价（经典）</option>
                    <option value="SEALED">全员单轮暗拍</option>
                  </select>
                </div>

                <label className="flex cursor-pointer items-center justify-between rounded-xl border border-slate-800 bg-slate-900/70 px-3 py-2.5">
                  <span className="text-xs text-slate-300">免费停车累计税费奖池</span>
                  <input
                    type="checkbox"
                    disabled={!isHost}
                    checked={roomState.settings.freeParkingJackpot}
                    onChange={(e) => onUpdateSettings({ freeParkingJackpot: e.target.checked })}
                    className="h-4 w-4 accent-emerald-500"
                  />
                </label>
              </div>

              <div className="mt-6">
                {isHost ? (
                  <button
                    onClick={onStartGame}
                    disabled={roomState.players.length < 2}
                    className="flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-500 py-3 font-bold text-slate-950 shadow-lg shadow-emerald-500/20 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <Play className="h-4 w-4 fill-current" />
                    {roomState.players.length < 2 ? '至少需 2 名玩家' : '开始对局'}
                  </button>
                ) : (
                  <div className="rounded-xl border border-slate-800 bg-slate-900/60 py-3 text-center text-xs text-slate-400">
                    等待房主开始游戏...
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Landing screen: Create or Join
  return (
    <div className="mx-auto flex min-h-screen max-w-lg flex-col justify-center px-4 py-8">
      <div className="rounded-3xl border border-slate-800 bg-slate-900/90 p-6 shadow-2xl backdrop-blur sm:p-8">
        <div className="text-center">
          <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-400 to-teal-600 text-3xl shadow-lg shadow-emerald-500/25">
            🎲
          </div>
          <h1 className="text-3xl font-black tracking-tight text-white">RENTO FORTUNE</h1>
          <p className="mt-1 text-sm text-slate-400">
            多人实时在线地产大亨 · 竞价拍卖 · 自由交易
          </p>
          <div className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-slate-800/80 px-3 py-1 text-xs text-slate-300">
            <span className={`h-2 w-2 rounded-full ${connected ? 'bg-emerald-400' : 'bg-amber-400 animate-pulse'}`} />
            {connected ? '服务器已连接' : '正在连接服务器...'}
          </div>
        </div>

        <div className="mt-6 space-y-5">
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-300">你的昵称</label>
            <input
              type="text"
              maxLength={16}
              value={name}
              onChange={(e) => saveNick(e.target.value)}
              placeholder="输入玩家昵称（如：华尔街之狼）"
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-3 text-sm text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-2 block text-xs font-semibold text-slate-300">选择棋子与颜色</label>
            <div className="grid grid-cols-4 gap-2">
              {AVATAR_PRESETS.map((item, idx) => {
                const active = idx === selectedPreset;
                return (
                  <button
                    key={item.icon}
                    type="button"
                    onClick={() => setSelectedPreset(idx)}
                    className={`flex flex-col items-center gap-1 rounded-xl border py-2.5 text-xs transition ${
                      active
                        ? 'border-emerald-400 bg-emerald-500/15 text-white ring-2 ring-emerald-400/30'
                        : 'border-slate-800 bg-slate-950/60 text-slate-400 hover:border-slate-700'
                    }`}
                  >
                    <span
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-lg"
                      style={{ backgroundColor: `${item.color}30`, border: `1.5px solid ${item.color}` }}
                    >
                      {item.icon}
                    </span>
                    <span className="text-[11px]">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <button
            onClick={handleCreate}
            disabled={!connected || !name.trim() || busy}
            className="flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-500 py-3.5 text-sm font-bold text-slate-950 shadow-lg shadow-emerald-500/20 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <UserPlus className="h-4 w-4" />
            创建新房间
          </button>

          <div className="relative flex items-center py-1">
            <div className="flex-grow border-t border-slate-800" />
            <span className="mx-3 text-xs text-slate-500">或加入好友房间</span>
            <div className="flex-grow border-t border-slate-800" />
          </div>

          <div className="flex gap-2">
            <input
              type="text"
              maxLength={6}
              value={roomCodeInput}
              onChange={(e) => setRoomCodeInput(e.target.value.toUpperCase())}
              placeholder="输入房间号"
              className="w-36 flex-1 rounded-xl border border-slate-700 bg-slate-950 px-4 py-3 font-mono text-sm uppercase tracking-widest text-white placeholder-slate-500 focus:border-amber-400 focus:outline-none"
            />
            <button
              onClick={handleJoin}
              disabled={!connected || !name.trim() || !roomCodeInput.trim() || busy}
              className="rounded-xl bg-amber-400 px-5 py-3 text-sm font-bold text-slate-950 transition hover:bg-amber-300 disabled:cursor-not-allowed disabled:opacity-40"
            >
              加入对局
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
