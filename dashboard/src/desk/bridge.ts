/**
 * The link to the PC app's shell (pc-agent/desktop.py puts `window.vegaDesk` in the page; plan §2.4). In a browser or on
 * the phone there is none: `useDesk()` is null and everything about the microphone and the window stays hidden.
 */
import { useEffect, useState } from 'react';
import type tokens from '../../../packages/brand/tokens.json';

export type VoiceState = keyof typeof tokens.voice;
/** What the floating orb shows now. `until`: when the follow-up window closes (ready), epoch ms. */
export interface Voice {
  state: VoiceState;
  until?: number | null;
  problem?: string;
}
/** Recording the owner's voice (pc-agent/enrol.py), a step at a time. Only these words come here, never the recording or the voiceprint. */
export interface Enrol {
  on: boolean;
  /** What VEGAS says now, aloud too. */
  say?: string;
  /** The sentence to read, `n` of `of`. */
  read?: string;
  n?: number;
  of?: number;
  /** How it ended; missing when the owner stopped it. */
  ok?: boolean;
  /** When the saved voice was recorded; null when none is. Only when it is not on. */
  at?: string | null;
}
export interface Desk {
  version: number;
  /** The global hotkey that talks or stops, as people write it ("Ctrl+Alt+N"); empty when it is off or another program has it. */
  talkKey: string;
  voice(): Promise<Voice>;
  /** Ends the conversation: the voice is silent at once. */
  stop(): unknown;
  /** Listens now, as if the wake word had been said. */
  talk(): unknown;
  mic(on: boolean): unknown;
  /** An agent from before 2026-12-25 has none of the three. */
  enrolled?(): Promise<Enrol>;
  /** Records the owner's voice; stop() ends it. */
  enrol?(): unknown;
  /** Deletes it. */
  forget?(): unknown;
  /** Esc: from full to small, from small to hidden. */
  back(): unknown;
  full(): unknown;
  /** Something waits for the owner: shows the window if it is hidden, without taking the focus. */
  notify(): unknown;
  /** Only the window over the other programs: where the mouse is this page's ([x, y, w, h] in CSS pixels); elsewhere a click goes through. */
  solid?(rects: number[][]): unknown;
  /** A button of a panel (Panels.tsx), or `keep`: a click on it, which keeps it or lets it go again. `id`: which timer. The shell sends the sentence the owner would say. */
  panel?(act: PanelAct, id?: number): unknown;
}
export type PanelAct = 'close' | 'keep' | 'snooze' | 'done' | 'timer_stop' | 'prev' | 'play_pause' | 'next';
declare global {
  interface Window {
    vegaDesk?: Desk;
  }
}

/** The shell's version this page can talk to: an older or newer agent gets the plain page, not buttons that do nothing. */
export const DESK_VERSION = 1;
const find = () => (window.vegaDesk?.version === DESK_VERSION ? window.vegaDesk : null);

/** The voice's real loudness (0..1) now, for the orb's ripples; kept out of React, it changes 15 times a second. */
export const level = { value: 0 };
window.addEventListener('vega:level', (e) => (level.value = Number((e as CustomEvent).detail) || 0));

/** Recording the owner's voice, as it goes; null without an agent that can. */
export function useEnrol(desk: Desk | null): Enrol | null {
  const [step, setStep] = useState<Enrol | null>(null);
  useEffect(() => {
    if (!desk?.enrolled) return;
    const on = (e: Event) => setStep((e as CustomEvent<Enrol>).detail);
    window.addEventListener('vega:enrol', on);
    desk.enrolled().then(setStep, () => {});
    return () => window.removeEventListener('vega:enrol', on);
  }, [desk]);
  return step;
}

export function useDesk(): { desk: Desk | null; voice: Voice } {
  const [desk, setDesk] = useState(find);
  const [voice, setVoice] = useState<Voice>({ state: 'off' });
  useEffect(() => {
    const ready = () => setDesk(find()); // the shell adds the bridge once the page has loaded
    const said = (e: Event) => setVoice((e as CustomEvent<Voice>).detail);
    window.addEventListener('vega:desk', ready);
    window.addEventListener('vega:voice', said);
    ready();
    return () => {
      window.removeEventListener('vega:desk', ready);
      window.removeEventListener('vega:voice', said);
    };
  }, []);
  useEffect(() => void desk?.voice().then(setVoice, () => {}), [desk]);
  return { desk, voice };
}
