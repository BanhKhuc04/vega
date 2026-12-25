/**
 * Vừa chiếu vừa nói (brief 0050, docs/design.md): the pages, or the song, VEGAS is talking about. The card being read
 * stands large, the others wait small above the orb they came out of; at the end all stand side by side to be opened.
 * What is shown comes from the web: it goes in as text, a picture only from the Pi's own /show/, a link only as https.
 * The shell says which card is being read (`at`), so the picture follows the voice and nothing here guesses the time.
 */
import { useEffect, useState } from 'react';
import { ExternalLink, Square, X } from 'lucide-react';
import type { Desk, Voice } from './bridge';
import { Orb } from './orb';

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
}

/** The site of a page that may be opened, else null. */
export function site(url: string): string | null {
  return URL.canParse(url) && new URL(url).protocol === 'https:' ? new URL(url).hostname.replace(/^www\./, '') : null;
}

/** Where a card stands: 0 is the one being read, 1 the next one, and so on round; 'all': side by side, all are read. */
export function place(i: number, at: number, of: number): number | 'all' {
  return at < of || of === 1 ? (i - Math.min(at, of - 1) + of) % of : 'all';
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

function Picture({ card, name }: { card: ShowCard; name: string }) {
  const [bad, setBad] = useState(false);
  return card.image && /^\/show\/[\w-]+$/.test(card.image) && !bad ? (
    // smaller than this it is a logo, not a picture
    <img src={card.image} alt="" onError={() => setBad(true)} onLoad={(e) => setBad(e.currentTarget.naturalWidth < 200 || e.currentTarget.naturalHeight < 120)} />
  ) : (
    <span className="letter" aria-hidden="true">
      {name[0]!.toUpperCase()}
    </span>
  );
}

export function ShowStage({ show, desk, voice }: { show: Show; desk: Desk | null; voice: Voice }) {
  const of = show.cards.length;
  const at = show.at!;
  const reading = show.cards[Math.min(at, of - 1)]!;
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
    <section className="show" aria-label="VEGAS đang chiếu">
      <div className="stage">
        <ol>
          {show.cards.map((c, i) => {
            const p = place(i, at, of);
            const from = site(c.url);
            const open = p === 0 || p === 'all';
            return (
              <li key={c.n} data-p={p} style={{ '--p': p === 'all' ? 0 : p, '--col': i % 2, '--row': i >> 1 } as React.CSSProperties} aria-hidden={!open} inert={!open}>
                <article>
                  <Picture card={c} name={from ?? c.title} />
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
        <div className="words">
          <p key={Math.min(at, of)}>{at >= of && of > 1 ? 'Em đọc xong rồi. Sếp bấm vào trang muốn xem.' : reading.say}</p>
          {desk && (
            <button type="button" onClick={() => desk.stop()}>
              {at < of ? <Square size={13} fill="currentColor" aria-hidden="true" /> : <X size={15} aria-hidden="true" />} {at < of ? 'Dừng' : 'Đóng'}
            </button>
          )}
        </div>
        <Orb voice={voice} size={200} />
      </div>
    </section>
  );
}
