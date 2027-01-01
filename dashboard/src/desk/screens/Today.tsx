/** Hôm nay (docs/design.md): one large sentence about what is next, then the day. What is not known says so, never a made-up value. */
import { useEffect, useRef, useState } from 'react';
import { Check, Cloud, CloudFog, CloudLightning, CloudRain, CloudSnow, Sun } from 'lucide-react';
import type { ReactNode } from 'react';
import { ApiError, api, errorText, post, useLoad } from '../../api';
import type { Lists, Pasted, Reminder, StudyData } from '../../api';
import type { Snapshot } from '../../data/types';
import type { Sky } from '@vega/contract';
import type { LucideIcon } from 'lucide-react';
import { Orb, caption } from '../orb';
import { Spent, Week, classesOn, weekToShow } from '../Week';
import type { Voice } from '../bridge';
import { useDone } from '../done';
import type { Done, Mark, Marked, Press } from '../done';
import { capital, dateText, dayOf, dayText, daysTo, greeting, hhmm, inText, lunarText, minutes, vnd, weekday } from '../text';
import type { Vegas } from '../vegas';

export interface Loaded<T> {
  data?: T;
  error?: string;
}
export interface DayData {
  study: Loaded<Omit<StudyData, 'deadlines'> & { deadlines: Marked<StudyData['deadlines'][number]>[] }> & { reload: () => void };
  reminders: Loaded<Marked<Reminder>[]>;
  todo: Loaded<Marked<Lists['todo'][number]>[]>;
  done: Done;
}

/** The brain's lists for the day; asked again after every answer (it may have added one) and when the window comes back. `asking`: it waits for a yes. */
export function useDay(answers: number, asking: boolean): DayData {
  const study = useLoad(() => api<StudyData>('/api/study'), 60_000);
  const reminders = useLoad(() => api<Reminder[]>('/api/reminders'), 60_000);
  const lists = useLoad(() => api<Lists>('/api/lists'), 60_000);
  const reload = () => {
    study.reload();
    reminders.reload();
    lists.reload();
  };
  const done = useDone(asking, reload);
  useEffect(() => {
    const again = () => {
      if (document.visibilityState === 'visible') reload();
    };
    if (answers) again();
    document.addEventListener('visibilitychange', again);
    return () => document.removeEventListener('visibilitychange', again);
  }, [answers]); // reload() only bumps a counter: any copy of it does
  return {
    study: { ...study, data: study.data && { ...study.data, deadlines: done.marked('deadline', study.data.deadlines) } },
    reminders: { ...reminders, data: reminders.data && done.marked('reminder', reminders.data) },
    todo: { ...lists, data: lists.data && done.marked('todo', lists.data.todo) },
    done,
  };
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
  /** A class cancelled for today, or a reminder just dropped: shown, never what is next. */
  off?: boolean;
  /** Only a reminder can be dropped from here. */
  drop?: { p: Press; label: string; mark?: Mark };
}
/** A countdown is no reminder in words (brain/src/remind.ts writes them): "Hết giờ: luộc trứng", "Hết giờ (10 phút)". */
const timer = (text: string) => {
  const m = /^Hết giờ(?:: (.+)| \((.+)\))$/.exec(text);
  return m && { title: m[1] ?? `Hẹn giờ ${m[2]}`, sub: 'Sếp hẹn giờ', past: 'Đã hết giờ', say: m[1] ? `hết giờ ${m[1]}` : `hết giờ hẹn ${m[2]}` };
};
/** Today's classes, reminders and calendar event (the brain sends one), then what comes on later days; soonest first. */
export function agenda(snap: Snapshot, day: DayData, now: number): Item[] {
  const { deadlines = [] } = day.study.data ?? {};
  const clock = (minute: number) => new Date(now).setHours(0, minute, 0, 0);
  // the reminders a deadline brings with it (brain/src/study.ts): the deadline has its own list
  const auto = new Set(deadlines.flatMap((d) => [`Mai là hạn: ${d.title}`, `Hôm nay là hạn: ${d.title}`]));
  const items: Item[] = [
    ...classesOn(day.study.data ?? {}, now)
      .map((c) => ({ off: c.off, at: clock(c.start), end: clock(c.end), title: c.subject, sub: c.room ? `Phòng ${c.room}` : 'Lớp học', past: 'Đã xong', say: `sếp học ${c.subject}${c.room ? `, phòng ${c.room}` : ''}` })),
    ...(day.reminders.data ?? []).filter((r) => !auto.has(r.text) && r.mark !== 'sent').map((r) => ({ off: !!r.mark, drop: { p: { kind: 'reminder' as const, id: r.id, title: r.text }, label: r.every ? 'Bỏ hẳn' : 'Bỏ', mark: r.mark }, at: r.at, sub: r.every ? `Em nhắc ${r.every}` : 'Sếp nhờ em nhắc', past: 'Em đã nhắc', title: r.text, say: `em nhắc sếp: ${r.text}`, ...timer(r.text) })),
    ...(snap.next ? [{ at: snap.next.at, title: snap.next.title, sub: snap.next.detail ?? 'Trong lịch', past: 'Đã tới giờ', say: `sếp có lịch: ${snap.next.title}` }] : []),
  ];
  // the brain sends the next class too, for the screens with no timetable of their own: here it stands once
  const twice = (i: Item) => i.past === 'Đã tới giờ' && items.some((x) => x !== i && x.end && x.at === i.at && x.title === i.title);
  return items.filter((i) => daysTo(i.at, now) >= 0 && !twice(i)).sort((a, b) => a.at - b.at);
}
const over = (i: Item, now: number) => ((!i.off && i.end) || i.at) <= now;
const isToday = (i: Item, now: number) => daysTo(i.at, now) === 0;

