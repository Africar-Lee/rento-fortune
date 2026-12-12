import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Volume1, Volume2, VolumeX } from 'lucide-react';
import { installSoundUnlock, sound, type Cue, type PlayOptions } from '../lib/sound';

/** What the preview buttons play; a walk is several steps and a landing. */
const PREVIEWS: Array<{ label: string; cues: Array<[Cue, PlayOptions?]> }> = [
  { label: '轮到你', cues: [['turn']] },
  { label: '掷骰子', cues: [['dice']] },
  {
    label: '走路',
    cues: [
      ...[0, 1, 2, 3, 4].map((i): [Cue, PlayOptions] => ['step', { amount: i, delay: i * 0.15 }]),
      ['land', { delay: 0.75 }],
    ],
  },
  { label: '收小钱', cues: [['coinIn', { amount: 30 }]] },
  { label: '收大钱', cues: [['coinIn', { amount: 1500 }]] },
  { label: '付钱', cues: [['coinOut', { amount: 100 }]] },
  { label: '买地', cues: [['buy']] },
  { label: '盖房', cues: [['build']] },
  { label: '过起点', cues: [['passStart', { amount: 200 }]] },
  { label: '拍卖开始', cues: [['auction']] },
  { label: '拍卖落锤', cues: [['gavel']] },
  { label: '抽卡', cues: [['card']] },
  { label: '豹子', cues: [['doubles']] },
  { label: '入狱', cues: [['jail']] },
  { label: '交易邀请', cues: [['trade']] },
  { label: '聊天', cues: [['chat']] },
  { label: '读秒', cues: [['tick', { amount: 5 }]] },
  { label: '开局', cues: [['start']] },
  { label: '破产', cues: [['bankrupt']] },
  { label: '获胜', cues: [['win']] },
  { label: '终局', cues: [['gameOver']] },
];

/** The speaker button: mute, volume and a board of every sound to try. */
export function SoundControl() {
  const settings = useSyncExternalStore(sound.subscribe, sound.getSettings);
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(installSoundUnlock, []);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  const Icon = settings.muted || settings.volume === 0 ? VolumeX : settings.volume < 0.5 ? Volume1 : Volume2;
  const percent = Math.round(settings.volume * 100);

  return (
    <div ref={boxRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label="音效"
        aria-expanded={open}
        title={settings.muted ? '音效：已静音' : `音效：音量 ${percent}%`}
        className={`press grid h-11 w-11 place-items-center border-3 border-ink shadow-hard-sm ${settings.muted ? 'bg-[#DADADA]' : 'bg-white'}`}
      >
        <Icon className="h-5 w-5" strokeWidth={2.8} />
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="音效设置"
          className="absolute right-0 top-full z-50 mt-3 w-[356px] border-3 border-ink bg-paper p-4 shadow-hard-md"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-black leading-none">音效</h2>
            <button
              type="button"
              role="switch"
              aria-checked={!settings.muted}
              onClick={() => sound.setSettings({ muted: !settings.muted })}
              className={`press border-3 border-ink px-3 py-1 text-sm font-black shadow-hard-xs ${
                settings.muted ? 'bg-white' : 'bg-brand-lime'
              }`}
            >
              {settings.muted ? '已静音 · 点我打开' : '开着 · 点我静音'}
            </button>
          </div>
          <label className="mt-4 flex items-center gap-3 text-sm font-black">
            <span className="w-[72px] shrink-0">音量 {percent}%</span>
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={percent}
              disabled={settings.muted}
              onChange={(e) => sound.setSettings({ volume: Number(e.target.value) / 100 })}
              onPointerUp={() => sound.preview('coinIn', { amount: 60 })}
              className="h-2 flex-1 cursor-pointer accent-[#111] disabled:cursor-default disabled:opacity-40"
            />
          </label>
          <div className="mt-4 text-xs font-black">试听</div>
          <div className="mt-1.5 grid grid-cols-4 gap-1.5">
            {PREVIEWS.map(({ label, cues }) => (
              <button
                key={label}
                type="button"
                disabled={settings.muted}
                onClick={() => cues.forEach(([cue, o]) => sound.preview(cue, o))}
                className="border-2 border-ink bg-white px-1 py-1.5 text-[13px] font-black hover:bg-brand-yellow disabled:text-ink/35 disabled:hover:bg-white"
              >
                {label}
              </button>
            ))}
          </div>
          <p className="mt-3 text-xs font-bold leading-snug">别人的动静比你自己的轻一半；你的回合最后 5 秒会轻轻读秒。</p>
        </div>
      )}
    </div>
  );
}
