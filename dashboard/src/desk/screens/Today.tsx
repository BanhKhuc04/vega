/** Hôm nay (docs/design.md): one large sentence about what is next, then the day. What is not known says so, never a made-up value. */
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { TriangleAlert } from 'lucide-react';
import { ApiError, api, errorText, post, problemText, useLoad } from '../../api';
import type { Overview, Pasted, Reminder, StudyData } from '../../api';
import type { Snapshot } from '../../data/types';
import { Orb, caption } from '../orb';
import type { Voice } from '../bridge';
import { capital, dateText, dayOf, dayText, daysTo, decimal, greeting, hhmm, inText, lunarText, minutes, vnd, weekday } from '../text';
import type { Vegas } from '../vegas';

export interface Loaded<T> {
  data?: T;
  error?: string;
}
export interface DayData {
  study: Loaded<StudyData> & { reload: () => void };
  reminders: Loaded<Reminder[]>;
  overview: Loaded<Overview>;
}

/** The brain's lists for the day; asked again after every answer (it may have added one) and when the window comes back. */
export function useDay(answers: number): DayData {
  const study = useLoad(() => api<StudyData>('/api/study'), 60_000);
  const reminders = useLoad(() => api<Reminder[]>('/api/reminders'), 60_000);
  const overview = useLoad(() => api<Overview>('/api/overview'), 60_000);
  useEffect(() => {
    const again = () => {
      if (document.visibilityState !== 'visible') return;
      study.reload();
      reminders.reload();
      overview.reload();
    };
    if (answers) again();
    document.addEventListener('visibilitychange', again);
    return () => document.removeEventListener('visibilitychange', again);
  }, [answers]); // reload() only bumps a counter: any copy of it does
  return { study, reminders, overview };
}

interface Item {
  at: number;
  /** Only a class has an end. */
  end?: number;
  title: string;
  sub: string;
  /** What is known once it is past: only a class says when it ends. */
  past: string;
  /** The same as a sentence's end: "sếp học Giải tích, phòng D9". */
  say: string;
  /** A class cancelled for today: shown, never what is next. */
  off?: boolean;
}
/** Today's classes, reminders and calendar event (the brain sends one), then what comes on later days; soonest first. */
export function agenda(snap: Snapshot, day: DayData, now: number): Item[] {
  const { classes = [], changes = [], daysOff = [], deadlines = [] } = day.study.data ?? {};
  const clock = (minute: number) => new Date(now).setHours(0, minute, 0, 0);
  // the reminders a deadline brings with it (brain/src/study.ts): the deadline has its own list
  const auto = new Set(deadlines.flatMap((d) => [`Mai là hạn: ${d.title}`, `Hôm nay là hạn: ${d.title}`]));
  const off = daysOff.some((x) => daysTo(dayOf(x.from), now) <= 0 && daysTo(dayOf(x.to), now) >= 0);
  const items: Item[] = [
    ...classes
      .filter((c) => c.weekday === new Date(now).getDay())
      .map((c) => ({ off, ...c, ...changes.find((x) => x.id === c.id && daysTo(dayOf(x.day), now) === 0) }))
      .map((c) => ({ off: c.off, at: clock(c.start), end: clock(c.end), title: c.subject, sub: c.room ? `Phòng ${c.room}` : 'Lớp học', past: 'Đã xong', say: `sếp học ${c.subject}${c.room ? `, phòng ${c.room}` : ''}` })),
    ...(day.reminders.data ?? []).filter((r) => !auto.has(r.text)).map((r) => ({ at: r.at, title: r.text, sub: r.every ? `Em nhắc ${r.every}` : 'Sếp nhờ em nhắc', past: 'Em đã nhắc', say: `em nhắc sếp: ${r.text}` })),
    ...(snap.next ? [{ at: snap.next.at, title: snap.next.title, sub: snap.next.detail ?? 'Trong lịch', past: 'Đã tới giờ', say: `sếp có lịch: ${snap.next.title}` }] : []),
  ];
  return items.filter((i) => daysTo(i.at, now) >= 0).sort((a, b) => a.at - b.at);
}
const over = (i: Item, now: number) => ((!i.off && i.end) || i.at) <= now;
const isToday = (i: Item, now: number) => daysTo(i.at, now) === 0;

/** The one large sentence: what is next today. It says the day is clear only when every list did load. */
export function headline(day: DayData, items: Item[], now: number): string {
  const next = items.find((i) => isToday(i, now) && !over(i, now) && !i.off);
  if (next) return next.at <= now ? `${next.say.replace('sếp', 'Sếp đang')}, tới ${hhmm(next.end!)}.` : `${inText(next.at - now)} ${next.say.replace(/\.+$/, '')}.`;
  const { study, reminders } = day;
  const due = study.data?.deadlines.find((d) => daysTo(dayOf(d.day), now) <= 0);
  if (due) return `Hôm nay là hạn ${due.title}.`;
  if (study.data && reminders.data) return 'Hôm nay sếp không còn việc nào em biết.';
  return study.error || reminders.error ? 'Em chưa xem được lịch hôm nay.' : 'Em đang xem lịch hôm nay…';
}

