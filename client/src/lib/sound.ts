/**
 * Game sounds, synthesised with Web Audio: nothing to download on a slow line.
 *
 * The palette is soft mallets (between a kalimba and a marimba) on the C major pentatonic scale,
 * wooden knocks for dice and steps, and real-ish coins for money. Everything goes through a short
 * room reverb and a limiter, at a low level, so overlapping events never get loud.
 */

export type Cue =
  | 'start'
  | 'turn'
  | 'dice'
  | 'step'
  | 'land'
  | 'buy'
  | 'gavel'
  | 'auction'
  | 'build'
  | 'coinIn'
  | 'coinOut'
  | 'passStart'
  | 'card'
  | 'jail'
  | 'doubles'
  | 'bankrupt'
  | 'win'
  | 'gameOver'
  | 'tick'
  | 'chat'
  | 'trade';

export interface PlayOptions {
  /** Loudness relative to the cue's own level; other players' events play quieter. */
  gain?: number;
  /** Seconds from now. */
  delay?: number;
  /** Money for coinIn/coinOut/passStart (more coins for more money), the step number for step, seconds left for tick. */
  amount?: number;
}

export interface SoundSettings {
  muted: boolean;
  /** 0..1 */
  volume: number;
}

/** Everything a cue needs to make sound: works with a live and with an offline (test) context. */
export interface SoundEnv {
  ctx: BaseAudioContext;
  /** Dry bus. */
  out: AudioNode;
  /** Reverb send. */
  wet: AudioNode;
  noise: AudioBuffer;
}

type CueFn = (e: SoundEnv, t: number, o: Required<PlayOptions>) => void;

// ---------------------------------------------------------------------------------------------
// Building blocks

const N = {
  C4: 261.63,
  E4: 329.63,
  G4: 392.0,
  A4: 440.0,
  C5: 523.25,
  D5: 587.33,
  E5: 659.25,
  G5: 783.99,
  A5: 880.0,
  C6: 1046.5,
  D6: 1174.66,
  E6: 1318.51,
  G6: 1567.98,
  A6: 1760.0,
};
const PENTA = [N.C5, N.D5, N.E5, N.G5, N.A5];

const rand = (lo: number, hi: number) => lo + Math.random() * (hi - lo);

/** Fast attack, exponential decay; exponential ramps cannot reach 0, hence the floor. */
function envelope(p: AudioParam, t: number, peak: number, attack: number, decay: number): void {
  p.setValueAtTime(0.0001, t);
  p.exponentialRampToValueAtTime(Math.max(peak, 0.0002), t + attack);
  p.exponentialRampToValueAtTime(0.0001, t + attack + decay);
}

/** Routes a voice to the dry bus and, a little, to the reverb. */
function send(e: SoundEnv, node: AudioNode, wet: number): void {
  node.connect(e.out);
  if (wet > 0) {
    const w = e.ctx.createGain();
    w.gain.value = wet;
    node.connect(w);
    w.connect(e.wet);
  }
}

function tone(e: SoundEnv, type: OscillatorType, freq: number, t: number, dest: AudioNode, stopAt: number): OscillatorNode {
  const o = e.ctx.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  o.connect(dest);
  o.start(t);
  o.stop(stopAt);
  return o;
}

/** A soft mallet note: a sine with a short bright overtone and a quieter metallic tine. */
function mallet(
  e: SoundEnv,
  t: number,
  freq: number,
  gain: number,
  { decay = 0.8, wet = 0.25, lowpass = 0 }: { decay?: number; wet?: number; lowpass?: number } = {}
): void {
  const bus = e.ctx.createGain();
  let head: AudioNode = bus;
  if (lowpass) {
    const f = e.ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = lowpass;
    bus.connect(f);
    head = f;
  }
  send(e, head, wet);
  const end = t + decay + 0.05;
  const partials: Array<[ratio: number, level: number, decay: number]> = [
    [1, 1, decay],
    [4, 0.3, decay * 0.16],
    [9.2, 0.07, decay * 0.05],
  ];
  for (const [ratio, level, d] of partials) {
    if (freq * ratio > 16000) continue;
    const g = e.ctx.createGain();
    envelope(g.gain, t, gain * level, 0.003, d);
    g.connect(bus);
    tone(e, 'sine', freq * ratio, t, g, end);
  }
}

