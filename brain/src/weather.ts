/** Weather from Open-Meteo (free, no key; Brief 0006, G5). */
import type { Sky } from '@vega/contract';
import { dayOf } from './store';

export interface RainHour {
  at: number;
  pct: number;
}

export interface DayForecast {
  day: string;
  minC: number;
  maxC: number;
  rainPct: number;
  code: number;
}

export interface Weather {
  tempC: number;
  /** Today's forecast. */
  minC: number;
  maxC: number;
  rainPct: number;
  /** Highest chance of rain in the next 12 hours (M20); today's when the service has no hourly forecast. */
  rain12hPct: number;
  /** Chance of rain for the next 48 hours, each for the hour that ends at `at` (ms); empty without an hourly forecast. */
  hours: RainHour[];
  code: number;
  /** Today and the six days after it. */
  days: DayForecast[];
}

/** WMO weather code → short text. */
export function weatherText(code: number, lang: 'vi' | 'en'): string {
  const [vi, en] =
    code === 0 ? ['trời quang', 'clear'] :
    code <= 3 ? ['có mây', 'cloudy'] :
    code <= 48 ? ['sương mù', 'fog'] :
    code <= 57 ? ['mưa phùn', 'drizzle'] :
    code <= 67 || (code >= 80 && code <= 82) ? ['mưa', 'rain'] :
    code <= 77 || code === 85 || code === 86 ? ['tuyết', 'snow'] :
    ['dông', 'thunderstorms'];
  return lang === 'vi' ? vi : en;
}

/** WMO weather code → what the sky looks like, for an icon. */
export const skyOf = (code: number): Sky =>
  code === 0 ? 'clear' : code <= 3 ? 'cloudy' : code <= 48 ? 'fog' : code >= 95 ? 'storm' : (code >= 71 && code <= 77) || code === 85 || code === 86 ? 'snow' : 'rain';

export async function fetchWeather(cfg: { lat: number; lon: number; apiUrl: string }, f: typeof fetch = fetch): Promise<Weather> {
  const q = new URLSearchParams({
    latitude: String(cfg.lat),
    longitude: String(cfg.lon),
    current: 'temperature_2m,weather_code',
    daily: 'temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code',
    hourly: 'precipitation_probability',
    forecast_hours: '48',
    timeformat: 'unixtime',
    timezone: 'auto',
    forecast_days: '7',
  });
  let res: Response;
  try {
    res = await f(`${cfg.apiUrl}/v1/forecast?${q}`, { signal: AbortSignal.timeout(15_000) });
  } catch (e) {
    throw new Error(`weather unreachable: ${(e as Error).message}`, { cause: e });
  }
  if (!res.ok) throw new Error(`weather ${res.status}`);
  const j = (await res.json()) as {
    current?: { temperature_2m?: number; weather_code?: number };
    daily?: { time?: number[]; temperature_2m_max?: (number | null)[]; temperature_2m_min?: (number | null)[]; precipitation_probability_max?: (number | null)[]; weather_code?: (number | null)[] };
    hourly?: { time?: number[]; precipitation_probability?: (number | null)[] };
  };
  const pcts = j.hourly?.precipitation_probability ?? [];
  const next12h = pcts.slice(0, 12).filter((x): x is number => typeof x === 'number'); // watering waits for these only
  const times = j.hourly?.time ?? [];
  const rainPct = j.daily?.precipitation_probability_max?.[0] ?? 0;
  const tempC = j.current?.temperature_2m;
  if (typeof tempC !== 'number') throw new Error('weather: unexpected answer');
  return {
    tempC,
    minC: j.daily?.temperature_2m_min?.[0] ?? tempC,
    maxC: j.daily?.temperature_2m_max?.[0] ?? tempC,
    rainPct,
    rain12hPct: next12h.length ? Math.max(...next12h) : rainPct,
    hours: pcts.flatMap((pct, i) => (typeof pct === 'number' && typeof times[i] === 'number' ? [{ at: times[i] * 1000, pct }] : [])),
    code: j.daily?.weather_code?.[0] ?? j.current?.weather_code ?? 0,
    days: (j.daily?.time ?? []).flatMap((t, i) => {
      const [minC, maxC, rain, code] = [j.daily!.temperature_2m_min?.[i], j.daily!.temperature_2m_max?.[i], j.daily!.precipitation_probability_max?.[i], j.daily!.weather_code?.[i]];
      return typeof minC === 'number' && typeof maxC === 'number' ? [{ day: dayOf(t * 1000), minC, maxC, rainPct: rain ?? 0, code: code ?? 0 }] : [];
    }),
  };
}
