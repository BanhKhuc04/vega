/**
 * Web search (Brief 0007, R1–R2). One provider for now, Tavily: it returns each page's main text with the result, so
 * the brain never fetches a web page itself. The monthly allowance is counted in SQLite and never exceeded.
 */
import { YOUTUBE_ID } from '@vega/contract';
import type { Config } from './config';
import { dayOf, type Store } from './store';
import { fold } from './text';

export interface SearchHit {
  title: string;
  url: string;
  /** The page's text as the provider extracted it (outside content). */
  text: string;
  /** Up to 2 pictures of the page, by their address (never opened by a screen: picture.ts fetches and checks them). */
  images?: string[];
}

export class SearchError extends Error {
  constructor(
    readonly kind: 'off' | 'quota' | 'offline' | 'auth' | 'http',
    message: string,
  ) {
    super(message);
  }
}

type Fetch = typeof fetch;

/** Asks for what is new: then only the news of the last days, each with its date (a cold spell of January was read out as today's, 2026-12-27). */
const NEWS = / (?:tin (?:tuc|moi|nong|the thao)|ban tin|thoi su|moi nhat|hom nay|hom qua|tuan nay|news|latest|today) /;

/**
 * The best video for a song on YouTube (brief 0031), with the YouTube Data API v3 `search.list`: music category, in
 * Vietnam, embeddable (the screen plays it in an iframe). 100 of the free 10,000 daily quota units per call. Only an id
 * that passes YOUTUBE_ID and a short title leave here; null when nothing matches.
 */
