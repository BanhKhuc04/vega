/** Trò chuyện (docs/design.md): voice and typing in one timeline, VEGAS's words as plain text; the voice beside it. */
import { Fragment, useEffect, useMemo, useRef } from 'react';
import type { ReactNode } from 'react';
import { Cloud, Lock, Mic, MicOff, Pencil, Square } from 'lucide-react';
import type { Desk, Voice } from '../bridge';
import { Orb, caption } from '../orb';
import { shape } from '../shape';
import { dayText, daysTo, hhmm } from '../text';
import { HIDDEN, WHERE, fixable } from '../turns';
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

/** `[1]` in the words opens its page, when the answer has one. */
function Words({ text, of }: { text: string; of?: Turn['sources'] }) {
  return text.split(/(\[\d{1,2}\])/).map((x, i) => {
    const s = i % 2 ? of?.find((o) => `[${o.n}]` === x && o.url.startsWith('https://') && URL.canParse(o.url)) : undefined;
    return s ? (
      <a key={i} className="cite" href={s.url} target="_blank" rel="noopener noreferrer" title={s.title} aria-label={`Nguồn ${s.n}: ${s.title}`}>
        {s.n}
      </a>
    ) : (
      <Fragment key={i}>{x}</Fragment>
    );
  });
}

/** The answer in the shape of what it says: a day's classes, a list, money by kind; else its words. */
function Answer({ text, sources }: { text: string; sources?: Turn['sources'] }) {
  const blocks = useMemo(() => shape(text), [text]);
  return (
    <div className="answer-body">
      {blocks.map((b, i) =>
        b.kind === 'text' ? (
          <p key={i}>
            <Words text={b.text} of={sources} />
          </p>
        ) : b.kind === 'bars' ? (
          <section key={i} className="sheet">
            <h3>{b.title}</h3>
            <ul className="bars">
              {b.rows.map((r, n) => (
                <li key={n}>
                  <span>{r.text}</span>
                  <b className="num">{r.amount}</b>
                  <i style={{ transform: `scaleX(${r.share})` }} aria-hidden="true" />
                </li>
              ))}
            </ul>
          </section>
        ) : (
          <section key={i} className="sheet">
            {b.title && <h3>{b.title}</h3>}
            <ul>
              {b.rows.map((r, n) => (
                <li key={n} className={r.at ? 'timed' : undefined}>
                  {r.at ? <time className="num">{r.at}</time> : <i aria-hidden="true" />}
                  <span>
                    <Words text={r.text} of={sources} />
                  </span>
                  {r.note && <small>{r.note}</small>}
                </li>
              ))}
            </ul>
          </section>
        ),
      )}
    </div>
  );
}

/** Puts a sentence in the command box, to be put right and sent by the owner; null while something is typed there. */
export type Fix = ((text: string) => void) | null;

function Exchange({ t, place, fix }: { t: Turn; place?: Where; fix?: Fix }) {
  const priv = t.text === HIDDEN || t.answer === HIDDEN;
  const made = t.llm && place ? WHERE[place] : ''; // not known yet: nothing is claimed
  return (
    <>
      {t.text && t.text !== HIDDEN && (
        <p className="me" title={`${hhmm(t.ts)}${t.voice ? ', bằng giọng' : t.id.startsWith('tg-') ? ', Telegram' : ''}`}>
          {t.text}
        </p>
      )}
      {fix !== undefined && (
        <button type="button" className="fix" aria-label="Sửa câu vừa nói" disabled={!fix} title={fix ? 'Đưa câu này xuống ô lệnh' : 'Ô lệnh đang có chữ'} onClick={() => fix?.(t.text)}>
          <Pencil size={14} aria-hidden="true" /> Sửa
        </button>
      )}
      {t.state === 'fail' ? (
        <p className="note bad">Chưa gửi được: chưa nối được VEGAS. Câu của sếp vẫn ở ô bên dưới.</p>
      ) : t.state ? (
        <p className="note" role="status">
          {t.state === 'late' ? LATE : 'Em đang làm…'}
        </p>
      ) : (
        t.answer &&
        t.answer !== HIDDEN && (
          <div className="ve">
            <Answer text={t.answer} sources={t.sources} />
            {t.sources && <Sources of={t.sources} />}
            {!t.text && <small>Em nhắn lúc {hhmm(t.ts)}</small>}
            {made && (
              <small>
                {place === 'local' ? <Lock size={14} aria-hidden="true" /> : <Cloud size={14} aria-hidden="true" />} {made}
              </small>
            )}
          </div>
        )
      )}
      {priv && (
        <p className="priv">
          <Lock size={14} aria-hidden="true" /> Một câu riêng tư, em không lưu nội dung
        </p>
      )}
    </>
  );
}