/** Filtered noise, for clicks, paper and cloth. */
function hiss(
  e: SoundEnv,
  t: number,
  {
    dur,
    gain,
    type = 'bandpass',
    freq,
    freqEnd,
    q = 1,
    wet = 0.05,
  }: { dur: number; gain: number; type?: BiquadFilterType; freq: number; freqEnd?: number; q?: number; wet?: number }
): void {
  const src = e.ctx.createBufferSource();
  src.buffer = e.noise;
  const f = e.ctx.createBiquadFilter();
  f.type = type;
  f.Q.value = q;
  f.frequency.setValueAtTime(freq, t);
  if (freqEnd) f.frequency.exponentialRampToValueAtTime(freqEnd, t + dur);
  const g = e.ctx.createGain();
  envelope(g.gain, t, gain, 0.002, dur);
  src.connect(f);
  f.connect(g);
  send(e, g, wet);
  src.start(t, Math.random() * 0.5);
  src.stop(t + dur + 0.05);
}

/** A wooden knock: a triangle that drops a little in pitch, plus a click. */
function wood(e: SoundEnv, t: number, freq: number, gain: number, decay = 0.05): void {
  const g = e.ctx.createGain();
  envelope(g.gain, t, gain, 0.001, decay);
  send(e, g, 0.08);
  const o = tone(e, 'triangle', freq * 1.18, t, g, t + decay + 0.05);
  o.frequency.exponentialRampToValueAtTime(freq, t + 0.015);
  hiss(e, t, { dur: 0.012, gain: gain * 0.5, freq: freq * 2.2, q: 2.5, wet: 0 });
}

/** A low soft thump (a stamp, a bag landing). */
function thump(e: SoundEnv, t: number, gain: number, from = 150, to = 55): void {
  const g = e.ctx.createGain();
  envelope(g.gain, t, gain, 0.002, 0.13);
  send(e, g, 0.04);
  const o = tone(e, 'sine', from, t, g, t + 0.2);
  o.frequency.exponentialRampToValueAtTime(to, t + 0.12);
}

/** A coin: inharmonic plate modes, high and short; `cutoff` muffles it as it falls into the bag. */
function coin(e: SoundEnv, t: number, base: number, gain: number, cutoff = 12000): void {
  const f = e.ctx.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.value = cutoff;
  send(e, f, 0.14);
  const modes: Array<[ratio: number, level: number, decay: number]> = [
    [1, 1, 0.24],
    [1.594, 0.7, 0.17],
    [2.136, 0.5, 0.12],
    [2.653, 0.32, 0.09],
    [3.156, 0.2, 0.06],
  ];
  for (const [ratio, level, decay] of modes) {
    const hz = base * ratio * rand(0.995, 1.005);
    if (hz > 16000) continue;
    const g = e.ctx.createGain();
    envelope(g.gain, t, gain * level, 0.001, decay);
    g.connect(f);
    tone(e, 'sine', hz, t, g, t + decay + 0.05);
  }
  hiss(e, t, { dur: 0.006, gain: gain * 0.6, type: 'highpass', freq: 5000, wet: 0 });
}

/** Coins landing in a cloth pouch: a muffled thud and a short rustle. */
function pouch(e: SoundEnv, t: number, gain: number): void {
  thump(e, t, gain * 0.7, 125, 60);
  hiss(e, t, { dur: 0.1, gain: gain * 0.55, type: 'lowpass', freq: 520, q: 0.7, wet: 0.03 });
  hiss(e, t + 0.01, { dur: 0.05, gain: gain * 0.14, freq: 1500, q: 0.8, wet: 0 });
}

/** A heavy iron clank (jail door). */
function clank(e: SoundEnv, t: number, base: number, gain: number): void {
  const f = e.ctx.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.value = 2600;
  send(e, f, 0.3);
  const modes: Array<[number, number, number]> = [
    [1, 1, 0.5],
    [2.32, 0.6, 0.34],
    [4.25, 0.4, 0.22],
    [6.63, 0.25, 0.14],
  ];
  for (const [ratio, level, decay] of modes) {
    const g = e.ctx.createGain();
    envelope(g.gain, t, gain * level, 0.002, decay);
    g.connect(f);
    tone(e, 'triangle', base * ratio, t, g, t + decay + 0.05);
  }
  hiss(e, t, { dur: 0.03, gain: gain * 0.5, freq: 1800, q: 1.2, wet: 0.1 });
}

