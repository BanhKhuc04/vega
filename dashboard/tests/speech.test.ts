import { describe, expect, it, vi } from 'vitest';
import { Voice, langOf, pickVoice } from '../src/ui/speech';
import type { SpeechWindow } from '../src/ui/speech';

class FakeUtter {
  lang = '';
  voice: unknown = null;
  constructor(readonly text: string) {}
}
function fakeWindow(opts: { voices?: { lang: string; name: string; localService?: boolean }[]; stored?: string | null; storageThrows?: boolean } = {}) {
  const spoken: FakeUtter[] = [];
  let cancels = 0;
  const store = new Map<string, string>(opts.stored != null ? [['vega.speak', opts.stored]] : []);
  const win = {
    speechSynthesis: { speak: (u: FakeUtter) => spoken.push(u), cancel: () => cancels++, getVoices: () => (opts.voices ?? []).map((v) => ({ localService: true, ...v })) },
    SpeechSynthesisUtterance: FakeUtter,
    localStorage: {
      getItem: (k: string) => {
        if (opts.storageThrows) throw new Error('blocked');
        return store.get(k) ?? null;
      },
      setItem: (k: string, v: string) => {
        if (opts.storageThrows) throw new Error('blocked');
        store.set(k, v);
      },
    },
  } as unknown as SpeechWindow;
  return { win, spoken, store, cancels: () => cancels };
}

describe('speech helpers', () => {
  it('picks the language from the text', () => {
    expect(langOf('Xin chào! Tôi có thể giúp gì?')).toBe('vi-VN');
    expect(langOf('Bedroom 25.0°C · Living room light on')).toBe('en-US');
  });
  it('picks an installed voice for the language', () => {
    const voices = [{ lang: 'en-US', name: 'Zira' }, { lang: 'vi-VN', name: 'An' }] as SpeechSynthesisVoice[];
    expect(pickVoice(voices, 'vi-VN')?.name).toBe('An');
    expect(pickVoice([{ lang: 'en-GB', name: 'Hazel' }] as SpeechSynthesisVoice[], 'en-US')?.name).toBe('Hazel');
    expect(pickVoice([], 'vi-VN')).toBeNull();
  });
});

