/** The weather of another place than home, asked by its name. */
import { describe, expect, it } from 'vitest';
import { Assistant } from '../src/assistant';
import { placeAsk } from '../src/places';
import type { Weather } from '../src/weather';
import { home } from './pc-off-home';

const NOW = new Date(2026, 11, 29, 15).getTime();
/** A home in the cold north, and warm weather wherever else is asked. */
function north() {
  const h = home({ WEATHER_LAT: '21', WEATHER_LON: '105' });
  const asked: { lat: number; lon: number }[] = [];
  const a = (h.agent as unknown as { deps: { assistant: Assistant } }).deps.assistant;
  const there: Weather = { ...a.weather!, tempC: 27, days: a.weather!.days.map((d) => ({ ...d, minC: d.minC + 10, maxC: d.maxC + 8 })) };
  let down = false;
  (a as unknown as { deps: { weather: (at?: { lat: number; lon: number }) => Promise<Weather> } }).deps.weather = async (at) => {
    if (down) throw new Error('down');
    if (at) asked.push(at);
    return at ? there : a.weather!;
  };
  return { ...h, asked, stop: () => void (down = true) };
}

describe('the weather of another place', () => {
  it.each([
    ['thời tiết Đà Nẵng', 'Đà Nẵng đang 27 độ, hôm nay có mây, 26 đến 30 độ, khả năng mưa 60% ạ.'],
    ['thời tiết ở hà nội hôm nay thế nào', 'Hà Nội đang 27 độ, hôm nay có mây, 26 đến 30 độ, khả năng mưa 60% ạ.'],
    ['Sài Gòn đang bao nhiêu độ', 'Sài Gòn đang 27 độ, hôm nay có mây, 26 đến 30 độ, khả năng mưa 60% ạ.'],
    ['mai Đà Lạt có lạnh không', 'Đà Lạt mai không lạnh ạ, mưa, 23 đến 27 độ, khả năng mưa 70%.'],
    ['mai Huế có mưa không', 'Huế mai dễ mưa ạ, 23 đến 27 độ, khả năng mưa 70%.'],
    ['cuối tuần ở Sapa trời thế nào', 'Sa Pa thứ bảy trời quang, 30 đến 40 độ; chủ nhật mưa, 28 đến 33 độ, khả năng mưa 45% ạ.'],
    ['mai đi Hạ Long mặc gì', 'Hạ Long mai 23 đến 27 độ, sếp mặc bình thường là được, và mang áo mưa nhé.'],
    ['thời tiết tp hcm mai', 'Thành phố Hồ Chí Minh mai mưa, 23 đến 27 độ, khả năng mưa 70% ạ.'],
    ['ở Vinh có mưa không', 'Vinh hôm nay dễ mưa ạ, 26 đến 30 độ, khả năng mưa 60%.'],
  ])('%s', async (say, answer) => expect(await north().say(say)).toBe(answer));

  it('the next question keeps the place, or takes another with the same day', async () => {
    const h = north();
    expect(await h.say('mai Đà Nẵng có mưa không')).toContain('Đà Nẵng mai dễ mưa');
    expect(await h.say('còn Hải Phòng thì sao')).toContain('Hải Phòng mai dễ mưa');
    expect(await h.say('thế thứ bảy thì sao')).toBe('Hải Phòng thứ bảy trời quang, 30 đến 40 độ ạ.');
    expect(await h.say('mai có lạnh không')).toContain('13 đến 19 độ'); // home again
    expect(await h.say('còn Hà Giang thì sao')).toContain('Hà Giang mai không lạnh');
  });

  it('asks the service once in half an hour, with the position only, and says when it is down', async () => {
    const h = north();
    await h.say('thời tiết Đà Nẵng');
    await h.say('mai Đà Nẵng có mưa không');
    expect(h.asked.map(({ lat, lon }) => [lat, lon])).toEqual([[16.07, 108.22]]);
    h.stop();
    expect(await h.say('thời tiết Cà Mau')).toBe('Em chưa xem được thời tiết Cà Mau ạ, sếp hỏi lại em sau nhé.');
  });

  it('is not read into other sentences about a place or a person', () => {
    for (const s of ['Đà Nẵng có gì đẹp không', 'Đà Nẵng có đẹp không', 'mai đi Đà Nẵng', 'đặt vé đi Huế mai', 'Vinh có lạnh không', 'nhắc tôi mai gọi Vinh', 'mở nhạc trời Hà Nội', 'Hà Nội có bao nhiêu người', 'thời tiết Hà Nội và Đà Nẵng', 'quán ăn ngon ở Hà Nội'])
      expect(placeAsk(s, NOW, null), s).toBeNull();
  });
});