/** More money, more coins: 2 for pocket change up to 6 for a fortune. */
export function coinCount(amount: number): number {
  const n = Math.round(2 + Math.log10(Math.max(amount, 10) / 20) * 1.6);
  return Math.max(2, Math.min(6, n));
}

// ---------------------------------------------------------------------------------------------
// The cues

const CUES: Record<Cue, CueFn> = {
  start: (e, t, { gain }) => {
    [N.C5, N.E5, N.G5, N.C6].forEach((f, i) => mallet(e, t + i * 0.08, f, 0.3 * gain, { decay: 0.9 }));
  },
  turn: (e, t, { gain }) => {
    mallet(e, t, N.D5, 0.42 * gain, { decay: 0.9 });
    mallet(e, t + 0.12, N.A5, 0.36 * gain, { decay: 1.1 });
    mallet(e, t + 0.24, N.E6, 0.12 * gain, { decay: 1.2, wet: 0.45 });
  },
  dice: (e, t, { gain }) => {
    let at = t;
    for (let i = 0; i < 5; i++) {
      wood(e, at, rand(1500, 2600), (0.3 - i * 0.035) * gain, 0.035);
      at += rand(0.045, 0.085);
    }
    wood(e, at + 0.02, 380, 0.28 * gain, 0.07);
  },
  step: (e, t, { gain, amount }) => {
    wood(e, t, PENTA[amount % PENTA.length] * 2, 0.3 * gain, 0.04);
  },
  land: (e, t, { gain }) => {
    wood(e, t, 560, 0.3 * gain, 0.06);
    thump(e, t, 0.3 * gain, 170, 80);
  },
  buy: (e, t, { gain }) => {
    thump(e, t, 0.5 * gain);
    hiss(e, t, { dur: 0.05, gain: 0.18 * gain, type: 'lowpass', freq: 1800 });
    mallet(e, t + 0.07, N.C5, 0.24 * gain);
    mallet(e, t + 0.07, N.G5, 0.18 * gain);
    mallet(e, t + 0.16, N.C6, 0.15 * gain, { decay: 1 });
  },
  gavel: (e, t, { gain }) => {
    wood(e, t, 470, 0.4 * gain, 0.08);
    wood(e, t + 0.14, 520, 0.48 * gain, 0.09);
    mallet(e, t + 0.26, N.G5, 0.2 * gain, { decay: 1 });
  },
  auction: (e, t, { gain }) => {
    mallet(e, t, N.A5, 0.28 * gain, { decay: 1.4, wet: 0.4 });
    mallet(e, t + 0.18, N.E6, 0.16 * gain, { decay: 1.4, wet: 0.4 });
  },
  build: (e, t, { gain }) => {
    wood(e, t, 900, 0.3 * gain, 0.05);
    wood(e, t + 0.11, 1000, 0.3 * gain, 0.05);
    mallet(e, t + 0.24, N.E5, 0.24 * gain);
    mallet(e, t + 0.32, N.A5, 0.22 * gain, { decay: 1 });
  },
  coinIn: (e, t, { gain, amount }) => {
    const n = coinCount(amount);
    let at = t;
    for (let i = 0; i < n; i++) {
      coin(e, at, rand(2700, 3700), (0.26 - i * 0.02) * gain, 10000 - i * 1300);
      at += rand(0.045, 0.075);
    }
    pouch(e, at + 0.03, 0.55 * gain);
  },
  coinOut: (e, t, { gain }) => {
    coin(e, t, 3000, 0.12 * gain, 5000);
    mallet(e, t + 0.03, N.A4, 0.3 * gain, { decay: 0.5, lowpass: 1600 });
    mallet(e, t + 0.15, N.E4, 0.3 * gain, { decay: 0.7, lowpass: 1400 });
  },
  passStart: (e, t, o) => {
    [N.C5, N.E5, N.G5, N.C6].forEach((f, i) => mallet(e, t + i * 0.055, f, 0.2 * o.gain, { decay: 0.7 }));
    CUES.coinIn(e, t + 0.26, o);
  },
  card: (e, t, { gain }) => {
    hiss(e, t, { dur: 0.08, gain: 0.2 * gain, freq: 1800, freqEnd: 5200, q: 0.9 });
    hiss(e, t + 0.09, { dur: 0.06, gain: 0.13 * gain, freq: 2600, freqEnd: 6000, q: 0.9 });
    mallet(e, t + 0.2, N.E6, 0.14 * gain, { decay: 1.2, wet: 0.5 });
    mallet(e, t + 0.28, N.A5, 0.12 * gain, { decay: 1.2, wet: 0.5 });
  },
  jail: (e, t, { gain }) => {
    clank(e, t, 196, 0.3 * gain);
    clank(e, t + 0.17, 175, 0.26 * gain);
    mallet(e, t + 0.36, N.E4, 0.22 * gain, { decay: 1, lowpass: 1200 });
    mallet(e, t + 0.54, N.C4, 0.22 * gain, { decay: 1.2, lowpass: 1000 });
  },
  doubles: (e, t, { gain }) => {
    [N.C6, N.D6, N.E6, N.G6, N.A6].forEach((f, i) => mallet(e, t + i * 0.045, f, 0.13 * gain, { decay: 0.8, wet: 0.4 }));
  },
  bankrupt: (e, t, { gain }) => {
    [N.G4, N.E4, N.C4].forEach((f, i) => mallet(e, t + i * 0.24, f, 0.3 * gain, { decay: 1, lowpass: 1500 }));
    thump(e, t + 0.48, 0.3 * gain, 120, 45);
  },
  win: (e, t, { gain }) => {
    [N.C5, N.E5, N.G5, N.C6].forEach((f, i) => mallet(e, t + i * 0.09, f, 0.28 * gain, { decay: 0.9 }));
    for (const f of [N.G5, N.C6, N.E6]) mallet(e, t + 0.42, f, 0.2 * gain, { decay: 1.8, wet: 0.45 });
  },
  gameOver: (e, t, { gain }) => {
    [N.E5, N.D5, N.C5].forEach((f, i) => mallet(e, t + i * 0.16, f, 0.26 * gain, { decay: 1 }));
    mallet(e, t + 0.48, N.C4, 0.24 * gain, { decay: 1.6, wet: 0.4 });
  },
  tick: (e, t, { gain, amount }) => {
    const urgent = amount > 0 && amount <= 3;
    wood(e, t, urgent ? 2100 : 1700, (urgent ? 0.42 : 0.28) * gain, 0.035);
  },
  chat: (e, t, { gain }) => {
    const g = e.ctx.createGain();
    envelope(g.gain, t, 0.3 * gain, 0.004, 0.09);
    send(e, g, 0.1);
    const o = tone(e, 'sine', 520, t, g, t + 0.15);
    o.frequency.exponentialRampToValueAtTime(880, t + 0.05);
  },
  trade: (e, t, { gain }) => {
    wood(e, t, 700, 0.26 * gain, 0.06);
    wood(e, t + 0.12, 700, 0.26 * gain, 0.06);
    mallet(e, t + 0.26, N.D6, 0.18 * gain, { decay: 1, wet: 0.35 });
  },
};

