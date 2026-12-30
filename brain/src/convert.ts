/**
 * Unit and currency conversion. Units are plain arithmetic, offline. Currencies come from open.er-api.com (free, no key,
 * has VND), cached for 6 hours; without internet an older rate is used and said, or the answer says why there is none.
 */
import { z } from 'zod';
import { L } from './assistant';
import type { Lang } from './assistant';
import { fold } from './text';
import type { ToolCall } from './tools';

type Dim = 'length' | 'mass' | 'volume' | 'temp' | 'speed' | 'area';
/** key -> dimension, factor to the dimension's base unit (temperatures are converted apart), folded names, label (vi, en). */
const UNITS: Record<string, { dim: Dim; k: number; names: string[]; vi?: string }> = {
  mm: { dim: 'length', k: 0.001, names: ['mm', 'milimet', 'millimeter', 'millimeters', 'millimetre', 'millimetres'] },
  cm: { dim: 'length', k: 0.01, names: ['cm', 'centimet', 'xentimet', 'phan', 'centimeter', 'centimeters', 'centimetre', 'centimetres'] },
  m: { dim: 'length', k: 1, names: ['m', 'met', 'meter', 'meters', 'metre', 'metres'] },
  km: { dim: 'length', k: 1000, names: ['km', 'kilomet', 'ki lo met', 'cay so', 'kilometer', 'kilometers', 'kilometre', 'kilometres'] },
  in: { dim: 'length', k: 0.0254, names: ['inch', 'inches', 'in xo'] },
  ft: { dim: 'length', k: 0.3048, names: ['ft', 'foot', 'feet'] },
  yd: { dim: 'length', k: 0.9144, names: ['yd', 'yard', 'yards'] },
  mi: { dim: 'length', k: 1609.344, names: ['mi', 'dam', 'mile', 'miles'], vi: 'dặm' },
  g: { dim: 'mass', k: 0.001, names: ['g', 'gam', 'gram', 'grams', 'gramme', 'grammes'] },
  lang: { dim: 'mass', k: 0.1, names: ['lang'], vi: 'lạng' },
  kg: { dim: 'mass', k: 1, names: ['kg', 'kilogam', 'kilogram', 'kilograms', 'ki lo', 'kilo', 'kilos', 'can', 'ky', 'ki', 'kgs'] },
  t: { dim: 'mass', k: 1000, names: ['tan', 'ton', 'tons', 'tonne', 'tonnes'], vi: 'tấn' },
  oz: { dim: 'mass', k: 0.028349523125, names: ['oz', 'ounce', 'ounces', 'ao xo'] },
  lb: { dim: 'mass', k: 0.45359237, names: ['lb', 'lbs', 'pound', 'pounds', 'pao'] },
  ml: { dim: 'volume', k: 0.001, names: ['ml', 'mililit', 'milliliter', 'milliliters', 'millilitre', 'millilitres'] },
  l: { dim: 'volume', k: 1, names: ['l', 'lit', 'liter', 'liters', 'litre', 'litres'], vi: 'lít' },
  gal: { dim: 'volume', k: 3.785411784, names: ['gal', 'gallon', 'gallons', 'ga lon'] }, // US gallon
  'fl oz': { dim: 'volume', k: 0.0295735295625, names: ['fl oz', 'fluid ounce', 'fluid ounces'] },
  '°C': { dim: 'temp', k: 1, names: ['c', 'do c', 'do', 'celsius', 'do celsius', 'degrees celsius', 'degree celsius', 'degrees c'] },
  '°F': { dim: 'temp', k: 1, names: ['f', 'do f', 'fahrenheit', 'do fahrenheit', 'degrees fahrenheit', 'degree fahrenheit', 'degrees f'] },
  K: { dim: 'temp', k: 1, names: ['kelvin', 'do kelvin', 'degrees kelvin'] },
  'km/h': { dim: 'speed', k: 1 / 3.6, names: ['km h', 'kmh', 'kph', 'km gio', 'km mot gio', 'kilomet gio', 'kilomet mot gio', 'kilometers per hour', 'kilometres per hour'] },
  mph: { dim: 'speed', k: 0.44704, names: ['mph', 'dam gio', 'dam mot gio', 'miles per hour', 'mile per hour'] },
  'm/s': { dim: 'speed', k: 1, names: ['m s', 'met giay', 'met mot giay', 'meters per second', 'metres per second'] },
  knot: { dim: 'speed', k: 1852 / 3600, names: ['knot', 'knots', 'hai ly gio', 'nut'] },
  'm²': { dim: 'area', k: 1, names: ['m2', 'met vuong', 'square meter', 'square meters', 'square metre', 'square metres', 'sqm'] },
  'km²': { dim: 'area', k: 1e6, names: ['km2', 'kilomet vuong', 'square kilometer', 'square kilometers', 'square kilometres'] },
  ha: { dim: 'area', k: 1e4, names: ['ha', 'hecta', 'hec ta', 'hectare', 'hectares'] },
  acre: { dim: 'area', k: 4046.8564224, names: ['acre', 'acres', 'mau anh'] },
  'ft²': { dim: 'area', k: 0.09290304, names: ['ft2', 'square feet', 'square foot', 'sq ft'] },
};
/** Folded names -> ISO code. Any of these codes said as itself ("100 sgd") works too. */
const CURRENCIES: Record<string, string[]> = {
  VND: ['vnd', 'dong', 'viet nam dong', 'dong viet nam', 'tien viet', 'tien viet nam', 'vn dong'],
  USD: ['usd', 'do', 'do la', 'do my', 'do la my', 'dollar', 'dollars', 'us dollar', 'us dollars', 'dola'],
  EUR: ['eur', 'euro', 'euros', 'o ro', 'eu ro'],
  JPY: ['jpy', 'yen', 'yen nhat', 'japanese yen'],
  CNY: ['cny', 'te', 'nhan dan te', 'yuan', 'rmb', 'trung quoc'],
  KRW: ['krw', 'won', 'won han', 'won han quoc', 'korean won'],
  GBP: ['gbp', 'bang anh', 'pound sterling', 'sterling', 'british pounds', 'british pound'],
  THB: ['thb', 'baht', 'bat', 'bat thai'],
  SGD: ['sgd', 'do singapore', 'singapore dollar', 'singapore dollars'],
  AUD: ['aud', 'do uc', 'australian dollar', 'australian dollars'],
  CAD: ['cad', 'do canada', 'canadian dollar', 'canadian dollars'],
  HKD: ['hkd', 'do hong kong', 'hong kong dollar'],
  TWD: ['twd', 'dai te', 'taiwan dollar'],
  CHF: ['chf', 'franc thuy si', 'swiss franc', 'swiss francs'],
  INR: ['inr', 'rupee', 'rupees', 'rupee an do'],
  RUB: ['rub', 'rup', 'ruble', 'rubles', 'rouble', 'roubles'],
  MYR: ['myr', 'ringgit'],
  IDR: ['idr', 'rupiah'],
  PHP: ['php', 'peso philippines', 'philippine peso'],
  LAK: ['lak', 'kip', 'kip lao'],
  KHR: ['khr', 'riel'],
};
const UNIT_BY_NAME = new Map(Object.entries(UNITS).flatMap(([key, u]) => [...u.names, fold(key)].filter((n) => n !== 'k').map((n): [string, string] => [n, key])));
const CUR_BY_NAME = new Map(Object.entries(CURRENCIES).flatMap(([code, names]) => names.map((n): [string, string] => [n, code])));

