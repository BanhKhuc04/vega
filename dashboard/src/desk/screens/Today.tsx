/** Hôm nay (plan §3.5): the day at a glance. What is not known shows "—" and why, never a made-up value. */
import { useEffect } from 'react';
import type { ReactNode } from 'react';
import { api, problemText, useLoad } from '../../api';
import type { Overview, Reminder, StudyData } from '../../api';
import type { Snapshot } from '../../data/types';
import { Orb, caption } from '../orb';
import type { Voice } from '../bridge';
import { dateText, dayText, daysTo, decimal, dueText, greeting, hhmm, lunarText, minutes, vnd } from '../text';
import type { Vegas } from '../vegas';

export interface Loaded<T> {
  data?: T;
  error?: string;
}
export interface DayData {
  study: Loaded<StudyData>;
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
  title: string;
  from: string;
}
/** What comes next from the calendar (the brain sends one event) and the reminders, soonest first. */
export function upcoming(snap: Snapshot, reminders: Reminder[] | undefined, now: number): Item[] {
  const items: Item[] = (reminders ?? []).map((r) => ({ at: r.at, title: r.text, from: r.daily ? 'Mỗi ngày' : 'Lời nhắc' }));
  if (snap.next) items.push({ at: snap.next.at, title: snap.next.title, from: snap.next.detail ?? 'Lịch' });
  return items.filter((i) => i.at > now).sort((a, b) => a.at - b.at).slice(0, 5);
}
export const classesOn = (d: StudyData, now: number) => d.classes.filter((c) => c.weekday === new Date(now).getDay()).sort((a, b) => a.start - b.start);

/** "Hôm nay sếp có 2 lớp, 1 hạn nộp và 3 việc cần nhớ." Only from lists that did load. */
export function summary(day: DayData, items: Item[], now: number): string {
  const { study, reminders } = day;
  if (!study.data && !reminders.data) return '';
  const minute = new Date(now).getHours() * 60 + new Date(now).getMinutes();
  const left = study.data ? classesOn(study.data, now).filter((c) => c.end > minute).length : 0;
  const due = study.data ? study.data.deadlines.filter((d) => dueText(d.day, now) === 'hôm nay').length : 0;
  const todo = items.filter((i) => daysTo(i.at, now) === 0).length;
  const parts = [left && `${left} lớp`, due && `${due} hạn nộp`, todo && `${todo} việc cần nhớ`].filter(Boolean);
  if (parts.length) return `Hôm nay sếp còn ${parts.length > 1 ? `${parts.slice(0, -1).join(', ')} và ${parts.at(-1)}` : parts[0]}.`;
  return study.data && reminders.data ? 'Hôm nay sếp không còn việc nào em biết.' : '';
}

export function Card({ title, children, tone }: { title: string; children: ReactNode; tone?: 'bad' }) {
  return (
    <section className={`card${tone ? ` ${tone}` : ''}`} aria-label={title}>
      <h2>{title}</h2>
      {children}
    </section>
  );
}
export const Unknown = ({ why }: { why: string }) => (
  <p className="unknown">
    <b>—</b> {why}
  </p>
);
const Row = ({ lead, main, side, off }: { lead: ReactNode; main: ReactNode; side?: ReactNode; off?: boolean }) => (
  <li className={off ? 'off' : undefined}>
    <b className="num">{lead}</b>
    <span>{main}</span>
    {side && <small>{side}</small>}
  </li>
);

/** A list from the brain: what it holds, `empty` when it holds nothing, or why it is not known. */
function List<T>({ of, items, empty, row }: { of: Loaded<unknown>; items: T[]; empty: string; row: (x: T) => ReactNode }) {
  if (!of.data && !items.length) return <Unknown why={of.error ?? 'Em đang tải…'} />;
  if (!items.length) return <p className="dim">{empty}</p>;
  return <ul className="rows">{items.map(row)}</ul>;
}

export function NextCard({ snap, day, now, most = 5 }: { snap: Snapshot; day: DayData; now: number; most?: number }) {
  return (
    <Card title="Việc tiếp theo">
      <List
        of={day.reminders}
        items={upcoming(snap, day.reminders.data, now).slice(0, most)}
        empty="Không có lịch hay lời nhắc nào sắp tới."
        row={(i) => <Row key={`${i.at}${i.title}`} lead={hhmm(i.at)} main={i.title} side={daysTo(i.at, now) ? `${dayText(i.at, now)} · ${i.from}` : i.from} />}
      />
    </Card>
  );
}

function StudyCards({ day, now }: { day: DayData; now: number }) {
  const { data } = day.study;
  const minute = new Date(now).getHours() * 60 + new Date(now).getMinutes();
  return (
    <>
      <Card title="Lớp hôm nay">
        <List
          of={day.study}
          items={data ? classesOn(data, now) : []}
          empty={data?.classes.length ? 'Hôm nay không có lớp.' : 'Em chưa có thời khoá biểu. Sếp nói: "thứ 3 tiết 1-3 Giải tích phòng D9".'}
          row={(c) => (
            <Row key={c.id} off={c.end <= minute} lead={`${minutes(c.start)}–${minutes(c.end)}`} main={c.subject} side={[c.start <= minute && minute < c.end && 'đang học', c.room && `phòng ${c.room}`].filter(Boolean).join(' · ')} />
          )}
        />
      </Card>
      <Card title="Hạn sắp tới">
        <List
          of={day.study}
          items={(data?.deadlines ?? []).slice(0, 5)}
          empty='Không có hạn nào. Sếp nói: "hạn đồ án 15/1".'
          row={(d) => <Row key={d.id} lead={`${Number(d.day.slice(8))}/${Number(d.day.slice(5, 7))}`} main={d.title} side={dueText(d.day, now)} />}
        />
      </Card>
    </>
  );
}

