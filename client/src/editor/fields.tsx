import { useEffect, useState, type ReactNode } from 'react';

export function Label({ children, hint }: { children: ReactNode; hint?: ReactNode }) {
  return (
    <span className="flex items-baseline justify-between gap-2 text-xs font-black">
      <span>{children}</span>
      {hint && <span className="font-mono text-[10px] font-bold text-ink/55">{hint}</span>}
    </span>
  );
}

export function Row({ label, hint, children }: { label: ReactNode; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <Label hint={hint}>{label}</Label>
      {children}
    </label>
  );
}

const inputClass =
  'w-full min-w-0 border-3 border-ink bg-white px-2 py-1.5 text-sm font-bold outline-none placeholder:font-normal placeholder:text-ink/40 focus:bg-paper';

export function TextInput({
  value,
  onChange,
  placeholder,
  mono,
  maxLength,
}: {
  value: string | undefined;
  onChange: (v: string) => void;
  placeholder?: string;
  mono?: boolean;
  maxLength?: number;
}) {
  return (
    <input
      value={value ?? ''}
      maxLength={maxLength}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
      className={`${inputClass} ${mono ? 'font-mono' : ''}`}
    />
  );
}

/** Text input that only commits on Enter or blur; shows `error` when the commit is refused. */
export function CommitInput({
  value,
  onCommit,
  mono,
  placeholder,
}: {
  value: string;
  onCommit: (v: string) => string | null;
  mono?: boolean;
  placeholder?: string;
}) {
  const [draft, setDraft] = useState(value);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setDraft(value);
    setError(null);
  }, [value]);
  const commit = () => {
    if (draft === value) return;
    const err = onCommit(draft.trim());
    setError(err);
    if (err) return;
  };
  return (
    <div className="flex flex-col gap-1">
      <input
        value={draft}
        placeholder={placeholder}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
          if (e.key === 'Escape') {
            setDraft(value);
            setError(null);
          }
        }}
        className={`${inputClass} ${mono ? 'font-mono' : ''} ${error ? '!bg-brand-red/20' : ''}`}
      />
      {error && <span className="text-[11px] font-bold text-brand-red">{error}</span>}
    </div>
  );
}

/** Number input: empty means "use the default" (undefined). */
export function NumberInput({
  value,
  onChange,
  placeholder,
  min,
  max,
  step,
}: {
  value: number | undefined;
  onChange: (v: number | undefined) => void;
  placeholder?: string;
  min?: number;
  max?: number;
  step?: number;
}) {
  const [text, setText] = useState(value === undefined ? '' : String(value));
  useEffect(() => {
    setText((t) => (t !== '' && Number(t) === value ? t : value === undefined ? '' : String(value)));
  }, [value]);
  return (
    <input
      type="number"
      inputMode="decimal"
      value={text}
      min={min}
      max={max}
      step={step}
      placeholder={placeholder}
      onChange={(e) => {
        setText(e.target.value);
        if (e.target.value.trim() === '') onChange(undefined);
        else {
          const n = Number(e.target.value);
          if (Number.isFinite(n)) onChange(n);
        }
      }}
      className={`${inputClass} font-mono`}
    />
  );
}

/** Comma-separated integers, e.g. a rent table. Empty = default. */
export function NumberListInput({
  value,
  onChange,
  placeholder,
}: {
  value: number[] | undefined;
  onChange: (v: number[] | undefined) => void;
  placeholder?: string;
}) {
  const [text, setText] = useState(value?.join(', ') ?? '');
  useEffect(() => {
    setText((t) => (sameList(parseList(t), value) ? t : value?.join(', ') ?? ''));
  }, [value]);
  return (
    <input
      value={text}
      placeholder={placeholder}
      onChange={(e) => {
        setText(e.target.value);
        const list = parseList(e.target.value);
        if (e.target.value.trim() === '') onChange(undefined);
        else if (list) onChange(list);
      }}
      className={`${inputClass} font-mono`}
    />
  );
}

function parseList(s: string): number[] | undefined {
  const parts = s
    .split(/[,，\s]+/)
    .map((x) => x.trim())
    .filter(Boolean);
  if (parts.length === 0) return undefined;
  const nums = parts.map(Number);
  return nums.every((n) => Number.isInteger(n) && n >= 0) ? nums : undefined;
}

function sameList(a: number[] | undefined, b: number[] | undefined): boolean {
  if (!a || !b) return a === b;
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

export function Select<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value as T)} className={`${inputClass} cursor-pointer`}>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

export function Toggle({ on, onChange, children }: { on: boolean; onChange: (v: boolean) => void; children: ReactNode }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={() => onChange(!on)}
      className={`inline-flex items-center gap-1.5 border-3 border-ink px-2 py-1 text-xs font-black ${on ? 'bg-ink text-brand-yellow' : 'bg-white'}`}
    >
      <span className={`h-3 w-3 border-2 ${on ? 'border-brand-yellow bg-brand-yellow' : 'border-ink bg-white'}`} />
      {children}
    </button>
  );
}

export function SectionTitle({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <h3 className="text-base font-black">{children}</h3>
      {right}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="border-3 border-dashed border-ink bg-white/60 p-3 text-sm font-bold">{children}</div>;
}
