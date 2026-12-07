import { YOUTUBE_ID } from '@vega/contract';

/**
 * The music player (brief 0031 O5, O6): a YouTube video in a dock that stays up while other scenes come and go, until a
 * `media` scene without a video stops it. Only a video id ever arrives; the address is built here, on youtube-nocookie.
 * Only the screen opened with `?player` plays by itself (the Pi kiosk); the others show the song and a play button.
 */
export const isPlayer = (search = location.search): boolean => new URLSearchParams(search).has('player');

export function setMedia(dock: HTMLElement | null, video: string | undefined, title: string | undefined, player = isPlayer()): void {
  if (!dock) return;
  if (!video || !YOUTUBE_ID.test(video)) {
    dock.replaceChildren();
    dock.hidden = true;
    delete dock.dataset.video;
    return;
  }
  if (dock.dataset.video === video) return; // the same song again (a retained scene redelivered): keep playing
  dock.dataset.video = video;
  dock.hidden = false;
  const play = () => {
    const f = document.createElement('iframe');
    f.src = `https://www.youtube-nocookie.com/embed/${video}?autoplay=1&playsinline=1`;
    f.title = title ?? 'YouTube';
    f.allow = 'autoplay; encrypted-media; picture-in-picture';
    f.referrerPolicy = 'strict-origin-when-cross-origin';
    dock.replaceChildren(f);
  };
  if (player) return play();
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'pill';
  b.textContent = `▶ Phát ở đây${title ? ` · ${title}` : ''}`;
  b.addEventListener('click', play); // a click lets the browser play sound
  dock.replaceChildren(b);
}

/** A link on the kiosk never opens a window over the screen: a YouTube video plays in the dock, anything else does nothing. */
export function kioskLink(a: HTMLAnchorElement, id: string | null, dock: HTMLElement | null, title: string): void {
  a.removeAttribute('target');
  a.addEventListener('click', (e) => {
    e.preventDefault();
    if (id) setMedia(dock, id, title, true);
  });
}
