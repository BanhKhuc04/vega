/**
 * VEGAS on the PC (docs/plan/2026-12-24-pc-app-rebuild.md, phase 1; brief 0048): the frame, Hôm nay and Trò chuyện. The Pi
 * serves it as /desk.html; pc-agent shows it in its own window and adds the bridge (bridge.ts). On a phone it is one column
 * without the voice buttons. Every value goes in as text (React escapes it).
 */
import './theme.css';
import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { CornerDownLeft, House, Maximize2, MessageCircle, Settings } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import tokens from '../../../packages/brand/tokens.json';
import { useDesk } from './bridge';
import type { Desk, Voice } from './bridge';
import { caption } from './orb';
import { Chat, Timeline, VoiceButtons } from './screens/Chat';
import { NextCard, Today, VOLUME, quick, useDay } from './screens/Today';
import type { DayData } from './screens/Today';
import { fold, hhmm } from './text';
import { WHERE } from './turns';
import { useVegas } from './vegas';
import type { Ask, Vegas } from './vegas';

const SCREENS: { id: string; label: string; icon: LucideIcon }[] = [
  { id: 'hom-nay', label: 'Hôm nay', icon: House },
  { id: 'tro-chuyen', label: 'Trò chuyện', icon: MessageCircle },
];
const NARROW = matchMedia('(max-width: 639px)');

