/** Weather asked of another place in Viet Nam: which place, and the question without it. Only the place's position goes to the weather service. */
import { weatherAsk } from './days';
import { weatherToo } from './said';
import type { Weather } from './weather';

export interface Place {
  name: string;
  lat: number;
  lon: number;
}

/** Each province by its main town, as people still name them, and where people go. shortcut: Viet Nam only, a lookup service when other countries are asked for. */
const PLACES: [string, number, number][] = [
  ['Hà Nội', 21.03, 105.85], ['Thành phố Hồ Chí Minh', 10.78, 106.7], ['Sài Gòn', 10.78, 106.7], ['Đà Nẵng', 16.07, 108.22], ['Hải Phòng', 20.86, 106.68], ['Cần Thơ', 10.03, 105.78], ['Huế', 16.46, 107.59],
  ['Hà Giang', 22.82, 104.98], ['Cao Bằng', 22.67, 106.26], ['Bắc Kạn', 22.15, 105.83], ['Tuyên Quang', 21.82, 105.21], ['Lào Cai', 22.49, 103.97], ['Sa Pa', 22.34, 103.84], ['Điện Biên', 21.39, 103.02], ['Lai Châu', 22.4, 103.46], ['Sơn La', 21.33, 103.91], ['Mộc Châu', 20.85, 104.63], ['Yên Bái', 21.72, 104.91], ['Hoà Bình', 20.82, 105.34], ['Thái Nguyên', 21.59, 105.85], ['Lạng Sơn', 21.85, 106.76],
  ['Quảng Ninh', 20.95, 107.08], ['Hạ Long', 20.95, 107.08], ['Móng Cái', 21.52, 107.97], ['Bắc Giang', 21.27, 106.19], ['Phú Thọ', 21.32, 105.4], ['Việt Trì', 21.32, 105.4], ['Vĩnh Phúc', 21.31, 105.6], ['Tam Đảo', 21.46, 105.65], ['Bắc Ninh', 21.18, 106.07], ['Hải Dương', 20.94, 106.33], ['Hưng Yên', 20.65, 106.05], ['Thái Bình', 20.45, 106.34], ['Hà Nam', 20.54, 105.91], ['Nam Định', 20.42, 106.17], ['Ninh Bình', 20.25, 105.97], ['Cát Bà', 20.73, 107.05],
  ['Thanh Hoá', 19.81, 105.78], ['Sầm Sơn', 19.74, 105.9], ['Nghệ An', 18.67, 105.69], ['Vinh', 18.67, 105.69], ['Hà Tĩnh', 18.34, 105.91], ['Quảng Bình', 17.47, 106.62], ['Đồng Hới', 17.47, 106.62], ['Quảng Trị', 16.82, 107.1], ['Quảng Nam', 15.57, 108.47], ['Hội An', 15.88, 108.33], ['Quảng Ngãi', 15.12, 108.8], ['Bình Định', 13.78, 109.22], ['Quy Nhơn', 13.78, 109.22], ['Phú Yên', 13.09, 109.3], ['Khánh Hoà', 12.24, 109.19], ['Nha Trang', 12.24, 109.19], ['Ninh Thuận', 11.56, 108.99], ['Bình Thuận', 10.93, 108.1], ['Phan Thiết', 10.93, 108.1], ['Mũi Né', 10.94, 108.28],
  ['Kon Tum', 14.35, 108.0], ['Gia Lai', 13.98, 108.0], ['Pleiku', 13.98, 108.0], ['Đắk Lắk', 12.67, 108.04], ['Buôn Ma Thuột', 12.67, 108.04], ['Đắk Nông', 12.0, 107.69], ['Lâm Đồng', 11.94, 108.44], ['Đà Lạt', 11.94, 108.44],
  ['Bình Phước', 11.53, 106.9], ['Tây Ninh', 11.31, 106.1], ['Bình Dương', 10.98, 106.65], ['Đồng Nai', 10.95, 106.82], ['Biên Hoà', 10.95, 106.82], ['Vũng Tàu', 10.35, 107.08], ['Côn Đảo', 8.68, 106.6], ['Long An', 10.54, 106.41], ['Tiền Giang', 10.36, 106.36], ['Bến Tre', 10.24, 106.38], ['Trà Vinh', 9.93, 106.34], ['Vĩnh Long', 10.25, 105.97], ['Đồng Tháp', 10.46, 105.63], ['An Giang', 10.39, 105.44], ['Kiên Giang', 10.01, 105.08], ['Phú Quốc', 10.22, 103.96], ['Hậu Giang', 9.78, 105.47], ['Sóc Trăng', 9.6, 105.97], ['Bạc Liêu', 9.29, 105.72], ['Cà Mau', 9.18, 105.15],
];
/** One spelling to compare: "Hòa" and "Hoà", "Sapa" and "Sa Pa", "TP.HCM". */
const plain = (s: string) =>
  s.normalize('NFC').toLowerCase().replace(/òa/gu, 'oà').replace(/óa/gu, 'oá').replace(/(?<!\p{L})sapa(?!\p{L})/gu, 'sa pa').replace(/(?<!\p{L})(?:tp\.?\s*)?(?:hcm|hồ chí minh)(?!\p{L})/gu, 'thành phố hồ chí minh').replace(/thành phố thành phố/gu, 'thành phố');
