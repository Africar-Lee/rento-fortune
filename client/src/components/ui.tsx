import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { X } from 'lucide-react';
import type { PublicPlayer } from '@rento/shared';
import type { MapTileType } from '@rento/shared/map';
import { INK, inkOn, playerGlyph, tokenShapeOf, type TokenShape } from '../lib/theme';

/* ------------------------------------------------------------------ */
/* Buttons                                                             */
/* ------------------------------------------------------------------ */

type BtnTone = 'yellow' | 'pink' | 'lime' | 'white' | 'red' | 'ink' | 'paper';

const TONE_CLASS: Record<BtnTone, string> = {
  yellow: 'bg-brand-yellow text-ink',
  pink: 'bg-brand-pink text-ink',
  lime: 'bg-brand-lime text-ink',
  white: 'bg-white text-ink',
  paper: 'bg-paper text-ink',
  red: 'bg-brand-red text-ink',
  ink: 'bg-ink text-brand-yellow',
};

interface BtnProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  tone?: BtnTone;
  size?: 'sm' | 'md' | 'lg' | 'xl';
}

export function Btn({ tone = 'white', size = 'md', className = '', children, ...rest }: BtnProps) {
  const sizeClass =
    size === 'sm'
      ? 'min-h-[36px] px-3 text-[13px] shadow-hard-xs'
      : size === 'md'
      ? 'min-h-[46px] px-4 text-[15px] shadow-hard-sm'
      : size === 'lg'
      ? 'min-h-[58px] px-5 text-lg shadow-hard'
      : 'min-h-[80px] px-6 shadow-hard-lg border-4';
  return (
    <button
      type="button"
      {...rest}
      className={`press inline-flex items-center justify-center gap-2 border-3 border-ink font-black ${TONE_CLASS[tone]} ${sizeClass} disabled:!bg-[#DADADA] disabled:!text-ink/45 disabled:!shadow-none ${className}`}
    >
      {children}
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* Panels and modals                                                   */
/* ------------------------------------------------------------------ */

export function Panel({
  children,
  className = '',
  tone = 'white',
}: {
  children: ReactNode;
  className?: string;
  tone?: 'white' | 'paper' | 'ink' | 'yellow';
}) {
  const bg =
    tone === 'paper' ? 'bg-paper' : tone === 'ink' ? 'bg-ink text-brand-yellow' : tone === 'yellow' ? 'bg-brand-yellow' : 'bg-white';
  return <div className={`border-3 border-ink shadow-hard-md ${bg} ${className}`}>{children}</div>;
}

export function Modal({
  title,
  kicker,
  onClose,
  children,
  width = 'max-w-lg',
  tilt = 0,
  footer,
}: {
  title: ReactNode;
  kicker?: ReactNode;
  onClose?: () => void;
  children: ReactNode;
  width?: string;
  tilt?: number;
  footer?: ReactNode;
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/60 p-6"
      onClick={onClose}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
        style={{ transform: tilt ? `rotate(${tilt}deg)` : undefined }}
        className={`flex max-h-[88vh] w-full ${width} flex-col border-4 border-ink bg-paper shadow-hard-xl`}
      >
        <div className="flex items-start justify-between gap-3 border-b-3 border-ink bg-white px-5 py-3.5">
          <div className="min-w-0">
            {kicker && <div className="font-mono text-xs font-bold uppercase tracking-wide">{kicker}</div>}
            <h3 className="truncate text-2xl font-black leading-tight">{title}</h3>
          </div>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭"
              className="press grid h-10 w-10 shrink-0 place-items-center border-3 border-ink bg-white shadow-hard-xs"
            >
              <X className="h-5 w-5" strokeWidth={3} />
            </button>
          )}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="flex flex-wrap justify-end gap-3 border-t-3 border-ink bg-white px-5 py-3.5">{footer}</div>}
      </div>
    </div>
  );
}