/** The one large sentence: what is next today. It says the day is clear only when every list did load. */
export function headline(day: DayData, items: Item[], now: number): string {
  const next = items.find((i) => isToday(i, now) && !over(i, now) && !i.off);
  if (next) return next.at <= now ? `${next.say.replace('sếp', 'Sếp đang')}, tới ${hhmm(next.end!)}.` : `${inText(next.at - now)} ${next.say.replace(/\.+$/, '')}.`;
  const { study, reminders } = day;
  const due = study.data?.deadlines.find((d) => !d.mark && daysTo(dayOf(d.day), now) === 0);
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

/** Says it is done, or takes that back: one button, so the keyboard stays where it is. `tick`: a round box to tick, before its row. */
function DoneButton({ p, label, mark, done, tick }: { p: Press; label: string; mark?: Mark; done: Done; tick?: boolean }) {
  const says = mark ? 'Hoàn tác' : label;
  return (
    <button
      type="button"
      className={tick ? `tick${mark ? ' on' : ''}` : 'done-button'}
      title={tick ? says : undefined}
      aria-label={`${says}: ${p.title}`}
      onKeyDown={(e) => e.key === 'Enter' && e.repeat && e.preventDefault()} // held down, or a double click: one press, not one taken back
      onClick={(e) => e.detail < 2 && done.press(p)}
    >
      {tick ? <Check size={16} strokeWidth={3} aria-hidden="true" /> : says}
    </button>
  );
}
const FIRST = 5;
/** The first five; the rest on a button. */
function Rows<T>({ list, of, className, row }: { list: T[]; of: string; className: string; row: (x: T) => ReactNode }) {
  const [all, setAll] = useState(false);
  return (
    <>
      <ul className={className}>{(all ? list : list.slice(0, FIRST)).map(row)}</ul>
      {list.length > FIRST && (
        <button type="button" className="done-button" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? 'Thu gọn' : `Còn ${list.length - FIRST} ${of} nữa`}
        </button>
      )}
    </>
  );
}

