/**
 * Vừa chiếu vừa nói (brief 0050, docs/design.md): the pages, or the song, VEGAS is talking about. The card being read
 * stands large, the others wait small by the orb they came out of; at the end all stand side by side to be opened. In the
 * app it has its own orb; at `/desk.html?float` it stands on nothing, over the other programs, beside the PC's floating orb.
 * What is shown comes from the web: it goes in as text, a picture only from the Pi's own /show/, a link only as https.
 * The shell says which card is being read (`at`), so the picture follows the voice and nothing here guesses the time.
 */
import { useEffect, useState } from 'react';
import { ExternalLink, Square, X } from 'lucide-react';
import { useDesk } from './bridge';
import type { Desk, Voice } from './bridge';
import { Halo, Trail } from './light';
import { Orb } from './orb';
import { Panels } from './Panels';

export interface ShowCard {
  n: number;
  title: string;
  url: string;
  /** `/show/<code>`: the Pi fetched and checked it. */
  image?: string;
  /** What VEGAS reads while this card is the large one. */
  say: string;
}
export interface Show {
  id: string;
  cards: ShowCard[];
  /** The card being read; `cards.length`: all are read; null: closed. */
  at: number | null;
  /** The floating orb in this page's CSS pixels: the middle of its ring and the ring's radius. */
  orb?: Spot;
}
interface Spot {
  x: number;
  y: number;
  r: number;
}

/** The site of a page that may be opened, else null. */
export function site(url: string): string | null {
  return URL.canParse(url) && new URL(url).protocol === 'https:' ? new URL(url).hostname.replace(/^www\./, '') : null;
}

/** Where a card stands: 0 is the one being read, 1 the next one, and so on round; 'all': side by side, all are read. */
export function place(i: number, at: number, of: number): number | 'all' {
  return at < of || of === 1 ? (i - Math.min(at, of - 1) + of) % of : 'all';
}

const EDGE = 24; // to the window's edge
const GAP = 12;
const TEXT = 150; // a card without a picture
const LINE = 25;
const clamp = (v: number, low: number, high: number) => Math.max(low, Math.min(v, high));

export interface Plan {
  /** Every card is drawn `w` wide and then scaled: only transforms move. */
  w: number;
  lines: number;
  bar: { x: number; y: number; h: number };
  /** null: no room for it, or nothing may move. */
  cards: ({ x: number; y: number; s: number; h: number } | null)[];
}

/**
 * Where everything stands in a W × H window: the sentence beside the orb and level with it, the cards above it (below it
 * when the orb is high), the waiting ones over or under the orb. The side is the one away from the window's nearest edge,
 * so it works with the orb in any corner. Nothing covers the orb.
 */
