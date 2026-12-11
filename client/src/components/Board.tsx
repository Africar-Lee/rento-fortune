import { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { Focus, Maximize2, ZoomIn, ZoomOut, X } from 'lucide-react';
import {
  BOARD_TILES,
  COLOR_GROUP_HEX,
  COLOR_GROUP_NAMES,
  getTile,
} from '@rento/shared';
import type { ClientIntent, PublicPlayer, PublicRoomState, Tile } from '@rento/shared';
import { Dice3D } from './Dice3D';

interface BoardProps {
  roomState: PublicRoomState;
  onIntent: (intent: ClientIntent) => void;
  countdownSec: number | null;
}

function getTileGridPos(index: number): { row: number; col: number } {
  if (index <= 10) return { row: 11, col: 11 - index };
  if (index <= 20) return { row: 11 - (index - 10), col: 1 };
  if (index <= 30) return { row: 1, col: index - 19 };
  return { row: index - 29, col: 11 };
}

function getTileSide(index: number): 'corner' | 'bottom' | 'left' | 'top' | 'right' {
  if (index === 0 || index === 10 || index === 20 || index === 30) return 'corner';
  if (index < 10) return 'bottom';
  if (index < 20) return 'left';
  if (index < 30) return 'top';
  return 'right';
}

function getTileSymbol(tile: Tile): string {
  switch (tile.type) {
    case 'GO':
      return '🏁';
    case 'JAIL':
      return '⛓️';
    case 'FREE_PARKING':
      return '🅿️';
    case 'GO_TO_JAIL':
      return '🚓';
    case 'CHANCE':
      return '❓';
    case 'COMMUNITY_CHEST':
      return '🎁';
    case 'STATION':
      return '🚂';
    case 'UTILITY':
      return tile.index === 12 ? '⚡' : '💧';
    case 'TAX':
      return '💸';
    default:
      return '';
  }
}

export function Board({ roomState, onIntent, countdownSec }: BoardProps) {
  const [displayPos, setDisplayPos] = useState<Record<string, number>>({});
  const lastSeqRef = useRef<number>(0);
  const [inspectedTile, setInspectedTile] = useState<Tile | null>(null);

  // Mobile zoom & focus state
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [autoFocus, setAutoFocus] = useState(false);
  const pinchStartRef = useRef<{ dist: number; zoom: number } | null>(null);
  const dragStartRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);

  // Initialize / sync positions & play step-by-step hop animation
  useEffect(() => {
    const move = roomState.lastMove;
    if (!move || move.seq === lastSeqRef.current) {
      setDisplayPos((prev) => {
        const next: Record<string, number> = { ...prev };
        for (const p of roomState.players) {
          if (next[p.id] === undefined || roomState.phase !== 'MOVING') {
            next[p.id] = p.position;
          }
        }
        return next;
      });
      return;
    }

    lastSeqRef.current = move.seq;
    const steps = move.steps;
    if (steps.length === 0) {
      setDisplayPos((prev) => ({ ...prev, [move.playerId]: move.to }));
      return;
    }

    let i = 0;
    const stepMs = Math.max(65, Math.min(115, Math.floor(850 / steps.length)));
    const timer = setInterval(() => {
      const targetPos = steps[i];
      setDisplayPos((prev) => ({ ...prev, [move.playerId]: targetPos }));
      i += 1;
      if (i >= steps.length) {
        clearInterval(timer);
      }
    }, stepMs);

    return () => clearInterval(timer);
  }, [roomState.lastMove, roomState.players, roomState.phase]);

  // Auto-focus current player on zoomed board
  const currentPlayer = roomState.players[roomState.currentPlayerIndex];
  useEffect(() => {
    if (!autoFocus || !currentPlayer) return;
    const pos = displayPos[currentPlayer.id] ?? currentPlayer.position;
    const { row, col } = getTileGridPos(pos);
    // Offset percentage relative to center (row 6, col 6)
    const targetZoom = Math.max(zoom, 1.55);
    if (zoom < 1.3) setZoom(targetZoom);
    const dx = ((6 - col) / 11) * 100 * 0.85;
    const dy = ((6 - row) / 11) * 100 * 0.85;
    setPan({ x: dx, y: dy });
  }, [autoFocus, currentPlayer?.id, displayPos, currentPlayer?.position]);

  const playersByTile = useMemo(() => {
    const map: Record<number, PublicPlayer[]> = {};
    for (const p of roomState.players) {
      if (p.bankrupt) continue;
      const pos = displayPos[p.id] ?? p.position;
      if (!map[pos]) map[pos] = [];
      map[pos].push(p);
    }
    return map;
  }, [roomState.players, displayPos]);

  const ownerById = useMemo(
    () => Object.fromEntries(roomState.players.map((p) => [p.id, p])),
    [roomState.players]
  );

  const me = roomState.players.find((p) => p.id === roomState.youPlayerId);
  const isMyTurn = currentPlayer?.id === me?.id;
  const canManageHere =
    isMyTurn &&
    (roomState.phase === 'ROLLING' ||
      roomState.phase === 'TURN_END' ||
      (roomState.phase === 'ACTION_PENDING' &&
        roomState.pendingAction === 'DEBT_SETTLEMENT' &&
        roomState.debt?.debtorId === me?.id));

  const recentLogs = roomState.logs.slice(-3).reverse();

  return (
    <div className="relative flex w-full flex-col items-center">
      {/* Board Toolbar (Mobile-friendly zoom & focus controls) */}
      <div className="mb-1.5 flex w-full max-w-[740px] items-center justify-between px-1 text-xs">
        <div className="flex items-center gap-1.5">
          <span className="rounded-lg bg-slate-800/80 px-2 py-1 font-mono text-[11px] text-amber-300">
            房间 {roomState.roomCode}
          </span>
          <span className="rounded-lg bg-slate-800/80 px-2 py-1 text-[11px] text-slate-300">
            第 {roomState.turnNumber} 回合
          </span>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              const next = !autoFocus;
              setAutoFocus(next);
              if (!next) {
                setZoom(1);
                setPan({ x: 0, y: 0 });
              }
            }}
            className={`flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition ${
              autoFocus
                ? 'bg-emerald-500 text-slate-950'
                : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
            }`}
          >
            <Focus className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">聚焦行动棋子</span>
            <span className="sm:hidden">聚焦</span>
          </button>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(1, Number((z - 0.25).toFixed(2))))}
            className="rounded-lg bg-slate-800 p-1.5 text-slate-300 hover:bg-slate-700"
            title="缩小"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              setAutoFocus(false);
              setZoom(1);
              setPan({ x: 0, y: 0 });
            }}
            className="rounded-lg bg-slate-800 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-700"
            title="重置视图"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(2.2, Number((z + 0.25).toFixed(2))))}
            className="rounded-lg bg-slate-800 p-1.5 text-slate-300 hover:bg-slate-700"
            title="放大"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Viewport Wrapper */}
      <div
        className="relative aspect-square w-full max-w-[740px] overflow-hidden rounded-2xl border-2 border-slate-700/80 bg-slate-900 shadow-board touch-pan-y"
        onTouchStart={(e) => {
          if (e.touches.length === 2) {
            const dx = e.touches[0].clientX - e.touches[1].clientX;
            const dy = e.touches[0].clientY - e.touches[1].clientY;
            pinchStartRef.current = { dist: Math.hypot(dx, dy), zoom };
          } else if (e.touches.length === 1 && zoom > 1) {
            dragStartRef.current = {
              x: e.touches[0].clientX,
              y: e.touches[0].clientY,
              panX: pan.x,
              panY: pan.y,
            };
          }
        }}
        onTouchMove={(e) => {
          if (e.touches.length === 2 && pinchStartRef.current) {
            const dx = e.touches[0].clientX - e.touches[1].clientX;
            const dy = e.touches[0].clientY - e.touches[1].clientY;
            const dist = Math.hypot(dx, dy);
            const nextZoom = Math.min(
              2.3,
              Math.max(1, pinchStartRef.current.zoom * (dist / pinchStartRef.current.dist))
            );
            setZoom(Number(nextZoom.toFixed(2)));
            if (nextZoom <= 1.02) setPan({ x: 0, y: 0 });
          } else if (e.touches.length === 1 && dragStartRef.current && zoom > 1) {
            setAutoFocus(false);
            const dx = ((e.touches[0].clientX - dragStartRef.current.x) / 300) * 100;
            const dy = ((e.touches[0].clientY - dragStartRef.current.y) / 300) * 100;
            setPan({
              x: Math.max(-40, Math.min(40, dragStartRef.current.panX + dx)),
              y: Math.max(-40, Math.min(40, dragStartRef.current.panY + dy)),
            });
          }
        }}
        onTouchEnd={() => {
          pinchStartRef.current = null;
          dragStartRef.current = null;
        }}
      >
        {/* 11x11 CSS Grid Board */}
        <div
          className="grid h-full w-full grid-cols-11 grid-rows-11 bg-[#cde6d0] text-slate-900 transition-transform duration-300 ease-out"
          style={{
            transform: `scale(${zoom}) translate(${pan.x}%, ${pan.y}%)`,
            transformOrigin: 'center center',
          }}
        >
          {/* Center Felt Arena (rows 2..10, cols 2..10) */}
          <div
            style={{ gridRow: '2 / 11', gridColumn: '2 / 11' }}
            className="relative flex flex-col items-center justify-between bg-gradient-to-br from-emerald-950 via-emerald-900 to-teal-950 p-2 text-white shadow-inner sm:p-4"
          >
            {/* Top Turn & Countdown */}
            <div className="flex w-full items-center justify-between gap-2">
              {currentPlayer && (
                <div className="flex items-center gap-1.5 rounded-full bg-black/35 px-2.5 py-1 text-[10px] sm:text-xs">
                  <span>{currentPlayer.avatarIcon}</span>
                  <span className="max-w-[90px] truncate font-bold text-amber-300 sm:max-w-[140px]">
                    {currentPlayer.name}
                  </span>
                  <span className="text-slate-300">回合</span>
                </div>
              )}
              {countdownSec !== null && (
                <div
                  className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-bold sm:text-xs ${
                    countdownSec <= 10
                      ? 'animate-pulse bg-rose-500/80 text-white'
                      : 'bg-black/35 text-emerald-300'
                  }`}
                >
                  ⏱ {countdownSec}s
                </div>
              )}
            </div>

            {/* Center Brand + Dice + Card */}
            <div className="my-auto flex flex-col items-center gap-2 text-center">
              <div className="select-none text-[10px] font-black tracking-[0.22em] text-emerald-300/60 sm:text-xs">
                RENTO FORTUNE
              </div>

              <Dice3D dice={roomState.lastDice} seq={roomState.turnNumber + roomState.moveSeq} />

              {roomState.settings.freeParkingJackpot && roomState.freeParkingPot > 0 && (
                <div className="rounded-full bg-amber-400/20 px-2.5 py-0.5 text-[10px] font-semibold text-amber-300">
                  🅿️ 免费停车奖池: ${roomState.freeParkingPot}
                </div>
              )}

              {roomState.lastCard && (
                <motion.div
                  key={roomState.lastCard.id + roomState.turnNumber}
                  initial={{ opacity: 0, scale: 0.9 }}
                  animate={{ opacity: 1, scale: 1 }}
                  className="max-w-[190px] rounded-xl border border-amber-400/40 bg-slate-950/80 px-2.5 py-1.5 text-center shadow-lg sm:max-w-[260px] sm:px-3 sm:py-2"
                >
                  <div className="text-[10px] font-bold text-amber-300 sm:text-xs">
                    {roomState.lastCard.deck === 'CHANCE' ? '❓ 机会卡' : '🎁 命运基金'} ·{' '}
                    {roomState.lastCard.title}
                  </div>
                  <div className="mt-0.5 line-clamp-2 text-[9px] text-slate-300 sm:text-[11px]">
                    {roomState.lastCard.description}
                  </div>
                </motion.div>
              )}
            </div>

            {/* Live Event Ticker (Latest 3 events) */}
            <div className="w-full space-y-0.5 rounded-xl bg-black/30 px-2 py-1.5 text-[9px] text-slate-200 sm:px-3 sm:py-2 sm:text-[11px]">
              {recentLogs.map((log) => (
                <div key={log.id} className="truncate leading-tight">
                  {log.message}
                </div>
              ))}
            </div>
          </div>

          {/* 40 Perimeter Tiles */}
          {BOARD_TILES.map((tile) => {
            const { row, col } = getTileGridPos(tile.index);
            const side = getTileSide(tile.index);
            const own = roomState.properties[tile.index];
            const owner = own ? ownerById[own.ownerId] : null;
            const occupants = playersByTile[tile.index] ?? [];
            const colorHex = tile.colorGroup ? COLOR_GROUP_HEX[tile.colorGroup] : undefined;
            const isActiveTarget =
              roomState.pendingTileIndex === tile.index ||
              roomState.auction?.tileIndex === tile.index;

            return (
              <button
                key={tile.index}
                type="button"
                onClick={() => setInspectedTile(tile)}
                style={{
                  gridRow: row,
                  gridColumn: col,
                  boxShadow: owner
                    ? `inset 0 0 0 2px ${owner.avatarColor}`
                    : 'inset 0 0 0 0.5px rgba(15,23,42,0.22)',
                }}
                className={`relative flex flex-col items-center justify-between overflow-hidden p-0.5 text-center transition hover:brightness-95 ${
                  own?.mortgaged ? 'mortgaged-stripes bg-slate-300' : 'bg-[#f4f8f2]'
                } ${isActiveTarget ? 'ring-2 ring-amber-400 z-10' : ''}`}
              >
                {/* Color Strip for Property */}
                {colorHex && (
                  <div
                    className={`shrink-0 ${
                      side === 'bottom'
                        ? 'h-2 w-full sm:h-2.5'
                        : side === 'top'
                        ? 'order-last h-2 w-full sm:h-2.5'
                        : side === 'left'
                        ? 'absolute right-0 top-0 h-full w-1.5 sm:w-2'
                        : 'absolute left-0 top-0 h-full w-1.5 sm:w-2'
                    }`}
                    style={{ backgroundColor: colorHex }}
                  />
                )}

                {/* Houses / Hotel Badge */}
                {own && own.houses > 0 && (
                  <div className="z-10 flex items-center gap-[1px] rounded bg-slate-900/80 px-1 py-[1px] text-[7px] font-bold leading-none text-white sm:text-[9px]">
                    {own.houses === 5 ? (
                      <span className="text-rose-400">🏨</span>
                    ) : (
                      <span className="text-emerald-400">{'🏠'.repeat(own.houses)}</span>
                    )}
                  </div>
                )}

                {/* Mortgaged Pill */}
                {own?.mortgaged && (
                  <span className="z-10 rounded bg-slate-800 px-1 text-[7px] font-bold text-amber-300 sm:text-[8px]">
                    已押
                  </span>
                )}

                {/* Tile Name & Symbol */}
                <div className="flex flex-1 flex-col items-center justify-center px-0.5 leading-none">
                  {getTileSymbol(tile) && (
                    <span className="text-[11px] sm:text-sm leading-none">
                      {getTileSymbol(tile)}
                    </span>
                  )}
                  <span className="mt-0.5 line-clamp-2 text-[7px] font-bold tracking-tight text-slate-800 sm:text-[9px]">
                    {tile.shortName}
                  </span>
                </div>

                {/* Price or Tax */}
                {(tile.price || tile.taxAmount) && (
                  <span className="text-[7px] font-semibold text-slate-600 sm:text-[8px]">
                    ${tile.price ?? tile.taxAmount}
                  </span>
                )}

                {/* Player Tokens on this Tile */}
                {occupants.length > 0 && (
                  <div className="pointer-events-none absolute inset-0 z-20 flex flex-wrap items-center justify-center gap-0.5 p-0.5">
                    {occupants.map((p) => (
                      <motion.span
                        key={p.id}
                        layoutId={`token-${p.id}`}
                        initial={{ y: -6, scale: 1.15 }}
                        animate={{ y: 0, scale: 1 }}
                        transition={{ type: 'spring', stiffness: 450, damping: 24 }}
                        title={`${p.name}${p.inJail ? ' (狱中)' : ''}`}
                        style={{
                          backgroundColor: p.avatarColor,
                          boxShadow:
                            p.id === currentPlayer?.id
                              ? '0 0 0 2px #fde047, 0 2px 6px rgba(0,0,0,0.55)'
                              : '0 1px 4px rgba(0,0,0,0.5)',
                        }}
                        className="flex h-4 w-4 items-center justify-center rounded-full text-[9px] text-white sm:h-6 sm:w-6 sm:text-xs"
                      >
                        {p.avatarIcon}
                      </motion.span>
                    ))}
                  </div>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Tile Inspector Modal / Popover */}
      {inspectedTile && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
          onClick={() => setInspectedTile(null)}
        >
          <div
            className="w-full max-w-xs rounded-2xl border border-slate-700 bg-slate-900 p-4 text-sm shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                {inspectedTile.colorGroup && (
                  <span
                    className="mb-1 inline-block rounded px-2 py-0.5 text-[10px] font-bold text-white"
                    style={{ backgroundColor: COLOR_GROUP_HEX[inspectedTile.colorGroup] }}
                  >
                    {COLOR_GROUP_NAMES[inspectedTile.colorGroup]}
                  </span>
                )}
                <h3 className="text-lg font-bold text-white">
                  {getTileSymbol(inspectedTile)} {inspectedTile.name}
                </h3>
              </div>
              <button
                onClick={() => setInspectedTile(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {(() => {
              const own = roomState.properties[inspectedTile.index];
              const owner = own ? ownerById[own.ownerId] : null;
              return (
                <div className="mt-3 space-y-2.5 text-xs text-slate-300">
                  {inspectedTile.price && (
                    <div className="flex justify-between rounded-lg bg-slate-800/70 px-3 py-2">
                      <span>地价 / 抵押价</span>
                      <span className="font-semibold text-white">
                        ${inspectedTile.price} / ${Math.floor(inspectedTile.price / 2)}
                      </span>
                    </div>
                  )}

                  {owner && (
                    <div className="flex items-center justify-between rounded-lg bg-slate-800/70 px-3 py-2">
                      <span>当前地主</span>
                      <span className="flex items-center gap-1 font-semibold text-white">
                        <span>{owner.avatarIcon}</span>
                        <span>{owner.name}</span>
                        {own?.mortgaged && (
                          <span className="rounded bg-amber-500/20 px-1 text-[10px] text-amber-300">
                            已抵押
                          </span>
                        )}
                      </span>
                    </div>
                  )}

                  {inspectedTile.type === 'PROPERTY' && inspectedTile.rent && (
                    <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-2.5">
                      <div className="mb-1.5 font-semibold text-slate-400">
                        租金明细（建房成本 ${inspectedTile.houseCost}/栋）
                      </div>
                      <div className="grid grid-cols-2 gap-1 text-[11px]">
                        <span>空地基础: ${inspectedTile.rent[0]}</span>
                        <span>同色垄断: ${inspectedTile.rent[0] * 2}</span>
                        <span>1 栋房屋: ${inspectedTile.rent[1]}</span>
                        <span>2 栋房屋: ${inspectedTile.rent[2]}</span>
                        <span>3 栋房屋: ${inspectedTile.rent[3]}</span>
                        <span>4 栋房屋: ${inspectedTile.rent[4]}</span>
                        <span className="col-span-2 font-semibold text-amber-300">
                          🏨 酒店租金: ${inspectedTile.rent[5]}
                        </span>
                      </div>
                    </div>
                  )}

                  {inspectedTile.type === 'STATION' && inspectedTile.rent && (
                    <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-2.5 text-[11px]">
                      拥有 1/2/3/4 座车站租金：${inspectedTile.rent.join(' / $')}
                    </div>
                  )}

                  {inspectedTile.type === 'UTILITY' && (
                    <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-2.5 text-[11px]">
                      拥有 1 座公用事业收骰子点数 4 倍租金；集齐 2 座收 10 倍租金。
                    </div>
                  )}

                  {own && me && own.ownerId === me.id && canManageHere && (
                    <div className="grid grid-cols-2 gap-2 pt-1">
                      {inspectedTile.type === 'PROPERTY' && (
                        <>
                          <button
                            onClick={() => onIntent({ type: 'BUILD_HOUSE', tileIndex: inspectedTile.index })}
                            className="rounded-xl bg-emerald-600 py-2 font-semibold text-white hover:bg-emerald-500"
                          >
                            加盖房屋
                          </button>
                          <button
                            onClick={() => onIntent({ type: 'SELL_HOUSE', tileIndex: inspectedTile.index })}
                            className="rounded-xl bg-slate-700 py-2 font-semibold text-white hover:bg-slate-600"
                          >
                            变卖房屋
                          </button>
                        </>
                      )}
                      {!own.mortgaged ? (
                        <button
                          onClick={() =>
                            onIntent({ type: 'MORTGAGE_PROPERTY', tileIndex: inspectedTile.index })
                          }
                          className="col-span-2 rounded-xl bg-amber-600 py-2 font-semibold text-white hover:bg-amber-500"
                        >
                          抵押套现 (+${Math.floor((inspectedTile.price ?? 0) / 2)})
                        </button>
                      ) : (
                        <button
                          onClick={() =>
                            onIntent({ type: 'UNMORTGAGE_PROPERTY', tileIndex: inspectedTile.index })
                          }
                          className="col-span-2 rounded-xl bg-indigo-600 py-2 font-semibold text-white hover:bg-indigo-500"
                        >
                          赎回地产 (-${Math.ceil(((inspectedTile.price ?? 0) / 2) * 1.1)})
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
        </div>
      )}
    </div>
  );
}
