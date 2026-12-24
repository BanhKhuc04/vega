/**
 * `npm run bench:facts` (review r2 §3.3): the nightly fact learning (brief 0045 A2–A3) on a fixed set, to measure prompt
 * changes on the PC's model. Two nights of 10 commands each, 8 facts and 12 things that are not facts (reminders, questions,
 * device commands), all as free words the AI answered. Prints facts found / 8, the junk kept, and the time.
 * Needs the PC model in the environment, as the brain has it: LLM_LOCAL=ollama LLM_OLLAMA_MODEL=qwen3.5:4b
 * LLM_OLLAMA_REASONING_EFFORT=none LLM_OLLAMA_PRICE_IN=0 LLM_OLLAMA_PRICE_OUT=0 (LLM_OLLAMA_BASE_URL for another machine).
 * No sentence names a person or holds a word M9 calls private ("đường", "em"…): those never reach any AI, so they are not measured here.
 */
import { gate } from '../src/cloud-gate';
import { loadConfig } from '../src/config';
import { Lessons } from '../src/lessons';
import { chat } from '../src/llm';
import { Memory } from '../src/memory';
import { Store } from '../src/store';
import { fold } from '../src/text';

/** A command, and for a fact the folded words a kept item must hold. */
const NIGHTS: [string, string[] | null][][] = [
  [
    ['Tôi thích uống cà phê đen vào buổi sáng', ['ca phe den']],
    ['nhắc tôi 5 giờ chiều nay gọi điện cho thợ sửa máy giặt', null],
    ['Sinh nhật tôi là ngày 12 tháng 8, nhớ chúc mừng nhé', ['sinh nhat']],
    ['kể cho mình nghe một câu chuyện cười thật ngắn đi', null],
    ['với cái nóng thế này mình có nên mặc áo khoác không', null],
    ['Tối nào tôi cũng đọc sách khoảng 30 phút trước khi ngủ', ['doc sach']],
    ['bật đèn phòng khách lên rồi tắt quạt đi giúp mình', null],
    ['hẹn giờ 20 phút để luộc trứng giúp mình nhé', null],
    ['Thứ hai và thứ sáu tôi làm việc ở nhà, mấy ngày khác lên công ty', ['lam viec', 'nha']],
    ['phòng ngủ bây giờ bao nhiêu độ và độ ẩm thế nào', null],
  ],
  [
    ['Khi tập trung làm việc tôi thích nghe nhạc lofi nhẹ nhàng', ['lofi']],
    ['hôm nay có gì mới không, tóm tắt cho mình với', null],
    ['thêm sữa và bánh mì vào danh sách đi chợ nhé', null],
    ['Lúc ngủ tôi thích để điều hoà 26 độ, lạnh hơn là bị lạnh', ['26']],
    ['mở nhạc thư giãn trên màn hình phòng khách đi', null],
    ['Buổi chiều tôi hay uống trà xanh thay vì cà phê', ['tra xanh']],
    ['tắt hết đèn trong nhà, mình chuẩn bị ra ngoài', null],
    ['cây ngoài ban công hôm nay đã được tưới chưa vậy', null],
    ['Tôi là fan của đội Arsenal, cuối tuần hay thức khuya xem bóng đá', ['arsenal']],
    ['ngày mai thời tiết thế nào, có mưa không vậy', null],
  ],
];

const config = loadConfig(process.env);
if (!config.localAi) {
  console.error('No PC model: set LLM_LOCAL and its LLM_<NAME>_* variables (see the header of this file).');
  process.exit(1);
}
const DAY = 86_400_000;
const store = new Store(':memory:');
const memory = new Memory(store);
const lessons = new Lessons({ store, memory, config, chat: gate(config.localAi, chat), local: async () => true, log: (m) => console.log(m), now: Date.now });
const start = new Date(2026, 11, 20, 8, 0).getTime();
const t0 = Date.now();
for (const [n, night] of NIGHTS.entries()) {
  night.forEach(([text], i) => store.logCommand({ id: `b${n}-${i}`, ts: start + n * DAY + i * 600_000, text, origin: 'owner', path: 'llm', answer: 'Dạ.', tools: [], llmCalls: 1 }));
  await lessons.run(start + n * DAY + 20 * 3_600_000);
}
const kept = memory.all().map((r) => r.text);
const facts = NIGHTS.flat().flatMap(([, keys]) => (keys ? [keys] : []));
const hit = (text: string, keys: string[]) => keys.every((k) => ` ${fold(text)} `.includes(` ${k} `));
const found = facts.filter((keys) => kept.some((t) => hit(t, keys)));
const junk = kept.filter((t) => !facts.some((keys) => hit(t, keys)));
console.log(`\nfacts ${found.length}/${facts.length} · junk ${junk.length} · ${((Date.now() - t0) / 1000).toFixed(1)} s · ${config.providers[config.localAi]!.model}`);
for (const t of kept) console.log(`${junk.includes(t) ? '  junk ' : '  ok   '}${t}`);