function useNow(): number {
  const [now, set] = useState(Date.now);
  useEffect(() => {
    const t = setInterval(() => set(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return now;
}

/** Each chip: its state, and one sentence that explains it (shown on a click). */
interface Chip {
  id: string;
  label: string;
  tone: 'ok' | 'bad' | 'dim' | 'ai';
  say: string;
}
function chips(v: Vegas): Chip[] {
  const { conn, pc } = v.snap;
  const last = v.turns.findLast((t) => t.llm);
  const place = last && v.places[last.id];
  return [
    conn === 'live' ? { id: 'pi', label: 'Pi', tone: 'ok', say: 'Pi 4 đang nối: lệnh, lịch và lời nhắc chạy bình thường.' } : { id: 'pi', label: 'Pi mất liên lạc', tone: 'bad', say: 'Pi 4 mất liên lạc. Em đang thử lại.' },
    !pc
      ? { id: 'pc', label: 'Máy tính', tone: 'dim', say: 'VEGAS chưa báo gì về máy tính.' }
      : pc.online
        ? { id: 'pc', label: 'Máy tính', tone: 'ok', say: 'Máy tính đang nối: em mở phần mềm, khoá máy và dùng AI riêng được.' }
        : { id: 'pc', label: 'Máy tính tắt', tone: 'dim', say: 'Máy tính đang tắt nên em không dùng AI riêng được. Lệnh trong nhà vẫn chạy.' },
    place === 'local'
      ? { id: 'ai', label: WHERE.local, tone: 'ai', say: 'Câu gần nhất cần AI chạy trên máy tính của sếp, không lên cloud.' }
      : place === 'cloud'
        ? { id: 'ai', label: WHERE.cloud, tone: 'ai', say: 'Câu gần nhất cần AI là câu công khai, em hỏi AI trên cloud.' }
        : { id: 'ai', label: 'AI', tone: 'dim', say: 'Chưa có câu nào gần đây cần AI.' },
  ];
}
const VOICE_SAY: Record<Voice['state'], string> = {
  off: 'Micro chưa mở nên em chưa nghe được.',
  muted: 'Mic đang tắt: em không nghe gì, kể cả "Hey VEGAS".',
  idle: 'Em đang nghỉ. Sếp gọi "Hey VEGAS" hoặc bấm Nói ở màn Trò chuyện.',
  ready: 'Em đang chờ câu tiếp theo, sếp không cần gọi lại.',
  listening: 'Em đang nghe sếp nói.',
  thinking: 'Em đang nghĩ câu trả lời.',
  speaking: 'Em đang đọc câu trả lời.',
  error: 'Giọng nói đang có lỗi.',
};

function StatusBar({ title, v, voice, now }: { title: string; v: Vegas; voice: Voice | null; now: number }) {
  const [open, setOpen] = useState('');
  const all: Chip[] = [...chips(v), ...(voice ? [{ id: 'voice', label: caption(voice, now), tone: 'dim' as const, say: VOICE_SAY[voice.state] }] : [])];
  const said = all.find((c) => c.id === open);
  return (
    <header className="top">
      <b className="where">{title}</b>
      {all.map((c) => (
        <button key={c.id} type="button" className={`chip ${c.tone}${c.id === 'voice' ? ` s-${voice!.state}` : ''}`} aria-expanded={open === c.id} onClick={() => setOpen(open === c.id ? '' : c.id)}>
          <i aria-hidden="true" />
          {c.label}
        </button>
      ))}
      <time className="num">{hhmm(now)}</time>
      {said && (
        <p className="explain" role="status">
          {said.say}
        </p>
      )}
    </header>
  );
}

/** The command box at the bottom of every screen. Enter sends what is typed; Ctrl+K lists what can be done, and Enter does the picked one. */
function CommandBox({ v, go, short }: { v: Vegas; go: (id: string) => void; short?: boolean }) {
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const actions: [label: string, run: () => unknown][] = [
    ...(short ? [] : SCREENS.map((s): [string, () => void] => [`Màn ${s.label}`, () => go(s.id)])),
    ...[...quick(v.snap), ...VOLUME].map(([label, say]): [string, () => boolean] => [label, () => v.send(say)]),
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
      input.current?.focus();
      if (palette) setOpen(true);
    };
    window.addEventListener('keydown', key);
    window.addEventListener('focus', focus);
    function focus() {
      input.current?.focus(); // the window came forward: type at once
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
          {found.map(([label, action]) => (
            <li key={label} id={`a-${fold(label).replace(/\s+/g, '-')}`} role="option" aria-selected={label === picked![0]} onMouseDown={(e) => e.preventDefault()} onClick={() => run(action)}>
              {label}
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
        onBlur={close}
        placeholder={short ? 'Sếp cần gì?' : 'Sếp cần gì? Gõ hoặc nói "Hey VEGAS"…'}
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
      <button type="submit" className="primary" aria-label="Gửi" disabled={!text.trim() && !picked}>
        <CornerDownLeft size={16} aria-hidden="true" />
      </button>
    </form>
  );
}

/** The brain's Confirm card. Huỷ comes first and has the focus; Esc is Huỷ too. */
function Confirm({ ask, answer, now }: { ask: Ask; answer: (yes: boolean) => void; now: number }) {
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => box.current!.showModal(), []);
  const left = Math.max(0, Math.ceil((ask.until - now) / 1000));
  const verb = ask.text.charAt(0).toUpperCase() + ask.text.slice(1);
  return (
    <dialog
      ref={box}
      aria-labelledby="ask"
      onCancel={(e) => {
        e.preventDefault();
        answer(false);
      }}
    >
      <h2 id="ask">Em cần sếp xác nhận</h2>
      <p>{verb}?</p>
      <p className="dim num">Tự huỷ sau {left} giây.</p>
      <div className="answers">
        <button type="button" className="primary" onClick={() => answer(false)}>
          Huỷ
        </button>
        <button type="button" onClick={() => answer(true)}>
          {verb.length <= 24 ? verb : 'Đồng ý'}
        </button>
      </div>
    </dialog>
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

const Mark = () => <img src="/favicon.svg" width={24} height={24} alt="" />;

/** The small window by the tray (plan §3.1): the last ten exchanges, what is next, four buttons. */
function Compact({ v, desk, voice, day, now }: { v: Vegas; desk: Desk; voice: Voice; day: DayData; now: number }) {
  return (
    <div className="compact">
      <header>
        <Mark />
        <b>VEGAS</b>
        <span className={`chip s-${voice.state}`}>
          <i aria-hidden="true" />
          {caption(voice, now)}
        </span>
        <button type="button" className="icon" aria-label="Mở đầy đủ" title="Mở đầy đủ" onClick={() => desk.full()}>
          <Maximize2 size={16} aria-hidden="true" />
        </button>
      </header>
      {v.snap.conn !== 'live' && <p className="banner">Pi 4 mất liên lạc. Em đang thử lại.</p>}
      {v.snap.pc?.focus && <p className="focus">Sếp đang tập trung, em giữ thông báo.</p>}
      <NextCard snap={v.snap} day={day} now={now} most={1} />
      <Timeline v={v} now={now} last={10} />
      <VoiceButtons desk={desk} voice={voice} />
      <div className="quick">
        {quick(v.snap).map(([label, say]) => (
          <button key={say} type="button" onClick={() => v.send(say)}>
            {label}
          </button>
        ))}
      </div>
      <CommandBox v={v} go={() => {}} short />
    </div>
  );
}

function App() {
  const v = useVegas();
  const { desk, voice } = useDesk();
  const now = useNow();
  const day = useDay(v.answers);
  const [narrow, setNarrow] = useState(NARROW.matches);
  const [hash, setHash] = useState(location.hash);
  const [started] = useState(Date.now);
  const screen = SCREENS.find((s) => `#${s.id}` === hash) ?? SCREENS[0]!;
  const go = (id: string) => void (location.hash = id);
  const compact = !!desk && narrow;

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
        desk.settings();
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
  if (compact)
    return (
      <>
        <Compact v={v} desk={desk} voice={voice} day={day} now={now} />
        {confirm}
        {spoken}
      </>
    );
  return (
    <div className="frame">
      <nav aria-label="Các màn">
        <div className="logo">
          <Mark />
          <b>VEGAS</b>
        </div>
        {SCREENS.map(({ id, label, icon: Icon }, n) => (
          <a key={id} href={`#${id}`} aria-current={id === screen.id ? 'page' : undefined}>
            <Icon size={18} aria-hidden="true" /> {label} <kbd>Ctrl+{n + 1}</kbd>
          </a>
        ))}
        <a
          className="settings"
          href="/admin.html"
          onClick={(e) => {
            if (!desk) return;
            e.preventDefault();
            desk.settings();
          }}
        >
          <Settings size={18} aria-hidden="true" /> Cài đặt
        </a>
      </nav>
      <StatusBar title={screen.label} v={v} voice={desk && voice} now={now} />
      <main>
        {v.snap.conn !== 'live' && now - started > 4000 && <p className="banner">Pi 4 mất liên lạc. Em đang thử lại, số liệu bên dưới có thể đã cũ.</p>}
        {screen.id === 'hom-nay' ? <Today v={v} day={day} voice={desk && voice} now={now} /> : <Chat v={v} desk={desk} voice={voice} now={now} />}
      </main>
      <footer>
        {screen.id === 'hom-nay' && <LastReply v={v} now={now} go={go} />}
        <CommandBox v={v} go={go} />
      </footer>
      {confirm}
      {spoken}
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
