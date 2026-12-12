import { describe, expect, it } from 'vitest';
import { routeIntent } from '../src/intent';
import { routeLocal } from '../src/local';
import { simRegistry } from '../bench/registry';
import { makeAgent } from './harness';

const reg = simRegistry();
const opts = { defaultRoom: 'bedroom' };
const route = (t: string) => routeIntent(t, reg, opts);
const light = (on: boolean) => ({ name: 'set_device', args: { device: 'livingroom/light', on } });
const plug = (on: boolean) => ({ name: 'set_device', args: { device: 'kitchen/plug', on } });
const sensor = (metric: string, room = 'bedroom') => ({ name: 'get_sensor', args: { metric, room } });

// Sentences the exact router does not take and that were not used to write the examples (brief 0018 §5).
describe('routeIntent: said differently or misheard', () => {
  it.each([
    ['phòng mỹ độ', [sensor('temp')]], // STT heard "phòng mấy độ" this way (brief 0009)
    ['mở cái đèn lên giùm', [light(true)]],
    ['tắt dùm cái ổ cắm trong bếp', [plug(false)]],
    ['độ ẩm trong phòng ngủ ra sao rồi', [sensor('humidity')]], // was read as temperature until word pairs were added
    ['cho mình biết độ ẩm phòng ngủ với', [sensor('humidity')]],
    ['không khí ngoài ban công có bí không', [sensor('co2', 'balcony')]],
    ['trong nhà có mấy thiết bị', [{ name: 'list_devices', args: {} }]],
    ['chuẩn bị đi ngủ thôi', [{ name: 'run_scene', args: { name: 'sleep' } }]],
    ['mình học bài 30 phút', [{ name: 'run_scene', args: { name: 'focus', minutes: 30 } }]],
    ['could you switch the lamp off for me', [light(false)]],
    ['is it humid in the bedroom today', [sensor('humidity')]],
    ['nhiet do phong ngu hom nay the nao roi', [sensor('temp')]],
    ['trời nóng quá, tắt đèn đi', [light(false)]],
  ])('%s', (text, want) => {
    expect(routeLocal(text, reg, opts)).toBeNull(); // otherwise this tier is not what is being tested
    expect(route(text)).toEqual(want);
  });
});