export const CUE_NAMES = Object.keys(CUES) as Cue[];

/** Plays one cue into an environment at audio time `t` (used live and by tests). */
export function renderCue(env: SoundEnv, cue: Cue, t: number, o: PlayOptions = {}): void {
  CUES[cue](env, t, { gain: o.gain ?? 1, delay: 0, amount: o.amount ?? 0 });
}

/** A second of white noise, shared by every noisy voice. */
export function makeNoise(ctx: BaseAudioContext): AudioBuffer {
  const buf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  return buf;
}

/** A small, darkish room: decaying stereo noise. */
function makeImpulse(ctx: BaseAudioContext, seconds = 1.4, power = 3.2): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, power);
  }
  return buf;
}

/** Reverb, limiter and master volume; returns the environment and the master gain. */
export function buildChain(ctx: BaseAudioContext, level: number): { env: SoundEnv; master: GainNode } {
  const master = ctx.createGain();
  master.gain.value = level;
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -16;
  limiter.knee.value = 8;
  limiter.ratio.value = 10;
  limiter.attack.value = 0.002;
  limiter.release.value = 0.2;
  const out = ctx.createGain();
  const wet = ctx.createGain();
  const reverb = ctx.createConvolver();
  reverb.buffer = makeImpulse(ctx);
  const damp = ctx.createBiquadFilter();
  damp.type = 'lowpass';
  damp.frequency.value = 4200;
  out.connect(limiter);
  wet.connect(reverb);
  reverb.connect(damp);
  damp.connect(limiter);
  limiter.connect(master);
  master.connect(ctx.destination);
  return { env: { ctx, out, wet, noise: makeNoise(ctx) }, master };
}

