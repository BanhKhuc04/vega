/**
 * VEGAS on the PC (docs/plan/2026-12-24-pc-app-rebuild.md, phase 1; brief 0048): the frame and its screens. The Pi
 * serves it as /desk.html; pc-agent shows it in its own window and adds the bridge (bridge.ts). On a phone it is one column
 * without the voice buttons. Every value goes in as text (React escapes it).
 */
import './theme.css';
import { Suspense, lazy, memo, useEffect, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Activity, ArrowUp, House, Maximize2, MessageCircle, SlidersHorizontal, Zap } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import tokens from '../../../packages/brand/tokens.json';
import { SECTIONS, href, inMenu, sectionOf } from '../admin/sections';
import { api, useLoad } from '../api';
import type { Home } from '../api';
import { OwnerVoice } from './OwnerVoice';
import { Question } from './Question';
import { Floating, ShowStage, useShow } from './Show';
import { Talk, talking, usePoint } from './Talk';
import { useDesk } from './bridge';
import type { Desk, Voice } from './bridge';
import { Orb, caption } from './orb';
import { Chat, MuteButton, TalkButton, Timeline, hears } from './screens/Chat';
import type { Fix } from './screens/Chat';
import { ALARM, System, useSystem, warnings } from './screens/System';
import type { Sys, Warning } from './screens/System';
import { Today, VOLUME, agenda, headline, quick, useDay } from './screens/Today';
import type { DayData } from './screens/Today';
import { URGENCY, capital, fold } from './text';
import { useNow, useVegas } from './vegas';
import type { Ask, Vegas } from './vegas';

const SCREENS: { id: string; label: string; icon: LucideIcon }[] = [
  { id: 'hom-nay', label: 'Hôm nay', icon: House },
  { id: 'tro-chuyen', label: 'Trò chuyện', icon: MessageCircle },
  { id: 'he-thong', label: 'Hệ thống', icon: Activity },
  { id: 'cai-dat', label: 'Cài đặt', icon: SlidersHorizontal },
];
// its components weigh more than the rest of the app; memo: the app draws itself every second, long tables need not
const Settings = memo(lazy(() => import('../admin/screen')));
/** In the window the mic's state comes from this PC at once; elsewhere, from the brain. */
const DESK_MIC: Partial<Record<Voice['state'], 'off' | 'missing'>> = { muted: 'off', off: 'missing', error: 'missing' };
const NARROW = matchMedia('(max-width: 639px)');

/** Quiet while all is well (docs/design.md): what is urgent right now until the owner has seen it; one line when the Pi or the PC is away, and what still works; one for the worst of what is broken (`info`: also what is only good to know). Each looks as urgent as it is, and the last two open Hệ thống. In the PC's own window the PC is plainly on: there it is VEGAS's part on it that has no link. */
function Notice({ v, desk, sys, settled, info, open }: { v: Vegas; desk: Desk | null; sys: Sys; settled: boolean; info?: boolean; open?: () => void }) {
  const { conn, pc } = v.snap;
  const say = conn !== 'live' ? 'Pi 4 mất liên lạc. Em đang thử lại, số liệu bên dưới có thể đã cũ.' : pc?.online ? '' : desk ? 'Phần VEGAS chạy trên máy này chưa nối được Pi 4, em đang tự nối lại. Lúc này sếp gõ ở đây vẫn được, nhưng em chưa nghe sếp nói, chưa mở phần mềm hay khoá máy được.' : 'Máy tính chưa nối: em chưa mở phần mềm và chưa dùng AI riêng được.';
  const bad = conn === 'live' && !sys.error && sys.data ? warnings(sys.data.s, v.snap).filter((w) => info || w.urgency !== 'normal') : [];
  const [worst, ...rest] = open ? bad : [];
  const lines: (Warning & { seen?: () => void })[] = [
    ...(v.alarm ? [{ title: v.alarm.text, urgency: 'high' as const, seen: v.seen }] : []),
    ...(say && settled ? [{ title: say, urgency: conn === 'live' && !desk ? ('normal' as const) : ('medium' as const) }] : []), // a laptop that is off is no fault
    ...(worst && settled ? [{ ...worst, title: `${worst.title}.${rest.length ? ` Còn ${rest.length} việc khác.` : ''}` }] : []),
  ];
  return lines.map(({ title, urgency, seen }) => {
    const [look, Icon] = ALARM[urgency];
    return (
      <div className={`care ${look}`} key={title}>
        <Icon size={18} aria-hidden="true" />
        <p role={urgency === 'high' ? 'alert' : undefined}>
          <b className="level">{URGENCY[urgency]}</b> <span role={urgency === 'high' ? undefined : 'status'}>{title}</span>{' '}
          {!seen && open && (
            <a href="#he-thong" onClick={open}>
              Xem Hệ thống
            </a>
          )}
        </p>
        {seen && (
          <button type="button" onClick={seen}>
            Đã biết
          </button>
        )}
      </div>
    );
  });
}