/** `ears`: the microphone is open, so calling VEGAS works. `orb` stands over the words of an empty chat. */
export function Timeline({ v, now, last, ears, fix, orb }: { v: Vegas; now: number; last?: number; ears: boolean; fix: Fix; orb?: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const list = last ? v.turns.slice(-last) : v.turns;
  const heard = fixable(v.turns);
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
      {!list.length && !v.logError && !v.logged && (
        <div className="bones" role="status" aria-label="Em đang tải cuộc trò chuyện">
          <i />
          <i />
          <i />
        </div>
      )}
      {!list.length && !v.logError && v.logged && (
        <div className="hello">
          {orb}
          <h2>Em đây, sếp.</h2>
          <p className="note">Chưa có câu nào. Sếp gõ ở ô bên dưới{ears && ', hoặc gọi "Hey VEGAS"'}.</p>
        </div>
      )}
      {list.map((t, i) => (
        <div className="turn" key={t.id}>
          {(i === 0 || daysTo(t.ts, list[i - 1]!.ts)) !== 0 && <h2>{dayText(t.ts, now)}</h2>}
          <Exchange t={t} place={v.places[t.id]} fix={t.id === heard ? fix : undefined} />
        </div>
      ))}
    </div>
  );
}

export const hears = (voice: Voice) => !['muted', 'off', 'error'].includes(voice.state);

/** Talk, or stop what is going on. `icon`: inside the command box of the small window, where there is no room for words. */
export function TalkButton({ desk, voice, icon }: { desk: Desk; voice: Voice; icon?: boolean }) {
  const busy = ['listening', 'thinking', 'speaking', 'ready'].includes(voice.state);
  const [word, Icon] = busy ? (['Dừng', Square] as const) : (['Nói', Mic] as const);
  return (
    <button type="button" className={icon ? 'icon' : busy ? undefined : 'primary'} disabled={!busy && !hears(voice)} onClick={() => (busy ? desk.stop() : desk.talk())} {...(icon && { 'aria-label': word, title: word })}>
      <Icon size={icon ? 19 : busy ? 15 : 16} aria-hidden="true" /> {!icon && word}
    </button>
  );
}
export function MuteButton({ desk, voice, icon }: { desk: Desk; voice: Voice; icon?: boolean }) {
  const mic = hears(voice);
  const word = voice.state === 'muted' ? 'Bật mic' : 'Tắt mic';
  return (
    <button type="button" className={icon ? 'icon' : undefined} onClick={() => desk.mic(!mic)} disabled={voice.state === 'off' || voice.state === 'error'} aria-pressed={!mic} {...(icon && { 'aria-label': word, title: word })}>
      <MicOff size={16} aria-hidden="true" /> {!icon && word}
    </button>
  );
}

const HINT: Partial<Record<Voice['state'], string>> = {
  idle: 'Gọi "Hey VEGAS", hoặc bấm Nói.',
  ready: 'Sếp nói tiếp, không cần gọi lại.',
  muted: 'Em không nghe gì, kể cả "Hey VEGAS".',
  off: 'Mic chưa mở. Sếp gõ ở ô bên dưới nhé.',
};

/** This turn's sentence under the orb: what was heard while VEGAS thinks (a misheard one is seen in time to stop), then the answer it reads. */
function nowSaid(state: Voice['state'], t: Turn | undefined): string | undefined {
  const said = state === 'thinking' && t?.voice && !t.answer ? t.text : state === 'speaking' ? t?.answer : '';
  return said === HIDDEN ? '' : said;
}

export function Chat({ v, desk, voice, now, fix }: { v: Vegas; desk: Desk | null; voice: Voice; now: number; fix: Fix }) {
  return (
    <div className={`chat${desk ? '' : ' alone'}`}>
      <h1 className="sr">Trò chuyện</h1>
      {/* a phone: the orb stays in sight above the talk; before the first sentence it stands in the middle instead */}
      {!desk && v.turns.length > 0 && (
        <div className="small-orb">
          <Orb voice={voice} size={110} />
          <p className={`state s-${voice.state}`}>{voice.state === 'idle' ? 'Em đây, sếp.' : caption(voice, now)}</p>
        </div>
      )}
      <Timeline v={v} now={now} ears={!!desk && hears(voice)} fix={fix} orb={!desk && <Orb voice={voice} size={220} />} />
      {desk && (
        <section className="voice" aria-label="Giọng nói">
          <Orb voice={voice} size={330} />
          <p className={`state s-${voice.state}`}>{caption(voice, now)}</p>
          <p className="hear">{nowSaid(voice.state, v.turns.at(-1)) || HINT[voice.state]}</p>
          <div className="voice-buttons">
            <TalkButton desk={desk} voice={voice} />
            <MuteButton desk={desk} voice={voice} />
          </div>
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
