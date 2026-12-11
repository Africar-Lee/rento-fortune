import { motion } from 'framer-motion';

const PIP_POSITIONS: Record<number, number[]> = {
  1: [4],
  2: [0, 8],
  3: [0, 4, 8],
  4: [0, 2, 6, 8],
  5: [0, 2, 4, 6, 8],
  6: [0, 2, 3, 5, 6, 8],
};

function SingleDie({ value, seq }: { value: number; seq: number }) {
  const pips = PIP_POSITIONS[value] ?? PIP_POSITIONS[1];
  return (
    <motion.div
      key={`${seq}-${value}`}
      initial={{ rotate: -140, scale: 0.65, y: -12 }}
      animate={{ rotate: 0, scale: 1, y: 0 }}
      transition={{ type: 'spring', stiffness: 360, damping: 18 }}
      className="grid h-11 w-11 grid-cols-3 grid-rows-3 place-items-center rounded-xl border border-slate-300 bg-gradient-to-br from-white to-slate-200 p-1.5 shadow-lg sm:h-12 sm:w-12"
    >
      {Array.from({ length: 9 }, (_, idx) => (
        <span
          key={idx}
          className={`h-2 w-2 rounded-full transition-opacity ${
            pips.includes(idx)
              ? value === 1
                ? 'bg-rose-600 shadow-sm'
                : 'bg-slate-800'
              : 'opacity-0'
          }`}
        />
      ))}
    </motion.div>
  );
}

export function Dice3D({
  dice,
  seq,
}: {
  dice: [number, number] | null;
  seq: number;
}) {
  const [d1, d2] = dice ?? [1, 1];
  const isDoubles = dice !== null && d1 === d2;

  return (
    <div className="flex flex-col items-center gap-1.5">
      <div className="flex items-center gap-2.5">
        <SingleDie value={d1} seq={seq} />
        <SingleDie value={d2} seq={seq + 1} />
      </div>
      {dice && (
        <span
          className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold tracking-wide ${
            isDoubles
              ? 'bg-amber-400/20 text-amber-300 ring-1 ring-amber-400/50'
              : 'bg-slate-900/60 text-slate-200'
          }`}
        >
          点数 {d1 + d2}
          {isDoubles ? ' · 豹子!' : ''}
        </span>
      )}
    </div>
  );
}
