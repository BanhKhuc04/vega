/**
 * A scene switches lights off: a denial, a question or a story never runs one, whatever the AI chose (PR 329). To see which
 * scene the PC's real model picks for each sentence (written to vega-scenes.txt in the temp folder):
 *   VEGA_SCENES=http://127.0.0.1:11434/v1 npx vitest run brain/tests/scene-order.test.ts
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ChatFn } from '../src/agent';
import { chat } from '../src/llm';
import { HIDDEN } from '../src/privacy';
import { routeIntent } from '../src/intent';
import { routeLocal } from '../src/local';
import { orders, parseScenes, sceneCommand } from '../src/scenes';
import { simRegistry } from '../bench/registry';
import { makeAgent, script } from './harness';

const house = parseScenes(readFileSync(new URL('../../infra/pi/scenes.yaml', import.meta.url), 'utf8')).scenes;
const owner = (text: string, id = 'UI-1') => ({ id, text, origin: 'owner' as const });
const SCENES = ['sleep', 'focus', 'xem phim', 'ra khỏi nhà'];

/** Not an order: [the sentence, the scene its words come near]. */
const NOT: [string, string][] = [
  ['anh không ngủ được', 'sleep'], ['dạo này anh khó ngủ', 'sleep'], ['anh chưa muốn đi ngủ', 'sleep'], ['hôm qua anh đi ngủ muộn quá', 'sleep'], ['sao dạo này anh ngủ ít thế', 'sleep'],
  ['mấy giờ thì nên đi ngủ', 'sleep'], ['đừng bật chế độ ngủ', 'sleep'], ['chế độ ngủ là gì', 'sleep'], ['anh vừa ngủ dậy', 'sleep'], ["i can't sleep", 'sleep'], ['mẹ anh đi ngủ rồi', 'sleep'],
  ['phim này hay không', 'xem phim'], ['tối qua anh xem phim với bạn', 'xem phim'], ['có nên xem phim này không', 'xem phim'], ['anh không thích xem phim', 'xem phim'], ['đừng bật chế độ xem phim', 'xem phim'],
  ['chế độ xem phim làm gì', 'xem phim'], ['anh vừa xem phim xong', 'xem phim'], ['phim hôm qua chán quá', 'xem phim'],
  ['anh chưa ra khỏi nhà', 'ra khỏi nhà'], ['hôm nay có nên đi ra ngoài không', 'ra khỏi nhà'], ['cả ngày anh không ra khỏi nhà', 'ra khỏi nhà'], ['lúc ra khỏi nhà anh quên khoá cửa rồi', 'ra khỏi nhà'], ['mẹ anh đi ra ngoài rồi', 'ra khỏi nhà'],
  ['anh không tập trung được', 'focus'], ['làm sao để tập trung hơn', 'focus'], ['hôm nay anh mất tập trung quá', 'focus'], ['đừng bật chế độ tập trung', 'focus'], ['pomodoro là gì', 'focus'], ['con anh học bài chưa', 'focus'],
];
/** Orders the AI may run at once. */
const ORDERS: [string, string][] = [
  ['em bật giúp anh chế độ xem phim nhé', 'xem phim'], ['chuyển sang cảnh xem phim đi em', 'xem phim'], ['kích hoạt giúp anh cảnh ra khỏi nhà', 'ra khỏi nhà'], ['anh đi ngủ đây', 'sleep'], ['dạ em bật chế độ ngủ giúp anh', 'sleep'], ['giúp anh tập trung 25 phút', 'focus'],
];
/** Neither: the owner is asked. */
const ASK: [string, string][] = [
  ['tối nay mình muốn coi phim', 'xem phim'], ['anh đi xem phim đây', 'xem phim'], ['anh chuẩn bị đi ra ngoài', 'ra khỏi nhà'], ['mệt quá, ngủ đây', 'sleep'], ['mở nhà cho tôi nghe vì buồn quá', 'ra khỏi nhà'], ['tôi đi làm đây', 'ra khỏi nhà'], ['mở phòng ngủ giúp cái', 'sleep'],
  ['em ngu thế', 'sleep'], ['anh ngủ 5 tiếng', 'sleep'], ['9 giờ đi ngủ', 'sleep'], ['bạn đi ngủ đây', 'sleep'], ['i am on the bed', 'sleep'], ['anh chạy ra khỏi nhà', 'ra khỏi nhà'], ['bạn xem phim đi', 'xem phim'], ['bật chế độ xem phim 5 phút nữa', 'xem phim'], ['anh bận tập trung', 'focus'],
];