const BY_NAME = new Map(PLACES.map(([name, lat, lon]) => [plain(name), { name, lat, lon }]));
// the longest first: "Trà Vinh" is not "Vinh". A person may be called Vinh: only after a word for a place or the weather
const NAMES = [...BY_NAME.keys()].sort((a, b) => b.length - a.length).map((n) => (n === 'vinh' ? '(?<=(?:ở|tại|ra|vào|về|tiết|trời|phố|tp) )vinh' : n));
const NAMED = new RegExp(String.raw`(?:(?<!\p{L})(?:(?:ở|tại|trong|ngoài|đi|ra|vào|về|lên|xuống|tới|đến|của|tỉnh|thành phố|tp\.?)\s+)*)(?<!\p{L})(${NAMES.join('|')})(?!\p{L})`, 'u');
const FEELS = /(?<!\p{L})(?:lạnh|rét|nóng|mát|nắng|mưa|bão|nồm|độ)(?!\p{L})/u;
const OUTSIDE = /(?<!\p{L})(?:trời|thời tiết)(?!\p{L})/u;

/** What was asked of the weather there: the place, and the question as it would be said at home. */
export interface PlaceAsk {
  place: Place;
  text: string;
}

/** A question about the weather of a place by its name; null = no such place in it, or not about the weather. `home`: any forecast, to see whether it is a question one answers. */
export function placeAsk(text: string, now: number, home: Weather | null): PlaceAsk | null {
  const s = plain(text).trim();
  const m = NAMED.exec(s);
  if (!m) return null;
  const rest = `${s.slice(0, m.index)} ${s.slice(m.index + m[0].length)}`.replace(/(?<!\p{L})(?:đang|bây giờ|hiện tại|hiện giờ|lúc này|giờ)(?!\p{L})/gu, ' ').replace(/[\s,]+/gu, ' ').trim();
  const asked = FEELS.test(rest) && !OUTSIDE.test(rest) ? `trời ${rest}` : rest;
  return weatherAsk(asked, now) || (home && weatherToo(asked, home, now, false)) ? { place: BY_NAME.get(m[1]!)!, text: asked } : null;
}

const MORE = /^(?:(?:thế|vậy|còn|à|ờ)\s+)+(.+?)(?:\s+(?:thì sao|thế nào|ra sao|sao|nhỉ|ạ|em))*[\s?.!]*$/u;
/** "Còn Đà Nẵng thì sao", "thế mai thì sao" after the weather of `last`: the same question of the other place or day. */
export function placeMore(text: string, now: number, last: { text: string; place?: Place }, home: Weather | null): PlaceAsk | null {
  const what = MORE.exec(plain(text).trim())?.[1];
  if (!what) return null;
  const m = NAMED.exec(what);
  if (m && m[0].trim() === what) {
    const place = BY_NAME.get(m[1]!)!;
    // asked of home in words this does not know ("mai có mưa không" is told by the hour there): the day's weather
    return { place, text: weatherAsk(last.text, now) || (home && weatherToo(last.text, home, now, false)) ? last.text : 'thời tiết hôm nay' };
  }
  const day = `thời tiết ${what}`;
  return !m && last.place && weatherAsk(day, now) ? { place: last.place, text: day } : null;
}

/** An answer about home, said of `place`. */
export const saidOf = (place: Place, answer: string) => `${place.name} ${answer.charAt(0).toLowerCase()}${answer.slice(1)}`;