const Glyph = ({ of: Icon }: { of: LucideIcon }) => <Icon size={17} strokeWidth={1.75} aria-hidden="true" />;
/** The letters typed so far stand out in what they found (folding keeps each letter in its place). */
function Match({ text, typed }: { text: string; typed: string }) {
  const at = typed.trim() ? fold(text).indexOf(fold(typed)) : -1;
  const end = at + fold(typed).length;
  return <span>{at < 0 ? text : <>{text.slice(0, at)}<b>{text.slice(at, end)}</b>{text.slice(end)}</>}</span>;
}

/** The command box at the bottom of every screen. Enter sends what is typed; Ctrl+K lists what can be done, and Enter does the picked one. */
function CommandBox({ v, go, short, talk, call, plantsOrDoors = false, text, setText }: { v: Vegas; go: (id: string) => void; short?: boolean; talk?: ReactNode; plantsOrDoors?: boolean; /** "Hey VEGAS" works here. */ call?: boolean; text: string; setText: (text: string) => void }) {
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const actions: [label: string, run: () => unknown, icon: LucideIcon, keys?: string][] = [
    ...(short ? [] : SCREENS.map((s, n): [string, () => void, LucideIcon, string] => [`Màn ${s.label}`, () => go(s.id), s.icon, `Ctrl+${n + 1}`])),
    ...[...quick(v.snap), ...VOLUME].map(([label, say]): [string, () => boolean, LucideIcon] => [label, () => v.send(say), Zap]),
    ...(short ? [] : SECTIONS.slice(1).filter((s) => inMenu(s, plantsOrDoors)).map((s): [string, () => void, LucideIcon] => [`Cài đặt: ${s.label}`, () => go(href(s).slice(1)), SlidersHorizontal])),
  ];
  const found = open ? actions.filter(([label]) => fold(label).includes(fold(text))) : [];
  const picked = found[Math.min(at, found.length - 1)];
  const close = () => {
    setOpen(false);
    setAt(0);
  };
  useEffect(() => {
    const key = (e: globalThis.KeyboardEvent) => {
      const palette = e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'k';
      const slash = e.key === '/' && !(e.target as HTMLElement).closest('input, textarea');
      if (!palette && !slash) return;
      e.preventDefault();
      if (document.querySelector('dialog:modal')) return; // the box in front goes first
      input.current?.focus();
      if (palette) setOpen(true);
    };
    window.addEventListener('keydown', key);
    window.addEventListener('focus', focus);
    function focus() {
      if (!document.activeElement?.closest('textarea, .settings-screen')) input.current?.focus(); // the window came forward: type at once
    }
    return () => {
      window.removeEventListener('keydown', key);
      window.removeEventListener('focus', focus);
    };
  }, []);
  const run = (action: () => unknown) => {
    if (action() !== false) setText('');
    close();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && open) {
      e.preventDefault(); // closes the list, not the window
      close();
    } else if (found.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault();
      setAt((Math.min(at, found.length - 1) + (e.key === 'ArrowDown' ? 1 : found.length - 1)) % found.length);
    }
  };
  return (
    <form
      className="command"
      onSubmit={(e) => {
        e.preventDefault();
        run(picked ? picked[1] : () => v.send(text));
      }}
    >
      {found.length > 0 && (
        <ul id="actions" role="listbox" aria-label="Việc làm nhanh">
          {found.map(([label, action, icon, keys]) => (
            <li key={label} id={`a-${fold(label).replace(/\s+/g, '-')}`} role="option" aria-selected={label === picked![0]} onMouseDown={(e) => e.preventDefault()} onClick={() => run(action)}>
              <Glyph of={icon} />
              <Match text={label} typed={text} />
              {keys && <kbd>{keys}</kbd>}
            </li>
          ))}
        </ul>
      )}
      <input
        ref={input}
        value={text}
        maxLength={500}
        onChange={(e) => {
          setText(e.target.value);
          setAt(0);
        }}
        onKeyDown={onKey}
        onPaste={(e) => {
          // one line only: the browser would glue pasted lines together, and a timetable needs them apart
          const lines = e.clipboardData.getData('text').split(/[\r\n]+/).map((l) => l.trim()).filter(Boolean);
          if (lines.length < 2) return;
          e.preventDefault();
          const { selectionStart: a, selectionEnd: b } = e.currentTarget;
          setText(`${text.slice(0, a ?? text.length)}${lines.join('; ')}${text.slice(b ?? text.length)}`.slice(0, 500));
        }}
        onBlur={close}
        placeholder={call ? 'Sếp cần gì? Gõ hoặc gọi "Hey VEGAS"' : 'Sếp cần gì?'}
        aria-label="Ô lệnh"
        role="combobox"
        aria-expanded={found.length > 0}
        aria-controls="actions"
        aria-autocomplete="list"
        aria-activedescendant={picked ? `a-${fold(picked[0]).replace(/\s+/g, '-')}` : undefined}
        autoComplete="off"
        enterKeyHint="send"
      />
      {!short && <kbd>Ctrl+K</kbd>}
      {talk}
      <button type="submit" className="primary" aria-label="Gửi" disabled={!text.trim() && !picked}>
        <ArrowUp size={19} aria-hidden="true" />
      </button>
    </form>
  );
}

