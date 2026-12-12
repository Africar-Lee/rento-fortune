import { useEffect, useRef, useState } from 'react';
import type { PublicRoomState } from '@rento/shared';
import type { CompiledMap } from '@rento/shared/map';
import { formatMoney } from '../lib/theme';

/**
 * Short-lived stickers derived from state diffs. Nothing here is persistent:
 * every sticker removes itself after a second or two.
 */

export type StampTone = 'yellow' | 'pink' | 'red' | 'lime' | 'ink' | 'white';

export interface MoneyFlash {
  key: string;
  playerId: string;
  delta: number;
}

export interface TileStamp {
  key: string;
  tileIndex: number;
  text: string;
  tone: StampTone;
}

export interface BigStamp {
  key: string;
  text: string;
  sub?: string;
  tone: StampTone;
  burst?: boolean;
}

export interface GameEvents {
  money: MoneyFlash[];
  tileStamps: TileStamp[];
  big: BigStamp | null;
}

const MONEY_MS = 1800;
const TILE_MS = 1700;
const BIG_MS = 1500;

let seq = 0;
const nextKey = (p: string) => `${p}-${Date.now()}-${(seq += 1)}`;

export function useGameEvents(state: PublicRoomState | null, map: CompiledMap | null): GameEvents {
  const prevRef = useRef<PublicRoomState | null>(null);
  const [money, setMoney] = useState<MoneyFlash[]>([]);
  const [tileStamps, setTileStamps] = useState<TileStamp[]>([]);
  const [big, setBig] = useState<BigStamp | null>(null);
  const timers = useRef<number[]>([]);

  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), []);

  useEffect(() => {
    const prev = prevRef.current;
    prevRef.current = state;
    if (!state || !prev || !map || prev.roomCode !== state.roomCode || prev.phase === 'WAITING') return;

    const later = (ms: number, fn: () => void) => {
      timers.current.push(window.setTimeout(fn, ms));
    };

    // Money changes, per player.
    const flashes: MoneyFlash[] = [];
    for (const p of state.players) {
      const before = prev.players.find((x) => x.id === p.id);
      if (!before) continue;
      const delta = p.cash - before.cash;
      if (delta !== 0) flashes.push({ key: nextKey('m'), playerId: p.id, delta });
    }
    if (flashes.length) {
      setMoney((cur) => [...cur.filter((f) => !flashes.some((n) => n.playerId === f.playerId)), ...flashes]);
      later(MONEY_MS, () => setMoney((cur) => cur.filter((f) => !flashes.includes(f))));
    }

    const stamps: TileStamp[] = [];

    // Ownership and buildings.
    for (const [idxStr, own] of Object.entries(state.properties)) {
      const idx = Number(idxStr);
      const before = prev.properties[idx];
      if (!before) {
        stamps.push({ key: nextKey('t'), tileIndex: idx, text: prev.phase === 'AUCTION' ? '拍下!' : '买下!', tone: 'pink' });
      } else if (before.ownerId !== own.ownerId) {
        stamps.push({ key: nextKey('t'), tileIndex: idx, text: '易主', tone: 'yellow' });
      } else if (own.houses > before.houses) {
        stamps.push({ key: nextKey('t'), tileIndex: idx, text: own.houses === 5 ? '酒店!' : `+${own.houses - before.houses} 栋`, tone: 'lime' });
      } else if (own.mortgaged && !before.mortgaged) {
        stamps.push({ key: nextKey('t'), tileIndex: idx, text: '抵押', tone: 'white' });
      }
    }

    // Passing start pays a bonus: stamp it on the start tile.
    const move = state.lastMove;
    if (move && move.seq !== prev.lastMove?.seq && move.passedGo) {
      const startIdx = map.byId[map.startId]?.index;
      if (startIdx !== undefined) {
        stamps.push({ key: nextKey('t'), tileIndex: startIdx, text: `+${formatMoney(map.rules.passStartBonus)}`, tone: 'lime' });
      }
    }

    // Jail.
    let bigStamp: BigStamp | null = null;
    for (const p of state.players) {
      const before = prev.players.find((x) => x.id === p.id);
      if (!before) continue;
      if (p.inJail && !before.inJail) {
        const jailIdx = map.jailId ? map.byId[map.jailId]?.index : undefined;
        if (jailIdx !== undefined) stamps.push({ key: nextKey('t'), tileIndex: jailIdx, text: '入狱!', tone: 'red' });
        bigStamp = { key: nextKey('b'), text: '入狱!', sub: p.name, tone: 'red' };
      }
      if (p.bankrupt && !before.bankrupt) {
        bigStamp = { key: nextKey('b'), text: '破产!', sub: p.name, tone: 'ink' };
      }
    }

    // Doubles: a new roll log while the dice show a pair.
    const prevLogIds = new Set(prev.logs.map((l) => l.id));
    const newRoll = state.logs.some((l) => l.type === 'ROLL' && !prevLogIds.has(l.id));
    if (!bigStamp && newRoll && state.lastDice && state.lastDice[0] === state.lastDice[1]) {
      bigStamp = { key: nextKey('b'), text: '豹子!', tone: 'yellow', burst: true };
    }

    if (stamps.length) {
      setTileStamps((cur) => [...cur, ...stamps]);
      later(TILE_MS, () => setTileStamps((cur) => cur.filter((s) => !stamps.includes(s))));
    }
    if (bigStamp) {
      const b = bigStamp;
      setBig(b);
      later(BIG_MS, () => setBig((cur) => (cur?.key === b.key ? null : cur)));
    }
  }, [state, map]);

  return { money, tileStamps, big };
}