export function arrange(W: number, H: number, orb: Spot, pics: boolean[], at: number, say: string, { max = 560, calm = false } = {}): Plan {
  const of = pics.length;
  const [right, low] = [orb.x > W / 2, orb.y > H / 2];
  const clear = orb.r + 24;
  const room = (right ? orb.x : W - orb.x) - clear - GAP - EDGE;
  const beside = room >= 320;
  const w = Math.min(max, beside ? room : W - 2 * EDGE);
  const x = beside ? (right ? orb.x - clear - GAP - w : orb.x + clear + GAP) : clamp(orb.x - w / 2, EDGE, W - EDGE - w);
  const lines = clamp(Math.ceil((say.length * 8.6) / (w - 150)), 1, beside ? 4 : 2); // the button and the padding take 150
  const bh = lines * LINE + 34;
  // the bar without a side to stand on: over (or under) the orb
  const stacked = low ? orb.y - clear - GAP - bh : orb.y + clear + GAP;
  const high = Math.max(0, beside ? H - 2 * EDGE - GAP - bh : low ? stacked - GAP - EDGE : H - EDGE - stacked - bh - GAP);
  const tall = (pic: boolean, scale = 1) => Math.min(pic ? (w * 9) / 16 + 112 : TEXT, high / scale);
  const all = place(0, at, of) === 'all';
  const half = (1 - GAP / w) / 2;
  const rows = all ? Array.from({ length: Math.ceil(of / 2) }, (_, i) => (pics.slice(2 * i, 2 * i + 2).some(Boolean) ? tall(true) : 200)) : [];
  const shrink = Math.min(1, (high - GAP * (rows.length - 1)) / (half * rows.reduce((a, b) => a + b, 0)));
  const first = all ? shrink * half * rows.reduce((a, b) => a + b, 0) + GAP * (rows.length - 1) : tall(pics[Math.min(at, of - 1)]!);
  const by = !beside ? stacked : low ? clamp(orb.y - bh / 2, EDGE + first + GAP, H - EDGE - bh) : clamp(orb.y - bh / 2, EDGE, H - EDGE - bh - GAP - first);
  const top = low ? by - GAP - first : by + bh + GAP;

  // the waiting ones, the next on top
  const turn = pics.map((_, i) => place(i, at, of));
  const wait = turn.flatMap((p, i) => (typeof p === 'number' && p > 0 ? [i] : [])).sort((a, b) => Number(turn[a]) - Number(turn[b]));
  const free = (low ? orb.y : H - orb.y) - clear - EDGE;
  const sum = wait.reduce((a, i) => a + tall(pics[i]!), 0);
  const small = Math.min((2 * clear - GAP) / w, (free - GAP * wait.length) / sum);
  let y = low ? orb.y - clear - GAP * wait.length - small * sum : orb.y + clear + GAP;
  const cards: Plan['cards'] = pics.map(() => null);
  if (all ? shrink > 0.6 : first >= 120)
    turn.forEach((p, i) => {
      if (p === 0) cards[i] = { x, y: top, s: 1, h: first };
      if (p === 'all') cards[i] = { x: x + (i % 2) * (half * w + GAP), y: top + rows.slice(0, i >> 1).reduce((a, b) => a + b * half * shrink + GAP, 0), s: half * shrink, h: rows[i >> 1]! };
    });
  if (beside && !calm && small > 0.15)
    for (const i of wait) {
      cards[i] = { x: clamp(orb.x - (small * w) / 2, EDGE, W - EDGE - small * w), y, s: small, h: tall(pics[i]!) };
      y += small * tall(pics[i]!) + GAP;
    }
  return { w, lines, bar: { x, y: by, h: bh }, cards };
}

export function useShow(): Show | null {
  const [show, setShow] = useState<Show | null>(null);
  useEffect(() => {
    const on = (e: Event) => setShow((e as CustomEvent<Show>).detail);
    window.addEventListener('vega:show', on);
    return () => window.removeEventListener('vega:show', on);
  }, []);
  return show && show.at !== null && show.cards.length ? show : null;
}

const size = () => ({ W: window.innerWidth, H: window.innerHeight });
const px = (n: number) => `${Math.round(n)}px`;