/** The brain's Confirm card. */
function Confirm({ ask, answer, now }: { ask: Ask; answer: (yes: boolean) => void; now: number }) {
  const verb = capital(ask.text);
  return (
    <Question title={`${verb}?`} action={verb.length <= 24 ? verb : 'Đồng ý'} answer={answer}>
      <p className="dim num">Tự huỷ sau {Math.max(0, Math.ceil((ask.until - now) / 1000))} giây.</p>
    </Question>
  );
}

/** The latest exchange, over the command box of a screen that does not show the chat. */
function LastReply({ v, now, go }: { v: Vegas; now: number; go: (id: string) => void }) {
  const t = v.turns.at(-1);
  if (!t || (now - t.ts > 45_000 && !t.state) || now - t.ts > 120_000) return null;
  return (
    <button type="button" className="reply" onClick={() => go('tro-chuyen')}>
      {t.text && <small>{t.text}</small>}
      <span role="status">{t.answer ?? (t.state === 'fail' ? 'Chưa gửi được: chưa nối được VEGAS.' : 'Em đang làm…')}</span>
    </button>
  );
}

const Mark = () => <img src="/favicon.svg" width={32} height={32} alt="VEGAS" />;
const Quick = ({ v }: { v: Vegas }) => (
  <div className="quick">
    {quick(v.snap).map(([label, say]) => (
      <button key={say} type="button" onClick={() => v.send(say)}>
        {label}
      </button>
    ))}
  </div>
);

/** The small window by the tray (plan §3.1): the last ten exchanges, what is next, four buttons. */
function Compact({ v, desk, voice, day, sys, now, settled, box, fix }: { v: Vegas; desk: Desk; voice: Voice; day: DayData; sys: Sys; now: number; settled: boolean; box: { text: string; setText: (text: string) => void }; fix: Fix }) {
  return (
    <div className="compact">
      <header>
        <Orb voice={voice} size={96} />
        <span className={`state s-${voice.state}`}>{caption(voice, now)}</span>
        <MuteButton desk={desk} voice={voice} icon />
        <button type="button" className="icon" aria-label="Mở đầy đủ" title="Mở đầy đủ" onClick={() => desk.full()}>
          <Maximize2 size={16} aria-hidden="true" />
        </button>
      </header>
      <Notice v={v} desk={desk} sys={sys} settled={settled} open={() => desk.full()} />
      {v.snap.pc?.focus && <p className="dim">Sếp đang tập trung, em giữ thông báo.</p>}
      <h1>{headline(day, agenda(v.snap, day, now), now)}</h1>
      <Timeline v={v} now={now} last={10} ears={hears(voice)} fix={fix} />
      <Quick v={v} />
      <CommandBox v={v} go={() => {}} short talk={<TalkButton desk={desk} voice={voice} icon />} {...box} />
    </div>
  );
}

