/** Render quality tiers (M0-6). full = template as designed; lite = no bloom, ~1,500 particles, DPR 1,
 *  no code rain, no scanlines; css = no WebGL context at all, the orb is drawn with CSS/SVG. */
export type Quality = 'full' | 'lite' | 'css';
export const QUALITIES: readonly Quality[] = ['full', 'lite', 'css'];
/** Tiers the owner can pick and the watchdog can fall to on a PC. `css` is only for `?quality=css` (the Pi kiosk),
 *  no WebGL, or reduced motion: it never comes from a slow frame rate or the header button. */
export const PICKABLE: readonly Quality[] = ['full', 'lite'];

export const FULL_MIN_FPS = 30;
export const FPS_WINDOW_MS = 3000;
export const FPS_WARMUP_MS = 1000;
/** Slow windows in a row before `full` drops to `lite`: one hiccup (GC, a tab switch, a busy GPU) is not a slow display. */
export const SLOW_WINDOWS = 2;
/** Good time at `lite` after an automatic drop before `full` is tried again (it used to take a reload). */
export const RECOVER_MS = 5 * 60_000;

export function parseQuality(v: unknown): Quality | null {
  return QUALITIES.find((q) => q === v) ?? null;
}

export function parseQualityQuery(search: string): Quality | null {
  return parseQuality(new URLSearchParams(search).get('quality'));
}

const KEY = 'vega.quality';

export function readStoredQuality(): Quality | null {
  try {
    const q = parseQuality(localStorage.getItem(KEY));
    return q && PICKABLE.includes(q) ? q : null; // an old stored `css` no longer pins the page to css
  } catch {
    return null;
  }
}

export function writeStoredQuality(q: Quality): void {
  try {
    localStorage.setItem(KEY, q);
  } catch {
    /* storage unavailable: the choice simply is not remembered */
  }
}

export interface ResolveInput {
  query: Quality | null;
  stored: Quality | null;
  reducedMotion: boolean;
  /** A touch screen (`pointer: coarse`): a phone runs `lite`, it has no use for bloom and 6,500 particles. */
  coarse?: boolean;
  /** Only called when nothing else decided; probing creates a (temporary) WebGL context. */
  probeWebGL: () => boolean;
}

/** `auto` is true when the tier was not chosen by the user, so the FPS watchdog may lower it. */
export function resolveQuality(i: ResolveInput): { quality: Quality; auto: boolean } {
  if (i.query) return { quality: i.query, auto: false };
  if (i.stored) return { quality: i.stored, auto: false };
  if (i.reducedMotion) return { quality: 'css', auto: false };
  if (!i.probeWebGL()) return { quality: 'css', auto: true };
  return { quality: i.coarse ? 'lite' : 'full', auto: true };
}

export function probeWebGL(): boolean {
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2') || c.getContext('webgl');
    if (!gl) return false;
    (gl as WebGLRenderingContext).getExtension('WEBGL_lose_context')?.loseContext();
    return true;
  } catch {
    return false;
  }
}

/** The tier to fall back to for a measured FPS, or null if the current tier is fine. `lite` is the floor. */
export function nextQuality(current: Quality, fps: number): Quality | null {
  if (current === 'full' && fps < FULL_MIN_FPS) return 'lite';
  return null;
}

/**
 * Frame rate over fixed windows, after a warm-up, from the median (p50) frame time: a few long frames (GC, a tab
 * switch) do not decide it. The HUD rests between frames on purpose (20 or 5 fps, main.js): `tick` takes that rest
 * as `restMs`, and only the time beyond it counts, so a capped frame rate is not read as a slow display. A very slow
 * display (frames more than a second apart) must be measured as slow, so there is no stall detection here: the caller
 * resets the meter when the tab is hidden or the loop was stopped.
 */
export class FpsMeter {
  private start = -1;
  private windowStart = -1;
  private last = -1;
  private times: number[] = [];

  constructor(
    private readonly windowMs = FPS_WINDOW_MS,
    private readonly warmupMs = FPS_WARMUP_MS,
  ) {}

  reset(): void {
    this.start = this.windowStart = this.last = -1;
    this.times = [];
  }

  /** Feed each drawn frame's timestamp (ms) and the rest the loop took before asking for it. Returns the FPS when a
   *  window completes, else null. */
  tick(now: number, restMs = 0): number | null {
    const prev = this.last;
    this.last = now;
    if (this.start < 0) {
      this.start = now;
      return null;
    }
    if (now - this.start < this.warmupMs) return null;
    if (this.windowStart < 0) {
      this.windowStart = now;
      this.times = [];
      return null;
    }
    this.times.push(Math.max(1000 / 60, now - prev - restMs)); // no display beats 60 Hz here: a frame that came early is a good one
    const elapsed = now - this.windowStart;
    if (elapsed < this.windowMs) return null;
    const t = this.times.sort((a, b) => a - b);
    const fps = 1000 / t[Math.floor(t.length / 2)]!;
    this.windowStart = now;
    this.times = [];
    return fps;
  }
}

/** The automatic tier: down after SLOW_WINDOWS slow windows in a row, back up to where it started after RECOVER_MS
 *  without a slow window. */
export class QualityWatch {
  private slow = 0;
  private goodSince = -1;

  constructor(private readonly ceiling: Quality) {}

  /** One measured window: the tier to switch to, or null to stay. */
  feed(current: Quality, fps: number, now: number): Quality | null {
    if (fps < FULL_MIN_FPS) {
      this.goodSince = -1;
      const down = nextQuality(current, fps);
      if (!down || ++this.slow < SLOW_WINDOWS) return null;
      this.slow = 0;
      this.goodSince = now; // the good time before going back up counts from the drop
      return down;
    }
    this.slow = 0;
    if (current === 'lite' && this.ceiling === 'full') {
      if (this.goodSince < 0) this.goodSince = now;
      else if (now - this.goodSince >= RECOVER_MS) {
        this.goodSince = -1;
        return 'full';
      }
    }
    return null;
  }
}

/** Initial tier from URL, storage, media query and WebGL support. */
export function resolveInitialQuality(): { quality: Quality; auto: boolean } {
  return resolveQuality({
    query: parseQualityQuery(location.search),
    stored: readStoredQuality(),
    reducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    coarse: window.matchMedia('(pointer: coarse)').matches,
    probeWebGL,
  });
}
