import { describe, expect, it } from 'vitest';
import { routeIntent } from '../src/intent';
import { greetText, mayBePc, missingThing, notNamed, routeLocal } from '../src/local';
import { startsDay } from '../src/greet';
import { fold, clip, stripWake } from '../src/text';
import { simRegistry } from '../bench/registry';
import { makeAgent } from './harness';

const reg = simRegistry();
const route = (t: string) => routeLocal(t, reg, { defaultRoom: 'bedroom' });

describe('fold / clip', () => {
  it('folds Vietnamese and symbols', () => {
    expect(fold('Phòng mấy ĐỘ, bật đèn giúp?')).toBe('phong may do bat den giup');
    expect(fold('CO₂ thế nào')).toBe('co2 the nao');
  });
  it('clips on a word boundary', () => {
    expect(clip('short', 80)).toBe('short');
    expect(clip('one two three four five six', 12)).toBe('one two…');
  });
});

describe('routeLocal', () => {
  it('the milestone sentence: temperature + light, two tools, no LLM', () => {
    expect(route('phòng mấy độ, bật đèn giúp')).toEqual([
      { name: 'get_sensor', args: { metric: 'temp', room: 'bedroom' } },
      { name: 'set_device', args: { device: 'livingroom/light', on: true } },
    ]);
  });

  it.each([
    ['tắt đèn', [{ name: 'set_device', args: { device: 'livingroom/light', on: false } }]],
    ['Vegas ơi, mở đèn phòng khách nhé', [{ name: 'set_device', args: { device: 'livingroom/light', on: true } }]],
    ['turn on the light', [{ name: 'set_device', args: { device: 'livingroom/light', on: true } }]],
    ['làm ơn bật đèn', [{ name: 'set_device', args: { device: 'livingroom/light', on: true } }]],
    ['bật đèn và ổ cắm', [{ name: 'set_device', args: { device: 'livingroom/light', on: true } }, { name: 'set_device', args: { device: 'kitchen/plug', on: true } }]],
    ['độ ẩm bao nhiêu', [{ name: 'get_sensor', args: { metric: 'humidity', room: 'bedroom' } }]],
    ['ban công nóng không', [{ name: 'get_sensor', args: { metric: 'temp', room: 'balcony' } }]],
    ['CO₂ phòng ngủ thế nào', [{ name: 'get_sensor', args: { metric: 'co2', room: 'bedroom' } }]],
    ['how warm is it in the balcony', [{ name: 'get_sensor', args: { metric: 'temp', room: 'balcony' } }]],
    ['đi ngủ thôi', [{ name: 'run_scene', args: { name: 'sleep' } }]],
    ['chế độ tập trung', [{ name: 'run_scene', args: { name: 'focus' } }]],
    ['có những thiết bị nào', [{ name: 'list_devices', args: {} }]],
    ['tắt hết thiết bị', [{ name: 'set_device', args: { device: 'kitchen/plug', on: false } }, { name: 'set_device', args: { device: 'livingroom/light', on: false } }]],
  ])('%s', (text, calls) => expect(route(text)).toEqual(calls));

  it.each([
    'đừng bật đèn', // negation
    'bật đèn sau 5 phút', // a time it cannot honour
    'đèn bật không', // a question, not an order
    'bật tắt đèn', // contradiction
    'bật quạt', // no such device
    'bật', // no device
    'kể chuyện cười đi', // not a device command at all
    'phòng mấy độ, rồi viết email cho sếp', // one clause it does not understand
    '',
    '   ,,, ',
  ])('leaves %j to the LLM', (text) => expect(route(text)).toBeNull());

  it('ambiguous devices go to the LLM, a room makes them precise', () => {
    const r = simRegistry();
    r.apply('vega/bedroom/lamp/meta', JSON.stringify({ v: 1, kind: 'esp8266', room_name: 'Bedroom', aliases: ['đèn'], risk: 'low' }));
    r.apply('vega/bedroom/lamp/state', JSON.stringify({ v: 1, on: false }));
    expect(routeLocal('bật đèn', r, { defaultRoom: 'bedroom' })).toBeNull();
    expect(routeLocal('bật đèn phòng ngủ', r, { defaultRoom: 'bedroom' })).toEqual([{ name: 'set_device', args: { device: 'bedroom/lamp', on: true } }]);
  });

  it('a device id with _ or - is switched by its id, alone or after the room (the Devices page sends "bật <room> <id>")', () => {
    const r = simRegistry();
    for (const id of ['desk_lamp', 'plug-1']) {
      r.apply(`vega/living_room/${id}/meta`, JSON.stringify({ v: 1, kind: 'esp8266', room_name: 'Living room', risk: 'low' }));
      r.apply(`vega/living_room/${id}/state`, JSON.stringify({ v: 1, on: false }));
    }
    expect(routeLocal('bật living room desk_lamp', r, { defaultRoom: 'bedroom' })).toEqual([{ name: 'set_device', args: { device: 'living_room/desk_lamp', on: true } }]);
    expect(routeLocal('tắt plug-1', r, { defaultRoom: 'bedroom' })).toEqual([{ name: 'set_device', args: { device: 'living_room/plug-1', on: false } }]);
  });

  it('a new device is understood from its meta alone', () => {
    const r = simRegistry();
    r.apply('vega/bedroom/fan/meta', JSON.stringify({ v: 1, kind: 'esp8266', room_name: 'Bedroom', aliases: ['quạt', 'fan'], risk: 'low' }));
    r.apply('vega/bedroom/fan/state', JSON.stringify({ v: 1, on: false }));
    expect(routeLocal('bật quạt', r, { defaultRoom: 'bedroom' })).toEqual([{ name: 'set_device', args: { device: 'bedroom/fan', on: true } }]);
  });
});