/** A unit key, an ISO currency code, or null. Units first: "pound" is a weight, "bảng Anh" the money. */
export function unitOf(name: string): string | null {
  const f = fold(name);
  return UNIT_BY_NAME.get(f) ?? CUR_BY_NAME.get(f) ?? (/^[A-Z]{3}$/.test(name.trim()) ? name.trim() : null);
}
const isCurrency = (key: string) => !(key in UNITS);
/** null when the two can be converted, else why not. */
export function mismatch(from: string, to: string): string | null {
  if (isCurrency(from) !== isCurrency(to)) return 'cannot convert between money and a unit';
  if (!isCurrency(from) && UNITS[from]!.dim !== UNITS[to]!.dim) return `cannot convert ${UNITS[from]!.dim} to ${UNITS[to]!.dim}`;
  return null;
}

/** Words between the two amounts, longest first. */
const LINKS = ['bang may', 'la may', 'duoc may', 'bang bao nhieu', 'la bao nhieu', 'duoc bao nhieu', 'ra bao nhieu', 'is how many', 'equals how many', 'doi ra', 'doi sang', 'chuyen sang', 'sang', 'ra', 'thanh', 'bang', 'to', 'into', 'in', 'equals', 'is', 'la'].map((s) => s.split(' '));
const TAIL = new Set(['vay', 'the', 'nhi', 'a', 'nhe', 'please', 'now', 'hom', 'nay', 'today', 'roi', 'khong', 'nao']);
const SCALE: Record<string, number> = { k: 1e3, nghin: 1e3, ngan: 1e3, thousand: 1e3, tr: 1e6, trieu: 1e6, million: 1e6, ty: 1e9, ti: 1e9, billion: 1e9, bn: 1e9 };
const LEAD = /^(?:(?:vegas? oi|hey vegas?) )?(?:quy doi |chuyen doi |doi |convert |how much is |how much are |what is |whats |tinh )?/;