function Spending({ day, now }: { day: DayData; now: number }) {
  const { data, error } = day.study;
  return (
    <Card title={`Chi tiêu tháng ${new Date(now).getMonth() + 1}`}>
      {!data ? (
        <Unknown why={error ?? 'Em đang tải…'} />
      ) : !data.month.byCategory.length ? (
        <p className="dim">Tháng này chưa ghi khoản nào. Sếp nói: "ăn trưa 35k".</p>
      ) : (
        <>
          <p className="big num">{vnd(data.month.total)}</p>
          <ul className="rows spend">
            {data.month.byCategory.slice(0, 4).map((c) => (
              <li key={c.category}>
                <span>{c.category}</span>
                <small className="num">{vnd(c.total)}</small>
                <i style={{ width: `${Math.max(2, (c.total / data.month.total) * 100)}%` }} />
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}

function Computer({ snap }: { snap: Snapshot }) {
  const pc = snap.pc;
  return (
    <Card title="Máy tính">
      {!pc ? (
        <Unknown why="VEGAS chưa báo gì về máy tính." />
      ) : !pc.online ? (
        <Unknown why="Máy tính đang tắt, hoặc pc-agent không chạy." />
      ) : (
        <ul className="rows">
          {pc.disk ? <Row lead={`Ổ ${pc.disk.drive.replace(/:$/, '')}`} main={<span className={pc.disk.usedPct >= 90 ? 'warn' : undefined}>còn {decimal(pc.disk.freeGb)} GB</span>} side={`đầy ${Math.round(pc.disk.usedPct)}%`} /> : <Row lead="Ổ đĩa" main="—" side="máy tính chưa báo" />}
          <Row lead="Tập trung" main={pc.focus ? 'Đang bật' : 'Đang tắt'} />
        </ul>
      )}
    </Card>
  );
}

function Alerts({ day }: { day: DayData }) {
  const health = day.overview.data?.health;
  if (!health?.problems.length) return null;
  return (
    <Card title="Cảnh báo" tone="bad">
      <ul className="plain">
        {health.problems.map((p) => (
          <li key={p.key ?? p.title}>{problemText(p, health)}</li>
        ))}
      </ul>
    </Card>
  );
}

function Home({ snap }: { snap: Snapshot }) {
  const online = snap.devices.filter((d) => d.online).length;
  if (!online) return null; // no board yet: no card (plan §3.5)
  const e = snap.env;
  const read = e && [e.tempC !== null && `${decimal(e.tempC)} °C`, e.humidity !== null && `ẩm ${Math.round(e.humidity)}%`, e.co2Ppm !== null && `CO₂ ${e.co2Ppm.toLocaleString('vi-VN')} ppm`].filter(Boolean).join(' · ');
  return (
    <Card title="Nhà">
      <ul className="rows">
        <Row lead={online} main="thiết bị đang nối" />
        {e && read && <Row lead={e.roomName} main={read} />}
      </ul>
    </Card>
  );
}

/** Buttons that send the sentence the owner would say. */
export function quick(snap: Snapshot): [label: string, say: string][] {
  return [
    ['Bản tin', 'tóm tắt hôm nay'],
    snap.pc?.focus ? ['Dừng tập trung', 'dừng tập trung'] : ['Tập trung 25 phút', 'tập trung 25 phút'],
    ['Chế độ ngủ', 'chế độ ngủ'],
    ['Khoá máy tính', 'khoá máy tính'],
  ];
}
export const VOLUME: [label: string, say: string][] = [
  ['Giảm âm lượng', 'giảm âm lượng'],
  ['Tăng âm lượng', 'tăng âm lượng'],
];

export function Today({ v, day, voice, now }: { v: Vegas; day: DayData; voice: Voice | null; now: number }) {
  const said = summary(day, upcoming(v.snap, day.reminders.data, now), now);
  return (
    <div className="today">
      <div className="col">
        <section className="card hello" aria-label="Chào">
          {voice && (
            <>
              <Orb voice={voice} size={208} />
              <p className={`state s-${voice.state}`}>{caption(voice, now)}</p>
            </>
          )}
          <h1>{greeting(now)}</h1>
          {said && <p className="dim">{said}</p>}
        </section>
        <section className="card" aria-label="Đồng hồ">
          <time className="clock num">{hhmm(now)}</time>
          <p>{dateText(now)}</p>
          <p className="dim">{lunarText(now)}</p>
        </section>
      </div>
      <div className="col">
        <NextCard snap={v.snap} day={day} now={now} />
        <StudyCards day={day} now={now} />
      </div>
      <div className="col">
        <Alerts day={day} />
        <Card title="Nút nhanh">
          <div className="quick">
            {[...quick(v.snap), ...VOLUME].map(([label, say]) => (
              <button key={say} type="button" onClick={() => v.send(say)}>
                {label}
              </button>
            ))}
          </div>
        </Card>
        <Spending day={day} now={now} />
        <Computer snap={v.snap} />
        <Home snap={v.snap} />
      </div>
    </div>
  );
}