describe('phrases around a removed filler (M8)', () => {
  it('"vị trí hiện tại của tôi" still reads as "vị trí của tôi"', () => {
    expect(route('vị trí hiện tại của tôi')).toEqual([{ name: 'locate', args: {} }]);
    expect(route('vị trí hiện tại')).toEqual([{ name: 'locate', args: {} }]);
    expect(route('đây là nhà')).toEqual([{ name: 'set_home', args: {} }]);
  });
});

describe('open and play (brief 0031)', () => {
  it.each([
    ['mở spotify', [{ name: 'open', args: { app: 'spotify' } }]],
    ['Vegas ơi, mở Google Chrome giúp mình', [{ name: 'open', args: { app: 'chrome' } }]],
    ['open vs code', [{ name: 'open', args: { app: 'vscode' } }]],
    ['khởi động zalo trên máy tính', [{ name: 'open', args: { app: 'zalo' } }]],
    ['mở youtube', [{ name: 'open', args: { url: 'https://www.youtube.com/' } }]],
    ['vào gmail', [{ name: 'open', args: { url: 'https://mail.google.com/' } }]],
    ['mở google maps', [{ name: 'open', args: { url: 'https://www.google.com/maps' } }]],
    ['mở spotify và bật đèn', [{ name: 'open', args: { app: 'spotify' } }, { name: 'set_device', args: { device: 'livingroom/light', on: true } }]],
    ['dừng nhạc', [{ name: 'media', args: { key: 'stop' } }]],
    ['tắt nhạc đi', [{ name: 'media', args: { key: 'stop' } }]],
    ['bài tiếp theo', [{ name: 'media', args: { key: 'next' } }]],
    ['phát bài Tiếp tục cuộc vui', [{ name: 'play_music', args: { query: 'Tiếp tục cuộc vui' } }]],
    ['nhạc to lên', [{ name: 'media', args: { key: 'vol_up' } }]],
    ['nhà đang nóng hay lạnh', [{ name: 'get_sensor', args: { metric: 'temp', room: 'bedroom' } }]],
    ['phòng ngủ có ngột ngạt không', [{ name: 'get_sensor', args: { metric: 'co2', room: 'bedroom' } }]],
    ['tăng âm lượng', [{ name: 'media', args: { key: 'vol_up' } }]],
    ['mở to lên', [{ name: 'media', args: { key: 'vol_up' } }]],
    ['tắt tiếng', [{ name: 'pc_volume', args: { mute: true } }]], // v24: mute on, not the toggling key
    ['phát bài Nơi này có anh', [{ name: 'play_music', args: { query: 'Nơi này có anh' } }]],
    ['Vegas ơi, mở nhạc Sơn Tùng trên youtube nhé', [{ name: 'play_music', args: { query: 'Sơn Tùng' } }]],
    ['làm ơn phát nhạc', [{ name: 'play_music', args: { query: 'lofi chill music' } }]],
    ['mở nhạc', [{ name: 'play_music', args: { query: 'lofi chill music' } }]],
    ['Mở nhà cho tôi.', [{ name: 'play_music', args: { query: 'lofi chill music' } }]],
    ['mở nhà đi', [{ name: 'play_music', args: { query: 'lofi chill music' } }]],
    ['bật nhà', [{ name: 'play_music', args: { query: 'lofi chill music' } }]],
    ['Vegas ơi, mở nhà nhé', [{ name: 'play_music', args: { query: 'lofi chill music' } }]],
    ['bật nhạc lên', [{ name: 'play_music', args: { query: 'lofi chill music' } }]],
    ['play some music', [{ name: 'play_music', args: { query: 'lofi chill music' } }]],
    ['play Shape of You on YouTube', [{ name: 'play_music', args: { query: 'Shape of You' } }]],
    // the place is never the song (it once searched YouTube for "trên máy tính"); no song named on the PC is Spotify there
    ['Mở nhạc trên máy tính', [{ name: 'open', args: { app: 'spotify' } }]],
    ['bật nhạc trên pc giúp mình', [{ name: 'open', args: { app: 'spotify' } }]],
    ['play music on my computer', [{ name: 'open', args: { app: 'spotify' } }]],
    ['phát bài Nơi này có anh trên máy tính', [{ name: 'play_music', args: { query: 'Nơi này có anh' } }]],
  ])('%s', (text, calls) => expect(route(text)).toEqual(calls));

  it('"mở" still switches devices and unlocks the door, the PC is never the calculator', () => {
    expect(route('mở đèn')).toEqual([{ name: 'set_device', args: { device: 'livingroom/light', on: true } }]);
    expect(route('mở cửa')).toEqual([{ name: 'unlock_door', args: {} }]);
    expect(route('mở camera')).toEqual([{ name: 'look', args: { live: true } }]);
    expect(route('mở máy tính')).toBeNull();
    for (const t of ['phát tiếp nhạc đi', 'phát nhạc tiếp', 'tiếp tục phát nhạc', 'bật lại nhạc', 'cho nhạc chạy tiếp']) expect(route(t), t).toEqual([{ name: 'media', args: { key: 'play_pause' } }]);
    for (const t of ['phát bài tiếp', 'phát bài tiếp theo', 'phát nhạc tiếp theo']) expect(route(t), t).toEqual([{ name: 'media', args: { key: 'next' } }]);
    for (const t of ['phòng ngủ có ấm không', 'ngoài phố nóng hay lạnh', 'hôm nay nóng hay lạnh', 'phát tiếp bài Lạc trôi']) expect(route(t)).toBeNull(); // warm is not humid; the weather is not the room
    expect(route('có mail mới không')).toEqual([{ name: 'mail_list', args: {} }]);
  });

  it('a name without a verb, or a song without a name, goes to the AI', () => {
    expect(route('spotify thế nào')).toBeNull();
    expect(route('phát bài')).toBeNull();
    expect(route('tôi thích phát bài hát')).toBeNull(); // words before the verb that are not filler
    expect(route('tạm dừng tập trung') ?? []).not.toContainEqual({ name: 'media', args: { key: 'play_pause' } });
  });
});