/** "5 km bằng bao nhiêu dặm", "đổi 100 đô sang tiền Việt", "how many miles is 5 km": the conversion, or null. */
export function parseConvert(text: string): ToolCall | null {
  // decimal and thousands marks survive folding as "p": "1.5" -> "1p5"
  const t = fold(text.replace(/(\d)[.,](?=\d)/g, '$1p')).replace(LEAD, '');
  const num = /^(\d+(?:p\d+)*)(?: ?(k|nghin|ngan|thousand|trieu|tr|million|ty|ti|billion|bn)\b)? ?(.*)$/;
  let m = num.exec(t);
  if (m) {
    const words = m[3]!.split(' ').filter(Boolean);
    for (let i = 1; i < words.length; i++) {
      for (const link of LINKS) {
        if (link.some((w, j) => words[i + j] !== w)) continue;
        let rest = words.slice(i + link.length);
        while (rest.length && TAIL.has(rest.at(-1)!)) rest = rest.slice(0, -1);
        const c = call(m[1]!, m[2], words.slice(0, i).join(' '), rest.join(' '));
        if (c) return c;
      }
    }
    return null;
  }
  // "bao nhiêu dặm là 5 km", "how many miles in 5 km"
  m = /^(?:bao nhieu|how many|how much) (.+?) (?:la|bang|is|are|in|=) (\d+(?:p\d+)*)(?: ?(k|nghin|ngan|thousand|trieu|tr|million|ty|ti|billion|bn)\b)? (.+?)(?: (?:vay|the|nhi|a))?$/.exec(t);
  return m ? call(m[2]!, m[3], m[4]!, m[1]!) : null;
}

function call(digits: string, scale: string | undefined, fromName: string, toName: string): ToolCall | null {
  // "đô" and "độ" fold alike: the pair that converts wins
  const cands = (n: string) => [UNIT_BY_NAME.get(n), CUR_BY_NAME.get(n)].filter((x): x is string => !!x);
  for (const from of cands(fromName)) {
    for (const to of cands(toName)) {
      if (from === to || mismatch(from, to)) continue;
      const value = amount(digits) * (scale ? SCALE[scale]! : 1);
      return Number.isFinite(value) ? { name: 'convert', args: { value, from, to } } : null;
    }
  }
  return null;
}

/** "1p5" -> 1.5; "1p000p000" -> 1000000 (groups of three are thousands, as written in Vietnam); "0p125" -> 0.125. */
function amount(s: string): number {
  const [head, ...rest] = s.split('p');
  if (!rest.length) return Number(head);
  if (head !== '0' && rest.every((g) => g.length === 3)) return Number(head + rest.join(''));
  return rest.length === 1 ? Number(`${head}.${rest[0]}`) : NaN;
}

