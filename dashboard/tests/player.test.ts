// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { isPlayer, kioskLink, setMedia } from '../src/ui/player';

let dock: HTMLElement;
beforeEach(() => {
  document.body.innerHTML = '<div id="player" hidden></div><a href="https://www.youtube.com/watch?v=M7lc1UVf-VE" target="_blank">x</a>';
  dock = document.querySelector<HTMLElement>('#player')!;
});
const frame = () => dock.querySelector('iframe');

describe('music player (brief 0031)', () => {
  it('the kiosk plays at once, on youtube-nocookie, from the id alone', () => {
    setMedia(dock, 'M7lc1UVf-VE', 'Song', true);
    expect(dock.hidden).toBe(false);
    expect(frame()!.src).toBe('https://www.youtube-nocookie.com/embed/M7lc1UVf-VE?autoplay=1&playsinline=1');
  });

  it('another screen shows a play button first', () => {
    setMedia(dock, 'M7lc1UVf-VE', 'Song', false);
    expect(frame()).toBeNull();
    dock.querySelector('button')!.click();
    expect(frame()).not.toBeNull();
  });

  it('the same song again keeps playing; no video, or a bad id, stops it', () => {
    setMedia(dock, 'M7lc1UVf-VE', 'Song', true);
    const f = frame();
    setMedia(dock, 'M7lc1UVf-VE', 'Song', true);
    expect(frame()).toBe(f);
    setMedia(dock, undefined, undefined, true);
    expect(dock.hidden).toBe(true);
    expect(dock.children).toHaveLength(0);
    setMedia(dock, 'x"><script>', 'Song', true);
    expect(dock.hidden).toBe(true);
  });

  it('?player marks the kiosk', () => {
    expect(isPlayer('?quality=css&player=1')).toBe(true);
    expect(isPlayer('?quality=css')).toBe(false);
  });

  it('a link on the kiosk opens no window: a YouTube one plays in the dock', () => {
    const a = document.querySelector('a')!;
    kioskLink(a, 'M7lc1UVf-VE', dock, 'Song');
    expect(a.hasAttribute('target')).toBe(false);
    a.click();
    expect(frame()).not.toBeNull();
  });
});