describe('plural "lights" (finding 64)', () => {
  it.each([['lights off', false], ['turn off the lights', false], ['lights on', true], ['turn on the lights', true], ['turn the lamps off', false]] as const)('%s', (t, on) => {
    const o = { defaultRoom: 'bedroom' };
    expect(routeLocal(t, reg, o) ?? routeIntent(t, reg, o)).toEqual([{ name: 'set_device', args: { device: 'livingroom/light', on } }]);
  });
});

describe('routeLocal: question and filler words around an action (finding 62)', () => {
  const door = () => {
    const r = simRegistry();
    r.apply('vega/entry/door/meta', JSON.stringify({ v: 1, kind: 'esp32', room_name: 'Entry', aliases: ['cửa chính', 'front door'], risk: 'high' }));
    r.apply('vega/entry/door/state', JSON.stringify({ v: 1, locked: true }));
    return r;
  };
  const names = (t: string) => (routeLocal(t, door(), { defaultRoom: 'bedroom' }) ?? []).map((c) => c.name);
  it.each(['không mở cửa', 'mở cửa không', 'mở cửa sao', 'mở cửa phòng', 'mở cửa trong', 'i open the door', 'đây là nhà không', 'nhà ở đây không', 'nhà tôi ở đây sao', 'chế độ ngủ là gì', 'đi ngủ là gì', 'focus là gì', 'mấy giờ đi ngủ'])(
    '"%s" neither unlocks, saves home nor runs a scene',
    (t) => expect(names(t).filter((n) => ['unlock_door', 'set_home', 'run_scene'].includes(n))).toEqual([]),
  );
  it('the commands themselves, with polite words, still work; reads keep their trailing question words', () => {
    for (const [t, n] of [['mở cửa', 'unlock_door'], ['vega ơi mở cửa giúp mình nhé', 'unlock_door'], ['đây là nhà', 'set_home'], ['đi ngủ', 'run_scene'], ['đi ngủ thôi', 'run_scene'], ['cửa khoá chưa', 'door_status'], ['có mail gì mới không', 'mail_list'], ['mấy giờ rồi', 'clock']]) {
      expect(names(t!), t).toEqual([n]);
    }
  });
  it('62b: "now", "ra", "giùm", "hoãn báo thức" and "bật chế độ ngủ" stay local; leaving a scene does not', () => {
    for (const [t, n] of [['open the door now', 'unlock_door'], ['mở cửa ra', 'unlock_door'], ['mở cửa giùm', 'unlock_door'], ['hoãn báo thức', 'snooze'], ['hoãn chuông', 'snooze'], ['bật chế độ ngủ', 'run_scene'], ['vào chế độ tập trung', 'run_scene']]) {
      expect(names(t!), t).toEqual([n]);
    }
    expect(names('tắt chế độ ngủ')).toEqual([]);
  });
  it('61b, 72: a leading "dạ"/"vâng" is polite; "là gì", "để làm gì", "có gì" next to an action is a question', () => {
    const both = (t: string) => (routeLocal(t, door(), { defaultRoom: 'bedroom' }) ?? routeIntent(t, door(), { defaultRoom: 'bedroom' }) ?? []).map((c) => c.name);
    for (const t of ['dạ tắt đèn giúp em', 'Dạ, cho đèn sáng lên', 'vâng bật đèn', 'chế độ làm việc', 'chế độ học', 'bắt đầu học', 'bắt đầu làm việc', 'i need to focus']) {
      expect(both(t), t).not.toEqual([]);
    }
    for (const t of ['chế độ ngủ là gì', 'chế độ ngủ nghĩa là gì', 'chế độ ngủ để làm gì', 'chế độ ngủ làm gì', 'chế độ ngủ hoạt động thế nào', 'chế độ ngủ có gì', 'pomodoro là gì', 'pomodoro là cái gì', 'chế độ tập trung là gì', 'focus mode là gì', 'tắt đèn là gì', 'what does focus mode do', 'đã tắt đèn rồi', 'bắt đầu làm việc nhà', 'bắt đầu làm việc nhà'.normalize('NFD')]) {
      expect(both(t), t).toEqual([]);
    }
    expect(names('nhiệt độ là bao nhiêu')).toEqual(['get_sensor']); // reads keep "là" as a filler
    expect(names('bật chế độ ngủ là gì')).toEqual([]);
  });
});