/** The whole timetable at once: pasted, shown as it was read, saved only on the button. */
/** The Monday of the week a chosen day is in, in words: the date field itself follows the browser's language and may show the month first. */
const weekText = (day: string) => {
  const d = new Date(`${day}T12:00`);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return `thứ Hai ${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}`;
};
const chosen = (day: string) => /^20/.test(day); // while the year is typed the field already gives "0002-…"

function PasteClasses({ first, saved, close }: { first: boolean; saved: (n: number) => void; close: () => void }) {
  const [text, setText] = useState('');
  const [read, setRead] = useState<Pasted>();
  const [week, setWeek] = useState('');
  const [asked, setAsked] = useState<number>(); // the week whose date the table does not give; kept, so that a wrong date can be put right
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const answer = useRef<HTMLDivElement>(null);
  // the pressed button was disabled meanwhile and lost the focus: Tab goes on from the answer. Not to the button: a held Enter would save unread
  useEffect(() => {
    if ((read || note) && document.activeElement === document.body) answer.current?.focus();
  }, [read, note]);
  const ask = async (save: boolean, of = week) => {
    setBusy(true);
    setNote('');
    try {
      // `replace` only after what goes was on the screen; when something new would go, it is shown instead of saved
      const r = await post<Pasted>('/api/study/classes', { text, save, ...(of && { week: of }), ...(read?.replaces.length && { replace: true }) });
      setRead(r.saved ? undefined : r);
      if (r.ask !== undefined) setAsked(r.ask);
      if (r.saved) saved(r.classes.length);
    } catch (e) {
      setNote(e instanceof ApiError && e.status === 413 ? 'Đoạn này dài quá nên em chưa đọc. Sếp bỏ bớt phần không phải lịch học rồi thử lại.' : errorText(e));
    }
    setBusy(false);
  };
  return (
    <div className="paste">
      <label htmlFor="classes">{first && 'Em chưa có thời khoá biểu. '}Sếp chép nguyên bảng ở trang của trường rồi dán vào đây, hoặc gõ mỗi lớp một dòng:</label>
      <textarea
        id="classes"
        rows={4}
        autoFocus={!first} // opened by a button
        value={text}
        placeholder="thứ 3 tiết 1-3 Giải tích phòng D9"
        onChange={(e) => {
          setText(e.target.value);
          setRead(undefined); // what was shown is no longer what would be saved
          setWeek('');
          setAsked(undefined);
        }}
      />
      <div role="status" ref={answer} tabIndex={-1}>
        {read && read.classes.length > 0 && (
          <>
            <p>Em đọc được {read.classes.length} lớp:</p>
            <ul>
              {read.classes.map((c) => (
                <li key={`${c.weekday}-${c.start}-${c.said ?? ''}`}>
                  {weekday(c.weekday)} {minutes(c.start)}–{minutes(c.end)} {c.subject}
                  {c.room && `, phòng ${c.room}`}
                  {c.said && <small>, {c.said}</small>}
                </li>
              ))}
            </ul>
          </>
        )}
        {read && read.stored > 0 && <p>{read.stored} lớp đã có sẵn, em không thêm lần nữa.</p>}
        {read && !read.classes.length && !read.stored && <p>Em không đọc được lớp nào.</p>}
        {read && read.replaces.length > 0 && (
          <>
            <p>
              <b>{read.replaces.length} lớp cũ cùng giờ sẽ bị thay, chỉ khi sếp bấm "Thay và lưu":</b>
            </p>
            <ul>
              {read.replaces.map((c) => (
                <li key={c.id}>
                  {weekday(c.weekday)} {minutes(c.start)}–{minutes(c.end)} {c.subject}
                </li>
              ))}
            </ul>
          </>
        )}
        {read?.notes?.map((n) => <p key={n}>{n}</p>)}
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
      {read && asked !== undefined && (
        <p>
          <label htmlFor="week">Bảng không ghi ngày. Tuần {asked} bắt đầu ngày nào? </label>
          <input id="week" type="date" value={week} disabled={busy} onChange={(e) => (setWeek(e.target.value), chosen(e.target.value) && void ask(false, e.target.value))} aria-describedby="week-said" />
          <b id="week-said">{chosen(week) && ` Tuần ${asked} bắt đầu ${weekText(week)}.`}</b>
        </p>
      )}
      {read?.classes.length ? (
        <button type="button" className="primary" disabled={busy || read.ask !== undefined || (asked !== undefined && !chosen(week))} onClick={() => void ask(true)}>
          {read.replaces.length ? 'Thay và lưu' : 'Lưu'} {read.classes.length} lớp
        </button>
      ) : (
        <button type="button" disabled={busy || !text.trim()} onClick={() => void ask(false)}>
          Đọc thử
        </button>
      )}
      {!first && (
        <button type="button" className="done-button" disabled={busy} onClick={close}>
          Thôi
        </button>
      )}
    </div>
  );
}