describe('routeIntent: never switches what was not asked', () => {
  it.each([
    'đừng bật đèn',
    'không cần tắt đèn đâu',
    'đèn có bật không',
    'đèn bật chưa',
    'bật đèn lúc 7 giờ',
    'bật đèn sau 10 phút',
    'nếu trời tối thì bật đèn',
    'tắt đèn khi tôi ra ngoài',
    'is the light on',
    'bật nhạc lên đi',
    'mở youtube cho mình',
    'bật quạt giúp mình',
    'mở cửa gara',
    'đèn thế nào',
    'phòng ngủ tối quá, bật đèn lên', // the only light is in the living room
    'bật đèn và kể chuyện cười',
    'kể cho mình nghe một câu chuyện',
    'cảm ơn nhiều nhé',
  ])('%s', (text) => {
    expect(route(text)).toBeNull();
  });

  // "no need to", "except", "never mind" turn the command around: neither offline router may switch anything
  it.each([
    'khỏi bật đèn',
    'thôi khỏi tắt đèn',
    'khỏi tắt đèn phòng khách',
    'bật đèn đi, à mà thôi',
    'tắt hết đèn trừ phòng khách',
    'tắt hết trừ ổ cắm bếp',
    'tắt hết ngoại trừ ổ cắm bếp',
    'turn everything off except the plug',
    'bật đèn đi, à thôi', // "à", "thôi" are filler words: the local router used to act on it
    'bật đèn, à huỷ',
    'tắt nhầm đèn rồi',
    'turn everything off but the plug',
    'switch all off but the plug',
    'turn on the light, never mind',
    'no need to turn on the light',
    'turn on the light, cancel that',
    'turn everything off excluding the plug',
    'turn off everything besides the light',
    'turn everything off apart from the plug',
    'turn all off other than the plug',
    // a cancel followed by "never mind" is no cancel
    'huỷ nhắc 3, à thôi',
    'hủy nhắc 3, à mà thôi',
    'huỷ tập trung, à thôi',
    'cancel reminder 3, never mind',
    'tắt báo thức, à thôi',
  ])('negated or excepted: %s', (text) => {
    expect(routeLocal(text, reg, opts)).toBeNull();
    expect(route(text)).toBeNull();
  });

  it.each([
    ['ngủ thôi', { name: 'run_scene', args: { name: 'sleep' } }],
    ['huỷ nhắc 3', { name: 'cancel_reminder', args: { id: 3 } }],
    ['huỷ tập trung', { name: 'focus_stop', args: {} }],
    ['hủy nhắc 3', { name: 'cancel_reminder', args: { id: 3 } }], // the other accent placement
    ['cancel reminder 3', { name: 'cancel_reminder', args: { id: 3 } }],
    ['bật đèn', light(true)],
    ['turn off the light', light(false)],
    ['tắt đèn và tắt ổ cắm', light(false)],
    ['khởi động zalo trên máy tính', { name: 'open', args: { app: 'zalo' } }],
  ])('an ordinary command still routes: %s', (text, first) => {
    expect((routeLocal(text, reg, opts) ?? route(text))?.[0]).toEqual(first);
  });

  // a question about a switch reads its state or goes to the LLM: neither offline router may switch on it
  it.each([
    'is the light on',
    'is the light off',
    'is the plug on?',
    'vega, is the light on',
    'is the light on and the plug off',
    'đèn nào đang bật',
    'đèn đang bật à',
    'đèn có tắt à',
    'đèn có bật không',
    'does the light turn on',
    'which light is on',
    // a trailing "à"/"hả", read on the text as written
    'đèn bật à',
    'đèn bật rồi à',
    'đèn vẫn bật à',
    'ổ cắm bếp bật à',
    'đèn tắt hả',
    'đèn bật à?',
    // "nào" before the verb, "is on" after the device
    'đèn nào bật',
    'the light is on',
    'light is on',
    'the plug is off?',
    // no air conditioner here: the light must not borrow the verb of a question about one
    'điều hoà đang bật và đèn',
    'điều hoà có bật và đèn',
    'điều hoà nào bật và đèn',
    'điều hoà bật à và đèn',
    'is the ac on and the light',
  ])('a question never switches: %s', (text) => {
    expect(JSON.stringify(routeLocal(text, reg, opts))).not.toContain('set_device');
    expect(JSON.stringify(route(text))).not.toContain('set_device');
  });

  it.each([
    ['bật đèn lên nào', light(true)], // "nào" here only softens the order
    ['tắt đèn nào', light(false)],
    ['bật đèn ạ', light(true)], // the polite "ạ" folds like "à" but is no question
    ['à, bật đèn', light(true)],
    ['turn the light on, it is dark', light(true)],
    ['turn the light on', light(true)],
    ['bật đèn', light(true)],
    ['tắt ổ cắm bếp', plug(false)],
  ])('an order still switches: %s', (text, want) => {
    expect(routeLocal(text, reg, opts) ?? route(text)).toEqual([want]);
  });

  // a list sentence the list parser missed is the LLM's, never "list the devices" (and never half done)
  it.each(['xoá hết danh sách mua sắm', 'đừng thêm sữa vào danh sách', 'thêm sữa vào danh sách rồi bật đèn', 'add milk to the shopping list and turn on the light'])(
    'the shopping list is not the devices: %s',
    (text) => expect(route(text)).toBeNull(),
  );

  it.each(['danh sách thiết bị', 'list devices', 'show all devices', 'những gì đang bật', 'what is switched on'])('the devices are still listed: %s', (text) => {
    expect(routeLocal(text, reg, opts) ?? route(text)).toEqual([{ name: 'list_devices', args: {} }]);
  });

  it.each(['với cái nóng thế này mình có nên mặc áo khoác không', 'hôm qua nóng hơn hay hôm nay nóng hơn', 'tại sao phòng ngủ ẩm thế', 'ngoài ban công không khí có trong lành không'])(
    'more than today\'s value is the LLM\'s: %s',
    (text) => expect(route(text)).toBeNull(),
  );

  it.each(['âm lượng 50', 'âm lượng', 'chỉnh âm lượng xuống 20', 'volume 50'])('volume is not air quality: %s', (text) => {
    expect(route(text)).toBeNull();
  });

  it('an owner who says "âm lượng 50" does not get the bedroom CO₂ back', async () => {
    const out = await makeAgent().agent.handle({ id: 'v1', text: 'âm lượng 50', origin: 'owner' });
    expect(out.answer).not.toContain('CO₂');
  });

  it('feeling sleepy is not "go to sleep"', () => {
    expect(route('buồn ngủ quá')).toBeNull();
  });

  it('two plugs both called "ổ cắm" and no room: ambiguous, the LLM asks', () => {
    const r = simRegistry();
    r.apply('vega/bedroom/plug/meta', JSON.stringify({ v: 1, kind: 'esp8266', room_name: 'Bedroom', aliases: ['ổ cắm', 'ổ cắm phòng ngủ'], risk: 'high' }));
    r.apply('vega/bedroom/plug/state', JSON.stringify({ v: 1, on: false }));
    expect(routeIntent('tắt ổ cắm giúp mình nha', r, opts)).toBeNull();
    expect(routeIntent('tắt ổ cắm phòng ngủ giúp mình nha', r, opts)).toEqual([{ name: 'set_device', args: { device: 'bedroom/plug', on: false } }]);
  });

  it('leaving a scene never starts it: "tắt chế độ ngủ" is not "go to sleep"', () => {
    for (const t of ['tắt chế độ ngủ', 'huỷ chế độ ngủ', 'thoát chế độ ngủ', 'bỏ chế độ ngủ', 'tắt chế độ học', 'tắt chế độ tập trung', 'huỷ chế độ tập trung', 'turn off sleep mode', 'cancel focus mode', 'ngừng tập trung', 'ngưng chế độ tập trung', 'disable sleep mode', 'pause focus mode', 'leave focus mode', 'done focusing']) {
      expect(route(t)).toBeNull();
    }
    expect(route('chuẩn bị đi ngủ thôi')).toEqual([{ name: 'run_scene', args: { name: 'sleep' } }]);
  });

  it('a scene needs its own word (finding 59): modes, leaving, meals, greetings and "X mode" go to the LLM', () => {
    for (const t of [
      // r9: the AC's modes and other "chế độ …", leaving for work, other "… mode"
      'chế độ khô', 'chế độ mát', 'chế độ sưởi', 'chế độ xem phim', 'chế độ khách', 'chế độ tiết kiệm', 'tôi đi làm đây', 'movie mode', 'fan mode',
      // r10: greetings, meals, going out, "bắt đầu X", too-wide study and work words
      'good morning', 'dậy thôi', 'chúc ngon miệng', 'time for dinner', 'tôi đi ăn đây', 'tôi đi tắm đây', 'tôi đi chơi đây', 'i am going out', 'i am going to work',
      'chế độ máy bay', 'chế độ ban đêm', 'bắt đầu ăn', 'bắt đầu nấu cơm', 'bắt đầu chơi game', 'start cooking', 'i need to eat', 'làm việc nhà', 'bắt đầu làm việc nhà', 'đi học', 'game mode', 'study abroad',
    ]) {
      expect(route(t), t).toBeNull();
    }
    const scene = (name: string) => [{ name: 'run_scene', args: { name } }];
    for (const t of ['chế độ ngủ', 'tôi đi ngủ đây', 'chúc ngủ ngon', 'good night', 'time for bed', 'sleep mode on']) expect(route(t), t).toEqual(scene('sleep'));
    for (const t of ['focus mode', 'vào chế độ tập trung', 'mở pomodoro', 'let me concentrate', 'deep work time', 'start focusing']) expect(route(t), t).toEqual(scene('focus'));
  });

  it('what already happened, a fault or a who/how question is never acted on (finding 61)', () => {
    for (const t of [
      'tôi vừa bật đèn', 'ai tắt đèn vậy', 'đèn tự tắt', 'đèn vừa tắt', 'I turned off the light', 'the light turned off by itself', 'the light keeps turning on',
      'how do I turn on the light', 'tôi vừa tắt ổ cắm', 'tôi ngủ dậy rồi', 'tôi mất ngủ', "can't sleep", 'ngủ trưa', 'khó tập trung quá', 'học bài xong', 'tôi học xong rồi',
      'tập trung ở đâu', 'i need to sleep',
    ]) {
      expect(route(t), t).toBeNull();
    }
    // a joining "rồi" and a remark that ends in "rồi" still work; "đây" folds like "dậy"
    expect(route('tắt đèn rồi đi ngủ')).toEqual([light(false), { name: 'run_scene', args: { name: 'sleep' } }]);
    expect(route('trời tối rồi, bật đèn lên')).toEqual([light(true)]);
    expect(route('tôi đi ngủ đây')).toEqual([{ name: 'run_scene', args: { name: 'sleep' } }]);
  });

  it('"don\'t" with either apostrophe is a negation', () => {
    for (const t of ["don't turn on the light", 'don’t turn on the light', "please don't switch off the plug in the kitchen"]) expect(route(t)).toBeNull();
  });

  it('later, not now (finding 57): the time is the LLM\'s or the reminder\'s, never a switch now', () => {
    for (const t of ['bật đèn tối nay', 'bat den toi nay', 'bật đèn tí nữa', 'tắt đèn lát nữa', 'turn off the light later', 'turn on the light soon', 'turn off the light in a bit', 'turn the lamp on this evening', 'tập trung chiều nay', 'đi ngủ đêm nay']) {
      expect(route(t), t).toBeNull();
    }
    expect(route('good night')).toEqual([{ name: 'run_scene', args: { name: 'sleep' } }]);
    expect(route('cho đèn sáng lên')).toEqual([light(true)]);
  });

  it('another thing named "đèn …", or a room this home lacks, is not the device (finding 58)', () => {
    // "bật đèn phòng làm việc" ran Focus, not a light: the scene words of finding 59 stop it
    for (const t of ['bật đèn bếp', 'bật đèn trong bếp', 'tắt đèn nhà tắm', 'turn on the bathroom light', 'turn on the garage light', 'tắt đèn pin', 'bật đèn xe', 'tắt đèn đường', 'mở đèn flash']) {
      expect(route(t), t).toBeNull();
    }
    // the kitchen is "Kitchen" in its meta: "bếp" still finds it, for the device that is there
    expect(route('tắt giùm cái ổ cắm trong bếp nha')).toEqual([plug(false)]);
    expect(route('làm ơn mở đèn phòng khách lên giùm')).toEqual([light(true)]);
  });

  it('"nó" is the device just talked about', () => {
    expect(routeIntent('ừ tắt nó giùm luôn đi', reg, { ...opts, recent: { devices: ['livingroom/light'], room: null } })).toEqual([light(false)]);
  });
});