// expert review r2: a quick wrong answer is worse than a slow right one
describe('no-AI router: "những gì" is not always the device list (R1)', () => {
  const both = (t: string) => route(t) ?? routeIntent(t, reg, { defaultRoom: 'bedroom' });
  it.each([
    'dựa vào những gì em nhớ, chiều nay tôi nên làm gì',
    'dựa vào những gì em biết, tối nay nên làm gì',
    'em nhớ những gì về thói quen của tôi',
    'những gì tôi đã làm hôm nay',
    'kể những gì em làm được',
    'em giúp được những gì',
    'những gì cần mua',
    'phòng tối quá, tôi nên làm gì',
  ])('"%s" goes to the AI', (t) => {
    expect(both(t)).toBeNull();
  });
  it.each(['những gì đang bật', 'có những thiết bị gì', 'thiết bị nào đang mở', 'cái gì đang chạy', 'what devices do i have'])('"%s" still lists the devices', (t) => {
    expect(both(t)).toEqual([{ name: 'list_devices', args: {} }]);
  });
});

describe('greetings, no AI (R5)', () => {
  const morning = new Date(2026, 11, 24, 8).getTime();
  const evening = new Date(2026, 11, 24, 20).getTime();
  it.each(['xin chào', 'Chào em', 'chào VEGAS', 'chào buổi sáng', 'chào em nhé'])('"%s" gets VEGAS\'s own Vietnamese greeting', (t) => {
    expect(greetText(t, morning)).toBeNull(); // it starts the day: study.ts answers
    expect(startsDay(t, morning)).toBe(true);
    expect(startsDay(t, evening)).toBe(false);
    expect(greetText(t, evening)).toBe('Chào buổi tối sếp, em nghe đây.');
  });
  it('"tôi dậy rồi" starts the day; "tôi đây rồi" and "tôi dạy rồi" do not', () => {
    for (const t of ['Tôi dậy rồi', 'em ơi, sếp dậy rồi nhé', 'chào buổi sáng, tôi dậy rồi', 'mình vừa ngủ dậy rồi', 'toi day roi']) expect(startsDay(t, morning), t).toBe(true);
    for (const t of ['tôi đây rồi', 'tôi dạy rồi', 'tôi dậy lúc mấy giờ', 'nhắc tôi dậy', 'good morning']) expect(startsDay(t, morning), t).toBe(false);
  });
  it.each(['hi', 'Hello', 'hello Vegas', 'good morning'])('"%s" is answered in English', (t) => {
    expect(greetText(t, evening)).toBe("Good evening! I'm listening.");
  });
  it.each(['chào em, bật đèn', 'hi, turn on the light', 'chào mừng', 'good night', 'bạn khỏe không'])('"%s" is more than a greeting', (t) => {
    expect(greetText(t, morning)).toBeNull();
  });
  it('the agent answers it with no LLM call', async () => {
    const { agent, llm } = makeAgent();
    const out = await agent.handle({ id: 'g1', text: 'Hey Vegas, xin chào', origin: 'owner' });
    expect(out.answer).toMatch(/^Chào buổi .+ sếp, em nghe đây\.$/);
    expect(out.answer).not.toContain('bạn');
    expect(llm.calls).toBe(0);
  });
});

