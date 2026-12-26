/**
 * The floating chat (docs/design.md): on the screens that are not Trò chuyện, the turn being spoken stands beside a small
 * orb in the corner, and goes when the conversation ends. With something pointed at, the thin edge stands around it and
 * the card beside it. The shell says what is pointed at: `vega:point` = { box: [x, y, w, h] } in this page's CSS pixels, or null.
 */
import { useEffect, useState } from 'react';
import { ArrowRight, Cloud, Lock, Square, X } from 'lucide-react';
import type { Desk, Voice } from './bridge';
import { Orb, caption } from './orb';
import { HIDDEN, WHERE } from './turns';
import type { Vegas } from './vegas';

type Box = [x: number, y: number, w: number, h: number];
interface Pointed {
  box: Box;
  clear: () => void;
}
const GAP = 3; // between the thing and its edge
const LONG = 300; // more than the card's six lines

/** What VEGAS is talking about on this page; the edge goes along when the page scrolls, and goes away with its thing. */
export function usePoint(): Pointed | null {
  const [box, setBox] = useState<Box | null>(null);
  useEffect(() => {
    let follow = () => {};
    const on = (e: Event) => {
      const at = (e as CustomEvent<{ box: Box } | null>).detail?.box ?? null;
      follow = () => {};
      setBox(at);
      if (!at) return;
      const [x, y, w, h] = at;
      const el = document.elementFromPoint(x + w / 2, y + h / 2);
      const was = el?.getBoundingClientRect();
      follow = () => {
        const is = el?.getBoundingClientRect();
        setBox(is?.width && was ? [x + is.x - was.x, y + is.y - was.y, w, h] : null);
      };
    };
    const moved = () => follow();
    const gone = () => {
      follow = () => {};
      setBox(null);
    };
    window.addEventListener('vega:point', on);
    window.addEventListener('scroll', moved, true);
    window.addEventListener('resize', gone); // the page is laid out anew
    window.addEventListener('hashchange', gone);
    return () => {
      window.removeEventListener('vega:point', on);
      window.removeEventListener('scroll', moved, true);
      window.removeEventListener('resize', gone);
      window.removeEventListener('hashchange', gone);
    };
  }, []);
  return box && { box, clear: () => window.dispatchEvent(new CustomEvent('vega:point', { detail: null })) };
}

export const talking = (voice: Voice) => ['listening', 'thinking', 'speaking', 'ready'].includes(voice.state);

/** `orb`: false where the screen already shows one. */
export function Talk({ v, desk, voice, now, point, orb }: { v: Vegas; desk: Desk; voice: Voice; now: number; point: Pointed | null; orb: boolean }) {
  const busy = talking(voice);
  const end = () => {
    if (busy) desk.stop();
    point?.clear();
  };
  useEffect(() => {
    if (!point) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || document.querySelector('dialog[open]')) return;
      e.preventDefault(); // main.tsx would hide the window
      end();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  });
  // while it listens, the last turn is the one before this
  const last = voice.state === 'listening' ? undefined : v.turns.at(-1);
  const t = last?.text === HIDDEN || last?.answer === HIDDEN ? undefined : last;
  const answer = voice.state === 'thinking' ? undefined : t?.answer;
  const place = answer && t?.llm ? v.places[t.id] : undefined;
  return (
    <>
      {point && <i className="edge" style={{ left: point.box[0] - GAP, top: point.box[1] - GAP, width: point.box[2] + 2 * GAP, height: point.box[3] + 2 * GAP }} />}
      <aside className={`talk${point ? ' beside' : ''}${orb ? '' : ' alone'}`} aria-label="Đang trò chuyện">
        {t?.text && (answer || !t.answer) && <p className="asked">{t.text}</p>}
        {answer ? <p className="answer">{answer}</p> : <p className={`state s-${voice.state}`}>{caption(voice, now)}</p>}
        <div>
          <small>
            {place && WHERE[place] ? (
              <>
                {place === 'local' ? <Lock size={14} aria-hidden="true" /> : <Cloud size={14} aria-hidden="true" />} {WHERE[place]}
              </>
            ) : (
              answer && busy && caption(voice, now)
            )}
          </small>
          {answer && answer.length > LONG && (
            <a href="#tro-chuyen">
              Đọc cả câu <ArrowRight size={14} aria-hidden="true" />
            </a>
          )}
          <button type="button" onClick={end}>
            {busy ? <Square size={13} fill="currentColor" aria-hidden="true" /> : <X size={15} aria-hidden="true" />} {busy ? 'Dừng' : 'Bỏ viền'}
          </button>
        </div>
      </aside>
      {orb && busy && <Orb voice={voice} size={150} />}
    </>
  );
}
