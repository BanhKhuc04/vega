/** What the PC app says and how it writes numbers and dates (docs/plan/2026-12-24-pc-app-rebuild.md §3.8): "em", "sếp", 24 h. */

import type { Level } from '@vega/contract';

const WEEKDAY = ['Chủ Nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];
const DAY = 86_400_000;
const p2 = (n: number) => String(n).padStart(2, '0');

export const hhmm = (t: number) => `${p2(new Date(t).getHours())}:${p2(new Date(t).getMinutes())}`;
/** Minutes of the day (the timetable's unit) as "07:30". */
export const minutes = (m: number) => `${p2(Math.floor(m / 60))}:${p2(m % 60)}`;
/** 0 = Sunday. */
export const weekday = (day: number) => WEEKDAY[day]!;
export const dateText = (t: number) => `${WEEKDAY[new Date(t).getDay()]}, ${new Date(t).getDate()}/${new Date(t).getMonth() + 1}`;
export const vnd = (n: number) => `${n.toLocaleString('vi-VN')}\u00a0đ`;
export const decimal = (n: number) => n.toLocaleString('vi-VN', { maximumFractionDigits: 1 });
/** "28 phút nữa", "3 giờ 5 phút nữa". */
export function inText(ms: number): string {
  const m = Math.max(1, Math.ceil(ms / 60_000));
  return `${[m >= 60 && `${Math.floor(m / 60)} giờ`, m % 60 && `${m % 60} phút`].filter(Boolean).join(' ')} nữa`;
}
/** How urgent, in the brain's words (contract v30): only `high` is red or makes a sound. */
export const URGENCY: Record<Level, string> = { normal: 'Thông tin', medium: 'Cần chú ý', high: 'Khẩn' };
/** A health problem's title, with how long it has been known once that is days. The Pi 3's says the day it was last seen: the
 * Pi 4 may have been off itself for some of the days since. */
export const known = (p: { key?: string; title: string; since?: number }, now: number) => {
  if (now - (p.since ?? now) < DAY) return p.title;
  const at = new Date(p.since!);
  return p.key === 'watch' ? `${p.title}, lần cuối thấy ${at.getDate()}/${at.getMonth() + 1}` : `${p.title}, đã ${Math.floor((now - p.since!) / DAY)} ngày`;
};
export const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const midnight = (t: number) => new Date(t).setHours(0, 0, 0, 0);
/** Whole days from today to `t`'s day (rounded: a day is 23 or 25 h where clocks change). */
export const daysTo = (t: number, now: number) => Math.round((midnight(t) - midnight(now)) / DAY);

export function dayText(t: number, now: number): string {
  const d = daysTo(t, now);
  return d === 0 ? 'Hôm nay' : d === 1 ? 'Ngày mai' : d === -1 ? 'Hôm qua' : dateText(t);
}

/** A day the brain keeps as "2026-12-28". */
export const dayOf = (day: string) => new Date(`${day}T00:00`).getTime();

export function greeting(now: number): string {
  const h = new Date(now).getHours();
  if (h >= 22 || h < 4) return 'Khuya rồi, sếp nghỉ sớm nhé.';
  return `Chào buổi ${h < 11 ? 'sáng' : h < 13 ? 'trưa' : h < 18 ? 'chiều' : 'tối'}, sếp.`;
}

/** Folds Vietnamese for matching: "Tập trung" and "tap trung" are the same. */
export const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().trim();

const MONTH = ['Giêng', 'Hai', 'Ba', 'Tư', 'Năm', 'Sáu', 'Bảy', 'Tám', 'Chín', 'Mười', 'Mười Một', 'Chạp'];

/**
 * The Vietnamese lunar date (Hồ Ngọc Đức's algorithm, https://www.informatik.uni-leipzig.de/~duc/amlich/, for UTC+7):
 * a month starts on the day of the new moon, month 11 holds the winter solstice, and in a year of 13 months the first
 * one without a major solar term is the leap month.
 */
export function lunar(t: number): { day: number; month: number; leap: boolean } {
  const d = new Date(t);
  const jd = Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY) + 2440588;
  const k = Math.floor((jd - 2415021.076998695) / 29.530588853);
  let start = newMoon(k + 1);
  if (start > jd) start = newMoon(k);
  let a11 = month11(d.getFullYear());
  let b11 = a11;
  if (a11 >= start) a11 = month11(d.getFullYear() - 1);
  else b11 = month11(d.getFullYear() + 1);
  const diff = Math.floor((start - a11) / 29);
  let month = diff + 11;
  let leap = false;
  if (b11 - a11 > 365) {
    const at = leapOffset(a11);
    if (diff >= at) {
      month = diff + 10;
      leap = diff === at;
    }
  }
  return { day: jd - start + 1, month: month > 12 ? month - 12 : month, leap };
}