/** `voice`: in the app, with a background and an orb of its own. `gone`: all goes back into the orb. */
export function ShowStage({ show, desk, voice, gone = false }: { show: Show; desk: Desk | null; voice?: Voice; gone?: boolean }) {
  const [{ W, H }, setSize] = useState(size);
  const [bad, setBad] = useState<number[]>([]); // no picture after all
  const [small, setSmall] = useState<number[]>([]); // it would be drawn larger than it is, and so blurred
  const [landed, setLanded] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setLanded(true), 800);
    return () => clearTimeout(id);
  }, []);
  const of = show.cards.length;
  const at = show.at!;
  const say = at >= of && of > 1 ? 'Em đọc xong rồi. Sếp bấm vào trang muốn xem.' : show.cards[Math.min(at, of - 1)]!.say;
  const [w, h] = voice ? [Math.min(W, 1000), Math.min(H, 660)] : [W, H];
  const orb = (!voice && show.orb) || { x: w - 124, y: h - 124, r: 60 };
  const pics = show.cards.map((c) => !!c.image && /^\/show\/[\w-]+$/.test(c.image) && !bad.includes(c.n));
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const plan = arrange(w, h, orb, pics, at, say, { max: voice ? 720 : 560, calm });
  const phase = gone ? (at < of ? 'stop' : 'out') : landed ? 'run' : 'in';
  const solid = JSON.stringify(voice || gone ? [] : [[plan.bar.x, plan.bar.y, plan.w, plan.bar.h], ...plan.cards.flatMap((c) => (c ? [[c.x, c.y, plan.w * c.s, c.h * c.s]] : []))].map((q) => q.map(Math.round)));
  useEffect(() => void (voice || desk?.solid?.(JSON.parse(solid) as number[][])), [solid, desk, voice]);
  useEffect(() => {
    const on = () => setSize(size());
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault(); // main.tsx would hide the window and leave the voice on
      desk?.stop();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [desk]);
  return (
    <section className={`show${voice ? ' framed' : ''}${gone ? ' gone' : ''}`} aria-label="VEGAS đang chiếu">
      <div className="stage" data-phase={phase} style={{ width: w, height: h, '--w': px(plan.w), '--ox': px(orb.x), '--oy': px(orb.y) } as React.CSSProperties}>
        <Trail w={w} h={h} beat={`${at}${gone}`} all={!landed || gone} />
        <ol>
          {show.cards.map((c, i) => {
            const p = place(i, at, of);
            // with nothing allowed to move, one card fades into the next at the same place
            const spot = plan.cards[i] ?? (calm ? plan.cards[Math.min(at, of - 1)] : null);
            const from = site(c.url);
            const open = p === 0 || p === 'all';
            return (
              <li key={c.n} data-p={p} hidden={!plan.cards[i]} style={{ '--p': p === 'all' ? 0 : p, '--x': px(spot?.x ?? orb.x), '--y': px(spot?.y ?? orb.y), '--s': spot?.s ?? 0.05, '--h': px(spot?.h ?? TEXT) } as React.CSSProperties} aria-hidden={!open} inert={!open}>
                <Halo w={plan.w} h={spot?.h ?? TEXT} on={p === 0 && at < of && !gone && !!spot} />
                <article className={pics[i] ? undefined : 'text'}>
                  {pics[i] ? (
                    // smaller than this it is a logo, not a picture
                    <img src={c.image} alt="" onError={() => setBad((b) => [...b, c.n])} data-small={small.includes(c.n) || undefined} onLoad={({ currentTarget: i }) => (i.naturalWidth < 200 || i.naturalHeight < 120 ? setBad((b) => [...b, c.n]) : i.naturalWidth < plan.w * 0.8 * devicePixelRatio && setSmall((b) => [...b, c.n]))} />
                  ) : (
                    <span className="letter" aria-hidden="true">
                      {(from ?? c.title)[0]!.toUpperCase()}
                    </span>
                  )}
                  <div>
                    <h2>{c.title}</h2>
                    <p>
                      <small>
                        {of > 1 && `${i + 1}/${of} · `}
                        {from ?? 'Trang này em không mở được'}
                      </small>
                      {from && (
                        <a href={c.url} target="_blank" rel="noopener noreferrer">
                          <ExternalLink size={15} aria-hidden="true" /> Mở trang
                        </a>
                      )}
                    </p>
                  </div>
                </article>
              </li>
            );
          })}
        </ol>
        <div className="words" style={{ left: plan.bar.x, top: plan.bar.y, height: plan.bar.h, '--lines': plan.lines } as React.CSSProperties}>
          <p key={Math.min(at, of)}>{say}</p>
          {desk && (
            <button type="button" onClick={() => desk.stop()}>
              {at < of ? <Square size={13} fill="currentColor" aria-hidden="true" /> : <X size={15} aria-hidden="true" />} {at < of ? 'Dừng' : 'Đóng'}
            </button>
          )}
        </div>
        {voice && <Orb voice={voice} size={200} />}
      </div>
    </section>
  );
}

/** The whole page of the window over the other programs. After the end it stays a moment, for the way back into the orb. */
export function Floating() {
  const { desk } = useDesk();
  const show = useShow();
  const [last, setLast] = useState(show);
  if (show && show !== last) setLast(show);
  useEffect(() => {
    if (show || !last) return;
    const id = setTimeout(() => setLast(null), last.at! < last.cards.length ? 200 : 380);
    return () => clearTimeout(id);
  }, [show, last]);
  const now = show ?? last;
  return (
    <>
      {now && <ShowStage key={now.id} show={now} desk={desk} gone={!show} />}
      <Panels desk={desk} busy={!!now} />
    </>
  );
}
