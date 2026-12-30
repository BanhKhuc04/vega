import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import mqtt from 'mqtt';
import type { MqttClient } from 'mqtt';
import { SYSTEM_COMMAND, eventTopic } from '@vega/contract';
import { startBroker } from '../../tools/sim/src/broker';
import type { Broker } from '../../tools/sim/src/broker';
import { Agent } from '../src/agent';
import { Assistant } from '../src/assistant';
import { loadConfig } from '../src/config';
import { startBrain } from '../src/service';
import type { Brain } from '../src/service';
import { Store } from '../src/store';
import { keptHome } from '../src/tools';
import { textToSpeech } from '../src/tts';
import { simRegistry } from '../bench/registry';
import { recordingBus } from './harness';

/** Owner's rule: the calendar and personal data never go to a cloud, the voice that reads them aloud included. */
describe('the owner\'s data read aloud: Piper on the Pi, never a cloud voice', () => {
  // Thursday 24 Dec 2026, 10:00 local time
  const NOW = new Date(2026, 11, 24, 10, 0).getTime();
  let seq = 0;

  /** The voice as /voice/tts has it, with Azure on: what it asked for `text`. */
  function setup(piper = 'http://piper:5002') {
    const rec = recordingBus();
    const config = loadConfig({ LLM_ROUTER: 'mock', AZURE_SPEECH_KEY: 'k', AZURE_SPEECH_REGION: 'southeastasia', TTS_USD_PER_MCHARS: '16', VOICE_TTS_URL: piper });
    const registry = simRegistry();
    const store = new Store(':memory:');
    let clock = NOW;
    const now = () => clock;
    const assistant = new Assistant({ bus: rec.bus, registry, store, config, now });
    const agent = new Agent({ bus: rec.bus, registry, config, store, assistant, now });
    const urls: string[] = [];
    const fetchImpl = (async (url: string) => {
      urls.push(url);
      return new Response(new Uint8Array([1]), { headers: { 'content-type': 'audio/wav' } });
    }) as unknown as typeof fetch;
    const speak = textToSpeech({ config, store, log: () => {}, onSpent: () => {}, now, fetchImpl, isPrivate: (t) => agent.isPrivateAnswer(t) });
    const ask = async (text: string) => (await agent.handle({ id: `P-${++seq}`, text, origin: 'owner' })).answer;
    /** Past the first minutes after a start, when every text is private. */
    const settle = () => (clock += 10 * 60_000);
    return { ask, speak, urls, settle };
  }

  it.each([
    ['a deadline', ['thứ sáu nộp báo cáo lab', 'tuần này có hạn gì?', 'đã nộp báo cáo lab rồi']],
    ['a study plan, its card and its yes', ['chủ nhật nộp đồ án', 'lập kế hoạch học', 'có', 'kế hoạch học của tôi', 'xoá kế hoạch học']],
    ['a class', ['thứ 3 tiết 1-3 Giải tích phòng D9', 'thời khoá biểu', 'tắt nhắc giờ học']],
    ['spending', ['ăn trưa 35k', 'tuần này tiêu bao nhiêu?']],
    ['a reminder', ['nhắc tôi gọi cho An lúc 3 giờ chiều', 'danh sách báo thức']],
    ['the calendar', ['lịch hôm nay']],
    ['the briefing', ['tóm tắt hôm nay']],
    ['the first greeting', ['thứ sáu nộp báo cáo lab', 'tôi dậy rồi']],
  ])('%s', async (_kind, said) => {
    const t = setup();
    const silent = setup('');
    t.settle();
    silent.settle();
    for (const text of said) {
      const answer = await t.ask(text);
      t.urls.length = 0;
      expect(await t.speak(answer.slice(0, 500), 'vi'), `${text} → ${answer}`).toMatchObject({ by: 'vega-voice' });
      expect(t.urls, `${text} → ${answer}`).toEqual([expect.stringMatching(/^http:\/\/piper:5002\/.*&local=1$/)]);
      // no Piper: 'private', and the page stays silent
      expect(await silent.speak((await silent.ask(text)).slice(0, 500), 'vi'), text).toBe('private');
      expect(silent.urls).toEqual([]);
    }
  });

  it('a public answer may still use the cloud voice', async () => {
    const t = setup();
    t.settle();
    expect(await t.speak(await t.ask('5 dặm là bao nhiêu km'), 'vi')).toMatchObject({ by: 'azure' });
  });

  it('just started, the brain cannot know what is private: nothing goes to a cloud voice for 10 minutes', async () => {
    const t = setup();
    // still in the page's queue from before the restart; this brain never said it
    expect(await t.speak('Nhắc sếp: gọi An', 'vi')).toMatchObject({ by: 'vega-voice' });
    expect(await t.speak(await t.ask('5 dặm là bao nhiêu km'), 'vi')).toMatchObject({ by: 'vega-voice' });
    expect(t.urls).toHaveLength(2);
    for (const u of t.urls) expect(u).toMatch(/^http:\/\/piper:5002\/.*&local=1$/);
    expect(await setup('').speak('Nhắc sếp: gọi An', 'vi')).toBe('private');
  });

  it('what the AI read in the calendar and a routine that reads the briefing count too; a switch and the disks do not', () => {
    expect(keptHome({ name: 'calendar_list', args: { day: 'today' } })).toBe(true);
    expect(keptHome({ name: 'routine', args: { name: 'sáng', steps: [{ name: 'briefing', args: {} }] } })).toBe(true);
    expect(keptHome({ name: 'list_show', args: { list: 'shopping' } } as never)).toBe(true);
    expect(keptHome({ name: 'set_device', args: { device: 'livingroom/light', on: true } })).toBe(false);
    expect(keptHome({ name: 'pc_query', args: { what: 'disks' } })).toBe(false);
  });
});