function Day({ day, items, now }: { day: DayData; items: Item[]; now: number }) {
  const [pasting, setPasting] = useState(false);
  const [stored, setStored] = useState(0);
  const [closed, setClosed] = useState(false);
  const today = items.filter((i) => isToday(i, now));
  const next = today.find((i) => !over(i, now) && !i.off);
  // shortcut: the last two things done and the next two of later days; show all when this list gets its own screen
  const past = today.filter((i) => over(i, now)).slice(-2);
  const line = (i: Item) => (
    <li key={i.drop ? `r${i.drop.p.id}` : `${i.at}${i.title}`} className={i.off ? 'off' : i === next ? 'next' : over(i, now) ? 'done' : undefined}>
      <time className="num">{hhmm(i.at)}</time>
      <i aria-hidden="true" />
      <div>
        <b>{capital(i.title)}</b>
        <small>{i.drop?.mark ? 'Em không nhắc nữa' : i.off ? 'Hôm nay nghỉ' : over(i, now) ? i.past : [i.sub, i.end && `tới ${hhmm(i.end)}`].filter(Boolean).join(', ')}</small>
      </div>
      {i.drop && (i.off || !over(i, now)) && <DoneButton {...i.drop} done={day.done} />}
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
          {ahead.flatMap((i, k) => [
            // a later day says so once, above its first line: 16:30 under 21:00 looked like a list out of order
            !isToday(i, now) && (!k || daysTo(ahead[k - 1]!.at, i.at)) ? (
              <li className="day-break" key={`d${i.at}`}>
                {dayText(i.at, now)}
              </li>
            ) : null,
            line(i),
          ])}
        </ol>
      )}
      {failed.map((l) => (
        <Unknown key={l.error ?? ''} of={l} />
      ))}
      {!items.length && !failed.length && <p className="dim">Không có lớp, lịch hay lời nhắc nào.</p>}
      {day.study.data &&
        (pasting || !day.study.data.classes.length ? (
          <PasteClasses first={!day.study.data.classes.length} saved={(n) => (setStored(n), setPasting(false), day.study.reload())} close={() => (setClosed(true), setPasting(false))} />
        ) : (
          <>
            <p role="status">{stored > 0 && `Đã lưu ${stored} lớp vào thời khoá biểu.`}</p>
            <button type="button" className="done-button" autoFocus={closed} onClick={() => (setStored(0), setClosed(false), setPasting(true))}>
              Dán thời khoá biểu mới
            </button>
          </>
        ))}
    </Group>
  );
}

