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
  /** Esc: from full to small, from small to hidden. */
  back(): unknown;
  full(): unknown;
  /** Something waits for the owner: shows the window if it is hidden, without taking the focus. */
  notify(): unknown;
  /** Cài đặt, in this same window: the page is left for /admin.html. */
  settings(): unknown;
}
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