const Group = ({ title, children }: { title: string; children: ReactNode }) => (
  <section aria-label={title}>
    <h2>{title}</h2>
    {children}
  </section>
);
/** `of`: says why; without it the reason already stands in "Cả ngày". */
const Unknown = ({ of }: { of?: Loaded<unknown> }) => (
  <p className="dim">
    <b>—</b> {of && (of.error ?? 'Em đang tải…')}
  </p>
);

/** The whole timetable at once: pasted, shown as it was read, saved only on the button. */
function PasteClasses({ saved }: { saved: () => void }) {
  const [text, setText] = useState('');
  const [read, setRead] = useState<Pasted>();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const answer = useRef<HTMLDivElement>(null);
  // the pressed button was disabled meanwhile and lost the focus: Tab goes on from the answer. Not to the button: a held Enter would save unread
  useEffect(() => {
    if ((read || note) && document.activeElement === document.body) answer.current?.focus();
  }, [read, note]);
  const ask = async (save: boolean) => {
    setBusy(true);
    setNote('');
    try {
      const r = await post<Pasted>('/api/study/classes', { text, save });
      setRead(save ? undefined : r);
      if (save) saved();
    } catch (e) {
      setNote(e instanceof ApiError && e.status === 413 ? 'Đoạn này dài quá nên em chưa đọc. Sếp bỏ bớt phần không phải lịch học rồi thử lại.' : errorText(e));
    }
    setBusy(false);
  };
  return (
    <div className="paste">
      <label htmlFor="classes">Em chưa có thời khoá biểu. Sếp dán cả vào đây, mỗi lớp một dòng:</label>
      <textarea
        id="classes"
        rows={4}
        value={text}
        placeholder="thứ 3 tiết 1-3 Giải tích phòng D9"
        onChange={(e) => {
          setText(e.target.value);
          setRead(undefined); // what was shown is no longer what would be saved
        }}
      />
      <div role="status" ref={answer} tabIndex={-1}>
        {read && read.classes.length > 0 && (
          <>
            <p>Em đọc được {read.classes.length} lớp:</p>
            <ul>
              {read.classes.map((c) => (
                <li key={`${c.weekday}-${c.start}`}>
                  {weekday(c.weekday)} {minutes(c.start)}–{minutes(c.end)} {c.subject}
                  {c.room && `, phòng ${c.room}`}
                </li>
              ))}
            </ul>
          </>
        )}
        {read && !read.classes.length && <p>Em không đọc được lớp nào.</p>}
        {read && read.unread.length > 0 && (
          <>
            <p>{read.unread.length} dòng em không đọc được, sẽ không lưu:</p>
            <ul className="unread">
              {read.unread.map((l, i) => (
                <li key={i}>{l}</li>
              ))}
            </ul>
          </>
        )}
        {note && <p>{note}</p>}
      </div>
      {read?.classes.length ? (
        <button type="button" className="primary" disabled={busy} onClick={() => void ask(true)}>
          Lưu {read.classes.length} lớp
        </button>
      ) : (
        <button type="button" disabled={busy || !text.trim()} onClick={() => void ask(false)}>
          Đọc thử
        </button>
      )}
    </div>
  );
}

function Day({ day, items, now }: { day: DayData; items: Item[]; now: number }) {
  const today = items.filter((i) => isToday(i, now));
  const next = today.find((i) => !over(i, now) && !i.off);
  // shortcut: the last two things done and the next two of later days; show all when this list gets its own screen
  const past = today.filter((i) => over(i, now)).slice(-2);
  const line = (i: Item) => (
    <li key={`${i.at}${i.title}`} className={i.off ? 'off' : i === next ? 'next' : over(i, now) ? 'done' : undefined}>
      <time className="num">{hhmm(i.at)}</time>
      <i aria-hidden="true" />
      <div>
        <b>{capital(i.title)}</b>
        <small>{i.off ? 'Hôm nay nghỉ' : over(i, now) ? i.past : [!isToday(i, now) && dayText(i.at, now), i.sub, i.end && `tới ${hhmm(i.end)}`].filter(Boolean).join(', ')}</small>
      </div>
    </li>
  );
  const nowLine = (
    <li className="now" key="now">
      <time className="num">{hhmm(now)}</time>
      <i aria-hidden="true" />
      <div>Bây giờ</div>
    </li>
  );
  const going = next && next.at <= now ? [next] : []; // a class that runs now has started: it stands above the line
  const ahead = [...today.filter((i) => !over(i, now) && i.at > now), ...items.filter((i) => !isToday(i, now)).slice(0, 2)];
  // the brain's lists fail together most of the time: the same reason is said once
  const failed = [day.study, day.reminders].filter((l) => !l.data).filter((l, i, all) => all.findIndex((x) => x.error === l.error) === i);
  return (
    <Group title="Cả ngày">
      {items.length > 0 && (
        <ol className="day-line">
          {past.map(line)}
          {going.map(line)}
          {nowLine}
          {ahead.map(line)}
        </ol>
      )}
      {failed.map((l) => (
        <Unknown key={l.error ?? ''} of={l} />
      ))}
      {!items.length && !failed.length && <p className="dim">Không có lớp, lịch hay lời nhắc nào.</p>}
      {day.study.data && !day.study.data.classes.length && <PasteClasses saved={day.study.reload} />}
    </Group>
  );
}

