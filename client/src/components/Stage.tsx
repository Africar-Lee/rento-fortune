import { AnimatePresence, motion } from 'framer-motion';
import type { PublicRoomState } from '@rento/shared';
import { formatMoney, stripEmoji } from '../lib/theme';

const PIPS: Record<number, number[]> = {
  1: [4],
  2: [0, 8],
  3: [0, 4, 8],
  4: [0, 2, 6, 8],
  5: [0, 2, 4, 6, 8],
  6: [0, 2, 3, 5, 6, 8],
};

function Die({ value, rot, size, rollKey }: { value: number; rot: number; size: number; rollKey: string }) {
  const pips = PIPS[value] ?? PIPS[1];
  const pip = Math.round(size * 0.15);
  return (
    <motion.div
      key={`${rollKey}-${rot}`}
      initial={{ rotate: rot - 200, scale: 0.6, y: -16 }}
      animate={{ rotate: rot, scale: 1, y: 0 }}
      transition={{ type: 'spring', stiffness: 320, damping: 17 }}
      className="grid grid-cols-3 grid-rows-3 place-items-center border-4 border-ink bg-white shadow-hard-md"
      style={{ width: size, height: size, padding: Math.round(size * 0.12) }}
      aria-label={`骰子 ${value}`}
      role="img"
    >
      {Array.from({ length: 9 }, (_, i) => (
        <span key={i} style={{ width: pip, height: pip, background: pips.includes(i) ? '#111' : 'transparent' }} />
      ))}
    </motion.div>
  );
}

export function DicePair({ dice, size = 72, rollKey }: { dice: [number, number] | null; size?: number; rollKey: string }) {
  const [a, b] = dice ?? [1, 1];
  const total = dice ? a + b : null;
  return (
    <div className="flex items-center" style={{ gap: Math.round(size * 0.28) }}>
      <Die value={a} rot={-10} size={size} rollKey={rollKey} />
      <Die value={b} rot={8} size={size} rollKey={rollKey} />
      <div
        className="text-stroke font-latin leading-none text-white"
        style={{ fontSize: Math.round(size * 0.68), textShadow: '4px 4px 0 #111', opacity: total ? 1 : 0.35 }}
        aria-label={total ? `合计 ${total}` : '尚未掷骰'}
      >
        {total ?? '–'}
      </div>
    </div>
  );
}

export function TurnSticker({
  label,
  countdownSec,
  tilt = -4,
}: {
  label: string;
  countdownSec: number | null;
  tilt?: number;
}) {
  return (
    <div
      className="inline-flex items-center gap-2.5 border-3 border-ink bg-brand-yellow py-2 pl-3.5 pr-2.5 shadow-hard"
      style={{ transform: `rotate(${tilt}deg)` }}
    >
      <span className="text-lg font-black leading-none">{label}</span>
      {countdownSec !== null && (
        <span
          className={`px-1.5 py-1 font-mono text-base font-bold leading-none ${
            countdownSec <= 10 ? 'bg-brand-red text-ink' : 'bg-ink text-brand-yellow'
          }`}
        >
          {Math.floor(countdownSec / 60)}:{String(countdownSec % 60).padStart(2, '0')}
        </span>
      )}
    </div>
  );
}

export function EventCard({ state, width = 300, compact = false }: { state: PublicRoomState; width?: number; compact?: boolean }) {
  const card = state.lastCard;
  return (
    <AnimatePresence mode="popLayout">
      {card && (
        <motion.div
          key={`${card.id}-${state.turnNumber}-${state.moveSeq}`}
          initial={{ opacity: 0, rotate: -8, scale: 0.85, y: 20 }}
          animate={{ opacity: 1, rotate: 3, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.9 }}
          transition={{ type: 'spring', stiffness: 260, damping: 20 }}
          className={`relative border-4 border-ink bg-paper px-4 shadow-hard-lg ${compact ? 'pb-2.5 pt-3' : 'pb-3.5 pt-4'}`}
          style={{ width, maxWidth: '100%' }}
        >
          <div
            aria-hidden="true"
            className="absolute left-1/2 -top-3.5 h-6 w-24 -translate-x-1/2 -rotate-6 border-2 border-dashed border-ink bg-white/70"
          />
          <div className="font-mono text-xs font-bold">{card.deck === 'chance' ? '机会卡' : '命运卡'}</div>
          <div className={`mt-1 font-serif font-black leading-tight ${compact ? 'text-2xl' : 'text-[28px]'}`}>{stripEmoji(card.title)}</div>
          <p className="mt-1.5 text-sm font-bold leading-relaxed">{stripEmoji(card.text)}</p>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** Dice, whose turn it is, and the card just drawn. Placed on the board or in the sidebar. */
export function Stage({
  state,
  countdownSec,
  turnLabel,
  layout,
  rollKey,
  hint,
}: {
  state: PublicRoomState;
  countdownSec: number | null;
  turnLabel: string;
  layout: 'wide' | 'tall' | 'dice' | 'card' | 'sidebar';
  rollKey: string;
  hint?: string | null;
}) {
  const pot =
    state.settings.freeParkingJackpot && state.freeParkingPot > 0 ? (
      <span className="border-2 border-ink bg-white px-2 py-1 font-mono text-xs font-bold">
        奖池 {formatMoney(state.freeParkingPot)}
      </span>
    ) : null;

  if (layout === 'sidebar') {
    return (
      <div className="dots-pink border-3 border-ink p-4 shadow-hard-md">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <TurnSticker label={turnLabel} countdownSec={countdownSec} tilt={-2} />
          {pot}
        </div>
        {hint && <div className="mt-3 inline-block bg-ink px-2 py-1 text-sm font-black text-brand-yellow">{hint}</div>}
        <div className="mt-4 flex justify-center">
          <DicePair dice={state.lastDice} size={56} rollKey={rollKey} />
        </div>
        {state.lastCard && (
          <div className="mt-5 flex justify-center">
            <EventCard state={state} width={320} />
          </div>
        )}
      </div>
    );
  }

  if (layout === 'card') {
    return (
      <div className="flex h-full w-full items-center justify-center p-3">
        {state.lastCard ? (
          <EventCard state={state} width={300} compact />
        ) : (
          <div className="rotate-2 border-3 border-dashed border-ink bg-white/50 px-4 py-3 text-sm font-black">停在机会、命运格抽卡</div>
        )}
      </div>
    );
  }

  if (layout === 'dice') {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-4 p-2">
        <div className="flex flex-wrap items-center justify-center gap-3">
          <TurnSticker label={turnLabel} countdownSec={countdownSec} />
          {pot}
        </div>
        {hint && <div className="bg-ink px-2 py-1 text-sm font-black text-brand-yellow">{hint}</div>}
        <DicePair dice={state.lastDice} size={hint ? 50 : 58} rollKey={rollKey} />
      </div>
    );
  }

  const wide = layout === 'wide';
  return (
    <div className={`flex h-full w-full items-center justify-center gap-6 ${wide ? 'flex-row' : 'flex-col'}`}>
      <div className="flex flex-col items-center gap-5">
        <div className="flex flex-wrap items-center justify-center gap-3">
          <TurnSticker label={turnLabel} countdownSec={countdownSec} />
          {pot}
        </div>
        {hint && <div className="bg-ink px-2 py-1 text-sm font-black text-brand-yellow">{hint}</div>}
        <DicePair dice={state.lastDice} size={wide ? 64 : 70} rollKey={rollKey} />
      </div>
      <EventCard state={state} width={wide ? 290 : 310} />
    </div>
  );
}
