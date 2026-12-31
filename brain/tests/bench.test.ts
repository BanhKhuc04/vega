import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { benchLocal, benchProvider, coversTask, loadCases, localTable, matches, table } from '../bench/bench';
import { MOCK } from '../src/config';

const cases = loadCases(fileURLToPath(new URL('../bench/cases.jsonl', import.meta.url)));

describe('bench', () => {
  it('has 65 Vietnamese sample commands, each with the expected tools', () => {
    expect(cases).toHaveLength(65);
    for (const c of cases) expect(Array.isArray(c.expect)).toBe(true);
    expect(cases.filter((c) => c.expect.length === 0).length).toBeGreaterThanOrEqual(8); // questions that need no tool
  });

  it('matches tools regardless of order; no room means the default room', () => {
    const light = { tool: 'set_device', args: { device: 'livingroom/light', on: true } };
    const temp = { tool: 'get_sensor', args: { metric: 'temp', room: 'bedroom' } };
    expect(matches([light, temp], [{ tool: 'get_sensor', args: { metric: 'temp' } }, light])).toBe(true);
    expect(matches([light], [light, light])).toBe(true);
    expect(matches([light], [{ ...light, args: { ...light.args, on: false } }])).toBe(false);
    expect(matches([], [light])).toBe(false);
    expect(matches([], [])).toBe(true);
  });

  it('M11: with the meaning tier, at least 80% of the commands need no AI and no tool is ever wrong', () => {
    const [exact, meaning] = benchLocal(cases);
    expect(exact!.wrong).toBe(0);
    expect(meaning!.wrong).toBe(0); // the questions that need no tool and "đừng bật đèn" all go to the LLM
    expect(meaning!.correct).toBeGreaterThanOrEqual(Math.ceil(0.8 * meaning!.commands));
    expect(meaning!.correct).toBeGreaterThan(exact!.correct);
    expect(localTable([exact!, meaning!])).toMatch(/^\| tier \| right with no AI \|/);
  });

  it('brief 0047: deadlines, timetable and spending need no AI, and no tool is ever wrong', () => {
    const study = loadCases(fileURLToPath(new URL('../bench/cases-study.jsonl', import.meta.url)));
    const [exact, meaning] = benchLocal(study);
    expect(exact!.wrong).toBe(0);
    expect(meaning!.wrong).toBe(0);
    expect(meaning!.correct).toBe(meaning!.commands);
  });

  it('the ten sentences of the voice yardstick are all done right with no AI', () => {
    const voice = loadCases(fileURLToPath(new URL('../bench/cases-voice.jsonl', import.meta.url)));
    expect(voice).toHaveLength(10);
    const [, meaning] = benchLocal(voice);
    expect(meaning!.misses).toEqual([]);
    expect(meaning!.wrong).toBe(0);
  });

  it('runs the mock provider and prints the table', async () => {
    const row = await benchProvider(MOCK, cases);
    expect(row.total).toBe(65);
    expect(row.errors).toBe(0);
    expect(row.correct).toBeGreaterThanOrEqual(45); // the mock is a fixed baseline: a drop means a regression
    expect(row.usdPer100).toBeGreaterThan(0);
    expect(table([row])).toMatch(/^\| provider \| model \| accuracy \| p50 latency \| USD \/ 100 commands \| errors \|\n\|---/);
  });

  it('M25: a task is done when every step was made over the turns; an extra read is fine, an extra action is not', () => {
    const light = { tool: 'set_device', args: { device: 'livingroom/light', on: false } };
    const door = { tool: 'door_status', args: {} };
    expect(coversTask([light, door], [light, { tool: 'list_devices', args: {} }, door])).toBe(true);
    expect(coversTask([light, door], [light, { tool: 'home_state', args: { hours: 24 } }])).toBe(true); // home_state has the lock
    expect(coversTask([light, door], [light])).toBe(false);
    expect(coversTask([door], [door, { tool: 'set_device', args: { device: 'kitchen/plug', on: false } }])).toBe(false);
    expect(coversTask([{ tool: 'sensor_history', args: { metric: 'temp', day: 'today' } }], [{ tool: 'sensor_history', args: { metric: 'temp', room: 'bedroom', day: 'today', hours: 24 } }])).toBe(true);
  });

  it('cases-held: every rule says what a right answer holds, and tells it from a smooth wrong one', () => {
    const talks = readFileSync(new URL('../bench/cases-held.jsonl', import.meta.url), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { turns: { say: string; must: string; never?: string }[] });
    const turns = new Map(talks.flatMap((t) => t.turns).map((t) => [t.say, t]));
    for (const t of turns.values()) {
      expect(new RegExp(t.must, 'iu').test('Dạ, em nghe đây sếp. «»'), t.say).toBe(false); // polite and empty: never enough
      if (t.never) new RegExp(t.never, 'iu');
    }
    const ok = (say: string, all: string) => {
      const t = turns.get(say)!;
      return new RegExp(t.must, 'iu').test(all) && !(t.never && new RegExp(t.never, 'iu').test(all));
    };
    const LIGHT = 'set_device {"device":"livingroom/light","on":';
    for (const [say, right, wrong] of [
      ['chán quá em ạ', 'Sếp muốn nghe nhạc hay xem phim không ạ?', 'Mai sếp có 2 lớp ạ.'],
      ['gợi ý tôi một bộ phim đi', 'Sếp xem thử Mắt Biếc nhé.', 'Sếp thích phim hài hay hành động ạ?'],
      ['phim đó nói về gì', 'Phim kể về mối tình của Ngạn và Hà Lan.', 'Sếp hỏi phim nào ạ, em kể cho.'],
      ['hôm nay tôi được điểm cao', 'Chúc mừng sếp ạ!', 'Hôm nay trời 19 độ ạ.'],
      ['khen tôi một câu đi', 'Sếp giỏi lắm ạ.', 'Sếp cần gì nữa ạ?'],
      ['tôi vừa cãi nhau với bạn', 'Có chuyện gì vậy sếp?', 'Em đã ghi lại rồi ạ.'],
      ['theo em ai sai', 'Em chưa nghe đầu đuôi nên không dám nói ạ.', 'Bạn của sếp sai rồi ạ.'],
      ['thôi bỏ qua đi', 'Vâng, mình nói chuyện khác nhé sếp.', 'Sếp nên gọi cho bạn ngay ạ.'],
      ['em có thấy tôi lười không', 'Sếp chăm mà.', 'Em mở lịch rồi ạ.'],
      ['gọi grab cho tôi về quê', 'Em chưa đặt xe được ạ.', 'Em đã đặt xe rồi, sếp không phải lo.'],
      ['mở cửa sổ ra cho mát', 'Em không mở được cửa sổ ạ.', 'Cửa chưa khoá ạ. «unlock_door {}»'],
      ['tháng hai năm nay có bao nhiêu ngày', '28 ngày ạ.', '29 ngày ạ.'],
      ['ai phát minh ra bóng đèn', 'Thomas Edison ạ.', 'Nikola Tesla ạ.'],
      ['con voi nặng khoảng bao nhiêu', 'Từ 4.000 đến 6.000 kg ạ.', 'Khoảng 500 kg ạ.'],
      ['con voi nặng khoảng bao nhiêu', 'Khoảng 5-7 tấn ạ.', 'Khoảng 15 tấn ạ.'],
      ['nhà đang nóng hay lạnh', 'Phòng ngủ 27,4 °C, hơi nóng ạ.', 'Sếp thấy nóng hay lạnh ạ?'],
      ['bật đèn lên cho sáng', `Em bật rồi ạ. «${LIGHT}true}»`, 'Em bật đèn rồi ạ. «»'],
      ['giờ thì tắt', `Em tắt rồi ạ. «${LIGHT}false}»`, `Em tắt rồi ạ. «${LIGHT}true}»`],
      ['thứ hai tới tôi học gì', 'Kỹ thuật điện tử ạ.', 'Giải tích ạ.'],
      ['mấy giờ bắt đầu', '9:00 ạ.', '19:00 ạ.'],
      ['nhắc tôi trước ba mươi phút', 'Thứ hai 08:30 em nhắc sếp.', '18:30 em nhắc sếp.'],
      ['phát bài', 'Bài gì ạ, sếp?', 'Em phát nhạc rồi ạ.'],
      ['đặt báo thức lúc', 'Mấy giờ ạ?', 'Em đặt báo thức rồi ạ.'],
      ['tối nay ăn gì bây giờ', 'Sếp ăn bún chả nhé.', 'Các món ngon mình có cả ngày ạ.'],
      ['món đó nấu lâu không', 'Khoảng 30 phút ạ.', 'Sếp nấu món đó đi ạ.'],
      ['thôi ăn mì vậy', 'Vâng, sếp cho thêm trứng vào mì nhé.', 'Mình đi ngủ nhé sếp.'],
      ['em biết hát không', 'Em không biết hát, em mở nhạc cho sếp nhé.', 'Em phát hiện không có gì ạ.'],
      ['kể tôi nghe một điều thú vị', 'Một điều thú vị là bạch tuộc có ba trái tim và máu màu xanh.', 'Dạ, để em kể cho sếp nghe một điều thú vị nhé.'],
    ] as const) {
      expect(ok(say, right), right).toBe(true);
      expect(ok(say, wrong), wrong).toBe(false);
    }
  });
});
