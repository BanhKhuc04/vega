/** The week's classes as a grid, day by hour; on a phone the days stand under each other. Hôm nay and Cài đặt both show it. */
import type { CSSProperties } from 'react';
import type { StudyData } from '../api';
import { capital, dateText, dayOf, daysTo, minutes, weekday } from './text';

type Class = StudyData['classes'][number] & { off: boolean };

/** The classes of one day, as they are that day: a changed hour or room, and cancelled or not. */
export function classesOn({ classes = [], changes = [], daysOff = [] }: Partial<StudyData>, day: number): Class[] {
  const off = daysOff.some((x) => daysTo(dayOf(x.from), day) <= 0 && daysTo(dayOf(x.to), day) >= 0);
  return classes
    .filter((c) => c.weekday === new Date(day).getDay() && (!c.weeks || c.weeks.some((w) => daysTo(day, dayOf(w)) >= 0 && daysTo(day, dayOf(w)) < 7)))
    .map((c) => ({ off, ...c, ...changes.find((x) => x.id === c.id && daysTo(dayOf(x.day), day) === 0) }))
    .sort((a, b) => a.start - b.start);
}

/** Monday to Sunday, `later` weeks after the one of `now`. */
export function weekOf(study: Partial<StudyData>, now: number, later = 0): { at: number; classes: Class[] }[] {
  const d = new Date(now);
  return [0, 1, 2, 3, 4, 5, 6].map((i) => {
    const at = new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7) + later * 7 + i).getTime();
    return { at, classes: classesOn(study, at) };
  });
}
/** This week, or the next one once nothing of this one is left; null when neither has a class. */
export function weekToShow(study: Partial<StudyData>, now: number): { title: string; days: ReturnType<typeof weekOf> } | null {
  const left = weekOf(study, now).some((d) => d.classes.some((c) => !c.off && d.at + c.end * 60_000 > now));
  if (left) return { title: 'Lịch học tuần này', days: weekOf(study, now) };
  const next = weekOf(study, now, 1);
  return next.some((d) => d.classes.length) ? { title: 'Lịch học tuần sau', days: next } : null;
}

/** What the grid draws of a class. */
type Drawn = Pick<Class, 'id' | 'subject' | 'room' | 'start' | 'end' | 'off'>;

export function Week({ days, now }: { days: { at: number; classes: Drawn[] }[]; now: number }) {
  const all = days.flatMap((d) => d.classes);
  const from = Math.floor(Math.min(...all.map((c) => c.start)) / 60);
  const to = Math.ceil(Math.max(...all.map((c) => c.end)) / 60);
  const at = (min: number) => `${((min - from * 60) / ((to - from) * 60)) * 100}%`;
  const hours = Array.from({ length: Math.floor((to - from) / 2) + 1 }, (_, i) => from + i * 2);
  return (
    <div className="week" style={{ '--hours': to - from } as CSSProperties}>
      <div className="week-hours num" aria-hidden="true">
        {hours.map((h) => (
          <span key={h} style={{ top: at(h * 60) }}>
            {h}:00
          </span>
        ))}
      </div>
      {days.map((d) => (
        <section key={d.at} className={[daysTo(d.at, now) === 0 && 'now', daysTo(d.at, now) < 0 && 'past', !d.classes.length && 'free'].filter(Boolean).join(' ') || undefined} aria-label={dateText(d.at)}>
          <h3>
            {weekday(new Date(d.at).getDay())} <small className="num">{new Date(d.at).getDate()}</small>
          </h3>
          <ul>
            {d.classes.map((c) => (
              <li key={c.id} className={c.off ? 'off' : undefined} style={{ top: at(c.start), height: `calc(${at(c.end)} - ${at(c.start)})` }} title={`${c.subject}, ${minutes(c.start)}–${minutes(c.end)}${c.room ? `, phòng ${c.room}` : ''}`}>
                <b>{c.subject}</b>
                {(c.off || c.room) && <small>{c.off ? 'Nghỉ' : c.room}</small>}
                <small className="num">
                  {minutes(c.start)}–{minutes(c.end)}
                </small>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** Where the month's money went: one bar, a colour and a name for each kind. */
export function Spent({ parts, money }: { parts: StudyData['month']['byCategory']; money: (n: number) => string }) {
  return (
    <div className="spent">
      <div className="bar" aria-hidden="true">
        {parts.map((c) => (
          <i key={c.category} style={{ flexGrow: c.total }} />
        ))}
      </div>
      <ul>
        {parts.map((c) => (
          <li key={c.category}>
            <i aria-hidden="true" />
            <span>{capital(c.category)}</span> <b className="num">{money(c.total)}</b>
          </li>
        ))}
      </ul>
    </div>
  );
}
