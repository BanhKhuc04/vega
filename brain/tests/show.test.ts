import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { systemEvent } from '@vega/contract';
import type { ChatFn } from '../src/agent';
import type { ChatRequest } from '../src/llm';
import type { SearchHit } from '../src/search';
import { PICTURE_WAIT_MS, SAY_MAX, sayOf, showParts, spokenAnswer, startPictures, titleParts } from '../src/show';
import { fakeOllama } from './fakeollama';
import { fakeTavily } from './faketavily';
import { makeAgent } from './harness';

describe('showParts (brief 0050): the words follow the source, never a guess', () => {
  it('one part a sentence, and no number is read aloud', () => {
    expect(showParts('Máy A lọc bụi tốt [2]. Máy B rẻ nhất, khoảng 2.5 triệu [1]. Máy C êm [3].', 3)).toEqual([
      { n: 2, say: 'Máy A lọc bụi tốt.' },
      { n: 1, say: 'Máy B rẻ nhất, khoảng 2.5 triệu.' },
      { n: 3, say: 'Máy C êm.' },
    ]);
  });
  it('a sentence without a number joins the next, the last one the one before', () => {
    expect(showParts('Có hai loại. Loại A nhỏ [1]. Loại B rẻ [2]. Sếp xem thêm nhé.', 2)).toEqual([
      { n: 1, say: 'Có hai loại. Loại A nhỏ.' },
      { n: 2, say: 'Loại B rẻ. Sếp xem thêm nhé.' },
    ]);
  });
  it('the same source again joins, and never gets a second card', () => {
    expect(showParts('A nhỏ [1]. A cũng rẻ [1]. B êm [2]. A bền [1].', 2)).toEqual([
      { n: 1, say: 'A nhỏ. A cũng rẻ.' },
      { n: 2, say: 'B êm. A bền.' },
    ]);
  });
  it('a number after the full stop belongs to that sentence', () => {
    expect(showParts('A nhỏ. [1] B êm. [2]', 2)).toEqual([{ n: 1, say: 'A nhỏ.' }, { n: 2, say: 'B êm.' }]);
  });
  it('fewer than 2 real sources: nothing to show', () => {
    for (const [text, n] of [['A nhỏ [1]. A rẻ [1].', 3], ['A nhỏ. B rẻ.', 3], ['A nhỏ [1]. B rẻ [7].', 2], ['', 3], ['[1] [2]', 2]] as const) expect(showParts(text, n), text).toBeNull();
  });
  it('at most 4 cards and 300 characters, and no sentence is cut in half', () => {
    const five = showParts('A [1]. B [2]. C [3]. D [4]. E [5].', 5)!;
    expect(five.map((p) => p.n)).toEqual([1, 2, 3, 4]);
    const long = (c: string) => `${c}${'x'.repeat(110)}`;
    const cut = showParts(`${long('A')} [1]. ${long('B')} [2]. ${long('C')} [3].`, 3)!;
    expect(cut.map((p) => p.n)).toEqual([1, 2]);
    expect(sayOf(cut).length).toBeLessThanOrEqual(SAY_MAX);
  });
  it('whatever the AI writes, the parts fit the contract', () => {
    const bits = ['Nhiệt 21.5 độ', 'theo TS. Nam', '[1]', '[2]', '[9]', '.', '!', '…', '\n', '"Hay"', '  ', '[3][1]', 'và v.v.', 'x'.repeat(90)];
    let seed = 7;
    const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    let shown = 0;
    for (let i = 0; i < 3000; i++) {
      const text = Array.from({ length: 2 + Math.floor(next() * 14) }, () => bits[Math.floor(next() * bits.length)]).join(' ');
      const show = showParts(text, 3);
      if (!show) continue;
      shown++;
      const r = systemEvent.safeParse({ v: 1, type: 'command_result', id: 'VOICE-1', result: 'x', speak: sayOf(show), show, sources: [1, 2, 3].map((n) => ({ n, title: 't', url: 'https://example.net/' })) });
      expect(r.success, text).toBe(true);
      expect(sayOf(show)).not.toMatch(/\[\d/);
    }
    expect(shown).toBeGreaterThan(100);
  });
});

const hit = (i: number, images?: string[]): SearchHit => ({ title: `Trang ${i} | Báo Mẫu`, url: `https://s${i}.example.com/`, text: `Nội dung ${i}`, ...(images && { images }) });

describe('the spoken answer of a search', () => {
  it('drops invented numbers; one page only: said, not shown; empty: null', () => {
    expect(spokenAnswer('**A** nhỏ [1]. B rẻ [9]. C êm [2].', [hit(1), hit(2)])!.show).toEqual([{ n: 1, say: 'A nhỏ.' }, { n: 2, say: 'B rẻ. C êm.' }]);
    expect(spokenAnswer('A nhỏ [1].', [hit(1), hit(2)])).toEqual({ speak: 'A nhỏ.' });
    expect(spokenAnswer('  ', [hit(1)])).toBeNull();
  });
  it('without an AI: the titles of the first 3 pages, without the site name', () => {
    expect(titleParts([hit(1), hit(2), hit(3), hit(4)])).toEqual([1, 2, 3].map((n) => ({ n, say: `Trang ${n}.` })));
    expect(titleParts([hit(1)])).toBeNull();
  });
  it('pictures: only of the shown sources, a slow or broken one is not waited for longer than a second', async () => {
    vi.useFakeTimers();
    try {
      const asked: string[][] = [];
      const pictures = {
        fetch: (urls: string[]) => {
          asked.push(urls);
          return urls[0]!.includes('slow') ? new Promise<string | null>(() => {}) : urls[0]!.includes('bad') ? Promise.reject(new Error('x')) : Promise.resolve('/show/abcdefgh1');
        },
      };
      const add = startPictures(pictures, [hit(1, ['https://p/ok']), hit(2, ['https://p/slow']), hit(3, ['https://p/bad']), hit(4, ['https://p/ok']), hit(5)]);
      const sources = [1, 2, 3, 4, 5].map((n) => ({ n, title: 't', url: 'https://example.net/' }));
      const out = add(sources, [1, 2, 3].map((n) => ({ n, say: 'x' })));
      await vi.advanceTimersByTimeAsync(PICTURE_WAIT_MS);
      expect((await out).map((s) => 'image' in s)).toEqual([true, false, false, false, false]);
      const long = await add([{ n: 1, title: 'x '.repeat(60).trim(), url: 'https://example.net/' }], [{ n: 1, say: 'x' }]);
      expect(long[0]!.title.length).toBeLessThanOrEqual(80);
      expect(asked).toHaveLength(4);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('Agent · shown while it is read (brief 0050)', () => {
  let tv: Awaited<ReturnType<typeof fakeTavily>>;
  let pc: Awaited<ReturnType<typeof fakeOllama>>;
  const env = () => ({
    ...tv.env, ...pc.env, LLM_ROUTER: 'cloud', LLM_RESEARCH: 'cloud', RATE_LIMIT_PER_MIN: '1000',
    LLM_CLOUD_BASE_URL: 'https://cloud.example.com/v1', LLM_CLOUD_MODEL: 'big', LLM_CLOUD_API_KEY: 'k', LLM_CLOUD_PRICE_IN: '0', LLM_CLOUD_PRICE_OUT: '0',
  });
  const SAID = 'Máy A lọc bụi mịn tốt nhất [1]. Máy B rẻ hơn một nửa [2]. Máy C êm khi ngủ [3].';
  let seq = 0;
  const voice = (text: string) => ({ id: `VOICE-${++seq}`, text, origin: 'owner' as const, via: 'voice' as const, speaker: 'owner' as const });
  const typed = (text: string) => ({ id: `UI-${++seq}`, text, origin: 'owner' as const });

  function vegas(o: { cloud?: (req: ChatRequest) => string; judge?: (text: string) => string; contract?: number; music?: string } = {}) {
    const reqs: { who: 'cloud' | 'pc'; req: ChatRequest }[] = [];
    const chat: ChatFn = async (p, req) => {
      const who = p.name === 'cloud' ? 'cloud' : 'pc';
      reqs.push({ who, req });
      const plan = String(req.messages[0]!.content).startsWith('You plan web searches');
      const content = who === 'pc' ? 'Dạ sếp.' : plan ? '{"queries":["q"]}' : (o.cloud ?? (() => SAID))(req);
      return { message: { role: 'assistant', content }, usage: { in: 1, out: 1 } };
    };
    const fetched: string[][] = [];
    const pictures = { fetch: async (urls: string[]) => (fetched.push(urls), '/show/Zk3v0c9QeT1a') };
    const t = makeAgent({ env: env(), chat, deps: { pictures }, ...(o.judge && { judge: o.judge }), music: () => o.music ?? 'SONG' });
    t.agent.pcStateMsg(JSON.stringify({ v: 1, online: true, ts: new Date().toISOString(), agent: 'test', contract: o.contract ?? 33, host: 'TEST-PC' }), true);
    const last = () => {
      const { id, text, speak, show, sources } = t.results.at(-1)!;
      expect(systemEvent.safeParse({ v: 1, type: 'command_result', id, result: text, speak, show, sources }).error).toBeUndefined();
      return t.results.at(-1)!;
    };
    return { ...t, reqs, fetched, last };
  }

  beforeEach(async () => {
    pc = await fakeOllama();
    tv = await fakeTavily();
    tv.setDefault([1, 2, 3, 4].map((i) => ({ title: `Trang ${i}`, url: `https://s${i}.example.com/`, content: `Nội dung ${i}`, images: [`https://s${i}.example.com/a.jpg`] })));
  });
  afterEach(async () => {
    await tv.close();
    await pc.close();
  });

  it.each(['tìm kiếm máy lọc không khí loại nào tốt', 'tìm máy lọc không khí loại nào tốt trên mạng'])('"%s" said aloud: one writing call, three cards with pictures', async (text) => {
    const t = vegas();
    await t.agent.handle(voice(text));
    const r = t.last();
    expect(tv.seen.map((s) => [s.query, s.body.include_images])).toEqual([['máy lọc không khí loại nào tốt', true]]);
    expect(r.show!.map((p) => p.n)).toEqual([1, 2, 3]);
    expect(r.speak).toBe('Máy A lọc bụi mịn tốt nhất. Máy B rẻ hơn một nửa. Máy C êm khi ngủ.');
    expect(r.sources!.slice(0, 4).map((s) => s.image)).toEqual(['/show/Zk3v0c9QeT1a', '/show/Zk3v0c9QeT1a', '/show/Zk3v0c9QeT1a', undefined]);
    const cloud = t.reqs.filter((x) => x.who === 'cloud');
    expect(cloud).toHaveLength(1);
    expect(cloud[0]!.req.tools ?? []).toEqual([]);
    expect(String(cloud[0]!.req.messages.at(-1)!.content)).toContain('<external source="web">');
  });

  it('logos, avatars, http and moving pictures are never asked for; at most 2 a page', async () => {
    tv.setDefault([
      { title: 'A', url: 'https://a.example.com/', content: 'a', images: ['http://a.example.com/1.jpg', 'https://a.example.com/assets/logo.png?1', 'https://a.example.com/lazy.svg', 'https://a.example.com/2.jpg', 'https://a.example.com/3.webp', 'https://a.example.com/4.jpg'] },
      { title: 'B', url: 'https://b.example.com/', content: 'b', images: ['https://secure.gravatar.com/avatar/ae75?s=96'] },
    ]);
    const t = vegas();
    await t.agent.handle(voice('tìm kiếm máy lọc không khí'));
    expect(t.fetched).toEqual([['https://a.example.com/2.jpg', 'https://a.example.com/3.webp']]);
  });

  it('typed: the list as before, no AI, no picture', async () => {
    const t = vegas();
    await t.agent.handle(typed('tìm kiếm máy lọc không khí'));
    expect(t.last()).not.toHaveProperty('show');
    expect(t.last()).not.toHaveProperty('speak');
    expect([t.reqs.length, t.fetched.length, tv.seen[0]!.body.include_images]).toEqual([0, 0, undefined]);
  });

  it('the AI fails, or the budget is used up: the titles are read', async () => {
    const broken = vegas({ cloud: () => { throw new Error('boom'); } });
    await broken.agent.handle(voice('tìm kiếm máy lọc không khí'));
    expect(broken.last().speak).toBe('Trang 1. Trang 2. Trang 3.');
    const poor = vegas();
    poor.config.budgetUsdDay = 0;
    await poor.agent.handle(voice('tìm kiếm máy lọc không khí'));
    expect(poor.reqs).toEqual([]);
    expect(poor.last().speak).toBe('Trang 1. Trang 2. Trang 3.');
  });

  it('what is new: asked of the news with its dates, and the AI knows today; no news about it, or nothing new asked: the whole web', async () => {
    tv.setDefault([{ title: 'Rét đậm', url: 'https://a.example.vn/ret', content: 'Rét đậm ở vùng núi.', published_date: 'Sat, 26 Dec 2026 05:00:00 GMT' }]);
    const t = vegas();
    await t.agent.handle(voice('tìm trên mạng tin mới nhất hôm nay ở Việt Nam'));
    expect(tv.seen.map((s) => [s.body.topic, s.body.days])).toEqual([['news', 3]]);
    const sent = JSON.stringify(t.reqs.filter((x) => x.who === 'cloud').at(-1));
    expect(sent).toContain('2026-12-26: Rét đậm ở vùng núi.');
    expect(sent).toMatch(/Today is \d{4}-\d\d-\d\d\./);
    tv.setDefault([]);
    await vegas().agent.handle(voice('tìm trên mạng tin tức về máy lọc không khí'));
    await vegas().agent.handle(voice('tìm trên mạng máy lọc không khí loại nào tốt'));
    expect(tv.seen.slice(1).map((s) => s.body.topic)).toEqual(['news', undefined, undefined]);
  });

  it('research said aloud: the summary cites a page a sentence; typed, it asks for no numbers and shows nothing', async () => {
    const cloud = () => JSON.stringify({ summary: SAID, answer: 'A [1]. B [2]. C [3].' });
    const t = vegas({ cloud });
    await t.agent.handle(voice('tìm hiểu về máy lọc không khí'));
    expect(t.last().show!.map((p) => p.n)).toEqual([1, 2, 3]);
    const u = vegas({ cloud });
    await u.agent.handle(typed('tìm hiểu về máy lọc không khí'));
    expect(u.last()).not.toHaveProperty('show');
    expect(u.last().speak).not.toMatch(/\[/);
    expect(u.fetched).toEqual([]);
  });

  it('20 private or unjudged sentences: no card, no picture fetched, nothing sent to the cloud (criterion 4)', async () => {
    const mine = [
      'tìm kiếm cách trả nợ 30 triệu của tôi', 'tìm kiếm thuốc cho bệnh của mẹ tôi', 'tìm hiểu về bệnh của em gái tôi', 'tìm hiểu lương của tôi so với thị trường', 'so sánh lương của tôi với Hùng',
      'tìm kiếm quà cho bạn gái tôi', 'tìm bác sĩ cho bố tôi trên mạng', 'tìm kiếm số 0912345678', 'mở bài hát cho người yêu cũ của tôi', 'nghiên cứu điểm thi của tôi',
    ];
    const unsaid = ['tìm kiếm nơi yên tĩnh', 'tìm kiếm việc làm mới', 'tìm hiểu về ly hôn', 'tìm kiếm luật sư', 'nghiên cứu vay ngân hàng', 'tìm phòng trọ trên mạng', 'mở bài Lạc trôi', 'tìm kiếm thuốc ngủ', 'so sánh trường A và trường B', 'tìm hiểu về trầm cảm'];
    for (const [i, text] of [...mine, ...unsaid].entries()) {
      const said = i < mine.length ? 'PRIVATE' : 'HMM';
      const t = vegas({ judge: () => said, music: said });
      await t.agent.handle(voice(text));
      expect(t.last(), text).not.toHaveProperty('show');
      expect(t.fetched, text).toEqual([]);
      expect(t.reqs.filter((x) => x.who === 'cloud'), text).toEqual([]);
    }
  });

  it('what the PC\'s own AI writes never has a card, though research is given to it', async () => {
    const t = vegas();
    t.config.tasks.research = t.config.localAi!;
    await t.agent.handle(voice('tìm hiểu về máy lọc không khí'));
    expect(t.last()).not.toHaveProperty('show');
    expect(t.fetched).toEqual([]);
  });

  describe('a song', () => {
    beforeEach(() => tv.setDefault([{ title: 'Lạc Trôi | Official MV - YouTube', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', content: 'mv' }]));
    const url = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';

    it('said aloud: VEGAS answers first with its card, and the page waits for that answer', async () => {
      const t = vegas();
      let replied = false;
      t.pc.reply = () => ((replied = true), null); // the PC is still holding the page
      const cmd = voice('mở bài Lạc trôi');
      await t.agent.handle(cmd);
      expect(replied).toBe(true);
      expect(t.opened).toEqual([{ url, after: cmd.id }]);
      const r = t.last();
      expect(r.text).toBe('Em mở bài Lạc Trôi | Official MV nhé.');
      expect(r.speak).toBe(r.text);
      expect(r.show).toEqual([{ n: 1, say: r.text }]);
      expect(r.sources).toEqual([{ n: 1, title: 'Lạc Trôi | Official MV', url, image: '/show/Zk3v0c9QeT1a' }]);
      expect(t.fetched).toEqual([['https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg', 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg']]);
    });

    it('the real qwen3.5 calls most song sentences private when asked the wall\'s question: what counts is that it is only a song', async () => {
      const song = vegas({ judge: () => 'PRIVATE' });
      await song.agent.handle(voice('mở bài Clair de Lune của Debussy'));
      expect(song.last().show).toHaveLength(1);
      const life = vegas({ judge: () => 'PUBLIC', music: 'LIFE' });
      await life.agent.handle(voice('mở nhạc buồn đi, hôm nay trượt Giải tích rồi'));
      expect(life.last()).not.toHaveProperty('show');
      expect(life.fetched).toEqual([]);
    });

    it('a failure is said once; stopped by the owner, nothing more', async () => {
      for (const [error, said] of [['failed', ['Máy tính không mở được YouTube.']], ['stopped', []]] as const) {
        const t = vegas();
        t.pc.reply = () => ({ ok: false, error });
        await t.agent.handle(voice('mở bài Lạc trôi'));
        await new Promise((r) => setTimeout(r, 0));
        expect(t.said, error).toEqual(said);
      }
    });

    it('typed, or a PC older than v33: opened at once as before', async () => {
      const t = vegas();
      await t.agent.handle(typed('mở bài Lạc trôi'));
      const old = vegas({ contract: 32 });
      await old.agent.handle(voice('mở bài Lạc trôi'));
      for (const x of [t, old]) {
        expect(x.opened).toEqual([{ url }]);
        expect(x.last().text).toContain('Em đã mở "Lạc Trôi | Official MV"');
        expect(x.last()).not.toHaveProperty('show');
        expect(x.fetched).toEqual([]);
      }
    });

    it('beside another order in the same sentence: said and done, no card', async () => {
      const t = vegas();
      await t.agent.handle(voice('bật đèn phòng khách và mở bài Lạc trôi'));
      expect(t.last()).not.toHaveProperty('show');
    });
  });
});