// ---------------------------------------------------------------------------------------------
// The live engine

const STORAGE_KEY = 'rento.sound.v1';
const DEFAULTS: SoundSettings = { muted: false, volume: 0.6 };

/** Same cue again within this many ms is dropped, so a burst of updates stays one sound. */
const MIN_GAP_MS: Partial<Record<Cue, number>> = { step: 0, tick: 400, chat: 500, coinIn: 150, coinOut: 150 };

function loadSettings(): SoundSettings {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Partial<SoundSettings> | null;
    if (raw && typeof raw === 'object') {
      const volume = typeof raw.volume === 'number' && raw.volume >= 0 && raw.volume <= 1 ? raw.volume : DEFAULTS.volume;
      return { muted: raw.muted === true, volume };
    }
  } catch {
    // ignore
  }
  return { ...DEFAULTS };
}

/** Perceived loudness grows roughly with the square of the slider. */
const levelOf = (s: SoundSettings) => (s.muted ? 0 : 0.8 * s.volume * s.volume);

class SoundEngine {
  private ctx: AudioContext | null = null;
  private env: SoundEnv | null = null;
  private master: GainNode | null = null;
  private last = new Map<Cue, number>();
  private settings = loadSettings();
  private listeners = new Set<() => void>();

  getSettings = (): SoundSettings => this.settings;

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  setSettings(patch: Partial<SoundSettings>): void {
    this.settings = { ...this.settings, ...patch };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.settings));
    } catch {
      // ignore
    }
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(levelOf(this.settings), this.ctx.currentTime, 0.03);
    this.listeners.forEach((fn) => fn());
  }

  /** Browsers start audio only from a click or key press: call this from one. */
  unlock = (): void => {
    if (!this.ctx) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      this.ctx = new Ctor({ latencyHint: 'interactive' });
      const { env, master } = buildChain(this.ctx, levelOf(this.settings));
      this.env = env;
      this.master = master;
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  };

  /** For the preview buttons (a click): starts audio if needed, then plays. */
  preview(cue: Cue, o: PlayOptions = {}): void {
    this.unlock();
    if (!this.ctx) return;
    if (this.ctx.state === 'running') this.play(cue, o);
    else void this.ctx.resume().then(() => this.play(cue, o));
  }

  play(cue: Cue, o: PlayOptions = {}): void {
    if (this.settings.muted || !this.ctx || !this.env || this.ctx.state !== 'running') return;
    const delay = Math.max(0, o.delay ?? 0);
    const at = performance.now() + delay * 1000;
    const gap = MIN_GAP_MS[cue] ?? 80;
    if (gap > 0 && at - (this.last.get(cue) ?? -Infinity) < gap) return;
    this.last.set(cue, at);
    renderCue(this.env, cue, this.ctx.currentTime + 0.01 + delay, o);
  }
}

export const sound = new SoundEngine();

let unlockInstalled = false;
/** Unlocks audio on the first click or key press anywhere (and again if the browser suspends it). */
export function installSoundUnlock(): void {
  if (unlockInstalled || typeof window === 'undefined') return;
  unlockInstalled = true;
  window.addEventListener('pointerdown', sound.unlock, { capture: true, passive: true });
  window.addEventListener('keydown', sound.unlock, { capture: true });
}
