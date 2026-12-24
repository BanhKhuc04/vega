/** Trò chuyện (plan §3.5): voice and typing in one timeline, each answer saying where it was written; the voice beside it. */
import { useEffect, useRef } from 'react';
import { Lock, Mic, MicOff, Square } from 'lucide-react';
import type { Desk, Voice } from '../bridge';
import { Orb, caption } from '../orb';
import { dayText, daysTo, hhmm, took } from '../text';
import { HIDDEN, WHERE } from '../turns';
import type { Vegas, Turn } from '../vegas';
import type { Where } from '../turns';

const LATE = 'Chưa có câu trả lời, có thể em vẫn đang làm. Sếp đừng gửi lại, có là em hiện ở đây.';

function Sources({ of }: { of: NonNullable<Turn['sources']> }) {
  const links = of.filter((s) => s.url.startsWith('https://') && URL.canParse(s.url));
  if (!links.length) return null;
  return (
    <ol className="sources">
      {links.map((s) => (
        <li key={s.n}>
          <a href={s.url} target="_blank" rel="noopener noreferrer">
            [{s.n}] {s.title}
          </a>{' '}
          <small>{new URL(s.url).hostname.replace(/^www\./, '')}</small>
        </li>
      ))}
    </ol>
  );
}

/** `llm` undefined: the brain's log has not come yet, so nothing is claimed. */
const madeBy = (t: Turn, place?: Where) => (t.llm === undefined ? '' : t.llm === 0 ? WHERE.none : place ? WHERE[place] : 'AI');

function Exchange({ t, place }: { t: Turn; place?: Where }) {
  const priv = t.text === HIDDEN || t.answer === HIDDEN;
  return (
    <>
      {t.text && (
        <div className="bubble me">
          <p>{t.text}</p>
          <small>
            {hhmm(t.ts)}
            {t.voice && ' · bằng giọng'}
            {t.id.startsWith('tg-') && ' · Telegram'}
          </small>
        </div>
      )}
      {t.state === 'fail' ? (
        <p className="note bad">Chưa gửi được: chưa nối được VEGAS. Câu của sếp vẫn ở ô bên dưới.</p>
      ) : t.state ? (
        <p className="note" role="status">
          {t.state === 'late' ? LATE : 'Em đang làm…'}
        </p>
      ) : (
        t.answer && (
          <div className="bubble ve">
            <p>{t.answer}</p>
            {t.sources && <Sources of={t.sources} />}
            <small>
              {priv && <Lock size={11} aria-label="Riêng tư" />}
              {[!t.text && `Em nhắn lúc ${hhmm(t.ts)}`, madeBy(t, place), t.ms != null && took(t.ms)].filter(Boolean).join(' · ')}
            </small>
          </div>
        )
      )}
    </>
  );
}

export function Timeline({ v, now, last }: { v: Vegas; now: number; last?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const list = last ? v.turns.slice(-last) : v.turns;
  // follow the newest message, unless the owner has scrolled up to read
  const stuck = useRef(true);
  useEffect(() => {
    if (stuck.current) box.current?.scrollTo({ top: box.current.scrollHeight });
  }); // after every render: the box itself also grows and shrinks with what is around it
  return (
    <div
      className="timeline"
      ref={box}
      role="log"
      aria-label="Cuộc trò chuyện"
      tabIndex={0}
      onScroll={(e) => (stuck.current = e.currentTarget.scrollHeight - e.currentTarget.scrollTop - e.currentTarget.clientHeight < 40)}
    >
      {v.logError && <p className="note">— Chưa có lịch sử. {v.logError}</p>}
      {!list.length && !v.logError && <p className="note">Chưa có câu nào. Sếp gõ ở ô bên dưới, hoặc gọi "Hey VEGAS".</p>}
      {list.map((t, i) => (
        <div className="turn" key={t.id}>
          {(i === 0 || daysTo(t.ts, list[i - 1]!.ts)) !== 0 && <h2 className="day">{dayText(t.ts, now)}</h2>}
          <Exchange t={t} place={v.places[t.id]} />
        </div>
      ))}
    </div>
  );
}

/** Talk, stop and the microphone: only inside the PC app. */
export function VoiceButtons({ desk, voice }: { desk: Desk; voice: Voice }) {
  const busy = ['listening', 'thinking', 'speaking', 'ready'].includes(voice.state);
  const mic = !['muted', 'off', 'error'].includes(voice.state);
  return (
    <div className="voice-buttons">
      {busy ? (
        <button type="button" className="stop" onClick={() => desk.stop()}>
          <Square size={15} aria-hidden="true" /> Dừng
        </button>
      ) : (
        <button type="button" className="primary" disabled={!mic} onClick={() => desk.talk()}>
          <Mic size={16} aria-hidden="true" /> Nói
        </button>
      )}
      <button type="button" onClick={() => desk.mic(!mic)} disabled={voice.state === 'off' || voice.state === 'error'} aria-pressed={!mic}>
        <MicOff size={16} aria-hidden="true" /> {voice.state === 'muted' ? 'Bật mic' : 'Tắt mic'}
      </button>
    </div>
  );
}

const HINT: Partial<Record<Voice['state'], string>> = {
  idle: 'Gọi "Hey VEGAS", hoặc bấm Nói.',
  ready: 'Sếp nói tiếp, không cần gọi lại.',
  muted: 'Em không nghe gì, kể cả "Hey VEGAS".',
  off: 'Micro chưa mở.',
};

export function Chat({ v, desk, voice, now }: { v: Vegas; desk: Desk | null; voice: Voice; now: number }) {
  return (
    <div className={`chat${desk ? '' : ' alone'}`}>
      <Timeline v={v} now={now} />
      {desk && (
        <section className="card voice" aria-label="Giọng nói">
          <Orb voice={voice} size={260} />
          <p className={`state s-${voice.state}`}>{caption(voice, now)}</p>
          <p className="dim">{HINT[voice.state] ?? '\u00a0'}</p>
          <VoiceButtons desk={desk} voice={voice} />
          {desk.talkKey && (
            <p className="dim">
              <kbd>{desk.talkKey}</kbd> nói hoặc dừng
            </p>
          )}
        </section>
      )}
    </div>
  );
}