const TTL_MS = 6 * 3_600_000;
const FX_URL = 'https://open.er-api.com/v6/latest/USD';
const fxReply = z.object({ result: z.literal('success'), time_last_update_unix: z.number(), rates: z.record(z.string(), z.number().positive()) });

/** Exchange rates against USD, fetched at most every 6 hours. */
export class Fx {
  private cache: { rates: Record<string, number>; updated: number; fetched: number } | null = null;
  constructor(
    private readonly fetchFn: typeof fetch = fetch,
    private readonly now: () => number = Date.now,
  ) {}

  /** The rates and when the source updated them; `stale` when they are older than 6 hours (no internet). Throws when there are none. */
  async rates(): Promise<{ rates: Record<string, number>; updated: number; stale: boolean }> {
    if (this.cache && this.now() - this.cache.fetched < TTL_MS) return { ...this.cache, stale: false };
    try {
      const res = await this.fetchFn(FX_URL, { signal: AbortSignal.timeout(5000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const j = fxReply.parse(await res.json());
      this.cache = { rates: j.rates, updated: j.time_last_update_unix * 1000, fetched: this.now() };
      return { ...this.cache, stale: false };
    } catch (e) {
      if (this.cache) return { ...this.cache, stale: true };
      throw e;
    }
  }
}

/** Runs a conversion: arithmetic for units, the cached rates for money. */
export async function convert(args: { value: number; from: string; to: string }, fx: Fx, lang: Lang): Promise<{ ok: boolean; text: string }> {
  const { value, from, to } = args;
  const show = (v: number, key: string) => `${fmt(v, lang)} ${(lang === 'vi' && UNITS[key]?.vi) || key}`;
  if (!isCurrency(from)) {
    const u = UNITS[from]!;
    const out = u.dim === 'temp' ? fromC(toC(value, from), to) : (value * u.k) / UNITS[to]!.k;
    return { ok: true, text: `${show(value, from)} = ${show(out, to)}.` };
  }
  let r: Awaited<ReturnType<Fx['rates']>>;
  try {
    r = await fx.rates();
  } catch {
    return { ok: false, text: L(lang, 'Không lấy được tỷ giá (mất mạng hoặc trang tỷ giá không trả lời). Đổi đơn vị đo vẫn chạy không cần mạng.', 'Could not get exchange rates (no internet, or the rate service did not answer). Unit conversion still works offline.') };
  }
  const a = r.rates[from];
  const b = r.rates[to];
  if (!a || !b) return { ok: false, text: L(lang, `Không có tỷ giá cho ${a ? to : from}.`, `No exchange rate for ${a ? to : from}.`) };
  const d = new Date(r.updated);
  const when = `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const note = r.stale ? L(lang, ` (tỷ giá cũ lúc ${when}: hiện không lấy được tỷ giá mới)`, ` (old rate from ${when}: no fresh rate right now)`) : L(lang, ` (tỷ giá open.er-api.com, ${when})`, ` (open.er-api.com rate, ${when})`);
  return { ok: true, text: `${show(value, from)} = ${show((value / a) * b, to)}${note}.` };
}

function toC(v: number, unit: string): number {
  return unit === '°F' ? ((v - 32) * 5) / 9 : unit === 'K' ? v - 273.15 : v;
}
function fromC(c: number, unit: string): number {
  return unit === '°F' ? (c * 9) / 5 + 32 : unit === 'K' ? c + 273.15 : c;
}
function fmt(v: number, lang: Lang): string {
  const a = Math.abs(v);
  const digits = a >= 1000 ? 0 : a >= 1 ? 2 : 4;
  return v.toLocaleString(lang === 'vi' ? 'vi-VN' : 'en-US', a > 0 && a < 0.0001 ? { maximumSignificantDigits: 3 } : { maximumFractionDigits: digits });
}