export async function youtubeVideo(cfg: NonNullable<Config['youtube']>, query: string, f: Fetch = fetch): Promise<{ id: string; title: string } | null> {
  const q = new URLSearchParams({ part: 'snippet', type: 'video', videoCategoryId: '10', videoEmbeddable: 'true', regionCode: 'VN', maxResults: '5', q: query.slice(0, 200), key: cfg.apiKey });
  let res: Response;
  try {
    res = await f(`${cfg.apiUrl}/search?${q}`, { signal: AbortSignal.timeout(10_000) });
  } catch (e) {
    throw new SearchError('offline', `YouTube unreachable: ${(e as Error).name === 'TimeoutError' ? 'timeout' : (e as Error).message}`);
  }
  if (res.status === 400 || res.status === 401) throw new SearchError('auth', `YouTube ${res.status}: key rejected`);
  if (res.status === 403) throw new SearchError('quota', 'YouTube 403: daily quota used up, or the API is not enabled for this key');
  if (!res.ok) throw new SearchError('http', `YouTube ${res.status}`);
  const j = (await res.json()) as { items?: { id?: { videoId?: unknown }; snippet?: { title?: unknown } }[] };
  const hit = (j.items ?? []).find((i) => typeof i.id?.videoId === 'string' && YOUTUBE_ID.test(i.id.videoId));
  if (!hit) return null;
  const title = typeof hit.snippet?.title === 'string' ? hit.snippet.title.replace(/&(amp|quot|#39|lt|gt);/g, (_, e: string) => ({ amp: '&', quot: '"', '#39': "'", lt: '<', gt: '>' })[e]!) : '';
  return { id: hit.id!.videoId as string, title: title.trim().slice(0, 120) || 'YouTube' };
}

export class WebSearch {
  constructor(
    private readonly cfg: NonNullable<Config['search']>,
    private readonly store: Store,
    private readonly now: () => number = Date.now,
    private readonly f: Fetch = fetch,
  ) {}

  /** Searches left this month. */
  left(): number {
    return Math.max(0, this.cfg.maxMonth - this.store.searchesInMonth(this.now()));
  }

  /** `domains`: only pages of these sites (brief 0031: songs on youtube.com). `images`: the pages' pictures too (brief 0050). */
  async search(query: string, commandId: string, max = 5, domains?: string[], images = false, news = !domains && NEWS.test(` ${fold(query)} `)): Promise<SearchHit[]> {
    if (this.left() <= 0) throw new SearchError('quota', `monthly web search limit reached (${this.cfg.maxMonth})`);
    this.store.logSearch(this.now(), commandId, 'tavily'); // counted before the call: a timeout still used a credit
    let res: Response;
    try {
      res = await this.f(`${this.cfg.apiUrl}/search`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${this.cfg.apiKey}` },
        body: JSON.stringify({ query: query.slice(0, 400), search_depth: 'basic', max_results: max, include_answer: false, include_raw_content: 'text', ...(domains && { include_domains: domains }), ...(images && { include_images: true }), ...(news && { topic: 'news', days: 3 }) }),
        signal: AbortSignal.timeout(20_000),
      });
    } catch (e) {
      throw new SearchError('offline', `web search unreachable: ${(e as Error).name === 'TimeoutError' ? 'timeout' : (e as Error).message}`);
    }
    if (res.status === 401 || res.status === 403) throw new SearchError('auth', `web search ${res.status}: key rejected`);
    if (res.status === 429 || res.status === 432) throw new SearchError('quota', `web search ${res.status}: provider limit reached`);
    if (!res.ok) throw new SearchError('http', `web search ${res.status}`);
    const j = (await res.json()) as { results?: { title?: string; url?: string; content?: string; raw_content?: string | null; images?: unknown; published_date?: string }[] };
    const hits = (j.results ?? [])
      .filter((r): r is typeof r & { url: string } => typeof r.url === 'string' && /^https:\/\/\S+$/.test(r.url) && r.url.length <= 500 && !!(r.raw_content?.trim() || r.content?.trim()))
      .map((r) => ({ title: titleOf(r.title ?? '', r.url, r.raw_content || r.content || '').slice(0, 120), url: r.url, text: `${dated(r.published_date)}${(r.raw_content?.trim() || r.content?.trim() || '').replace(/\s+/g, ' ')}`, ...(images && { images: picturesOf(r.images) }) }));
    return news && !hits.length ? this.search(query, commandId, max, domains, images, false) : hits;
  }
}

/** "2026-12-26: ", from the date a news page came with; nothing without one. */
const dated = (d?: string): string => (d && !Number.isNaN(Date.parse(d)) ? `${dayOf(Date.parse(d))}: ` : '');

/** Tavily sometimes gives the address as the title: then the line of the page that the address was made from, or the site's name. */
export function titleOf(title: string, url: string, page: string): string {
  const said = title.trim();
  const host = hostOf(url);
  if (said && !(/^\S+(?:\s*(?:\.{3}|…))?$/.test(said) && (/^(?:https?:\/\/|www\.)/i.test(said) || said.toLowerCase().startsWith(`${host}/`)))) return said;
  let path = '';
  try {
    path = decodeURIComponent(new URL(url).pathname);
  } catch {
    // an address that does not decode: the site's name
  }
  const slug = fold(path.split('/').filter(Boolean).at(-1)?.replace(/\.\w{2,5}$/, '').replace(/[-_]+/g, ' ') ?? '').split(' ').filter((w) => /^\D+$/.test(w));
  const line = slug.length < 3 ? undefined : page.split('\n').map((l) => l.trim()).find((l) => {
    const words = fold(l).split(' ');
    return l.length <= 120 && slug.filter((w) => words.includes(w)).length >= slug.length * 0.8;
  });
  return line ?? host;
}

/** Not a picture of the page: seen on 6 of 8 pages of the first real search (2026-12-26). */
const NOT_A_PHOTO = /logo|avatar|icon|lazy|placeholder|sprite|\.(?:svg|gif|ico)(?:[?#]|$)/i;
/** The https addresses among a result's pictures: plain strings, or objects with a `url`. */
const picturesOf = (x: unknown): string[] =>
  (Array.isArray(x) ? x : [])
    .map((i: unknown) => (typeof i === 'string' ? i : (i as { url?: unknown } | null)?.url))
    .filter((u): u is string => typeof u === 'string' && u.length <= 1000 && /^https:\/\/\S+$/.test(u) && !NOT_A_PHOTO.test(u))
    .slice(0, 2);

export const hostOf = (url: string): string => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
};