function Deadlines({ day, now }: { day: DayData; now: number }) {
  const { data } = day.study;
  return (
    <Group title="Hạn nộp">
      {!data ? (
        <Unknown />
      ) : !data.deadlines.length ? (
        <p className="dim">Không có hạn nào. Sếp nói: "hạn đồ án 15/1".</p>
      ) : (
        <ul className="due">
          {data.deadlines.slice(0, 5).map((d) => {
            const left = daysTo(dayOf(d.day), now);
            return (
              <li key={d.id}>
                <span className={left <= 0 ? 'today' : undefined}>
                  <b className="num">{left <= 0 ? 'Hôm nay' : left}</b> {left > 0 && <small>ngày</small>}
                </span>
                <div>
                  {capital(d.title)}
                  {left > 0 && <small>{dateText(dayOf(d.day))}</small>}
                </div>
              </li>
            );
          })}
          {data.deadlines.length > 5 && <li className="dim more">Còn {data.deadlines.length - 5} hạn nữa</li>}
        </ul>
      )}
    </Group>
  );
}

function Spending({ day, now }: { day: DayData; now: number }) {
  const { data } = day.study;
  const parts = data?.month.byCategory ?? [];
  return (
    <Group title={`Chi tiêu tháng ${new Date(now).getMonth() + 1}`}>
      {!data ? (
        <Unknown />
      ) : !parts.length ? (
        <p className="dim">Tháng này chưa ghi khoản nào. Sếp nói: "ăn trưa 35k".</p>
      ) : (
        <>
          <p className="money num">{vnd(data.month.total)}</p>
          <div className="bar" aria-hidden="true">
            {parts.map((c) => (
              <i key={c.category} style={{ flexGrow: c.total }} />
            ))}
          </div>
          <p className="dim num">{capital(parts.map((c) => `${c.category} ${vnd(c.total)}`).join(', '))}</p>
        </>
      )}
    </Group>
  );
}

/** What is wrong and not urgent, in one quiet line; the details open under it. */
function Care({ snap, day }: { snap: Snapshot; day: DayData }) {
  const health = day.overview.data?.health;
  const disk = snap.pc?.online ? snap.pc.disk : null;
  const all = [
    ...(health?.problems.map((p) => problemText(p, health)) ?? []),
    ...(disk && disk.usedPct >= 90 ? [`Ổ ${disk.drive.replace(/:$/, '')} của máy tính sắp đầy · Còn ${decimal(disk.freeGb)} GB, đầy ${Math.round(disk.usedPct)}%. Sếp xoá bớt hoặc chuyển sang ổ khác.`] : []),
  ].map((t) => t.split(' · '));
  if (!all.length) return null;
  return (
    <details className="care">
      <summary>
        <TriangleAlert size={18} aria-hidden="true" />
        <span>
          {all[0]![0]}
          {all.length > 1 && ` và ${all.length - 1} việc khác`}. <u>Xem chi tiết</u>
        </span>
      </summary>
      <ul>
        {all.map(([title, ...how]) => (
          <li key={title}>
            {all.length > 1 && <b>{title}. </b>}
            {how.join(' · ')}
          </li>
        ))}
      </ul>
    </details>
  );
}

/** Buttons that send the sentence the owner would say. */
export function quick(snap: Snapshot): [label: string, say: string][] {
  return [
    snap.pc?.focus ? ['Dừng tập trung', 'dừng tập trung'] : ['Tập trung 25 phút', 'tập trung 25 phút'],
    ['Bản tin', 'tóm tắt hôm nay'],
    ['Khoá máy tính', 'khoá máy tính'],
    ['Chế độ ngủ', 'chế độ ngủ'],
  ];
}
export const VOLUME: [label: string, say: string][] = [
  ['Giảm âm lượng', 'giảm âm lượng'],
  ['Tăng âm lượng', 'tăng âm lượng'],
];

export function Today({ v, day, voice, now }: { v: Vegas; day: DayData; voice: Voice | null; now: number }) {
  const items = agenda(v.snap, day, now);
  return (
    <>
      <header className="hero">
        {voice && (
          <div>
            <Orb voice={voice} size={220} />
            <p className={`state s-${voice.state}`}>{voice.state !== 'idle' && caption(voice, now)}</p>
          </div>
        )}
        <div className="lead">
          <p>{greeting(now)}</p>
          <h1>{headline(day, items, now)}</h1>
        </div>
        <div className="when">
          <time className="clock num">{hhmm(now)}</time>
          <p className="dim">{dateText(now)}</p>
          <p className="dim">{lunarText(now)}</p>
        </div>
      </header>
      <div className="today">
        <Day day={day} items={items} now={now} />
        <Deadlines day={day} now={now} />
        <div className="side">
          <Spending day={day} now={now} />
          <Care snap={v.snap} day={day} />
        </div>
      </div>
    </>
  );
}