describe('Voice', () => {
  it('reads answers aloud with a matching voice, cutting off the previous one', async () => {
    const f = fakeWindow({ voices: [{ lang: 'vi-VN', name: 'An' }] });
    const v = new Voice(f.win);
    expect(v.enabled).toBe(true);
    await v.speak('Xin chào!');
    expect(f.spoken[0]).toMatchObject({ text: 'Xin chào!', lang: 'vi-VN', voice: { name: 'An' } });
    expect(f.cancels()).toBe(1);
    await v.speak('   ');
    expect(f.spoken).toHaveLength(1);
  });

  it('stays silent (and says so) when no installed voice speaks the language', async () => {
    const f = fakeWindow({ voices: [{ lang: 'en-US', name: 'Zira' }] });
    const v = new Voice(f.win);
    expect(await v.speak('Xin chào! Tôi có thể giúp gì?')).toBe(false);
    expect(f.spoken).toEqual([]);
    expect(await v.speak('Bedroom 25.0°C')).toBe(true);
    expect(f.spoken[0]).toMatchObject({ lang: 'en-US', voice: { name: 'Zira' } });
    const loading = fakeWindow({ voices: [] });
    expect(await new Voice(loading.win).speak('Xin chào')).toBe(true); // not loaded yet: silent, nothing to complain about
    expect(loading.spoken).toEqual([]); // the browser's own pick could be a cloud voice
  });

  it('never a browser voice that sends the text to a cloud: it may be the owner\'s', async () => {
    const cloud = { lang: 'vi-VN', name: 'Google Tiếng Việt', localService: false };
    const f = fakeWindow({ voices: [cloud] });
    expect(await new Voice(f.win).speak('Nhắc sếp: gọi cho An')).toBe(false);
    expect(f.spoken).toEqual([]);
    const both = fakeWindow({ voices: [cloud, { lang: 'vi-VN', name: 'An' }] });
    await new Voice(both.win).speak('Nhắc sếp: gọi cho An');
    expect(both.spoken[0]).toMatchObject({ voice: { name: 'An' } });
  });

  it('the speaker button turns reading off and is remembered', async () => {
    const f = fakeWindow();
    const v = new Voice(f.win);
    v.setEnabled(false);
    await v.speak('Xin chào!');
    expect(f.spoken).toEqual([]);
    expect(f.store.get('vega.speak')).toBe('0');
    expect(new Voice(f.win).enabled).toBe(false);
    expect(new Voice(fakeWindow({ storageThrows: true }).win).enabled).toBe(true); // storage blocked: still works
  });

  it('without speech support nothing breaks', async () => {
    const v = new Voice({} as SpeechWindow);
    expect(v.canSpeak).toBe(false);
    expect(await v.speak('hi')).toBe(true);
  });

  describe('Piper on the Pi (/voice/tts)', () => {
    function piperWindow(reply: (url: string) => Response | Promise<Response>, voices = [{ lang: 'en-US', name: 'Zira' }]) {
      const f = fakeWindow({ voices });
      const asked: string[] = [];
      const played: string[] = [];
      const paused: string[] = [];
      class FakeAudio {
        onended: (() => void) | null = null;
        onerror: (() => void) | null = null;
        constructor(readonly src: string) {}
        play() {
          played.push(this.src);
          return Promise.resolve();
        }
        pause() {
          paused.push(this.src);
        }
      }
      let n = 0;
      Object.assign(f.win, {
        fetch: (url: string) => (asked.push(url), Promise.resolve(reply(url))),
        Audio: FakeAudio,
        URL: { createObjectURL: () => `blob:${++n}`, revokeObjectURL() {} },
      });
      return { ...f, asked, played, paused };
    }
    const wav = () => new Response(new Uint8Array([82, 73, 70, 70]), { headers: { 'content-type': 'audio/wav' } });

    it('reads Vietnamese with Piper even when the machine has no Vietnamese voice; the browser stays quiet', async () => {
      const f = piperWindow(wav);
      const v = new Voice(f.win);
      expect(v.canSpeak).toBe(true);
      expect(await v.speak('Phòng ngủ 25 độ.')).toBe(true);
      expect(f.asked).toEqual([`/voice/tts?text=${encodeURIComponent('Phòng ngủ 25 độ.')}&lang=vi`]);
      expect(f.played).toEqual(['blob:1']);
      expect(f.spoken).toEqual([]);
      await v.speak('Bedroom 25 degrees');
      expect(f.asked[1]).toMatch(/&lang=en$/);
      expect(f.paused).toEqual(['blob:1']); // the newer answer cut the older one off
    });

    it('no vega-voice behind the page (index.html from a dev server, or 502): browser voice, Piper not asked again', async () => {
      const f = piperWindow(() => new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } }));
      const v = new Voice(f.win);
      expect(await v.speak('Bedroom 25 degrees')).toBe(true);
      expect(f.spoken).toHaveLength(1);
      await v.speak('Bedroom 26 degrees');
      expect(f.asked).toHaveLength(1);
      const g = piperWindow(() => new Response('', { status: 502 }), []);
      expect(await new Voice(g.win).speak('hi')).toBe(true);
    });

    it('private text the Pi could not read (finding 71): silent, never the browser voice, and the Pi is still asked next time', async () => {
      let first = true;
      const f = piperWindow(() => (first ? ((first = false), new Response(JSON.stringify({ error: 'private' }), { status: 503, headers: { 'content-type': 'application/json' } })) : wav()));
      const v = new Voice(f.win);
      expect(await v.speak('Uống thuốc huyết áp lúc 8 giờ.')).toBe(true);
      expect(f.spoken).toEqual([]);
      await v.speak('Phòng ngủ 25 độ.');
      expect(f.asked).toHaveLength(2);
      expect(f.played).toEqual(['blob:1']);
    });

    it('after a failure the Pi is asked again a minute later (a brain restart, finding 71)', async () => {
      vi.useFakeTimers();
      try {
        let down = true;
        const f = piperWindow(() => (down ? new Response('', { status: 502 }) : wav()));
        const v = new Voice(f.win);
        await v.speak('Phòng ngủ 25 độ.');
        await v.speak('Phòng ngủ 26 độ.');
        expect(f.asked).toHaveLength(1); // off for now
        down = false;
        vi.advanceTimersByTime(61_000);
        await v.speak('Phòng ngủ 27 độ.');
        expect(f.asked).toHaveLength(2);
        expect(f.played).toEqual(['blob:1']);
      } finally {
        vi.useRealTimers();
      }
    });

    it('text over 500 characters is cut before it is sent', async () => {
      const f = piperWindow(wav);
      await new Voice(f.win).speak('a'.repeat(800));
      expect(decodeURIComponent(f.asked[0]!.split('text=')[1]!.split('&')[0]!)).toHaveLength(500);
    });

    it('a slow answer from Piper does not play after reading was turned off', async () => {
      let release!: (r: Response) => void;
      const f = piperWindow(() => new Promise<Response>((r) => (release = r)));
      const v = new Voice(f.win);
      const p = v.speak('Xin chào');
      v.setEnabled(false);
      release(wav());
      await p;
      expect(f.played).toEqual([]);
    });
  });
});