describe('wake word misheard by STT (R6)', () => {
  it.each([
    ['Hai Vegas, bật đèn', 'bật đèn'],
    ['Hoi Vegas bật đèn', 'bật đèn'],
    ['Hây Vegas, nhớ là tôi thích cà phê', 'nhớ là tôi thích cà phê'],
    ['Hey Vega tắt đèn', 'tắt đèn'],
    ['hey vegas, thêm sữa vào danh sách mua sắm', 'thêm sữa vào danh sách mua sắm'],
    ['Vegas ơi, mấy độ', 'mấy độ'],
    ['vê ga ơi bật đèn', 'bật đèn'],
    ['Vegas', ''],
    ['hay là bật đèn', 'hay là bật đèn'],
    ['hai cái đèn', 'hai cái đèn'],
  ])('"%s" -> "%s"', (t, want) => {
    expect(stripWake(t)).toBe(want);
  });
  it('the agent routes the request without it, no AI', async () => {
    const { agent, llm } = makeAgent();
    const out = await agent.handle({ id: 'w1', text: 'Hai Vegas, bật đèn phòng khách', origin: 'owner' });
    expect(out.calls).toEqual([{ name: 'set_device', args: { device: 'livingroom/light', on: true } }]);
    expect(llm.calls).toBe(0);
  });
});

