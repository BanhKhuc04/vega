// @ts-expect-error legacy template code (JS, no types): typed through HudApi below
import * as core from './main.js';

/** The slice of the template's runtime that the data layer and scene renderer use. */
export interface HudApi {
  /** `level`: of the scene; none = the mode's own. */
  setMode(mode: string, force?: boolean, level?: string): void;
  getMode(): string;
  getLevel(): string;
  /** M26: tints the Idle orb and sets its rhythm. */
  setMood(mood: string): void;
  setStatusOverride(text: string | null): void;
  /** The status line shown in Idle (real problems, or "Status unknown"). */
  setIdleStatus(text: string): void;
  setLog(entries: [string, string][] | null): void;
  setVision(photo: Parameters<import('./scene/render').Hooks['setVision']>[0]): void;
  zap(el: Element, text: string): void;
  barHtml(values: number[]): string;
  getQuality(): 'full' | 'lite' | 'css';
  isAutoQuality(): boolean;
  onQuality(cb: (q: 'full' | 'lite' | 'css') => void): void;
  hasWebGLContext(): boolean;
}
export interface HudModule {
  api: HudApi;
  hooks: { onCommand: ((text: string) => void) | null; onMic: (() => void) | null };
  start(): void;
}

export const hud = core as unknown as HudModule;