describe('what VEGAS says on its own, as the screens get it and ask for it', () => {
  let broker: Broker;
  let brain: Brain;
  let spy: MqttClient;
  /** Added to the real time: Thursday 10:00, then what a test moves it by. */
  let shift = 0;
  const asked: URL[] = [];
  const announced: string[] = [];
  const results: string[] = [];
  const voice = createServer((req, res) => {
    asked.push(new URL(req.url!, 'http://x'));
    res.writeHead(200, { 'content-type': 'audio/wav' }).end('RIFF');
  });
  const wait = async (cond: () => boolean) => {
    for (const t0 = Date.now(); !cond(); await new Promise((r) => setTimeout(r, 10))) if (Date.now() - t0 > 15_000) throw new Error('timeout waiting for condition');
  };

  beforeEach(async () => {
    shift = new Date(2026, 11, 24, 10, 0).getTime() - Date.now();
    asked.length = announced.length = results.length = 0;
    await new Promise<void>((r) => voice.listen(0, '127.0.0.1', r));
    broker = await startBroker({ port: 0, wsPort: -1 });
    const url = `mqtt://127.0.0.1:${broker.port}`;
    spy = mqtt.connect(url, { reconnectPeriod: 0 });
    spy.on('message', (t, p) => {
      if (!p.length) return;
      const m = JSON.parse(p.toString()) as { text?: string; result?: string };
      if (t === eventTopic('announce')) announced.push(m.text!);
      if (t === eventTopic('command_result')) results.push(m.result!);
    });
    await spy.subscribeAsync(['vega/system/events/#']);
    brain = startBrain(loadConfig({ MQTT_URL: url, LLM_ROUTER: 'mock', BRAIN_DB: ':memory:', VOICE_PORT: '0', VOICE_TTS_URL: `http://127.0.0.1:${(voice.address() as AddressInfo).port}` }), { now: () => Date.now() + shift });
  });
  afterEach(async () => {
    await brain.stop();
    spy.end(true);
    await broker.close();
    await new Promise((r) => voice.close(r));
  });

  /** As the page does: the first 500 characters, over HTTP. Whether vega-voice was told Piper only. */
  const readAloud = async (text: string) => {
    expect((await fetch(`http://127.0.0.1:${await brain.voicePort}/voice/tts?lang=vi&text=${encodeURIComponent(text.slice(0, 500))}`)).status).toBe(200);
    expect(asked.at(-1)!.searchParams.get('text')).toBe(text.slice(0, 500).trim());
    return asked.at(-1)!.searchParams.get('local') === '1';
  };

  it('a reminder longer than an announcement may be, and the class about to begin: Piper only; "5 dặm" is not', async () => {
    // both due a moment after the brain started, before its first look at them (once MQTT is up)
    const now = Date.now() + shift;
    brain.store.addReminder(now + 1000, `gọi cho An ${'về bài tập nhóm '.repeat(30)}`, now);
    brain.store.addClass({ weekday: 4, start: 10 * 60 + 16, end: 11 * 60, periods: null, subject: 'Giải tích', room: 'D9' });
    shift += 2 * 60_000;
    await wait(() => announced.length > 1);
    expect(announced).toEqual([expect.stringMatching(/^Nhắc sếp: gọi cho An/), '14 phút nữa sếp học Giải tích, phòng D9.']);
    for (const text of announced) expect(await readAloud(text), text).toBe(true);

    shift += 10 * 60_000; // past the first minutes, when every text is private
    spy.publish(SYSTEM_COMMAND, JSON.stringify({ v: 1, id: 'UI-1', text: '5 dặm là bao nhiêu km', ts: new Date().toISOString() }));
    await wait(() => results.length > 0);
    expect(await readAloud(results[0]!)).toBe(false);
  }, 30_000);
});