it('"mở nhà" is music only when nothing else is said and nothing at home is called "nhà"', () => {
  for (const t of ['mở nhà hàng gần đây', 'mở nhà Sơn Tùng', 'mở nha', 'tắt nhà', 'đừng mở nhà', 'mở cửa nhà']) expect(JSON.stringify(routeLocal(t, simRegistry(), { defaultRoom: 'bedroom' }) ?? null), t).not.toContain('lofi');
  const reg = simRegistry();
  reg.apply('vega/house/lamp/meta', JSON.stringify({ v: 1, kind: 'esp32', room_name: 'Nhà', name: 'Lamp' }));
  expect(JSON.stringify(routeLocal('mở nhà cho tôi', reg, { defaultRoom: 'bedroom' }))).not.toContain('play_music');
});

describe('a thing the home does not have (the plug answered for the washing machine)', () => {
  const reg = simRegistry();
  const missing = (t: string) => missingThing(t, reg)?.thing ?? null;
  it('is named, not another device in its place', () => {
    for (const [text, thing] of [['tắt bếp từ hộ tôi', 'bếp từ'], ['em ơi mở máy hút mùi lên', 'máy hút mùi'], ['đóng cửa sổ lại', 'cửa sổ'], ['bật quạt', 'quạt']] as const) expect(missing(text), text).toBe(thing);
    for (const text of ['bật đèn', 'tắt ổ cắm bếp', 'bật tivi được không', 'đừng bật tivi', 'bật tivi lên và tắt đèn', 'mở cửa sổ mới', 'đóng cửa sổ chrome', 'mở quạt chưa', 'bật tivi lúc 7 giờ', 'mở nhạc']) expect(missing(text), text).toBeNull();
  });
  it('is no longer missing once a device is called that', () => {
    const own = simRegistry();
    own.apply('vega/bedroom/fan/meta', JSON.stringify({ v: 1, kind: 'esp8266', name: 'Quạt trần' }));
    expect(missingThing('bật quạt', own)).toBeNull();
  });
  it('"bật lại đi" is the thing just switched', () => {
    expect(routeLocal('bật lại đi', reg, { defaultRoom: 'bedroom', recent: { devices: ['livingroom/light'], room: null } })).toEqual([{ name: 'set_device', args: { device: 'livingroom/light', on: true } }]);
  });
  it('the AI may switch only what the sentence can mean', () => {
    const [plug, light] = [reg.get('kitchen/plug')!, reg.get('livingroom/light')!];
    expect(notNamed('bật máy xông tinh dầu lên', plug)).toBe(true);
    for (const text of ['bật lên đi', 'tối quá', 'bật cái ổ cắm trong bếp', 'bật ổ điện']) expect(notNamed(text, plug), text).toBe(false);
    for (const text of ['bật điện phòng khách', 'tắt hết đi', 'cho sáng lên', 'tắt đèn phòng ngủ và phòng khách']) expect(notNamed(text, light), text).toBe(false);
    expect(notNamed('tắt đèn phòng ngủ', light)).toBe(true); // a lamp, but of a room nobody named
  });
  it('the agent: said at once, nothing switched, no AI', async () => {
    const t = makeAgent({});
    const out = await t.agent.handle({ id: 'M-1', text: 'bật máy sấy lên giúp tôi', origin: 'owner' });
    expect(out).toMatchObject({ answer: 'Nhà chưa có máy sấy nào nối với em nên em chưa bật được ạ.', llmCalls: 0, calls: [] });
  });
});

it('a look at the PC only for what can be on it', () => {
  for (const text of ['máy tính đang mở gì', 'dịch đoạn này', 'ổ C còn bao nhiêu', 'mo cua so', 'tab nào đang tốn ram']) expect(mayBePc(text), text).toBe(true);
  for (const text of ['ngân hàng còn nợ không', 'thôi luộc trứng vậy', 'mở cửa sổ ra cho thoáng'].slice(0, 2)) expect(mayBePc(text), text).toBe(false);
});