function Deadlines({ day, now }: { day: DayData; now: number }) {
  const { data } = day.study;
  const list = data?.deadlines.filter((d) => d.mark !== 'sent') ?? [];
  return (
    <Group title="Hạn nộp">
      {!data ? (
        <Unknown />
      ) : !list.length ? (
        <p className="dim">Không có hạn nào. Sếp nói: "hạn đồ án 15/1".</p>
      ) : (
        <Rows
          list={list}
          of="hạn"
          className="due"
          row={(d) => {
            const left = daysTo(dayOf(d.day), now);
            return (
              <li key={d.id}>
                <DoneButton tick p={{ kind: 'deadline', id: d.id, title: d.title }} label="Xong" mark={d.mark} done={day.done} />
                <span className={left <= 0 ? 'today' : undefined}>
                  <b className="num">{left < 0 ? 'Đã qua' : left === 0 ? 'Hôm nay' : left}</b> {left > 0 && <small>ngày</small>}
                </span>
                <div>
                  {d.mark ? <s>{capital(d.title)}</s> : capital(d.title)}
                  {d.mark ? <small>Em bỏ cả lời nhắc. Bấm lại để hoàn tác.</small> : left !== 0 && <small>{left < 0 && 'Sếp nộp chưa ạ? Hạn '}{dateText(dayOf(d.day))}</small>}
                </div>
              </li>
            );
          }}
        />
      )}
    </Group>
  );
}

/** The to-do list; no card when nothing is on it. */
function Todo({ day }: { day: DayData }) {
  const { data, error } = day.todo;
  const list = data?.filter((t) => t.mark !== 'sent') ?? [];
  if (!list.length && (data || !error)) return null;
  return (
    <Group title="Việc cần làm">
      {!data ? (
        <Unknown />
      ) : (
        <Rows
          list={list}
          of="việc"
          className="todo"
          row={(t) => (
            <li key={t.id}>
              <DoneButton tick p={{ kind: 'todo', id: t.id, title: t.text }} label="Xong" mark={t.mark} done={day.done} />
              {t.mark ? <s>{capital(t.text)}</s> : <span>{capital(t.text)}</span>}
              {t.mark && <small>Hoàn tác</small>}
            </li>
          )}
        />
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
          <Spent parts={parts} money={vnd} />
        </>
      )}
    </Group>
  );
}

const SKY: Record<Sky, [LucideIcon, string]> = { clear: [Sun, 'Trời quang'], cloudy: [Cloud, 'Có mây'], fog: [CloudFog, 'Sương mù'], rain: [CloudRain, 'Có mưa'], snow: [CloudSnow, 'Có tuyết'], storm: [CloudLightning, 'Có dông'] };
/** Outside, in one line beside the clock. */
function Outside({ w }: { w: Snapshot['weather'] }) {
  if (!w) return null;
  const [Icon, says] = SKY[w.sky];
  return (
    <p className="outside num">
      <Icon size={20} strokeWidth={1.75} role="img" aria-label={says} /> <b>{w.tempC}°</b>
      <small>
        {w.minC}–{w.maxC}°{w.rainPct >= 30 && `, mưa ${w.rainPct} %`}
      </small>
    </p>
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

export function Today({ v, day, voice, size, now }: { v: Vegas; day: DayData; voice: Voice; /** The orb's. */ size: number; now: number }) {
  const items = agenda(v.snap, day, now);
  const week = day.study.data && weekToShow(day.study.data, now);
  return (
    <>
      <header className="hero">
        <div>
          <Orb voice={voice} size={size} />
          <p className={`state s-${voice.state}`}>{voice.state !== 'idle' && caption(voice, now)}</p>
        </div>
        <div className="lead">
          <p>{greeting(now)}</p>
          <h1>{headline(day, items, now)}</h1>
        </div>
        <div className="when">
          <time className="clock num">{hhmm(now)}</time>
          <p className="dim">{dateText(now)}</p>
          <p className="dim">{lunarText(now)}</p>
          <Outside w={v.snap.weather} />
        </div>
      </header>
      <p className={day.done.note.bad ? 'care' : 'sr'} role="status">
        {day.done.note.text}
      </p>
      <div className="today">
        <Day day={day} items={items} now={now} />
        <Deadlines day={day} now={now} />
        <div className="side">
          <Todo day={day} />
          <Spending day={day} now={now} />
        </div>
      </div>
      {week && (
        <section aria-label={week.title} className="this-week">
          <h2>{week.title}</h2>
          <Week days={week.days} now={now} />
        </section>
      )}
    </>
  );
}