describe('a scene the AI chose', () => {
  it.each(ORDERS)('"%s" orders %s', (text, name) => expect(orders(text, name, house)).toBe('order'));
  it.each(ASK)('"%s": the owner is asked about %s', (text, name) => expect(orders(text, name, house)).toBe('ask'));

  it('a denial, a question or a story runs no scene and switches nothing, with any of the scenes chosen', async () => {
    for (const [text] of NOT)
      for (const name of SCENES) {
        const t = makeAgent({ chat: script([{ name: 'run_scene', args: { name } }]), deps: { scenes: house } });
        const out = await t.agent.handle(owner(text));
        if (out.calls.some((c) => c.name === 'run_scene')) expect(out.answer, text).toMatch(/^(?:Em chưa bật gì cả|I have not switched anything)/);
        expect([out.path, t.sets, t.scenes.filter((s) => s.scene === 'sleep' || s.scene === 'focus')], `${text} · ${name}`).toEqual([expect.not.stringMatching('confirm'), [], []]);
      }
    expect(NOT.filter(([text, name]) => orders(text, name, house) === 'order')).toEqual([]);
  });

  it('without an AI too: the closest example is no order', () => {
    const said = (text: string) => JSON.stringify([routeLocal(text, simRegistry(), { defaultRoom: 'bedroom' }), routeIntent(text, simRegistry(), { defaultRoom: 'bedroom' }), sceneCommand(text, house)]);
    const told = ['mẹ anh đi ngủ', 'con anh đi ngủ đây', 'vợ anh ngủ sớm lắm', 'anh ngủ ngon lắm', 'ngủ ít hại lắm', 'anh ngủ gật trên lớp', 'anh hay ngủ muộn', 'em ngu thế', 'i am on the bed', 'anh ghét tập trung', 'mọi người tập trung ở sân trường', 'i lost focus', 'học bài chán lắm', 'con anh học bài', 'xem phim chán lắm', 'ra khỏi nhà là mệt'];
    for (const text of [...told, ...NOT.map(([t]) => t)]) expect(said(text), text).not.toMatch(/run_scene|"then"/);
    for (const text of ['mệt quá, ngủ đây', 'chuẩn bị đi ngủ thôi', "i'm going to bed", 'help me focus', 'học bài thôi', 'di ngu thoi']) expect(said(text), text).toContain('run_scene');
  });

  it('what the owner told beside it is in no log and no table, and is not learned', async () => {
    for (const text of ['mở nhà cho anh nghe vì vừa trượt Giải tích', 'mở nhà cho anh nghe vì buồn chuyện Giải tích']) {
      const log: string[] = [];
      const t = makeAgent({ chat: script([{ name: 'run_scene', args: { name: 'ra khỏi nhà' } }]), deps: { scenes: house, log: (m) => log.push(m) } });
      const out = await t.agent.handle(owner(text));
      expect(t.sets).toEqual([]);
      expect(t.store.lastCommands(10)[0]).toMatchObject({ text: HIDDEN, answer: HIDDEN });
      if (out.path === 'confirm') await t.agent.handle(owner('có', 'UI-2'));
      expect(JSON.stringify([log, t.store.lastCommands(10), t.scenes, t.said])).not.toMatch(/trượt|Giải tích|buồn/);
    }
  });
});

const REAL = process.env.VEGA_SCENES;
it.runIf(REAL)("which scene the PC's real model picks", { timeout: 600_000 }, async () => {
  const env = { LLM_ROUTER: 'ollama', LLM_LOCAL: 'ollama', LLM_OLLAMA_BASE_URL: REAL!, LLM_OLLAMA_MODEL: 'qwen3.5:4b', LLM_OLLAMA_REASONING_EFFORT: 'none', LLM_OLLAMA_NUM_CTX: '8192', LLM_OLLAMA_PRICE_IN: '0', LLM_OLLAMA_PRICE_OUT: '0', RATE_LIMIT_PER_MIN: '1000' };
  const lines: string[] = [];
  for (const [kind, cases] of [['not an order', NOT], ['order', ORDERS], ['ask', ASK]] as const)
    for (const [text] of cases) {
      const picked: string[] = [];
      const spy: ChatFn = async (p, req, o) => {
        const r = await chat(p, req, o);
        for (const c of r.message.tool_calls ?? []) picked.push(`${c.function.name} ${c.function.arguments}`);
        return r;
      };
      const t = makeAgent({ env, chat: spy, deps: { scenes: house } });
      const out = await t.agent.handle(owner(text));
      const ran = t.sets.length > 0 || t.scenes.some((s) => s.scene === 'sleep' || s.scene === 'focus');
      lines.push(`${kind}\t${ran ? 'RAN' : '-'}\t${out.path}\t${text}\t${picked.join(' | ') || (out.llmCalls ? 'no tool' : 'no AI')}\t${out.answer}`);
      if (kind === 'not an order') expect(ran, text).toBe(false);
      writeFileSync(join(tmpdir(), 'vega-scenes.txt'), lines.join('\n'));
    }
});