export function lunarText(t: number): string {
  const l = lunar(t);
  return `${l.day <= 10 ? 'mùng ' : ''}${l.day} tháng ${MONTH[l.month - 1]}${l.leap ? ' nhuận' : ''} âm lịch`;
}

/** The day (Julian day number, UTC+7) of the k-th new moon since 1900-01-01. */
function newMoon(k: number): number {
  const T = k / 1236.85;
  const dr = Math.PI / 180;
  const jd1 = 2415020.75933 + 29.53058868 * k + 0.0001178 * T * T - 0.000000155 * T ** 3 + 0.00033 * Math.sin((166.56 + 132.87 * T - 0.009173 * T * T) * dr);
  const M = (359.2242 + 29.10535608 * k - 0.0000333 * T * T - 0.00000347 * T ** 3) * dr;
  const Mpr = (306.0253 + 385.81691806 * k + 0.0107306 * T * T + 0.00001236 * T ** 3) * dr;
  const F = (21.2964 + 390.67050646 * k - 0.0016528 * T * T - 0.00000239 * T ** 3) * dr;
  const c =
    (0.1734 - 0.000393 * T) * Math.sin(M) + 0.0021 * Math.sin(2 * M) - 0.4068 * Math.sin(Mpr) + 0.0161 * Math.sin(2 * Mpr) - 0.0004 * Math.sin(3 * Mpr) + 0.0104 * Math.sin(2 * F) -
    0.0051 * Math.sin(M + Mpr) - 0.0074 * Math.sin(M - Mpr) + 0.0004 * Math.sin(2 * F + M) - 0.0004 * Math.sin(2 * F - M) - 0.0006 * Math.sin(2 * F + Mpr) + 0.001 * Math.sin(2 * F - Mpr) + 0.0005 * Math.sin(2 * Mpr + M);
  const dt = T < -11 ? 0.001 + 0.000839 * T + 0.0002261 * T * T - 0.00000845 * T ** 3 - 0.000000081 * T ** 4 : -0.000278 + 0.000265 * T + 0.000262 * T * T;
  return Math.floor(jd1 + c - dt + 0.5 + 7 / 24);
}

/** The sun's longitude at that day's midnight (UTC+7), in twelfths of the circle: 0..11. */
function sunTerm(jdn: number): number {
  const T = (jdn - 2451545.5 - 7 / 24) / 36525;
  const dr = Math.PI / 180;
  const M = 357.5291 + 35999.0503 * T - 0.0001559 * T * T - 0.00000048 * T ** 3;
  const L0 = 280.46645 + 36000.76983 * T + 0.0003032 * T * T;
  const DL = (1.9146 - 0.004817 * T - 0.000014 * T * T) * Math.sin(dr * M) + (0.019993 - 0.000101 * T) * Math.sin(2 * dr * M) + 0.00029 * Math.sin(3 * dr * M);
  const L = (L0 + DL) / 360;
  return Math.floor((L - Math.floor(L)) * 12);
}

function month11(year: number): number {
  const off = Math.round(Date.UTC(year, 11, 31) / DAY) + 2440588 - 2415021;
  const k = Math.floor(off / 29.530588853);
  const nm = newMoon(k);
  return sunTerm(nm) >= 9 ? newMoon(k - 1) : nm;
}

function leapOffset(a11: number): number {
  const k = Math.floor((a11 - 2415021.076998695) / 29.530588853 + 0.5);
  let i = 1;
  let arc = sunTerm(newMoon(k + i));
  let last: number;
  do {
    last = arc;
    i++;
    arc = sunTerm(newMoon(k + i));
  } while (arc !== last && i < 14);
  return i - 1;
}

/** A countdown is no reminder in words (brain/src/remind.ts writes them): "Hết giờ: luộc trứng", "Hết giờ (10 phút)". */
export const timer = (text: string) => {
  const m = /^Hết giờ(?:: (.+)| \((.+)\))$/.exec(text);
  return m && { title: m[1] ?? `Hẹn giờ ${m[2]}`, sub: 'Sếp hẹn giờ', past: 'Đã hết giờ', say: m[1] ? `hết giờ ${m[1]}` : `hết giờ hẹn ${m[2]}` };
};