export function Chip({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-1 border-2 border-ink px-1.5 py-0.5 font-mono text-[11px] font-bold leading-none ${className}`}>
      {children}
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* Tokens                                                              */
/* ------------------------------------------------------------------ */

function shapeElement(shape: TokenShape, fill: string, dx = 0, dy = 0) {
  const t = `translate(${dx} ${dy})`;
  const common = { fill, stroke: INK, strokeWidth: 2.5, strokeLinejoin: 'round' as const, transform: t };
  switch (shape) {
    case 'circle':
      return <circle cx="16" cy="16" r="13.5" {...common} />;
    case 'diamond':
      return <polygon points="16,1.8 30.2,16 16,30.2 1.8,16" {...common} />;
    case 'hexagon':
      return <polygon points="9,2.5 23,2.5 29.8,16 23,29.5 9,29.5 2.2,16" {...common} />;
    case 'pentagon':
      return <polygon points="16,1.8 30.2,12.3 24.8,29.8 7.2,29.8 1.8,12.3" {...common} />;
    case 'shield':
      return <polygon points="2.5,2.5 29.5,2.5 29.5,17 16,30.2 2.5,17" {...common} />;
    case 'octagon':
      return <polygon points="10.5,2.2 21.5,2.2 29.8,10.5 29.8,21.5 21.5,29.8 10.5,29.8 2.2,21.5 2.2,10.5" {...common} />;
    default:
      return <rect x="2.2" y="2.2" width="27.6" height="27.6" {...common} />;
  }
}

export function TokenGlyph({
  color,
  shape,
  glyph,
  size = 28,
  title,
}: {
  color: string;
  shape: TokenShape;
  glyph: string;
  size?: number;
  title?: string;
}) {
  return (
    <svg width={size} height={size} viewBox="-1 -1 35 35" role="img" aria-label={title ?? glyph} className="shrink-0 overflow-visible">
      {shapeElement(shape, INK, 2.5, 2.5)}
      {shapeElement(shape, color)}
      <text
        x="16"
        y="16.5"
        textAnchor="middle"
        dominantBaseline="central"
        fontSize={shape === 'diamond' ? 13 : 16}
        fontWeight={900}
        fill={inkOn(color)}
        style={{ fontFamily: '"PingFang SC","Microsoft YaHei",system-ui,sans-serif' }}
      >
        {glyph}
      </text>
    </svg>
  );
}

export function PlayerToken({ player, size = 28 }: { player: PublicPlayer; size?: number }) {
  return (
    <TokenGlyph
      color={player.avatarColor}
      shape={tokenShapeOf(player.avatarIcon)}
      glyph={playerGlyph(player.name)}
      size={size}
      title={player.name}
    />
  );
}

/* ------------------------------------------------------------------ */
/* Tile icons (stroke SVG, no emoji)                                   */
/* ------------------------------------------------------------------ */

export function TileIcon({ type, size = 22, tags = [] }: { type: MapTileType; size?: number; tags?: string[] }) {
  const p = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2.6,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
  };
  switch (type) {
    case 'chance':
      return (
        <span aria-hidden="true" className="font-latin leading-none" style={{ fontSize: size * 1.15 }}>
          ?
        </span>
      );
    case 'fate':
      return (
        <svg {...p}>
          <path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z" />
        </svg>
      );
    case 'tax':
      return (
        <svg {...p}>
          <circle cx="12" cy="12" r="9" />
          <path d="M12 6v12" />
          <path d="M15 9h-4a2 2 0 0 0 0 4h2a2 2 0 0 1 0 4H9" />
        </svg>
      );
    case 'transit':
      return (
        <svg {...p}>
          <rect x="5" y="3" width="14" height="14" rx="3" />
          <path d="M5 11h14" />
          <path d="M8 21l2-4" />
          <path d="M16 21l-2-4" />
        </svg>
      );
    case 'utility':
      return tags.some((t) => /water|水/.test(t)) ? (
        <svg {...p}>
          <path d="M12 2.5s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z" />
        </svg>
      ) : (
        <svg {...p}>
          <path d="M13 2L4 14h7l-1 8 9-12h-7z" />
        </svg>
      );
    case 'toll':
      return (
        <svg {...p}>
          <path d="M4 20V8" />
          <path d="M4 9h16l-2 4H4" />
        </svg>
      );
    case 'jail':
      return (
        <svg {...p}>
          <rect x="4" y="4" width="16" height="16" />
          <path d="M9 4v16M15 4v16" />
        </svg>
      );
    case 'go_to_jail':
      return (
        <svg {...p}>
          <path d="M5 12h12" />
          <path d="M13 7l5 5-5 5" />
          <rect x="18.5" y="5" width="2" height="14" fill="currentColor" stroke="none" />
        </svg>
      );
    case 'rest':
      return (
        <svg {...p}>
          <path d="M5 11h11v5a4 4 0 0 1-4 4H9a4 4 0 0 1-4-4z" />
          <path d="M16 12h1.5a2.5 2.5 0 0 1 0 5H16" />
          <path d="M9 4v3M12.5 4v3" />
        </svg>
      );
    case 'start':
      return (
        <svg {...p}>
          <path d="M5 21V4" />
          <path d="M5 4h12l-2.5 4L17 12H5" />
        </svg>
      );
    default:
      return null;
  }
}