function App() {
  const v = useVegas();
  const { desk, voice } = useDesk();
  const show = useShow();
  const point = usePoint();
  const now = useNow(v.ask?.until ?? voice.until);
  const day = useDay(v.answers, !!v.ask);
  const sys = useSystem();
  const { data: home } = useLoad(() => api<Home>('/api/home'), 60_000);
  const plantsOrDoors = !!home && home.plants.length + home.doors.length > 0;
  const [text, setText] = useState('');
  const box = { text, setText };
  const fix: Fix = text
    ? null
    : (said) => {
        setText(said.slice(0, 500));
        document.querySelector<HTMLInputElement>('.command input')?.focus();
      };
  const [narrow, setNarrow] = useState(NARROW.matches);
  const [hash, setHash] = useState(location.hash);
  const [started] = useState(Date.now);
  const screen = SCREENS.find((s) => `#${s.id}` === hash.split('/')[0]) ?? SCREENS[0]!;
  const go = (id: string) => void (location.hash = id);
  const compact = !!desk && narrow;
  const turn = v.turns.at(-1)?.state;
  const talk = !!desk && !show && (!!point || (talking(voice) && !compact && screen.id !== 'tro-chuyen')); // those two show the turn already
  const settled = now - started > 4000; // the link needs a moment at the start: nothing is called away yet
  // without the Pi nothing is heard or answered: the orb goes grey and says so, whatever the microphone does
  const orb: Voice = settled && v.snap.conn !== 'live' ? { state: 'error', problem: 'Mất liên lạc với Pi' } : desk ? voice : { state: turn === 'wait' ? 'thinking' : 'idle' }; // on the phone it has no voice to follow, only what it is asked

  useEffect(() => {
    const onHash = () => setHash(location.hash);
    const onSize = () => setNarrow(NARROW.matches);
    window.addEventListener('hashchange', onHash);
    NARROW.addEventListener('change', onSize);
    return () => {
      window.removeEventListener('hashchange', onHash);
      NARROW.removeEventListener('change', onSize);
    };
  }, []);
  useEffect(() => {
    const key = (e: globalThis.KeyboardEvent) => {
      const n = e.ctrlKey && !e.altKey && !e.shiftKey ? SCREENS[Number(e.key) - 1] : undefined;
      if (n) {
        e.preventDefault();
        go(n.id);
      } else if (desk && e.ctrlKey && e.key === ',') {
        e.preventDefault();
        go('cai-dat');
      } else if (desk && e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('dialog[open]')) {
        desk.back();
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [desk]);
  const waiting = !!v.ask;
  useEffect(() => {
    if (waiting) desk?.notify();
  }, [waiting, desk]);

  const confirm = v.ask && <Confirm ask={v.ask} answer={v.answer} now={now} />;
  // read out on a change of state only: the countdown itself is not
  const spoken = desk && (
    <p className="sr" role="status">
      {(tokens.voice[voice.state].caption || 'Nghỉ').replace(' · {left}', '')}
    </p>
  );
  // the small window keeps Cài đặt behind it: something may be half typed there
  const behind = compact && screen.id === 'cai-dat';
  // the show stands over the screens: what is half typed behind it stays
  return (
    <>
      {show && <ShowStage key={show.id} show={show} desk={desk} voice={voice} />}
      {compact && <Compact v={v} desk={desk} voice={orb} day={day} sys={sys} now={now} settled={settled} box={box} fix={fix} />}
      {(!compact || behind) && (
        <div className={`frame ${screen.id}`} hidden={behind}>
          <nav aria-label="Các màn">
            <Mark />
            {SCREENS.map(({ id, label, icon: Icon }, n) => (
              <a key={id} href={`#${id}`} aria-current={id === screen.id ? 'page' : undefined} title={`Ctrl+${n + 1}`}>
                <Icon size={22} strokeWidth={1.75} aria-hidden="true" /> {label}
              </a>
            ))}
          </nav>
          <main key={screen.id}>
            <Notice v={v} desk={desk} sys={sys} settled={settled} info={screen.id === 'hom-nay'} open={screen.id === 'he-thong' ? undefined : () => {}} />
            {screen.id === 'hom-nay' && <Today v={v} day={day} voice={orb} size={narrow ? 128 : 220} now={now} />}
            {screen.id === 'tro-chuyen' && <Chat v={v} desk={desk} voice={orb} now={now} fix={fix} />}
            {screen.id === 'he-thong' && <System sys={sys} snap={v.snap} now={now} send={v.send} />}
            {screen.id === 'cai-dat' && (
              <Suspense fallback={null}>
                <Settings section={sectionOf(hash)} plantsOrDoors={plantsOrDoors} desk={desk} mic={desk && voice.state !== 'urgent' ? DESK_MIC[voice.state] ?? 'on' : v.snap.mic} answers={v.answers} />
              </Suspense>
            )}
          </main>
          {!behind && (
            <footer>
              {screen.id !== 'tro-chuyen' && !talk && <LastReply v={v} now={now} go={go} />}
              {screen.id === 'hom-nay' && <Quick v={v} />}
              <CommandBox v={v} go={go} call={!!desk} plantsOrDoors={plantsOrDoors} {...box} />
            </footer>
          )}
        </div>
      )}
      {talk && <Talk v={v} desk={desk} voice={voice} now={now} point={point} orb={!compact && screen.id !== 'hom-nay' && screen.id !== 'tro-chuyen'} />}
      <OwnerVoice desk={desk} />
      {confirm}
      {spoken}
    </>
  );
}

// the window over the other programs shows the cards on nothing: no app behind them, no link to the Pi
const floating = new URLSearchParams(location.search).has('float');
document.documentElement.classList.toggle('float', floating);
createRoot(document.getElementById('root')!).render(floating ? <Floating /> : <App />);
